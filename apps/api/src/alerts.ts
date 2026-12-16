import type { Finding } from "@chainsentinel/shared";
type AlertFinding = Pick<Finding, "title" | "severity"> & { description?: string | null; file?: string | null; line?: number | null };
import { sendEmailNotification, sendTelegramNotification } from "./notifications.js";

export interface FindingAlertSettings {
  ALERTS_ENABLED: boolean;
  ALERT_MIN_SEVERITY: "critical" | "high" | "medium" | "low";
  ALERT_EMAIL_TO: string;
  ALERT_TELEGRAM_CHAT_ID: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  TELEGRAM_BOT_TOKEN?: string;
}

const severityRank: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };

export async function sendFindingAlerts(input: {
  chain: string;
  address: string;
  findings: AlertFinding[];
  settings: FindingAlertSettings;
}, fetcher: typeof fetch = fetch): Promise<void> {
  const { settings } = input;
  if (!settings.ALERTS_ENABLED) return;
  const threshold = severityRank[settings.ALERT_MIN_SEVERITY] ?? 3;
  const findings = input.findings.filter(item => (severityRank[item.severity] ?? 0) >= threshold);
  if (!findings.length) return;

  const details = findings.slice(0, 10).map((item, index) =>
    `${index + 1}. [${item.severity.toUpperCase()}] ${item.title}\n   ${item.file ?? "source"}:${item.line ?? "-"}\n   ${(item.description ?? "").slice(0, 500)}`
  ).join("\n\n");
  const suffix = findings.length > 10 ? `\n\n…and ${findings.length - 10} more finding(s).` : "";
  const text = `ChainSentinel detected ${findings.length} new finding(s).\nChain ID: ${input.chain}\nContract: ${input.address}\n\n${details}${suffix}`;
  const recipients = settings.ALERT_EMAIL_TO.split(/[;,]/).map(value => value.trim()).filter(value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)).slice(0, 10);

  if (recipients.length && settings.RESEND_API_KEY && settings.EMAIL_FROM) {
    try {
      await sendEmailNotification({
        apiKey: settings.RESEND_API_KEY,
        from: settings.EMAIL_FROM,
        to: recipients,
        subject: `ChainSentinel: ${findings.length} new ${findings[0].severity} finding(s)`,
        text
      }, fetcher);
    } catch (error) {
      console.warn("Operator email alert failed", error instanceof Error ? error.message : String(error));
    }
  }

  if (settings.ALERT_TELEGRAM_CHAT_ID && settings.TELEGRAM_BOT_TOKEN) {
    try {
      await sendTelegramNotification({
        botToken: settings.TELEGRAM_BOT_TOKEN,
        chatId: settings.ALERT_TELEGRAM_CHAT_ID,
        text: text.slice(0, 4000)
      }, fetcher);
    } catch (error) {
      console.warn("Operator Telegram alert failed", error instanceof Error ? error.message : String(error));
    }
  }
}
