import { randomUUID, randomBytes, createHash } from "node:crypto";
import Fastify from "fastify";
import { z } from "zod";
import { config, getChainId, getChainRpcUrl, getChainRpcUrls, SUPPORTED_CHAIN_IDS, SUPPORTED_CHAINS, isSupportedSolidityVersion } from "./config.js";
import { createReadStream } from "node:fs";
import { join } from "node:path";
import { buildContractsWorkbook } from "./export-workbook.js";
import { sendEmailNotification, sendTelegramNotification } from "./notifications.js";
import { decryptTotpSecret, encryptTotpSecret, generateRecoveryCodes, generateTotpSecret, hashRecoveryCode, verifyTotpCode } from "./mfa.js";
import { fetchVerifiedSource } from "./source-providers.js";
import { closeDatabase, db, migrate } from "./database.js";
import { redis, scanQueue, discoveryQueue, exportQueue, fuzzQueue } from "./queue.js";
import { clearSessionCookie, createSessionToken, hashPassword, hashSessionToken, registerApiAuthentication, sessionCookie, verifyPassword } from "./auth.js";

const app = Fastify({ logger: true, bodyLimit: 3 * 1024 * 1024, trustProxy: config.NODE_ENV === "production" });
registerApiAuthentication(app, config.API_ACCESS_TOKEN, async (tokenHash) => {
  const result = await db.query(
    `SELECT u.id,u.email,u.role,s.id AS session_id
     FROM user_sessions s JOIN users u ON u.id=s.user_id
     WHERE s.token_hash=$1 AND s.expires_at>NOW() AND u.is_active=TRUE`,
    [tokenHash]
  );
  if (!result.rowCount) return null;
  return { id: result.rows[0].id, email: result.rows[0].email, role: result.rows[0].role, sessionId: result.rows[0].session_id };
}, config.NODE_ENV === "production" || Boolean(config.BOOTSTRAP_ADMIN_EMAIL));


const loginRequest = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(1024),
  totpCode: z.string().max(64).optional()
}).strict();

app.post("/api/v1/auth/login", async (request, reply) => {
  const parsed = loginRequest.safeParse(request.body);
  if (!parsed.success) return reply.code(400).send({ error: "invalid_login_request" });
  const email = parsed.data.email.trim().toLowerCase();
  const emailHash = createHash("sha256").update(email).digest("hex");
  const ipHash = createHash("sha256").update(request.ip).digest("hex");
  const attempts = await db.query(
    `SELECT
       COUNT(*) FILTER (WHERE email_hash=$1)::int AS email_attempts,
       COUNT(*) FILTER (WHERE ip_hash=$2)::int AS ip_attempts
     FROM auth_login_attempts
     WHERE succeeded=FALSE
       AND attempted_at > NOW() - ($3 * INTERVAL '1 minute')
       AND (email_hash=$1 OR ip_hash=$2)`,
    [emailHash,ipHash,config.AUTH_LOGIN_WINDOW_MINUTES]
  );
  if (attempts.rows[0].email_attempts >= config.AUTH_LOGIN_MAX_ATTEMPTS ||
      attempts.rows[0].ip_attempts >= config.AUTH_LOGIN_IP_MAX_ATTEMPTS) {
    return reply.header("retry-after",String(config.AUTH_LOGIN_WINDOW_MINUTES * 60))
      .header("cache-control","no-store")
      .code(429).send({ error: "login_rate_limited", message: "Too many failed login attempts. Try again later." });
  }
  const result = await db.query(
    "SELECT id,email,password_hash,role,is_active,email_verified_at,totp_secret,totp_enabled_at FROM users WHERE email=$1",
    [email]
  );
  const account = result.rows[0];
  const passwordValid = Boolean(account && account.is_active &&
    await verifyPassword(parsed.data.password,account.password_hash));
  let mfaValid = true;
  if (passwordValid && account.totp_enabled_at) {
    if (!config.AUTH_ENCRYPTION_KEY) {
      return reply.code(503).send({ error:"mfa_encryption_key_missing" });
    }
    mfaValid = false;
    if (parsed.data.totpCode) {
      try {
        mfaValid = verifyTotpCode(decryptTotpSecret(account.totp_secret,config.AUTH_ENCRYPTION_KEY),parsed.data.totpCode);
      } catch { mfaValid = false; }
      if (!mfaValid) {
        const recoveryHash = hashRecoveryCode(account.id,parsed.data.totpCode);
        const consumed = await db.query(
          "UPDATE mfa_recovery_codes SET used_at=NOW() WHERE user_id=$1 AND code_hash=$2 AND used_at IS NULL RETURNING id",
          [account.id,recoveryHash]
        );
        mfaValid = Boolean(consumed.rowCount);
      }
    }
  }
  if (passwordValid && mfaValid && config.EMAIL_VERIFICATION_REQUIRED && !account.email_verified_at) {
    return reply.code(403).send({ error:"email_verification_required",message:"Verify your email address before signing in." });
  }
  if (!passwordValid || !mfaValid) {
    await db.query(
      "INSERT INTO auth_login_attempts(email_hash,ip_hash,succeeded) VALUES($1,$2,FALSE)",
      [emailHash,ipHash]
    );
    await db.query("DELETE FROM auth_login_attempts WHERE attempted_at < NOW() - INTERVAL '7 days'");
    return reply.header("cache-control","no-store")
      .code(401).send({ error: "invalid_credentials", message: "Email, password or authenticator code is incorrect." });
  }
  await db.query("DELETE FROM auth_login_attempts WHERE email_hash=$1",[emailHash]);

  const token = createSessionToken();
  const sessionId = randomUUID();
  const maxAge = config.AUTH_SESSION_TTL_HOURS * 3600;
  await db.query(
    "INSERT INTO user_sessions(id,user_id,token_hash,expires_at) VALUES($1,$2,$3,NOW()+($4 * INTERVAL '1 hour'))",
    [sessionId,account.id,hashSessionToken(token),config.AUTH_SESSION_TTL_HOURS]
  );
  await db.query("UPDATE users SET last_login_at=NOW(),updated_at=NOW() WHERE id=$1",[account.id]);
  await db.query(
    "INSERT INTO audit_logs(user_id,actor_label,action,target_type,target_id) VALUES($1,$2,'auth.login','user',$3)",
    [account.id,email,account.id]
  );
  return reply.header("set-cookie",sessionCookie(token,maxAge,config.NODE_ENV==="production"))
    .header("cache-control","no-store")
    .send({ data: { id: account.id,email: account.email,role: account.role } });
});

app.get("/api/v1/auth/mfa/status", async (request,reply) => {
  const user=request.authUser;
  if (!user || user.id === "service-token" || !user.sessionId) return reply.code(401).send({ error:"session_required" });
  const result=await db.query("SELECT totp_enabled_at FROM users WHERE id=$1 AND is_active=TRUE",[user.id]);
  if (!result.rowCount) return reply.code(401).send({ error:"session_required" });
  return reply.header("cache-control","no-store").send({ data:{enabled:Boolean(result.rows[0].totp_enabled_at),encryptionKeyConfigured:Boolean(config.AUTH_ENCRYPTION_KEY)} });
});

app.post("/api/v1/auth/mfa/setup", async (request,reply) => {
  const user=request.authUser;
  if (!user || user.id === "service-token" || !user.sessionId) return reply.code(401).send({ error:"session_required" });
  if (!config.AUTH_ENCRYPTION_KEY) return reply.code(503).send({ error:"mfa_encryption_key_not_configured" });
  const current=await db.query("SELECT email,totp_enabled_at FROM users WHERE id=$1 AND is_active=TRUE",[user.id]);
  if (!current.rowCount) return reply.code(401).send({ error:"session_required" });
  if (current.rows[0].totp_enabled_at) return reply.code(409).send({ error:"mfa_already_enabled" });
  const secret=generateTotpSecret();
  await db.query("UPDATE users SET totp_pending_secret=$2,totp_pending_expires_at=NOW()+INTERVAL '15 minutes',updated_at=NOW() WHERE id=$1",
    [user.id,encryptTotpSecret(secret,config.AUTH_ENCRYPTION_KEY)]);
  const label=encodeURIComponent(`ChainSentinel:${current.rows[0].email}`);
  const uri=`otpauth://totp/${label}?secret=${secret}&issuer=ChainSentinel&algorithm=SHA1&digits=6&period=30`;
  return reply.header("cache-control","no-store").send({ data:{secret,otpauthUri:uri,algorithm:"SHA1",digits:6,periodSeconds:30} });
});

app.post("/api/v1/auth/mfa/enable", async (request,reply) => {
  const user=request.authUser;
  if (!user || user.id === "service-token" || !user.sessionId) return reply.code(401).send({ error:"session_required" });
  if (!config.AUTH_ENCRYPTION_KEY) return reply.code(503).send({ error:"mfa_encryption_key_not_configured" });
  const parsed=z.object({code:z.string().regex(/^\d{6}$/)}).strict().safeParse(request.body);
  if (!parsed.success) return reply.code(400).send({ error:"invalid_mfa_code" });
  const current=await db.query("SELECT totp_pending_secret,totp_pending_expires_at,totp_enabled_at FROM users WHERE id=$1 AND is_active=TRUE",[user.id]);
  if (!current.rowCount) return reply.code(401).send({ error:"session_required" });
  if (current.rows[0].totp_enabled_at) return reply.code(409).send({ error:"mfa_already_enabled" });
  if (!current.rows[0].totp_pending_secret || !current.rows[0].totp_pending_expires_at || new Date(current.rows[0].totp_pending_expires_at).getTime() <= Date.now()) return reply.code(409).send({ error:"mfa_setup_required" });
  const secret=decryptTotpSecret(current.rows[0].totp_pending_secret,config.AUTH_ENCRYPTION_KEY);
  if (!verifyTotpCode(secret,parsed.data.code)) return reply.code(401).send({ error:"invalid_mfa_code" });
  const recoveryCodes=generateRecoveryCodes(10);
  const client=await db.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "UPDATE users SET totp_secret=totp_pending_secret,totp_pending_secret=NULL,totp_pending_expires_at=NULL,totp_enabled_at=NOW(),updated_at=NOW() WHERE id=$1",
      [user.id]
    );
    await client.query("DELETE FROM mfa_recovery_codes WHERE user_id=$1",[user.id]);
    for (const code of recoveryCodes) {
      await client.query("INSERT INTO mfa_recovery_codes(user_id,code_hash) VALUES($1,$2)",
        [user.id,hashRecoveryCode(user.id,code)]);
    }
    await client.query(
      "INSERT INTO audit_logs(user_id,actor_label,action,target_type,target_id) VALUES($1,$2,'auth.mfa_enabled','user',$3)",
      [user.id,user.email,user.id]
    );
    await client.query("COMMIT");
  } catch(error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
  return reply.header("cache-control","no-store").send({ data:{enabled:true,recoveryCodes} });
});

app.post("/api/v1/auth/mfa/disable", async (request,reply) => {
  const user=request.authUser;
  if (!user || user.id === "service-token" || !user.sessionId) return reply.code(401).send({ error:"session_required" });
  if (!config.AUTH_ENCRYPTION_KEY) return reply.code(503).send({ error:"mfa_encryption_key_not_configured" });
  const parsed=z.object({currentPassword:z.string().min(1).max(1024),code:z.string().min(6).max(64)}).strict().safeParse(request.body);
  if (!parsed.success) return reply.code(400).send({ error:"invalid_mfa_disable_request" });
  const current=await db.query("SELECT password_hash,totp_secret,totp_enabled_at FROM users WHERE id=$1 AND is_active=TRUE",[user.id]);
  if (!current.rowCount || !(await verifyPassword(parsed.data.currentPassword,current.rows[0].password_hash))) {
    return reply.code(401).send({ error:"invalid_credentials" });
  }
  if (!current.rows[0].totp_enabled_at) return reply.code(409).send({ error:"mfa_not_enabled" });
  let valid=false;
  try { valid=verifyTotpCode(decryptTotpSecret(current.rows[0].totp_secret,config.AUTH_ENCRYPTION_KEY),parsed.data.code); } catch { valid=false; }
  if (!valid) {
    const consumed=await db.query(
      "UPDATE mfa_recovery_codes SET used_at=NOW() WHERE user_id=$1 AND code_hash=$2 AND used_at IS NULL RETURNING id",
      [user.id,hashRecoveryCode(user.id,parsed.data.code)]
    );
    valid=Boolean(consumed.rowCount);
  }
  if (!valid) return reply.code(401).send({ error:"invalid_mfa_code" });
  await db.query(
    "UPDATE users SET totp_secret=NULL,totp_pending_secret=NULL,totp_pending_expires_at=NULL,totp_enabled_at=NULL,updated_at=NOW() WHERE id=$1",
    [user.id]
  );
  await db.query("DELETE FROM mfa_recovery_codes WHERE user_id=$1",[user.id]);
  await db.query(
    "INSERT INTO audit_logs(user_id,actor_label,action,target_type,target_id) VALUES($1,$2,'auth.mfa_disabled','user',$3)",
    [user.id,user.email,user.id]
  );
  return reply.header("cache-control","no-store").send({ data:{enabled:false} });
});

app.post("/api/v1/auth/logout", async (request, reply) => {
  const user = request.authUser;
  if (user?.sessionId) {
    await db.query("DELETE FROM user_sessions WHERE id=$1",[user.sessionId]);
    await db.query(
      "INSERT INTO audit_logs(user_id,actor_label,action,target_type,target_id) VALUES($1,$2,'auth.logout','user',$3)",
      [user.id,user.email,user.id]
    );
  }
  return reply.header("set-cookie",clearSessionCookie(config.NODE_ENV==="production"))
    .header("cache-control","no-store").send({ data: { loggedOut: true } });
});

app.get("/api/v1/auth/me", async (request) => ({
  data: request.authUser
    ? { authenticated: true,id: request.authUser.id,email: request.authUser.email,role: request.authUser.role }
    : config.NODE_ENV !== "production" && !config.BOOTSTRAP_ADMIN_EMAIL
      ? { authenticated: true,id: "development",email: "development",role: "admin" }
      : { authenticated: false }
}));


const changePasswordRequest = z.object({
  currentPassword: z.string().min(1).max(1024),
  newPassword: z.string().min(12).max(256),
  totpCode: z.string().max(64).optional()
}).strict();

app.post("/api/v1/auth/password", async (request, reply) => {
  const user = request.authUser;
  if (!user || user.id === "service-token" || !user.sessionId) {
    return reply.code(401).send({ error: "session_required" });
  }
  const parsed = changePasswordRequest.safeParse(request.body);
  if (!parsed.success) return reply.code(400).send({ error: "invalid_password_request" });
  const passwordHash = await hashPassword(parsed.data.newPassword);
  const client=await db.connect();
  try {
    await client.query("BEGIN");
    const result=await client.query(
      "SELECT password_hash,totp_secret,totp_enabled_at FROM users WHERE id=$1 AND is_active=TRUE FOR UPDATE",
      [user.id]
    );
    if (!result.rowCount || !(await verifyPassword(parsed.data.currentPassword,result.rows[0].password_hash))) {
      await client.query("ROLLBACK");
      return reply.code(401).send({error:"invalid_current_password"});
    }
    if (result.rows[0].totp_enabled_at) {
      if (!config.AUTH_ENCRYPTION_KEY || !parsed.data.totpCode) {
        await client.query("ROLLBACK");
        return reply.code(401).send({error:"mfa_code_required"});
      }
      let valid=false;
      try { valid=verifyTotpCode(decryptTotpSecret(result.rows[0].totp_secret,config.AUTH_ENCRYPTION_KEY),parsed.data.totpCode); }
      catch { valid=false; }
      if (!valid) {
        const consumed=await client.query(
          "UPDATE mfa_recovery_codes SET used_at=NOW() WHERE user_id=$1 AND code_hash=$2 AND used_at IS NULL RETURNING id",
          [user.id,hashRecoveryCode(user.id,parsed.data.totpCode)]
        );
        valid=Boolean(consumed.rowCount);
      }
      if (!valid) {
        await client.query("ROLLBACK");
        return reply.code(401).send({error:"invalid_mfa_code"});
      }
    }
    await client.query("UPDATE users SET password_hash=$2,updated_at=NOW() WHERE id=$1",[user.id,passwordHash]);
    await client.query("DELETE FROM user_sessions WHERE user_id=$1 AND id<>$2",[user.id,user.sessionId]);
    await client.query(
      "INSERT INTO audit_logs(user_id,actor_label,action,target_type,target_id) VALUES($1,$2,'auth.password_change','user',$3)",
      [user.id,user.email,user.id]
    );
    await client.query("COMMIT");
    return reply.send({ data: { changed: true,otherSessionsRevoked: true } });
  } catch(error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
});

function notificationsAdminOnly(request: import("fastify").FastifyRequest): boolean {
  return request.authUser?.role === "admin" ||
    (config.NODE_ENV !== "production" && !config.BOOTSTRAP_ADMIN_EMAIL && !request.authUser);
}

app.post("/api/v1/notifications/email", async (request, reply) => {
  if (!notificationsAdminOnly(request)) return reply.code(403).send({ error:"administrator_required" });
  if (!config.RESEND_API_KEY || !config.EMAIL_FROM) return reply.code(503).send({ error:"email_provider_not_configured" });
  const parsed = z.object({
    to: z.union([z.string().email().max(254),z.array(z.string().email().max(254)).min(1).max(10)]),
    subject: z.string().trim().min(1).max(200),
    text: z.string().min(1).max(20000)
  }).strict().safeParse(request.body);
  if (!parsed.success) return reply.code(400).send({ error:"invalid_email_notification" });
  try {
    const result = await sendEmailNotification({
      apiKey:config.RESEND_API_KEY,from:config.EMAIL_FROM,...parsed.data
    });
    const actor=request.authUser;
    await db.query(
      "INSERT INTO audit_logs(user_id,actor_label,action,target_type,target_id,details) VALUES($1,$2,'notification.email.sent','notification',$3,$4::jsonb)",
      [(actor?.id === "service-token" || actor?.id === "development") ? null : actor?.id ?? null,actor?.email ?? "development",
       createHash("sha256").update(JSON.stringify(parsed.data.to)).digest("hex"),
       JSON.stringify({provider:"resend",messageId:result.id})]
    );
    return { data:{provider:"resend",messageId:result.id} };
  } catch {
    return reply.code(502).send({ error:"email_delivery_failed",message:"The email provider rejected or could not complete the request." });
  }
});

app.post("/api/v1/notifications/telegram", async (request, reply) => {
  if (!notificationsAdminOnly(request)) return reply.code(403).send({ error:"administrator_required" });
  if (!config.TELEGRAM_BOT_TOKEN) return reply.code(503).send({ error:"telegram_provider_not_configured" });
  const parsed = z.object({
    chatId:z.string().min(1).max(128).optional(),
    text:z.string().min(1).max(4096)
  }).strict().safeParse(request.body);
  if (!parsed.success) return reply.code(400).send({ error:"invalid_telegram_notification" });
  const chatId=parsed.data.chatId ?? config.TELEGRAM_DEFAULT_CHAT_ID;
  if (!chatId) return reply.code(400).send({ error:"telegram_chat_id_required" });
  try {
    const result=await sendTelegramNotification({botToken:config.TELEGRAM_BOT_TOKEN,chatId,text:parsed.data.text});
    const actor=request.authUser;
    await db.query(
      "INSERT INTO audit_logs(user_id,actor_label,action,target_type,target_id,details) VALUES($1,$2,'notification.telegram.sent','notification',$3,$4::jsonb)",
      [(actor?.id === "service-token" || actor?.id === "development") ? null : actor?.id ?? null,actor?.email ?? "development",
       createHash("sha256").update(chatId).digest("hex"),
       JSON.stringify({provider:"telegram",messageId:result.messageId})]
    );
    return { data:{provider:"telegram",messageId:result.messageId} };
  } catch {
    return reply.code(502).send({ error:"telegram_delivery_failed",message:"Telegram could not complete the request." });
  }
});

app.get("/api/v1/audit-logs", async (request, reply) => {
  const parsed = z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
    action: z.string().trim().min(1).max(100).optional()
  }).strict().safeParse(request.query);
  if (!parsed.success) return reply.code(400).send({ error: "invalid_audit_query" });
  const {page,pageSize,action}=parsed.data;
  const [count,rows]=await Promise.all([
    db.query("SELECT COUNT(*)::int AS total FROM audit_logs WHERE ($1::text IS NULL OR action=$1)",[action ?? null]),
    db.query(
      `SELECT a.id,a.actor_label,a.action,a.target_type,a.target_id,a.details,a.created_at,u.email AS actor_email
       FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id
       WHERE ($1::text IS NULL OR a.action=$1)
       ORDER BY a.created_at DESC,a.id DESC LIMIT $2 OFFSET $3`,
      [action ?? null,pageSize,(page-1)*pageSize]
    )
  ]);
  return {data:rows.rows,pagination:{page,pageSize,total:count.rows[0].total}};
});

app.get("/api/v1/users", async () => {
  const result = await db.query(
    "SELECT id,email,role,is_active,email_verified_at,last_login_at,created_at,updated_at FROM users ORDER BY created_at,id"
  );
  return { data: result.rows };
});

const createUserRequest = z.object({
  email: z.string().email().max(254),
  password: z.string().min(12).max(256),
  role: z.enum(["admin","analyst","viewer"]).default("analyst")
}).strict();

async function issueEmailVerification(userId: string,email: string): Promise<boolean> {
  if (!config.RESEND_API_KEY || !config.EMAIL_FROM) return false;
  const token=randomBytes(32).toString("base64url");
  const tokenHash=createHash("sha256").update(token).digest("hex");
  await db.query("UPDATE email_verification_tokens SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL",[userId]);
  await db.query("INSERT INTO email_verification_tokens(user_id,token_hash,expires_at) VALUES($1,$2,NOW()+($3 * INTERVAL '1 hour'))",
    [userId,tokenHash,config.EMAIL_VERIFICATION_TTL_HOURS]);
  const link=config.WEB_BASE_URL.replace(/\/$/,"") + "/verify-email?token=" + encodeURIComponent(token);
  try {
    await sendEmailNotification({
      apiKey:config.RESEND_API_KEY,from:config.EMAIL_FROM,to:email,
      subject:"Verify your ChainSentinel account",
      text:"Verify your email address using this link (valid for " + config.EMAIL_VERIFICATION_TTL_HOURS + " hours):\n\n" + link + "\n\nIf you did not expect this account, ignore this message."
    });
    return true;
  } catch {
    await db.query("DELETE FROM email_verification_tokens WHERE token_hash=$1",[tokenHash]);
    return false;
  }
}

app.post("/api/v1/auth/email/verify", async (request,reply) => {
  const parsed=z.object({token:z.string().regex(/^[A-Za-z0-9_-]{40,60}$/)}).strict().safeParse(request.body);
  if (!parsed.success) return reply.code(400).send({error:"invalid_verification_token"});
  const tokenHash=createHash("sha256").update(parsed.data.token).digest("hex");
  const client=await db.connect();
  try {
    await client.query("BEGIN");
    const token=await client.query("SELECT id,user_id FROM email_verification_tokens WHERE token_hash=$1 AND used_at IS NULL AND expires_at>NOW() FOR UPDATE",[tokenHash]);
    if (!token.rowCount) {
      await client.query("ROLLBACK");
      return reply.code(400).send({error:"verification_token_invalid_or_expired"});
    }
    await client.query("UPDATE email_verification_tokens SET used_at=NOW() WHERE id=$1",[token.rows[0].id]);
    await client.query("UPDATE users SET email_verified_at=COALESCE(email_verified_at,NOW()),updated_at=NOW() WHERE id=$1",[token.rows[0].user_id]);
    await client.query("INSERT INTO audit_logs(user_id,actor_label,action,target_type,target_id) VALUES($1,$2,'auth.email_verified','user',$3)",
      [token.rows[0].user_id,"email-verification",token.rows[0].user_id]);
    await client.query("COMMIT");
    return reply.header("cache-control","no-store").send({data:{verified:true}});
  } catch(error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
});

app.post("/api/v1/users", async (request, reply) => {
  const parsed = createUserRequest.safeParse(request.body);
  if (!parsed.success) return reply.code(400).send({ error: "invalid_user",details: parsed.error.flatten() });
  const email = parsed.data.email.trim().toLowerCase();
  const passwordHash = await hashPassword(parsed.data.password);
  try {
    const result = await db.query(
      "INSERT INTO users(email,password_hash,role,email_verified_at) VALUES($1,$2,$3,CASE WHEN $4 THEN NULL ELSE NOW() END) RETURNING id,email,role,is_active,email_verified_at,last_login_at,created_at,updated_at",
      [email,passwordHash,parsed.data.role,config.EMAIL_VERIFICATION_REQUIRED]
    );
    const actor = request.authUser;
    await db.query("INSERT INTO audit_logs(user_id,actor_label,action,target_type,target_id,details) VALUES($1,$2,'user.create','user',$3,$4::jsonb)",
      [(actor?.id === "service-token" || actor?.id === "development") ? null : actor?.id ?? null,actor?.email ?? "development",result.rows[0].id,JSON.stringify({email,role:parsed.data.role})]);
    const verificationEmailSent=config.EMAIL_VERIFICATION_REQUIRED ? await issueEmailVerification(result.rows[0].id,email) : false;
    return reply.code(201).send({data:{...result.rows[0],verificationEmailSent,emailVerificationRequired:config.EMAIL_VERIFICATION_REQUIRED}});
  } catch(error) {
    if ((error as {code?:string}).code === "23505") return reply.code(409).send({error:"user_email_exists"});
    throw error;
  }
});

app.post("/api/v1/users/:userId/verification", async (request,reply) => {
  const params=z.object({userId:z.string().uuid()}).safeParse(request.params);
  if (!params.success) return reply.code(400).send({error:"invalid_user_id"});
  const user=await db.query("SELECT id,email,email_verified_at FROM users WHERE id=$1",[params.data.userId]);
  if (!user.rowCount) return reply.code(404).send({error:"user_not_found"});
  if (user.rows[0].email_verified_at) return reply.code(409).send({error:"email_already_verified"});
  if (!config.EMAIL_VERIFICATION_REQUIRED) return reply.code(409).send({error:"email_verification_not_required"});
  if (!config.RESEND_API_KEY || !config.EMAIL_FROM) return reply.code(503).send({error:"email_provider_not_configured"});
  const recent=await db.query("SELECT 1 FROM email_verification_tokens WHERE user_id=$1 AND created_at>NOW()-INTERVAL '5 minutes' AND used_at IS NULL LIMIT 1",[params.data.userId]);
  if (recent.rowCount) return reply.code(429).send({error:"verification_email_recently_sent"});
  const sent=await issueEmailVerification(user.rows[0].id,user.rows[0].email);
  if (!sent) return reply.code(502).send({error:"verification_email_delivery_failed"});
  return {data:{sent:true}};
});

const updateUserRequest = z.object({
  role: z.enum(["admin","analyst","viewer"]).optional(),
  isActive: z.boolean().optional()
}).strict().refine(value => value.role !== undefined || value.isActive !== undefined);

app.patch("/api/v1/users/:userId", async (request, reply) => {
  const params = z.object({ userId: z.string().uuid() }).safeParse(request.params);
  const parsed = updateUserRequest.safeParse(request.body);
  if (!params.success || !parsed.success) return reply.code(400).send({ error: "invalid_user_update" });

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(73190521)");
    const current = await client.query(
      "SELECT id,email,role,is_active FROM users WHERE id=$1 FOR UPDATE",
      [params.data.userId]
    );
    if (!current.rowCount) {
      await client.query("ROLLBACK");
      return reply.code(404).send({ error: "user_not_found" });
    }
    const nextRole = parsed.data.role ?? current.rows[0].role;
    const nextActive = parsed.data.isActive ?? current.rows[0].is_active;
    if (current.rows[0].role === "admin" && current.rows[0].is_active &&
        (nextRole !== "admin" || !nextActive)) {
      const admins = await client.query("SELECT COUNT(*)::int AS count FROM users WHERE role='admin' AND is_active=TRUE");
      if (admins.rows[0].count <= 1) {
        await client.query("ROLLBACK");
        return reply.code(409).send({ error: "last_active_admin",message: "At least one active administrator must remain." });
      }
    }
    const updated = await client.query(
      `UPDATE users SET role=$2,is_active=$3,updated_at=NOW()
       WHERE id=$1 RETURNING id,email,role,is_active,last_login_at,created_at,updated_at`,
      [params.data.userId,nextRole,nextActive]
    );
    if (!nextActive) await client.query("DELETE FROM user_sessions WHERE user_id=$1",[params.data.userId]);
    const actor = request.authUser;
    await client.query(
      "INSERT INTO audit_logs(user_id,actor_label,action,target_type,target_id,details) VALUES($1,$2,'user.update','user',$3,$4::jsonb)",
      [(actor?.id === "service-token" || actor?.id === "development") ? null : actor?.id ?? null,actor?.email ?? "development",params.data.userId,JSON.stringify({role:nextRole,isActive:nextActive})]
    );
    await client.query("COMMIT");
    return { data: updated.rows[0] };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

app.get("/health", async (_request, reply) => {
  const redisStatus = redis.status;
  let databaseReady = false;
  try {
    await db.query("SELECT 1");
    databaseReady = true;
  } catch { /* reported as degraded below */ }
  const healthy = redisStatus === "ready" && databaseReady;
  return reply.code(healthy ? 200 : 503).send({
    status: healthy ? "ok" : "degraded",
    service: "api",
    dependencies: { redis: redisStatus, postgres: databaseReady ? "ready" : "unavailable" }
  });
});

app.get("/api/v1/chains", async () => ({
  data: SUPPORTED_CHAINS.map(chain => ({
    ...chain,
    status: getChainRpcUrl(chain.id) ? "rpc-configured" : "not-configured",
    rpcProviderCount: getChainRpcUrls(chain.id).length
  }))
}));

const discoveryRequest = z.object({
  chain: z.enum(SUPPORTED_CHAIN_IDS),
  startBlock: z.number().int().safe().nonnegative(),
  endBlock: z.number().int().safe().nonnegative(),
  chunkSize: z.number().int().min(1).max(2000).default(100)
}).strict().refine((value) => value.endBlock >= value.startBlock && value.endBlock - value.startBlock <= 1_000_000, {
  message: "endBlock must be greater than or equal to startBlock", path: ["endBlock"]
});

app.post("/api/v1/discovery/jobs", async (request, reply) => {
  const parsed = discoveryRequest.safeParse(request.body);
  if (!parsed.success) return reply.code(400).send({ error: "Invalid request", details: parsed.error.flatten() });
  const input = parsed.data;
  if (!getChainRpcUrl(input.chain)) return reply.code(503).send({
    error: "RPC_NOT_CONFIGURED", message: `No RPC URL is configured for ${input.chain}.`
  });
  const jobId = randomUUID();
  const chainId = getChainId(input.chain);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO discovery_jobs(id,chain_id,start_block,end_block,next_block,chunk_size,status)
       VALUES ($1,$2,$3,$4,$3,$5,'queued')`,
      [jobId, chainId, input.startBlock, input.endBlock, input.chunkSize]
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK"); throw error;
  } finally { client.release(); }
  try {
    await discoveryQueue.add("discover-range", { jobId }, { jobId: `${jobId}-${input.startBlock}` });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db.query("UPDATE discovery_jobs SET status='failed',last_error=$2,finished_at=NOW() WHERE id=$1",
      [jobId, message.slice(0,4000)]);
    throw error;
  }
  return reply.code(202).send({ data: { jobId, chain: input.chain, status: "queued" } });
});

app.get("/api/v1/discovery/jobs", async (request, reply) => {
  const parsed = z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
    chainId: z.coerce.number().int().positive().optional(),
    status: z.enum(["queued","running","paused","completed","failed","cancelled"]).optional()
  }).strict().safeParse(request.query);
  if (!parsed.success) return reply.code(400).send({ error: "Invalid query", details: parsed.error.flatten() });
  const { page,pageSize,chainId,status } = parsed.data;
  const filters = [chainId ?? null,status ?? null];
  const [count,result] = await Promise.all([
    db.query(`SELECT COUNT(*)::int AS total FROM discovery_jobs WHERE ($1::bigint IS NULL OR chain_id=$1) AND ($2::text IS NULL OR status=$2)`,filters),
    db.query(`SELECT id,chain_id,start_block,end_block,next_block,chunk_size,status,trace_status,last_error,
      created_at,started_at,finished_at,updated_at FROM discovery_jobs
      WHERE ($1::bigint IS NULL OR chain_id=$1) AND ($2::text IS NULL OR status=$2)
      ORDER BY created_at DESC LIMIT $3 OFFSET $4`,[...filters,pageSize,(page-1)*pageSize])
  ]);
  return { data: result.rows, pagination: { page,pageSize,total:count.rows[0].total } };
});

app.post("/api/v1/discovery/jobs/:jobId/pause", async (request, reply) => {
  const params = z.object({ jobId: z.string().uuid() }).safeParse(request.params);
  if (!params.success) return reply.code(400).send({ error: "Invalid job ID" });
  const result = await db.query(
    `UPDATE discovery_jobs SET status='paused',updated_at=NOW()
     WHERE id=$1 AND status IN ('queued','running') RETURNING id,status,next_block,end_block`,
    [params.data.jobId]
  );
  if (!result.rowCount) {
    const current = await db.query("SELECT status FROM discovery_jobs WHERE id=$1",[params.data.jobId]);
    if (!current.rowCount) return reply.code(404).send({ error: "Discovery job not found" });
    return reply.code(409).send({ error: "discovery_job_not_pauseable", status: current.rows[0].status });
  }
  return { data: result.rows[0] };
});

app.post("/api/v1/discovery/jobs/:jobId/resume", async (request, reply) => {
  const params = z.object({ jobId: z.string().uuid() }).safeParse(request.params);
  if (!params.success) return reply.code(400).send({ error: "Invalid job ID" });
  const result = await db.query(
    `UPDATE discovery_jobs SET status=CASE WHEN next_block>end_block THEN 'completed' ELSE 'queued' END,
       updated_at=NOW(),last_error=NULL WHERE id=$1 AND status='paused'
     RETURNING id,status,next_block,end_block`,
    [params.data.jobId]
  );
  if (!result.rowCount) {
    const current = await db.query("SELECT status FROM discovery_jobs WHERE id=$1",[params.data.jobId]);
    if (!current.rowCount) return reply.code(404).send({ error: "Discovery job not found" });
    return reply.code(409).send({ error: "discovery_job_not_resumable", status: current.rows[0].status });
  }
  if (result.rows[0].status === "queued") {
    await discoveryQueue.add("discover-range",{jobId:params.data.jobId},{jobId:`${params.data.jobId}-resume-${randomUUID()}`});
  }
  return { data: result.rows[0] };
});

app.post("/api/v1/discovery/jobs/:jobId/cancel", async (request, reply) => {
  const params = z.object({ jobId: z.string().uuid() }).safeParse(request.params);
  if (!params.success) return reply.code(400).send({ error: "Invalid job ID" });
  const result = await db.query(
    `UPDATE discovery_jobs SET status='cancelled',finished_at=NOW(),updated_at=NOW()
     WHERE id=$1 AND status IN ('queued','running','paused') RETURNING id,status,next_block,end_block`,
    [params.data.jobId]
  );
  if (!result.rowCount) {
    const current = await db.query("SELECT status FROM discovery_jobs WHERE id=$1",[params.data.jobId]);
    if (!current.rowCount) return reply.code(404).send({ error: "Discovery job not found" });
    return reply.code(409).send({ error: "discovery_job_not_cancellable", status: current.rows[0].status });
  }
  return { data: result.rows[0] };
});

app.get("/api/v1/discovery/jobs/:jobId", async (request, reply) => {
  const params = z.object({ jobId: z.string().uuid() }).safeParse(request.params);
  if (!params.success) return reply.code(400).send({ error: "Invalid job ID" });
  const result = await db.query(
    `SELECT id,chain_id,start_block,end_block,next_block,chunk_size,status,trace_status,last_error,
            created_at,started_at,finished_at,updated_at FROM discovery_jobs WHERE id=$1`,
    [params.data.jobId]
  );
  if (!result.rowCount) return reply.code(404).send({ error: "Discovery job not found" });
  return { data: result.rows[0] };
});

const contractListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  chainId: z.coerce.number().int().positive().optional(),
  search: z.string().trim().min(1).max(42).optional(),
  verified: z.enum(["true", "false"]).transform((value) => value === "true").optional()
}).strict();

app.get("/api/v1/contracts", async (request, reply) => {
  const parsed = contractListQuery.safeParse(request.query);
  if (!parsed.success) return reply.code(400).send({ error: "Invalid query", details: parsed.error.flatten() });
  const { page, pageSize, chainId, search, verified } = parsed.data;
  const parameters = [chainId ?? null, search ?? null, verified ?? null];
  const count = await db.query(
    `SELECT COUNT(*)::int AS total FROM contracts c
     WHERE ($1::bigint IS NULL OR c.chain_id=$1)
       AND ($2::text IS NULL OR c.address ILIKE '%' || $2 || '%')
       AND ($3::boolean IS NULL OR c.is_verified=$3)`,
    parameters
  );
  const result = await db.query(
    `SELECT c.id,c.chain_id,TRIM(c.address) AS address,c.first_seen_at,c.is_verified,c.source_status,c.source_checked_at,c.source_error,
       COUNT(DISTINCT cd.id)::int AS deployment_count,
       MAX(cd.block_number) AS latest_deployment_block,
       COUNT(DISTINCT st.id)::int AS scan_count,
       COUNT(DISTINCT v.id)::int AS finding_count,
       MAX(proxy.proxy_type) AS proxy_type,
       COALESCE(MAX(proxy.target_count),0)::int AS proxy_target_count
     FROM contracts c
     LEFT JOIN contract_deployments cd ON cd.contract_id=c.id
     LEFT JOIN scan_tasks st ON st.contract_id=c.id
     LEFT JOIN vulnerabilities v ON v.contract_id=c.id
     LEFT JOIN LATERAL (
       SELECT COUNT(*)::int AS target_count, MIN(proxy_type) AS proxy_type
       FROM contract_proxy_relations r WHERE r.proxy_contract_id=c.id
     ) proxy ON TRUE
     WHERE ($1::bigint IS NULL OR c.chain_id=$1)
       AND ($2::text IS NULL OR c.address ILIKE '%' || $2 || '%')
       AND ($3::boolean IS NULL OR c.is_verified=$3)
     GROUP BY c.id
     ORDER BY c.first_seen_at DESC,c.id DESC
     LIMIT $4 OFFSET $5`,
    [...parameters, pageSize, (page - 1) * pageSize]
  );
  return { data: result.rows, pagination: { page, pageSize, total: count.rows[0].total } };
});

app.get("/api/v1/contracts/:chainId/:address", async (request, reply) => {
  const parsed = z.object({
    chainId: z.coerce.number().int().positive(),
    address: z.string().regex(/^0x[a-fA-F0-9]{40}$/)
  }).safeParse(request.params);
  if (!parsed.success) return reply.code(400).send({ error: "Invalid contract identifier" });
  const { chainId, address } = parsed.data;
  const contract = await db.query(
    `SELECT id,chain_id,TRIM(address) AS address,first_seen_at,is_verified,source_status,source_checked_at,source_error
     FROM contracts WHERE chain_id=$1 AND address=$2`,
    [chainId, address.toLowerCase()]
  );
  if (!contract.rowCount) return reply.code(404).send({ error: "Contract not found" });
  const contractId = contract.rows[0].id;
  const [deployments, scans, findings, proxyRelations, proxyFacets, proxyHistory] = await Promise.all([
    db.query(
      `SELECT transaction_hash,block_number,transaction_index,creator_address,creation_method,
              runtime_code_hash,discovered_by,created_at
       FROM contract_deployments WHERE contract_id=$1 ORDER BY block_number DESC,transaction_index DESC`,
      [contractId]
    ),
    db.query(
      `SELECT id,status,reason,created_at,started_at,finished_at,error
       FROM scan_tasks WHERE contract_id=$1 ORDER BY created_at DESC LIMIT 100`,
      [contractId]
    ),
    db.query(
      `SELECT id,fingerprint,category,title,description,severity,confidence,risk_score,risk_level,status,reviewed_at,review_note,source_path,
              source_line,first_detected_at,last_detected_at
       FROM vulnerabilities WHERE contract_id=$1
       ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1
         WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END,id`,
      [contractId]
    ),
    db.query(
      `SELECT proxy_type,TRIM(proxy_address) AS proxy_address,
              TRIM(implementation_address) AS implementation_address,
              TRIM(beacon_address) AS beacon_address,detected_at,
              CASE WHEN proxy_contract_id=$1 THEN 'proxy' ELSE 'implementation' END AS relation_role
       FROM contract_proxy_relations
       WHERE proxy_contract_id=$1 OR implementation_contract_id=$1
       ORDER BY detected_at DESC`,
      [contractId]
    ),
    db.query(
      `SELECT TRIM(facet_address) AS facet_address,function_selectors,detected_at
       FROM contract_proxy_facets WHERE proxy_contract_id=$1 ORDER BY facet_address`,
      [contractId]
    ),
    db.query(
      `SELECT id,proxy_type,TRIM(proxy_address) AS proxy_address,
              TRIM(implementation_address) AS implementation_address,
              TRIM(beacon_address) AS beacon_address,facets,is_complete,observed_at
       FROM contract_proxy_history WHERE proxy_contract_id=$1
       ORDER BY id DESC LIMIT 100`,
      [contractId]
    )
  ]);
  return { data: { contract: contract.rows[0], deployments: deployments.rows, scans: scans.rows, findings: findings.rows, proxyRelations: proxyRelations.rows, proxyFacets: proxyFacets.rows, proxyHistory: proxyHistory.rows } };
});

const findingListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  chainId: z.coerce.number().int().positive().optional(),
  severity: z.enum(["critical","high","medium","low","informational"]).optional(),
  riskLevel: z.enum(["critical","high","medium","low","informational"]).optional(),
  status: z.string().min(1).max(32).optional(),
  category: z.string().min(1).max(64).optional()
}).strict();

app.get("/api/v1/findings", async (request, reply) => {
  const parsed = findingListQuery.safeParse(request.query);
  if (!parsed.success) return reply.code(400).send({ error: "Invalid query", details: parsed.error.flatten() });
  const { page,pageSize,chainId,severity,riskLevel,status,category } = parsed.data;
  const filters = [chainId ?? null,severity ?? null,riskLevel ?? null,status ?? null,category ?? null];
  const [count,result] = await Promise.all([
    db.query(`SELECT COUNT(*)::int AS total FROM vulnerabilities v
      JOIN contracts c ON c.id=v.contract_id
      WHERE ($1::bigint IS NULL OR c.chain_id=$1) AND ($2::text IS NULL OR v.severity=$2)
        AND ($3::text IS NULL OR v.risk_level=$3) AND ($4::text IS NULL OR v.status=$4) AND ($5::text IS NULL OR v.category=$5)`,filters),
    db.query(`SELECT v.id,v.fingerprint,c.chain_id,TRIM(c.address) AS address,
      v.category,v.title,v.description,v.severity,v.confidence,v.risk_score,v.risk_level,v.status,v.reviewed_at,v.review_note,v.source_path,v.source_line,
      v.first_detected_at,v.last_detected_at,
      (SELECT COUNT(DISTINCT ve.scan_result_id)::int FROM vulnerability_evidence ve WHERE ve.vulnerability_id=v.id) AS evidence_count
      FROM vulnerabilities v JOIN contracts c ON c.id=v.contract_id
      WHERE ($1::bigint IS NULL OR c.chain_id=$1) AND ($2::text IS NULL OR v.severity=$2)
        AND ($3::text IS NULL OR v.risk_level=$3) AND ($4::text IS NULL OR v.status=$4) AND ($5::text IS NULL OR v.category=$5)
      ORDER BY v.risk_score DESC, CASE v.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1
        WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END,v.last_detected_at DESC
      LIMIT $6 OFFSET $7`,[...filters,pageSize,(page-1)*pageSize])
  ]);
  return { data: result.rows, pagination: { page,pageSize,total:count.rows[0].total } };
});


const findingTriageRequest = z.object({
  status: z.enum(["needs_review","confirmed","false_positive","accepted_risk","resolved"]),
  note: z.string().trim().max(2000).optional()
}).strict().superRefine((value, context) => {
  if (["false_positive","accepted_risk"].includes(value.status) && (!value.note || value.note.length < 5)) {
    context.addIssue({ code: "custom", path: ["note"], message: "A review note of at least 5 characters is required for this status." });
  }
});

app.patch("/api/v1/findings/:id/triage", async (request, reply) => {
  const params = z.object({ id: z.coerce.number().int().positive() }).safeParse(request.params);
  const parsed = findingTriageRequest.safeParse(request.body);
  if (!params.success) return reply.code(400).send({ error: "Invalid finding ID" });
  if (!parsed.success) return reply.code(400).send({ error: "Invalid triage request", details: parsed.error.flatten() });
  const actor = request.authUser;
  const reviewerId = actor?.id && actor.id !== "service-token" ? actor.id : null;
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const current = await client.query("SELECT status FROM vulnerabilities WHERE id=$1 FOR UPDATE", [params.data.id]);
    if (!current.rowCount) {
      await client.query("ROLLBACK");
      return reply.code(404).send({ error: "finding_not_found" });
    }
    const oldStatus = String(current.rows[0].status);
    const updated = await client.query(
      "UPDATE vulnerabilities SET status=$2,review_note=$3,reviewed_by=$4,reviewed_at=CASE WHEN $2='needs_review' THEN NULL ELSE NOW() END WHERE id=$1 RETURNING id,status,risk_score,risk_level,reviewed_at,review_note",
      [params.data.id, parsed.data.status, parsed.data.note ?? null, reviewerId]
    );
    await client.query(
      "INSERT INTO vulnerability_triage_history(vulnerability_id,changed_by,old_status,new_status,note) VALUES($1,$2,$3,$4,$5)",
      [params.data.id, reviewerId, oldStatus, parsed.data.status, parsed.data.note ?? null]
    );
    await client.query(
      "INSERT INTO audit_logs(user_id,actor_label,action,target_type,target_id,details) VALUES($1,$2,'finding.triage','vulnerability',$3,$4::jsonb)",
      [reviewerId, actor?.email ?? "anonymous", String(params.data.id),
        JSON.stringify({ oldStatus, newStatus: parsed.data.status, note: parsed.data.note ?? null })]
    );
    await client.query("COMMIT");
    return { data: updated.rows[0] };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

app.get("/api/v1/findings/:id/triage-history", async (request, reply) => {
  const params = z.object({ id: z.coerce.number().int().positive() }).safeParse(request.params);
  if (!params.success) return reply.code(400).send({ error: "Invalid finding ID" });
  const result = await db.query(
    "SELECT h.id,h.old_status,h.new_status,h.note,h.created_at,COALESCE(u.email,'service') AS actor FROM vulnerability_triage_history h LEFT JOIN users u ON u.id=h.changed_by WHERE h.vulnerability_id=$1 ORDER BY h.created_at DESC LIMIT 100",
    [params.data.id]
  );
  return { data: result.rows };
});

app.get("/api/v1/stats", async () => {
  const [totals, severities, riskLevels, chains, taskStatuses] = await Promise.all([
    db.query(`SELECT
      (SELECT COUNT(*)::int FROM contracts) AS contracts,
      (SELECT COUNT(*)::int FROM contract_deployments) AS deployments,
      (SELECT COUNT(*)::int FROM scan_tasks) AS scans,
      (SELECT COUNT(*)::int FROM vulnerabilities) AS findings`),
    db.query("SELECT severity,COUNT(*)::int AS count FROM vulnerabilities GROUP BY severity ORDER BY severity"),
    db.query("SELECT risk_level,COUNT(*)::int AS count FROM vulnerabilities GROUP BY risk_level ORDER BY risk_level"),
    db.query(`SELECT c.chain_id,COUNT(DISTINCT ct.id)::int AS contracts,
      COUNT(DISTINCT cd.id)::int AS deployments
      FROM chains c LEFT JOIN contracts ct ON ct.chain_id=c.chain_id
      LEFT JOIN contract_deployments cd ON cd.contract_id=ct.id
      GROUP BY c.chain_id ORDER BY c.chain_id`),
    db.query("SELECT status,COUNT(*)::int AS count FROM scan_tasks GROUP BY status ORDER BY status")
  ]);
  return { data: { totals: totals.rows[0], severities: severities.rows, riskLevels: riskLevels.rows, chains: chains.rows, scanStatuses: taskStatuses.rows } };
});

app.get("/api/v1/exports/contracts.xlsx", async (request, reply) => {
  const parsed = z.object({ chainId: z.coerce.number().int().positive().optional() }).strict().safeParse(request.query);
  if (!parsed.success) return reply.code(400).send({ error: "Invalid export query" });
  const chainId = parsed.data.chainId ?? null;
  const workbook = await buildContractsWorkbook(chainId);
  return reply.header("content-type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    .header("content-disposition", 'attachment; filename="chainsentinel-export.xlsx"')
    .header("cache-control", "no-store").send(workbook);
});

const asyncExportRequest = z.object({ chainId: z.number().int().positive().optional() }).strict();

app.post("/api/v1/exports/jobs", async (request, reply) => {
  const parsed = asyncExportRequest.safeParse(request.body ?? {});
  if (!parsed.success) return reply.code(400).send({ error: "invalid_export_request" });
  const exportId = randomUUID();
  const user = request.authUser;
  const requestedBy = user && user.id !== "service-token" ? user.id : null;
  const chainId = parsed.data.chainId ?? null;
  await db.query(
    `INSERT INTO export_jobs(id,requested_by,chain_id,status,expires_at)
     VALUES($1,$2,$3,'queued',NOW()+($4 * INTERVAL '1 hour'))`,
    [exportId,requestedBy,chainId,config.EXPORT_TTL_HOURS]
  );
  try {
    await exportQueue.add("build-contracts-export",{exportId},{jobId:exportId});
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db.query("UPDATE export_jobs SET status='failed',error=$2,updated_at=NOW() WHERE id=$1",[exportId,message.slice(0,4000)]);
    throw error;
  }
  return reply.code(202).send({ data: { exportId,status:"queued",expiresInHours:config.EXPORT_TTL_HOURS } });
});

app.get("/api/v1/exports/jobs/:exportId", async (request, reply) => {
  const params = z.object({ exportId:z.string().uuid() }).safeParse(request.params);
  if (!params.success) return reply.code(400).send({ error:"invalid_export_id" });
  const result = await db.query(
    "SELECT id,requested_by,chain_id,status,file_size,error,created_at,updated_at,expires_at FROM export_jobs WHERE id=$1",
    [params.data.exportId]
  );
  if (!result.rowCount) return reply.code(404).send({ error:"export_not_found" });
  const job = result.rows[0];
  if (request.authUser?.role !== "admin" && job.requested_by !== request.authUser?.id) {
    return reply.code(404).send({ error:"export_not_found" });
  }
  return { data: { ...job,downloadUrl:job.status === "completed" && new Date(job.expires_at).getTime() > Date.now()
    ? `/api/v1/exports/jobs/${job.id}/download` : null } };
});

app.get("/api/v1/exports/jobs/:exportId/download", async (request, reply) => {
  const params = z.object({ exportId:z.string().uuid() }).safeParse(request.params);
  if (!params.success) return reply.code(400).send({ error:"invalid_export_id" });
  const result = await db.query(
    "SELECT requested_by,status,expires_at,file_size FROM export_jobs WHERE id=$1",
    [params.data.exportId]
  );
  if (!result.rowCount) return reply.code(404).send({ error:"export_not_found" });
  const job = result.rows[0];
  if (request.authUser?.role !== "admin" && job.requested_by !== request.authUser?.id) {
    return reply.code(404).send({ error:"export_not_found" });
  }
  if (job.status !== "completed" || new Date(job.expires_at).getTime() <= Date.now()) {
    return reply.code(410).send({ error:"export_not_available" });
  }
  const filePath = join(config.EXPORTS_DIR, `${params.data.exportId}.xlsx`);
  return reply.header("content-type","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    .header("content-disposition",`attachment; filename="chainsentinel-export-${params.data.exportId}.xlsx"`)
    .header("cache-control","private, no-store")
    .send(createReadStream(filePath));
});

const sourceFile = z.object({
  path: z.string().min(1).max(240),
  content: z.string().max(512_000)
}).strict();

const scanRequest = z.object({
  chain: z.enum(SUPPORTED_CHAIN_IDS),
  address: z.string().regex(/^0x[a-fA-F0-9]{40}$/, "Invalid EVM address"),
  reason: z.enum(["manual", "deployment", "rescan"]).default("manual"),
  compilerVersion: z.string().max(80).optional(),
  contractName: z.string().max(180).optional(),
  analysisProfile: z.enum(["standard", "deep"]).default("standard"),
  files: z.array(sourceFile).min(1).max(100)
}).strict().superRefine((value, context) => {
  if (value.compilerVersion && !isSupportedSolidityVersion(value.compilerVersion)) {
    context.addIssue({ code: "custom", message: "Unsupported Solidity compiler version", path: ["compilerVersion"] });
  }
  const totalBytes = value.files.reduce((sum, file) => sum + Buffer.byteLength(file.content, "utf8"), 0);
  if (totalBytes > 2 * 1024 * 1024) {
    context.addIssue({ code: "custom", message: "Source bundle exceeds 2 MiB", path: ["files"] });
  }
  const paths = new Set<string>();
  for (const file of value.files) {
    const normalized = file.path.replaceAll("\\", "/");
    if (normalized.startsWith("/") || normalized.split("/").some((part) => part === ".." || part === ".")) {
      context.addIssue({ code: "custom", message: "Source file path must be relative and cannot traverse directories", path: ["files"] });
    }
    if (paths.has(normalized)) {
      context.addIssue({ code: "custom", message: "Duplicate source file path", path: ["files"] });
    }
    paths.add(normalized);
  }
});

app.post("/api/v1/contracts/:chainId/:address/source-scan", async (request, reply) => {
  const params = z.object({
    chainId: z.coerce.number().int().refine(value => SUPPORTED_CHAINS.some(chain => chain.chainId === value)),
    address: z.string().regex(/^0x[a-fA-F0-9]{40}$/)
  }).safeParse(request.params);
  if (!params.success) return reply.code(400).send({ error: "Invalid contract identifier" });

  const { chainId, address } = params.data;
  const source = await fetchVerifiedSource(chainId, address, {
    etherscanApiKey: config.ETHERSCAN_API_KEY,
    sourcifyBaseUrl: config.SOURCIFY_API_BASE_URL,
    etherscanBaseUrl: config.ETHERSCAN_API_BASE_URL
  });
  if (!source) return reply.code(404).send({
    error: "VERIFIED_SOURCE_NOT_FOUND",
    message: "Sourcify and Etherscan did not return a verified Solidity source bundle."
  });

  const sourceBundle = {
    compilerVersion: source.compilerVersion,
    provider: source.provider,
    contractName: source.contractName,
    files: source.files
  };
  const sourceHash = createHash("sha256").update(JSON.stringify(sourceBundle)).digest("hex");
  const taskId = randomUUID();
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const contract = await client.query(
      `INSERT INTO contracts(chain_id,address,is_verified,source_status,source_checked_at) VALUES($1,$2,TRUE,'verified',NOW())
       ON CONFLICT(chain_id,address) DO UPDATE SET is_verified=TRUE,source_status='verified',source_checked_at=NOW(),source_error=NULL RETURNING id`,
      [chainId, address.toLowerCase()]
    );
    const version = await client.query(
      `INSERT INTO contract_versions(contract_id,source_hash,compiler_version,source_bundle,source_provider)
       VALUES($1,$2,$3,$4,$5)
       ON CONFLICT(contract_id,source_hash) WHERE source_hash IS NOT NULL
       DO UPDATE SET source_bundle=EXCLUDED.source_bundle,source_provider=EXCLUDED.source_provider
       RETURNING id`,
      [contract.rows[0].id, sourceHash, source.compilerVersion, JSON.stringify(sourceBundle), source.provider]
    );
    await client.query(
      "UPDATE source_fetch_jobs SET status='completed',finished_at=NOW(),updated_at=NOW() WHERE contract_id=$1 AND status='queued'",
      [contract.rows[0].id]
    );
    await client.query(
      `INSERT INTO scan_tasks(id,contract_id,contract_version_id,status,reason)
       VALUES($1,$2,$3,'queued','deployment')`,
      [taskId, contract.rows[0].id, version.rows[0].id]
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  try {
    await scanQueue.add("scan-contract", { taskId }, { jobId: taskId });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db.query("UPDATE scan_tasks SET status='failed',finished_at=NOW(),error=$2 WHERE id=$1",
      [taskId, `Queue submission failed: ${message}`]);
    throw error;
  }
  return reply.code(202).send({
    data: { taskId, chainId, address: address.toLowerCase(), provider: source.provider,
      compilerVersion: source.compilerVersion, fileCount: source.files.length, state: "queued" }
  });
});

const customRuleMatch = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("member_access"),
    base: z.string().regex(/^[A-Za-z_$][A-Za-z0-9_$]{0,79}$/),
    member: z.string().regex(/^[A-Za-z_$][A-Za-z0-9_$]{0,79}$/)
  }).strict(),
  z.object({
    type: z.literal("function_call"),
    name: z.string().regex(/^[A-Za-z_$][A-Za-z0-9_$]{0,79}$/)
  }).strict()
]);
const customRuleSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,119}$/),
  name: z.string().min(1).max(180),
  description: z.string().min(1).max(8000),
  category: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
  severity: z.enum(["critical", "high", "medium", "low", "informational"]),
  confidence: z.enum(["high", "medium", "low"]),
  enabled: z.boolean().optional(),
  match: customRuleMatch
}).strict();

const customRuleTestRequest = z.object({
  chain: z.enum(SUPPORTED_CHAIN_IDS),
  address: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  compilerVersion: z.string().max(80).optional(),
  contractName: z.string().max(180).optional(),
  files: z.array(sourceFile).min(1).max(100)
}).strict().superRefine((value, context) => {
  if (value.compilerVersion && !isSupportedSolidityVersion(value.compilerVersion)) {
    context.addIssue({ code: "custom", message: "Unsupported Solidity compiler version", path: ["compilerVersion"] });
  }
  const totalBytes = value.files.reduce((sum, file) => sum + Buffer.byteLength(file.content, "utf8"), 0);
  if (totalBytes > 2 * 1024 * 1024) {
    context.addIssue({ code: "custom", message: "Source bundle exceeds 2 MiB", path: ["files"] });
  }
});

app.get("/api/v1/custom-rules", async (_request, reply) => {
  const result = await db.query(
    `SELECT rule_key,name,description,category,severity,confidence,definition,
            enabled,version,created_at,updated_at
     FROM custom_rules ORDER BY rule_key`
  );
  return reply.send({ data: result.rows });
});

app.post("/api/v1/custom-rules", async (request, reply) => {
  const parsed = customRuleSchema.safeParse(request.body);
  if (!parsed.success) return reply.code(400).send({ error: "invalid_custom_rule", details: parsed.error.flatten() });
  const { enabled = true, ...definition } = parsed.data;
  try {
    const result = await db.query(
      `INSERT INTO custom_rules(rule_key,name,description,category,severity,confidence,definition,enabled)
       VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8)
       RETURNING rule_key,name,description,category,severity,confidence,definition,enabled,version,created_at,updated_at`,
      [definition.id,definition.name,definition.description,definition.category,definition.severity,
        definition.confidence,JSON.stringify(definition),enabled]
    );
    return reply.code(201).send({ data: result.rows[0] });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      return reply.code(409).send({ error: "custom_rule_exists", message: "A rule with this ID already exists." });
    }
    throw error;
  }
});

app.put("/api/v1/custom-rules/:ruleKey", async (request, reply) => {
  const params = request.params as { ruleKey: string };
  const parsed = customRuleSchema.safeParse(request.body);
  if (!parsed.success) return reply.code(400).send({ error: "invalid_custom_rule", details: parsed.error.flatten() });
  if (parsed.data.id !== params.ruleKey) {
    return reply.code(400).send({ error: "rule_key_mismatch", message: "The rule ID must match the URL." });
  }
  const { enabled = true, ...definition } = parsed.data;
  const result = await db.query(
    `UPDATE custom_rules SET name=$2,description=$3,category=$4,severity=$5,confidence=$6,
       definition=$7::jsonb,enabled=$8,version=version+1,updated_at=NOW()
     WHERE rule_key=$1
     RETURNING rule_key,name,description,category,severity,confidence,definition,enabled,version,created_at,updated_at`,
    [params.ruleKey,definition.name,definition.description,definition.category,definition.severity,
      definition.confidence,JSON.stringify(definition),enabled]
  );
  if (!result.rowCount) return reply.code(404).send({ error: "custom_rule_not_found" });
  return reply.send({ data: result.rows[0] });
});

app.delete("/api/v1/custom-rules/:ruleKey", async (request, reply) => {
  const params = request.params as { ruleKey: string };
  const result = await db.query(
    `UPDATE custom_rules SET enabled=FALSE,version=version+1,updated_at=NOW()
     WHERE rule_key=$1 RETURNING rule_key,enabled,version`,
    [params.ruleKey]
  );
  if (!result.rowCount) return reply.code(404).send({ error: "custom_rule_not_found" });
  return reply.send({ data: result.rows[0] });
});

app.post("/api/v1/custom-rules/:ruleKey/test", async (request, reply) => {
  const params = request.params as { ruleKey: string };
  const parsed = customRuleTestRequest.safeParse(request.body);
  if (!parsed.success) return reply.code(400).send({ error: "invalid_custom_rule_test", details: parsed.error.flatten() });
  const rule = await db.query("SELECT definition FROM custom_rules WHERE rule_key=$1", [params.ruleKey]);
  if (!rule.rowCount) return reply.code(404).send({ error: "custom_rule_not_found" });
  const input = parsed.data;
  const sourceHash = createHash("sha256").update(JSON.stringify(input.files)).digest("hex");
  let scanResult: any;
  try {
    const response = await fetch(`${config.SCANNER_URL}/api/v1/scan`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chain: input.chain, address: input.address.toLowerCase(),
        compiler_version: input.compilerVersion ?? null,
        contract_name: input.contractName ?? null,
        analysis_profile: "standard", custom_rules: [rule.rows[0].definition],
        files: input.files
      }),
      signal: AbortSignal.timeout(150_000)
    });
    scanResult = await response.json();
    if (!response.ok) return reply.code(502).send({ error: "custom_rule_test_failed", details: scanResult });
  } catch (error) {
    return reply.code(502).send({
      error: "custom_rule_test_unavailable",
      message: error instanceof Error ? error.message : String(error)
    });
  }
  const customEngine = (scanResult.engines ?? []).find((item: any) => item.engine === "custom-rules");
  if (!customEngine) return reply.code(502).send({ error: "custom_rule_result_missing", details: scanResult });
  const status = customEngine.status === "completed" ? "completed" : customEngine.status === "skipped" ? "blocked" : "failed";
  const matchedCount = Array.isArray(customEngine.findings) ? customEngine.findings.length : 0;
  const saved = await db.query(
    `INSERT INTO custom_rule_test_runs(rule_key,source_hash,status,matched_count,result)
     VALUES($1,$2,$3,$4,$5::jsonb) RETURNING id,created_at`,
    [params.ruleKey,sourceHash,status,matchedCount,JSON.stringify(customEngine)]
  );
  return reply.send({
    data: {
      testRunId: saved.rows[0].id, status, matchedCount,
      findings: customEngine.findings ?? [], createdAt: saved.rows[0].created_at
    }
  });
});

app.get("/api/v1/custom-rules/:ruleKey/tests", async (request, reply) => {
  const params = request.params as { ruleKey: string };
  const result = await db.query(
    `SELECT id,source_hash,status,matched_count,result,created_at
     FROM custom_rule_test_runs WHERE rule_key=$1
     ORDER BY created_at DESC LIMIT 50`,
    [params.ruleKey]
  );
  return reply.send({ data: result.rows });
});

const fuzzTaskRequest = z.object({
  chain:z.enum(SUPPORTED_CHAIN_IDS),
  address:z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  contractName:z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,79}$/).max(80),
  compilerVersion:z.string().max(80).default("0.8.30"),
  files:z.array(sourceFile).min(1).max(100),
  testLimit:z.number().int().min(100).max(100000).default(10000),
  seqLen:z.number().int().min(1).max(100).default(50),
  timeoutSeconds:z.number().int().min(10).max(180).default(60)
}).strict().superRefine((value,context) => {
  const totalBytes=value.files.reduce((sum,file)=>sum+Buffer.byteLength(file.content,"utf8"),0);
  if (totalBytes>2*1024*1024) context.addIssue({code:"custom",message:"Source bundle exceeds 2 MiB",path:["files"]});
  const paths=new Set<string>();
  for (const file of value.files) {
    const normalized=file.path.replace(/\\/g,"/");
    if (normalized.startsWith("/") || normalized.split("/").some(part=>part==="" || part==="." || part==="..") ||
        ["foundry.toml","echidna.yaml"].includes(normalized.toLowerCase())) {
      context.addIssue({code:"custom",message:"Source bundle contains an unsafe path",path:["files"]});
    }
    if (paths.has(normalized)) context.addIssue({code:"custom",message:"Duplicate source path",path:["files"]});
    paths.add(normalized);
  }
  if (!value.files.some(file=>file.path.toLowerCase().endsWith(".sol"))) {
    context.addIssue({code:"custom",message:"At least one Solidity file is required",path:["files"]});
  }
  if (!value.files.some(file=>file.path.toLowerCase().startsWith("test/") && file.path.toLowerCase().endsWith(".sol"))) {
    context.addIssue({code:"custom",message:"A Foundry test file under test/ is required",path:["files"]});
  }
  const echidnaTargetDeclared=value.files.some(file=>
    file.path.replace(/\\/g,"/").toLowerCase().startsWith("src/") &&
    new RegExp("\\b(?:abstract\\s+)?contract\\s+"+value.contractName+"\\b").test(file.content)
  );
  if (!echidnaTargetDeclared) {
    context.addIssue({code:"custom",message:"The Echidna target contract must be declared in a Solidity file under src/",path:["contractName"]});
  }
  if (!value.files.some(file=>file.path.replace(/\\/g,"/").toLowerCase().startsWith("src/") && /function\s+echidna_[A-Za-z0-9_]*\s*\(/.test(file.content))) {
    context.addIssue({code:"custom",message:"An Echidna echidna_ property function is required",path:["files"]});
  }
  if (!isSupportedSolidityVersion(value.compilerVersion)) {
    context.addIssue({code:"custom",message:"Unsupported Solidity compiler version",path:["compilerVersion"]});
  }
});

app.post("/api/v1/fuzz-tasks",async (request,reply)=>{
  const parsed=fuzzTaskRequest.safeParse(request.body);
  if (!parsed.success) return reply.code(400).send({error:"invalid_fuzz_task",details:parsed.error.flatten()});
  const actor=request.authUser;
  const requestedBy=actor && actor.id!=="service-token" && actor.id!=="development" ? actor.id : null;
  const active=await db.query(
    "SELECT COUNT(*)::int AS count FROM fuzz_tasks WHERE status IN ('queued','running') AND (($1::uuid IS NULL AND requested_by IS NULL) OR requested_by=$1)",
    [requestedBy]
  );
  const daily=await db.query(
    "SELECT COUNT(*)::int AS count FROM fuzz_tasks WHERE created_at>NOW()-INTERVAL '24 hours' AND (($1::uuid IS NULL AND requested_by IS NULL) OR requested_by=$1)",
    [requestedBy]
  );
  const dailyLimit=actor?.id==="service-token" || actor?.id==="development" ? 20 : 10;
  if (daily.rows[0].count>=dailyLimit) return reply.code(429).send({error:"fuzz_daily_limit_reached",message:"Daily fuzz task quota reached."});
  if (active.rows[0].count>=3) return reply.code(429).send({error:"fuzz_task_limit_reached",message:"At most three fuzz tasks may be active per account."});
  const taskId=randomUUID();
  const payload={
    chain:parsed.data.chain,address:parsed.data.address.toLowerCase(),
    contract_name:parsed.data.contractName,compiler_version:parsed.data.compilerVersion,
    files:parsed.data.files,test_limit:parsed.data.testLimit,seq_len:parsed.data.seqLen,
    timeout_seconds:parsed.data.timeoutSeconds
  };
  await db.query(
    "INSERT INTO fuzz_tasks(id,requested_by,chain,address,contract_name,request,status) VALUES($1,$2,$3,$4,$5,$6::jsonb,'queued')",
    [taskId,requestedBy,payload.chain,payload.address,payload.contract_name,JSON.stringify(payload)]
  );
  try {
    await fuzzQueue.add("run-foundry-echidna",{taskId},{jobId:taskId});
  } catch(error) {
    const message=error instanceof Error ? error.message : String(error);
    await db.query("UPDATE fuzz_tasks SET status='failed',error=$2,finished_at=NOW() WHERE id=$1",[taskId,message.slice(0,4000)]);
    throw error;
  }
  return reply.code(202).send({data:{taskId,status:"queued"}});
});

app.get("/api/v1/fuzz-tasks",async (request,reply)=>{
  const query=z.object({page:z.coerce.number().int().min(1).default(1),pageSize:z.coerce.number().int().min(1).max(100).default(20)}).safeParse(request.query);
  if (!query.success) return reply.code(400).send({error:"invalid_pagination"});
  const actor=request.authUser;
  const admin=actor?.role==="admin";
  const owner=actor && actor.id!=="service-token" && actor.id!=="development" ? actor.id : null;
  const [count,rows]=await Promise.all([
    db.query("SELECT COUNT(*)::int AS total FROM fuzz_tasks WHERE expires_at>NOW() AND ($1::boolean=TRUE OR requested_by=$2)",[admin,owner]),
    db.query("SELECT id,chain,address,contract_name,status,error,created_at,started_at,finished_at FROM fuzz_tasks WHERE ($1::boolean=TRUE OR requested_by=$2) ORDER BY created_at DESC LIMIT $3 OFFSET $4",
      [admin,owner,query.data.pageSize,(query.data.page-1)*query.data.pageSize])
  ]);
  return {data:rows.rows,pagination:{page:query.data.page,pageSize:query.data.pageSize,total:count.rows[0].total}};
});

app.get("/api/v1/fuzz-tasks/:taskId",async (request,reply)=>{
  const params=z.object({taskId:z.string().uuid()}).safeParse(request.params);
  if (!params.success) return reply.code(400).send({error:"invalid_fuzz_task_id"});
  const result=await db.query(
    "SELECT id,requested_by,chain,address,contract_name,status,results,error,created_at,started_at,finished_at FROM fuzz_tasks WHERE id=$1 AND expires_at>NOW()",
    [params.data.taskId]
  );
  if (!result.rowCount) return reply.code(404).send({error:"fuzz_task_not_found"});
  const task=result.rows[0];
  if (request.authUser?.role!=="admin" && task.requested_by!==request.authUser?.id) {
    return reply.code(404).send({error:"fuzz_task_not_found"});
  }
  return {data:task};
});

app.post("/api/v1/scans", async (request, reply) => {
  const parsed = scanRequest.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: "Invalid request", details: parsed.error.flatten() });
  }

  const input = parsed.data;
  const address = input.address.toLowerCase();
  const chainId = getChainId(input.chain);
  const sourceBundle = { compilerVersion: input.compilerVersion ?? null, contractName: input.contractName ?? null, files: input.files };
  const sourceHash = createHash("sha256").update(JSON.stringify(sourceBundle)).digest("hex");
  const taskId = randomUUID();

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const contract = await client.query(
      `INSERT INTO contracts(chain_id, address, is_verified)
       VALUES ($1, $2, FALSE)
       ON CONFLICT(chain_id, address) DO UPDATE SET address = EXCLUDED.address
       RETURNING id`,
      [chainId, address]
    );
    const contractId = contract.rows[0].id as number;
    const version = await client.query(
      `INSERT INTO contract_versions(contract_id, source_hash, compiler_version, source_bundle)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (contract_id, source_hash) WHERE source_hash IS NOT NULL
       DO UPDATE SET source_bundle = EXCLUDED.source_bundle
       RETURNING id`,
      [contractId, sourceHash, input.compilerVersion ?? null, JSON.stringify(sourceBundle)]
    );
    await client.query(
      `INSERT INTO scan_tasks(id, contract_id, contract_version_id, status, reason, analysis_profile)
       VALUES ($1, $2, $3, 'queued', $4, $5)`,
      [taskId, contractId, version.rows[0].id, input.reason, input.analysisProfile]
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  try {
    await scanQueue.add("scan-contract", { taskId }, { jobId: taskId });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db.query(
      "UPDATE scan_tasks SET status = 'failed', finished_at = NOW(), error = $2 WHERE id = $1",
      [taskId, `Queue submission failed: ${message}`]
    );
    throw error;
  }

  return reply.code(202).send({ data: { taskId, state: "queued", chain: input.chain, address, analysisProfile: input.analysisProfile } });
});

const scanListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  chainId: z.coerce.number().int().positive().optional(),
  status: z.enum(["queued","running","completed","blocked","failed","cancelled"]).optional()
}).strict();

app.get("/api/v1/scans", async (request, reply) => {
  const parsed = scanListQuery.safeParse(request.query);
  if (!parsed.success) return reply.code(400).send({ error: "Invalid query", details: parsed.error.flatten() });
  const { page,pageSize,chainId,status } = parsed.data;
  const filters = [chainId ?? null,status ?? null];
  const [count,result] = await Promise.all([
    db.query(`SELECT COUNT(*)::int AS total FROM scan_tasks st
      JOIN contracts c ON c.id=st.contract_id
      WHERE ($1::bigint IS NULL OR c.chain_id=$1) AND ($2::text IS NULL OR st.status=$2)`,filters),
    db.query(`SELECT st.id,st.status,st.reason,st.analysis_profile,st.created_at,st.started_at,st.finished_at,st.error,
      c.chain_id,TRIM(c.address) AS address,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('engine',sr.engine,'version',sr.engine_version,'status',sr.status,'findingCount',(SELECT COUNT(*)::int FROM vulnerability_evidence ve WHERE ve.scan_result_id=sr.id)))
        FROM scan_results sr WHERE sr.task_id=st.id),'[]'::jsonb) AS engines
      FROM scan_tasks st JOIN contracts c ON c.id=st.contract_id
      WHERE ($1::bigint IS NULL OR c.chain_id=$1) AND ($2::text IS NULL OR st.status=$2)
      ORDER BY st.created_at DESC LIMIT $3 OFFSET $4`,[...filters,pageSize,(page-1)*pageSize])
  ]);
  return { data: result.rows, pagination: { page,pageSize,total:count.rows[0].total } };
});

app.get("/api/v1/scans/:taskId", async (request, reply) => {
  const params = z.object({ taskId: z.string().uuid() }).safeParse(request.params);
  if (!params.success) return reply.code(400).send({ error: "Invalid task ID" });

  const result = await db.query(
    `SELECT id, status, reason, analysis_profile, created_at, started_at, finished_at, error
     FROM scan_tasks WHERE id = $1`,
    [params.data.taskId]
  );
  if (result.rowCount === 0) return reply.code(404).send({ error: "Scan task not found" });
  return { data: result.rows[0] };
});

app.get("/api/v1/scans/:taskId/findings", async (request, reply) => {
  const params = z.object({ taskId: z.string().uuid() }).safeParse(request.params);
  if (!params.success) return reply.code(400).send({ error: "Invalid task ID" });
  const task = await db.query("SELECT id FROM scan_tasks WHERE id = $1", [params.data.taskId]);
  if (task.rowCount === 0) return reply.code(404).send({ error: "Scan task not found" });

  const result = await db.query(
    `SELECT v.id, v.fingerprint, v.category, v.title, v.description, v.severity,
            v.confidence, v.risk_score, v.risk_level, v.status, v.reviewed_at, v.review_note, v.source_path, v.source_line,
            v.first_detected_at, v.last_detected_at,
            COALESCE(jsonb_agg(DISTINCT jsonb_build_object(
              'engine', sr.engine, 'engineVersion', sr.engine_version,
              'ruleId', ve.rule_id, 'file', ve.file_path, 'line', ve.line_number,
              'endLine', ve.end_line, 'column', ve.column_number,
              'evidence', ve.evidence, 'raw', ve.raw_finding
            )) FILTER (WHERE ve.id IS NOT NULL), '[]'::jsonb) AS evidence
     FROM vulnerabilities v
     JOIN scan_tasks st ON st.contract_id = v.contract_id
     LEFT JOIN vulnerability_evidence ve ON ve.vulnerability_id = v.id
     LEFT JOIN scan_results sr ON sr.id = ve.scan_result_id
     WHERE st.id = $1
       AND (ve.scan_result_id IS NULL OR ve.scan_result_id IN
         (SELECT id FROM scan_results WHERE task_id = $1))
     GROUP BY v.id
     ORDER BY CASE v.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1
       WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END, v.id`,
    [params.data.taskId]
  );
  return { data: result.rows };
});

app.addHook("onClose", async () => {
  await scanQueue.close();
  await discoveryQueue.close();
  await exportQueue.close();
  await fuzzQueue.close();
  await redis.quit();
  await closeDatabase();
});

await migrate();
if (config.BOOTSTRAP_ADMIN_EMAIL && config.BOOTSTRAP_ADMIN_PASSWORD) {
  const existing = await db.query("SELECT COUNT(*)::int AS count FROM users");
  if (existing.rows[0].count === 0) {
    const passwordHash = await hashPassword(config.BOOTSTRAP_ADMIN_PASSWORD);
    await db.query(
      "INSERT INTO users(email,password_hash,role,email_verified_at) VALUES($1,$2,'admin',NOW()) ON CONFLICT(email) DO NOTHING",
      [config.BOOTSTRAP_ADMIN_EMAIL.trim().toLowerCase(),passwordHash]
    );
    app.log.info("Bootstrap administrator created");
  }
}
try {
  await app.listen({ host: config.API_HOST, port: config.API_PORT });
} catch (error) {
  app.log.error(error);
  await closeDatabase();
  process.exit(1);
}
