export interface EmailNotificationInput {
  apiKey: string;
  from: string;
  to: string | string[];
  subject: string;
  text: string;
}
export interface TelegramNotificationInput {
  botToken: string;
  chatId: string;
  text: string;
}
type Fetcher = typeof fetch;

export async function sendEmailNotification(input: EmailNotificationInput, fetcher: Fetcher = fetch): Promise<{ id: string }> {
  if (/[\\r\\n]/.test(input.subject) || /[\\r\\n]/.test(input.from)) {
    throw new Error("Email sender and subject must not contain line breaks");
  }
  const response = await fetcher("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${input.apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ from: input.from, to: input.to, subject: input.subject, text: input.text }),
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) throw new Error("Email provider request failed");
  const payload = await response.json() as { id?: string };
  if (!payload.id) throw new Error("Email provider response did not include a message ID");
  return { id: payload.id };
}

export async function sendTelegramNotification(input: TelegramNotificationInput, fetcher: Fetcher = fetch): Promise<{ messageId: number }> {
  const response = await fetcher(`https://api.telegram.org/bot${input.botToken}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: input.chatId, text: input.text, disable_web_page_preview: true }),
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) throw new Error("Telegram provider request failed");
  const payload = await response.json() as { ok?: boolean; result?: { message_id?: number } };
  if (!payload.ok || !Number.isInteger(payload.result?.message_id)) {
    throw new Error("Telegram provider returned an unsuccessful response");
  }
  return { messageId: payload.result!.message_id! };
}
