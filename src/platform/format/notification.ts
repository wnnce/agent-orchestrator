import type { NotificationLevel, NotificationMessage } from "../../domain/notification.ts";

const BADGES: Record<NotificationLevel, string> = {
  info: "ℹ️",
  success: "✅",
  warning: "⚠️",
  error: "🚨",
};

/** The emoji that stands for a level where a channel has no colors. */
export function levelBadge(level: NotificationLevel | undefined): string {
  return BADGES[level ?? "info"];
}

/**
 * The body without a leading heading that repeats the title, which every channel already shows.
 */
export function bodyWithoutTitle(body: string, title: string): string {
  const content = body.replace(/\r\n?/g, "\n").trim();
  const match = content.match(/^#{1,6}\s+(.+?)(?:\n|$)/);
  if (!match) return content;
  const normalize = (text: string) =>
    text
      .replace(/[*_`~]/g, "")
      .replace(/\s+/g, "")
      .toLowerCase();
  const heading = normalize(match[1] ?? "");
  const normalizedTitle = normalize(title);
  if (!heading || !normalizedTitle) return content;
  return heading.includes(normalizedTitle) || normalizedTitle.includes(heading)
    ? content.slice(match[0].length).trimStart()
    : content;
}

/** `**label**：value`, one field per line. */
export function fieldsMarkdown(message: NotificationMessage): string {
  return (message.fields ?? []).map((field) => `**${field.label}**：${field.value}`).join("\n");
}

/** `[label](url) ｜ [label](url)`. */
export function linksMarkdown(message: NotificationMessage): string {
  return (message.links ?? []).map((link) => `[${link.label}](${link.url})`).join(" ｜ ");
}

/** The whole notification as plain text, for channels or fallbacks without formatting. */
export function notificationPlainText(message: NotificationMessage): string {
  const parts = [
    `${levelBadge(message.level)} ${message.title}`,
    message.summary,
    (message.fields ?? []).map((field) => `${field.label}：${field.value}`).join("\n"),
    message.body ? bodyWithoutTitle(message.body, message.title) : undefined,
    (message.links ?? []).map((link) => `${link.label}：${link.url}`).join("\n"),
  ];
  return parts.filter((part) => !!part).join("\n\n");
}

const TRUNCATED = "\n\n…（内容已截断）";

/**
 * `body` cut so that it, together with `reserved` bytes of the rest of the message, fits in
 * `limit` UTF-8 bytes; it ends with a note when it was cut.
 */
export function truncateBody(body: string, reserved: number, limit: number): string {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(body);
  if (reserved + bytes.length <= limit) return body;
  const room = Math.max(0, limit - reserved - encoder.encode(TRUNCATED).length);
  // A cut in the middle of a character decodes to U+FFFD, which is dropped.
  const cut = new TextDecoder().decode(bytes.slice(0, room)).replace(/�$/, "");
  return `${cut}${TRUNCATED}`;
}

/** `text` cut to `limit` characters, ending with a note when it was cut. */
export function truncateChars(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - TRUNCATED.length))}${TRUNCATED}`;
}
