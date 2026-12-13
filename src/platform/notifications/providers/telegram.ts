import type { NotificationConfig } from "../../../domain/types.ts";
import {
  bodyWithoutTitle,
  levelBadge,
  notificationPlainText,
  truncateChars,
} from "../../format/notification.ts";
import { escapeHtml, markdownToTelegramHtml } from "../../format/telegram.ts";
import { httpClient } from "../../http/client.ts";
import type { NotificationMessage, NotificationProvider } from "../types.ts";

/** A message's text may be 4096 characters after entity parsing. */
const TEXT_LIMIT = 4000;

/**
 * The HTML text for `message`: the title in bold with the level's badge, the summary in italics,
 * the fields as bold labels, then the body. The links go in `telegramKeyboard`.
 */
export function telegramHtml(message: NotificationMessage): string {
  const head = [
    `${levelBadge(message.level)} <b>${escapeHtml(message.title)}</b>`,
    message.summary ? `<i>${escapeHtml(message.summary)}</i>` : "",
    (message.fields ?? [])
      .map((field) => `<b>${escapeHtml(field.label)}</b>：${escapeHtml(field.value)}`)
      .join("\n"),
  ]
    .filter((part) => !!part)
    .join("\n\n");
  const body = message.body ? bodyWithoutTitle(message.body, message.title) : "";
  if (!body) return head;
  // The body is cut before it is converted, so no tag is left open.
  return `${head}\n\n${markdownToTelegramHtml(truncateChars(body, TEXT_LIMIT - head.length - 2))}`;
}

/** A URL button per link, two to a row. */
export function telegramKeyboard(
  message: NotificationMessage,
): { inline_keyboard: { text: string; url: string }[][] } | undefined {
  const buttons = (message.links ?? []).map((link) => ({ text: link.label, url: link.url }));
  if (buttons.length === 0) return undefined;
  const rows: { text: string; url: string }[][] = [];
  for (let i = 0; i < buttons.length; i += 2) rows.push(buttons.slice(i, i + 2));
  return { inline_keyboard: rows };
}

export class TelegramNotificationProvider implements NotificationProvider {
  readonly type = "telegram" as const;

  async send(message: NotificationMessage, config: NotificationConfig): Promise<void> {
    if (!config.botToken || !config.chatId) {
      throw new Error("telegram notification needs botToken and chatId");
    }
    const base = (config.url ?? "https://api.telegram.org").replace(/\/+$/, "");
    const endpoint = `${base}/bot${config.botToken}/sendMessage`;
    const common = { chat_id: config.chatId, link_preview_options: { is_disabled: true } };
    const keyboard = telegramKeyboard(message);

    let response = await this.post(endpoint, {
      ...common,
      text: telegramHtml(message),
      parse_mode: "HTML",
      ...(keyboard ? { reply_markup: keyboard } : {}),
    });
    // Telegram refuses the whole message for markup it cannot parse or a button URL it does not
    // accept (localhost, a private address); the plain text has neither, and keeps the links.
    if (response.status === 400) {
      response = await this.post(endpoint, {
        ...common,
        text: truncateChars(notificationPlainText(message), TEXT_LIMIT),
      });
    }

    const result = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      error_code?: number;
      description?: string;
    };
    if (!response.ok || result.ok === false) {
      throw new Error(
        `telegram sendMessage failed (${result.error_code ?? response.status}): ${result.description ?? response.statusText}`,
      );
    }
  }

  private post(endpoint: string, body: Record<string, unknown>): Promise<Response> {
    return httpClient.request(endpoint, {
      operation: "notify.telegram",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }
}
