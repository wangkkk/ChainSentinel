import assert from "node:assert/strict";
import test from "node:test";
import type { Finding } from "@chainsentinel/shared";
import { sendFindingAlerts, type FindingAlertSettings } from "./alerts.js";

const settings: FindingAlertSettings = {
  ALERTS_ENABLED: true,
  ALERT_MIN_SEVERITY: "high",
  ALERT_EMAIL_TO: "security@example.com,ops@example.com",
  ALERT_TELEGRAM_CHAT_ID: "-100123",
  RESEND_API_KEY: "test-resend",
  EMAIL_FROM: "ChainSentinel <alerts@example.com>",
  TELEGRAM_BOT_TOKEN: "test-telegram"
};
const finding = (severity: string): Finding => ({
  engine: "test-engine",
  fingerprint: severity + "-fingerprint",
  title: severity + " issue",
  description: "Test finding",
  severity: severity as Finding["severity"],
  confidence: "high",
  file: "src/Vault.sol",
  line: 12,
  evidence: "require(false)",
  ruleId: "test-rule"
});

test("sends new high-severity findings to configured operator channels", async () => {
  const calls: Array<{url: string; body: string}> = [];
  const fetcher: typeof fetch = async (input, init) => {
    calls.push({url:String(input),body:String(init?.body ?? "")});
    if (String(input).includes("resend.com")) {
      return new Response(JSON.stringify({id:"email-1"}),{status:200,headers:{"content-type":"application/json"}});
    }
    return new Response(JSON.stringify({ok:true,result:{message_id:42}}),{status:200,headers:{"content-type":"application/json"}});
  };
  await sendFindingAlerts({chain:"1",address:"0x1111111111111111111111111111111111111111",findings:[finding("high"),finding("low")],settings},fetcher);
  assert.equal(calls.length,2);
  assert.ok(calls[0].body.includes("high issue"));
  assert.ok(calls[1].body.includes("high issue"));
  assert.ok(!calls[0].body.includes("low issue"));
});

test("does not send alerts when disabled or below the configured threshold", async () => {
  let calls=0;
  const fetcher: typeof fetch = async () => { calls++; return new Response("{}",{status:200}); };
  await sendFindingAlerts({chain:"1",address:"0x1111111111111111111111111111111111111111",findings:[finding("medium")],settings},fetcher);
  await sendFindingAlerts({chain:"1",address:"0x1111111111111111111111111111111111111111",findings:[finding("critical")],settings:{...settings,ALERTS_ENABLED:false}},fetcher);
  assert.equal(calls,0);
});

test("limits internal alert email destinations to ten valid addresses", async () => {
  let emailBody = "";
  const fetcher: typeof fetch = async (input, init) => {
    if (String(input).includes("resend.com")) {
      emailBody = String(init?.body ?? "");
      return new Response(JSON.stringify({id:"email"}),{status:200});
    }
    return new Response(JSON.stringify({ok:true,result:{message_id:1}}),{status:200});
  };
  await sendFindingAlerts({
    chain:"1",address:"0x1111111111111111111111111111111111111111",
    findings:[finding("high")],
    settings:{...settings,ALERT_EMAIL_TO:"bad-address,"+Array.from({length:12},(_,i)=>"ops"+i+"@example.com").join(",")}
  },fetcher);
  const sent = JSON.parse(emailBody) as {to:string[]};
  assert.equal(sent.to.length,10);
  assert.ok(sent.to.every(value=>value.endsWith("@example.com")));
});
