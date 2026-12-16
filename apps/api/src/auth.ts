import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";

function scrypt(password: string, salt: Buffer, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, length, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (error, derivedKey) => error ? reject(error) : resolve(derivedKey));
  });
}
const SESSION_COOKIE = "cs_session";

export type UserRole = "admin" | "analyst" | "viewer";
export interface AuthenticatedUser {
  id: string;
  email: string;
  role: UserRole;
  sessionId: string | null;
}
declare module "fastify" {
  interface FastifyRequest {
    authUser?: AuthenticatedUser;
  }
}

export function isBearerAuthorized(authorization: string | undefined, expectedToken: string): boolean {
  if (!expectedToken || !authorization?.startsWith("Bearer ")) return false;
  const supplied = Buffer.from(authorization.slice(7));
  const expected = Buffer.from(expectedToken);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function createSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, 64);
  return `scrypt$16384$8$1$${salt.toString("base64url")}$${derived.toString("base64url")}`;
}

export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  const parts = encoded.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt" || parts[1] !== "16384" || parts[2] !== "8" || parts[3] !== "1") return false;
  try {
    const salt = Buffer.from(parts[4], "base64url");
    const expected = Buffer.from(parts[5], "base64url");
    if (salt.length !== 16 || expected.length !== 64) return false;
    const actual = await scrypt(password, salt, expected.length);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function readSessionCookie(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  for (const item of cookieHeader.split(";")) {
    const separator = item.indexOf("=");
    if (separator < 0 || item.slice(0, separator).trim() !== SESSION_COOKIE) continue;
    const value = item.slice(separator + 1).trim();
    return /^[A-Za-z0-9_-]{40,60}$/.test(value) ? value : null;
  }
  return null;
}

export function sessionCookie(token: string, maxAgeSeconds: number, secure: boolean): string {
  return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSeconds}${secure ? "; Secure" : ""}`;
}

export function clearSessionCookie(secure: boolean): string {
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure ? "; Secure" : ""}`;
}

type SessionLookup = (tokenHash: string) => Promise<AuthenticatedUser | null>;

export function registerApiAuthentication(app: FastifyInstance, expectedToken: string, lookupSession: SessionLookup, authenticationRequired = expectedToken.length > 0): void {
  app.addHook("onRequest", async (request, reply) => {
    const pathname = request.url.split("?", 1)[0];
    if (pathname === "/health" || pathname === "/api/v1/auth/login" || pathname === "/api/v1/auth/email/verify") return;

    if (isBearerAuthorized(request.headers.authorization, expectedToken)) {
      request.authUser = { id: "service-token", email: "service-token", role: "admin", sessionId: null };
      return;
    }

    const sessionToken = readSessionCookie(request.headers.cookie);
    if (sessionToken) {
      const user = await lookupSession(hashSessionToken(sessionToken));
      if (!user) return reply.code(401).send({ error: "unauthorized", message: "Session is invalid or expired." });
      request.authUser = user;
    } else if (authenticationRequired) {
      return reply.code(401).send({ error: "unauthorized", message: "Authentication is required." });
    } else {
      return;
    }

    const user = request.authUser;
    if (!user) return;
    const method = request.method.toUpperCase();
    if ((pathname.startsWith("/api/v1/users") || pathname.startsWith("/api/v1/audit-logs")) && user.role !== "admin") {
      return reply.code(403).send({ error: "forbidden", message: "Administrator role is required." });
    }
    const selfService = pathname === "/api/v1/auth/logout" || pathname === "/api/v1/auth/password";
    if (!["GET", "HEAD", "OPTIONS"].includes(method) && user.role === "viewer" && !selfService) {
      return reply.code(403).send({ error: "forbidden", message: "Viewer accounts cannot modify data." });
    }
  });
}
