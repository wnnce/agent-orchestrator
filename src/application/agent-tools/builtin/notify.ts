import { z } from "zod";
import { defineTool } from "../../../core/tools/types.ts";
import { NOTIFICATION_LEVELS } from "../../../domain/notification.ts";

export const sendNotificationSchema = z.object({
  title: z.string().min(1).describe("What happened, in one line."),
  level: z
    .enum(NOTIFICATION_LEVELS)
    .optional()
    .describe(
      "info (default), success, warning or error. Colors the message, and channels may take only some levels.",
    ),
  summary: z.string().optional().describe("One sentence under the title: the conclusion."),
  fields: z
    .array(z.object({ label: z.string().min(1), value: z.string().min(1) }))
    .optional()
    .describe(
      "Short facts shown side by side, such as status, branch or duration: up to about six, each value a few words. Use these instead of a Markdown table.",
    ),
  body: z
    .string()
    .optional()
    .describe(
      "Details in Markdown: paragraphs, lists, links, code. No tables. Keep it under about 2000 characters; longer bodies are cut on some channels.",
    ),
  links: z
    .array(z.object({ label: z.string().min(1), url: z.url({ protocol: /^https?$/ }) }))
    .optional()
    .describe(
      "Buttons to open, such as the pull request or issue: absolute http(s) URLs. A link to this session is added on its own.",
    ),
  target: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .describe(
      "Leave unset to reach every channel the project routes this level to. Set only when asked to use a specific channel type or name.",
    ),
});

export const sendNotificationTool = defineTool({
  name: "send_notification",
  description:
    "Send a one-way notification to the project's channels (Feishu, WeCom, Telegram, webhooks). The result names the channels it went to; queued is false when no channel takes it.",
  input: sendNotificationSchema,
  async run(input, ctx) {
    const sessionUrl = ctx.studio.sessionUrl(ctx.session.id);
    const links = [
      ...(input.links ?? []),
      ...(sessionUrl ? [{ label: "查看会话", url: sessionUrl }] : []),
    ];
    const receipt = await ctx.notify(
      {
        title: input.title,
        ...(input.level ? { level: input.level } : {}),
        ...(input.summary ? { summary: input.summary } : {}),
        ...(input.fields ? { fields: input.fields } : {}),
        ...(input.body ? { body: input.body } : {}),
        ...(links.length > 0 ? { links } : {}),
      },
      input.target ? { target: input.target } : undefined,
    );
    return { queued: receipt.queued, targets: receipt.targets };
  },
});
