import assert from "node:assert/strict";
import testCase from "node:test";
import { sendEmailNotification, sendTelegramNotification } from "./notifications.js";

testCase("sends a plain-text email through Resend without exposing the API key in the body", async () => {
  let requestUrl = "";
  let requestInit: RequestInit | undefined;
  const fetcher: typeof fetch = async (input, init) => {
    requestUrl = String(input);
    requestInit = init;
    return new Response(JSON.stringify({ id: "email_123" }), { status: 200 });
  };
  const result = await sendEmailNotification({
    apiKey: "test-secret", from: "alerts@example.test", to: ["security@example.test"],
    subject: "Security notice", text: "Operator-approved message"
  }, fetcher);
  assert.equal(result.id, "email_123");
  assert.equal(requestUrl, "https://api.resend.com/emails");
  assert.equal(new Headers(requestInit?.headers).get("authorization"), "Bearer test-secret");
  assert.deepEqual(JSON.parse(String(requestInit?.body)), {
    from: "alerts@example.test", to: ["security@example.test"],
    subject: "Security notice", text: "Operator-approved message"
  });
});

testCase("rejects provider failures without returning provider response contents", async () => {
  const fetcher: typeof fetch = async () => new Response("secret provider diagnostics", { status: 500 });
  await assert.rejects(
    () => sendEmailNotification({
      apiKey: "test-secret", from: "alerts@example.test", to: "security@example.test",
      subject: "Subject", text: "Body"
    }, fetcher),
    /Email provider request failed/
  );
});

testCase("sends a Telegram message to the explicitly supplied chat", async () => {
  let requestUrl = "";
  let requestBody: unknown;
  const fetcher: typeof fetch = async (input, init) => {
    requestUrl = String(input);
    requestBody = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ ok: true, result: { message_id: 77 } }), { status: 200 });
  };
  const result = await sendTelegramNotification({
    botToken: "test-bot-token", chatId: "chat-123", text: "Operator-approved message"
  }, fetcher);
  assert.equal(result.messageId, 77);
  assert.equal(requestUrl, "https://api.telegram.org/bottest-bot-token/sendMessage");
  assert.deepEqual(requestBody, {
    chat_id: "chat-123", text: "Operator-approved message", disable_web_page_preview: true
  });
});

testCase("rejects Telegram API-level failures", async () => {
  const fetcher: typeof fetch = async () => new Response(JSON.stringify({ ok: false }), { status: 200 });
  await assert.rejects(
    () => sendTelegramNotification({ botToken: "token", chatId: "chat", text: "test" }, fetcher),
    /unsuccessful response/
  );
});

testCase("rejects line breaks in email headers before making a provider request", async () => {
  let called = false;
  const fetcher: typeof fetch = async () => {
    called = true;
    return new Response(JSON.stringify({ id: "should-not-send" }), { status: 200 });
  };
  await assert.rejects(
    () => sendEmailNotification({
      apiKey: "test-secret", from: "alerts@example.test", to: "security@example.test",
      subject: "Notice\\r\\nBcc: attacker@example.test", text: "Body"
    }, fetcher),
    /must not contain line breaks/
  );
  assert.equal(called, false);
});
