import crypto from "node:crypto";
import type { NotificationLevel } from "../../../domain/notification.ts";
import type { NotificationConfig } from "../../../domain/types.ts";
import { bodyWithoutTitle, truncateBody } from "../../format/notification.ts";
import { httpClient } from "../../http/client.ts";
import type { NotificationMessage, NotificationProvider } from "../types.ts";

const TEMPLATES: Record<NotificationLevel, string> = {
  info: "blue",
  success: "green",
  warning: "orange",
  error: "red",
};

/** A custom bot request may be 20 KB; the card around the body takes the rest. */
const BODY_LIMIT_BYTES = 16_000;

/**
 * A Feishu card (JSON 2.0) for `message`: the title and summary in the colored header, the fields
 * in two columns, the body as Markdown, and a button per link.
 */
export function feishuCard(message: NotificationMessage): Record<string, unknown> {
  const elements: Record<string, unknown>[] = [];

  const fields = message.fields ?? [];
  for (let i = 0; i < fields.length; i += 2) {
    elements.push({
      tag: "column_set",
      horizontal_spacing: "8px",
      columns: fields.slice(i, i + 2).map((field) => ({
        tag: "column",
        width: "weighted",
        weight: 1,
        elements: [{ tag: "markdown", content: `**${field.label}**\n${field.value}` }],
      })),
    });
  }

  if (message.body) {
    const body = feishuMarkdown(bodyWithoutTitle(message.body, message.title));
    if (body) elements.push({ tag: "markdown", content: truncateBody(body, 0, BODY_LIMIT_BYTES) });
  }

  const links = message.links ?? [];
  if (links.length > 0) {
    elements.push({
      tag: "column_set",
      flex_mode: "flow",
      horizontal_spacing: "8px",
      columns: links.map((link, index) => ({
        tag: "column",
        width: "auto",
        elements: [
          {
            tag: "button",
            text: { tag: "plain_text", content: link.label },
            type: index === 0 ? "primary" : "default",
            behaviors: [{ type: "open_url", default_url: link.url }],
          },
        ],
      })),
    });
  }

  return {
    schema: "2.0",
    config: { summary: { content: message.summary ?? message.title } },
    header: {
      title: { tag: "plain_text", content: message.title },
      ...(message.summary ? { subtitle: { tag: "plain_text", content: message.summary } } : {}),
      template: TEMPLATES[message.level ?? "info"],
    },
    body: { elements },
  };
}

/** Card Markdown has headings down to `##`; deeper ones become bold lines. Code is left alone. */
export function feishuMarkdown(markdown: string): string {
  let inCode = false;
  return markdown
    .split("\n")
    .map((line) => {
      if (line.trimStart().startsWith("```")) {
        inCode = !inCode;
        return line;
      }
      if (inCode) return line;
      const heading = line.match(/^(\s*)#{3,6}\s+(.+?)(?:\s+#+)?\s*$/);
      return heading ? `${heading[1] ?? ""}**${(heading[2] ?? "").trim()}**` : line;
    })
    .join("\n");
}

export class FeishuNotificationProvider implements NotificationProvider {
  readonly type = "feishu" as const;

  async send(message: NotificationMessage, config: NotificationConfig): Promise<void> {
    if (!config.url) throw new Error("feishu notification needs a webhook url");

    const body: Record<string, unknown> = { msg_type: "interactive", card: feishuCard(message) };
    if (config.secret) {
      const timestamp = Math.floor(Date.now() / 1000);
      body.timestamp = String(timestamp);
      body.sign = crypto
        .createHmac("sha256", `${timestamp}\n${config.secret}`)
        .update("")
        .digest("base64");
    }

    const response = await httpClient.request(config.url, {
      operation: "notify.feishu",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`feishu webhook failed: HTTP ${response.status}`);
    const result = (await response.json().catch(() => ({}))) as { code?: number; msg?: string };
    if (result.code !== undefined && result.code !== 0) {
      throw new Error(`feishu webhook error (${result.code}): ${result.msg ?? "unknown"}`);
    }
  }
}
