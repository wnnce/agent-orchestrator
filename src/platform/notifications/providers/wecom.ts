import type { NotificationConfig } from "../../../domain/types.ts";
import {
  bodyWithoutTitle,
  fieldsMarkdown,
  levelBadge,
  linksMarkdown,
  truncateBody,
} from "../../format/notification.ts";
import { httpClient } from "../../http/client.ts";
import type { NotificationMessage, NotificationProvider } from "../types.ts";

/** `markdown_v2.content` may be 4096 bytes. */
const CONTENT_LIMIT_BYTES = 4096;

/**
 * The `markdown_v2` content for `message`: the title as a heading, then the summary, fields,
 * body and links. `markdown_v2` has no colors, so the level shows as a badge. When it is too long,
 * only the body is cut.
 */
export function wecomMarkdown(message: NotificationMessage): string {
  const head = [
    `## ${levelBadge(message.level)} ${message.title}`,
    message.summary ? `> ${message.summary}` : "",
    fieldsMarkdown(message),
  ].filter((part) => !!part);
  const tail = [linksMarkdown(message)].filter((part) => !!part);
  const body = message.body ? bodyWithoutTitle(message.body, message.title) : "";
  if (!body) return [...head, ...tail].join("\n\n");

  const separators = 2 * (head.length + tail.length);
  const reserved = new TextEncoder().encode([...head, ...tail].join("")).length + separators;
  return [...head, truncateBody(body, reserved, CONTENT_LIMIT_BYTES), ...tail].join("\n\n");
}

export class WeComNotificationProvider implements NotificationProvider {
  readonly type = "wecom" as const;

  async send(message: NotificationMessage, config: NotificationConfig): Promise<void> {
    if (!config.url) throw new Error("wecom notification needs a webhook url");

    const response = await httpClient.request(config.url, {
      operation: "notify.wecom",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        msgtype: "markdown_v2",
        markdown_v2: { content: wecomMarkdown(message) },
      }),
    });
    if (!response.ok) throw new Error(`wecom webhook failed: HTTP ${response.status}`);
    const result = (await response.json().catch(() => ({}))) as {
      errcode?: number;
      errmsg?: string;
    };
    if (result.errcode !== undefined && result.errcode !== 0) {
      throw new Error(`wecom webhook error (${result.errcode}): ${result.errmsg ?? "unknown"}`);
    }
  }
}
