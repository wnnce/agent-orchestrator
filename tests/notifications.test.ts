import { afterEach, describe, expect, it } from "bun:test";
import {
  NotificationRegistry,
  NotificationHub,
  NotificationOutbox,
  FeishuNotificationProvider,
  WeComNotificationProvider,
  WebhookNotificationProvider,
  TelegramNotificationProvider,
  feishuCard,
  telegramHtml,
  telegramKeyboard,
  wecomMarkdown,
  type NotificationProvider,
  type NotificationMessage,
} from "../src/platform/notifications/index.ts";
import { notificationPlainText, truncateBody } from "../src/platform/format/notification.ts";
import type { NotificationConfig } from "../src/domain/types.ts";
import { notificationConfigSchema } from "../src/domain/schemas.ts";
import { MemoryStore } from "../src/platform/persistence/store.ts";
import { Logger } from "../src/platform/observability/logger.ts";
import { mergeNotifications } from "../src/application/project/manager.ts";

const quiet = () => new Logger({ sink: () => {} });

/** A notification with every part, as a pipeline alert sends it. */
const full: NotificationMessage = {
  title: "交付流水线失败：修复登录",
  level: "error",
  summary: "构建节点超时",
  fields: [
    { label: "节点", value: "build" },
    { label: "状态", value: "失败" },
    { label: "耗时", value: "12 分钟" },
  ],
  body: "### 原因\n\n- 测试超时\n- `bun test` 退出码 1",
  links: [
    { label: "PROJ-12", url: "https://jira.example.com/PROJ-12" },
    { label: "查看运行", url: "https://agents.example.com/shop/pipelines/deliver/runs/run_1" },
  ],
};

/** Records the requests made through `fetch`, answering each with `reply`. */
function captureFetch(reply: (call: number) => Response = () => new Response("{}")) {
  const original = globalThis.fetch;
  const calls: { url: string; body: any }[] = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    return reply(calls.length);
  }) as typeof fetch;
  restores.push(() => {
    globalThis.fetch = original;
  });
  return calls;
}
const restores: Array<() => void> = [];
afterEach(() => {
  for (const restore of restores.splice(0)) restore();
});

describe("NotificationRegistry", () => {
  it("registers, retrieves, checks, and unregisters providers", () => {
    const registry = new NotificationRegistry();
    const provider: NotificationProvider = { type: "email", send: async () => {} };

    expect(registry.has("email")).toBe(false);
    registry.register(provider);
    expect(registry.get("EMAIL")).toBe(provider);
    expect(registry.list()).toContain(provider);
    expect(registry.unregister("email")).toBe(true);
    expect(registry.has("email")).toBe(false);
  });
});

describe("NotificationHub.select", () => {
  const hub = new NotificationHub(quiet());
  const configs: NotificationConfig[] = [
    { name: "feishu-dev", type: "feishu", url: "https://feishu.example/1" },
    { name: "wecom-ops", type: "wecom", url: "https://wecom.example/2" },
    { name: "tg-alerts", type: "telegram", botToken: "t", chatId: "1", levels: ["error"] },
    { name: "off", type: "webhook", url: "https://hook.example/3", enabled: false },
  ];
  const names = (selected: NotificationConfig[]) => selected.map((config) => config.name);

  it("takes every enabled channel that accepts the level by default", () => {
    expect(names(hub.select(configs, { title: "t" }))).toEqual(["feishu-dev", "wecom-ops"]);
    expect(names(hub.select(configs, { title: "t", level: "error" }))).toEqual([
      "feishu-dev",
      "wecom-ops",
      "tg-alerts",
    ]);
  });

  it("matches targets by type or name, case-insensitively", () => {
    expect(names(hub.select(configs, { title: "t" }, { target: "FEISHU" }))).toEqual([
      "feishu-dev",
    ]);
    expect(names(hub.select(configs, { title: "t" }, { target: ["wecom-ops", "x"] }))).toEqual([
      "wecom-ops",
    ]);
  });

  it("keeps a channel to its levels even when it is targeted", () => {
    expect(hub.select(configs, { title: "t", level: "warning" }, { target: "telegram" })).toEqual(
      [],
    );
  });
});

describe("NotificationHub.send", () => {
  it("sends to each target and isolates failures", async () => {
    const registry = new NotificationRegistry();
    const delivered: string[] = [];
    registry.register({
      type: "good",
      send: async (message, config) => {
        delivered.push(`${config.name}:${message.title}`);
      },
    });
    registry.register({
      type: "bad",
      send: async () => {
        throw new Error("Network timeout");
      },
    });
    const hub = new NotificationHub(quiet(), registry);

    const result = await hub.send(
      [
        { name: "broken", type: "bad" },
        { name: "healthy", type: "good" },
        { name: "unknown", type: "email" },
      ],
      { title: "Test" },
    );

    expect(delivered).toEqual(["healthy:Test"]);
    expect(result).toMatchObject({ total: 3, sent: 1, failed: 2 });
    expect(result.details).toEqual([
      { name: "broken", type: "bad", success: false, error: "Network timeout" },
      { name: "healthy", type: "good", success: true },
      {
        name: "unknown",
        type: "email",
        success: false,
        error: "no notification provider for type email",
      },
    ]);
  });
});

describe("NotificationOutbox", () => {
  function outboxWith(providers: NotificationProvider[]) {
    const store = new MemoryStore();
    const registry = new NotificationRegistry();
    for (const provider of providers) registry.register(provider);
    return {
      store,
      outbox: new NotificationOutbox(store, new NotificationHub(quiet(), registry), quiet()),
    };
  }

  it("returns the channels it queued for and records the delivery without secrets", async () => {
    const received: string[] = [];
    const { store, outbox } = outboxWith([
      { type: "wecom", send: async (message) => void received.push(`wecom:${message.title}`) },
      { type: "feishu", send: async (message) => void received.push(`feishu:${message.title}`) },
    ]);
    const configs: NotificationConfig[] = [
      { name: "feishu-channel", type: "feishu", url: "https://f.example", secret: "s3cret" },
      { name: "wecom-channel", type: "wecom", url: "https://w.example" },
    ];

    const receipt = outbox.queue(
      "proj",
      { kind: "session", id: "ses_1" },
      configs,
      { title: "To WeCom" },
      { target: "wecom" },
    );
    await outbox.drain();

    expect(receipt).toMatchObject({ queued: true, targets: ["wecom-channel"] });
    expect(received).toEqual(["wecom:To WeCom"]);
    const deliveries = await store.listNotificationDeliveries({ projectId: "proj" });
    expect(deliveries).toEqual([
      {
        id: receipt.deliveryId!,
        projectId: "proj",
        originKind: "session",
        originId: "ses_1",
        message: { title: "To WeCom" },
        status: "sent",
        details: [{ name: "wecom-channel", type: "wecom", success: true }],
        createdAt: expect.any(String),
      },
    ]);
    expect(JSON.stringify(deliveries)).not.toContain("s3cret");
  });

  it("queues nothing when no channel takes the notification", async () => {
    const { store, outbox } = outboxWith([]);
    const receipt = outbox.queue(
      "proj",
      undefined,
      [{ name: "tg", type: "telegram", levels: ["error"] }],
      { title: "FYI", level: "info" },
    );
    await outbox.drain();
    expect(receipt).toEqual({ queued: false, targets: [] });
    expect(await store.listNotificationDeliveries()).toEqual([]);
  });

  it("records partial and failed deliveries once, without retrying", async () => {
    let attempts = 0;
    const { store, outbox } = outboxWith([
      { type: "feishu", send: async () => {} },
      {
        type: "telegram",
        send: async () => {
          attempts++;
          throw new Error("HTTP 401 Unauthorized");
        },
      },
    ]);

    outbox.queue(
      "p1",
      undefined,
      [
        { name: "feishu", type: "feishu" },
        { name: "telegram", type: "telegram" },
      ],
      { title: "Broadcast" },
    );
    outbox.queue("p2", undefined, [{ name: "telegram", type: "telegram" }], { title: "Down" });
    await outbox.drain();

    expect(attempts).toBe(2);
    const [partial] = await store.listNotificationDeliveries({ projectId: "p1" });
    expect(partial?.status).toBe("partial");
    expect(partial?.details.find((d) => d.name === "telegram")?.error).toContain("401");
    const [failed] = await store.listNotificationDeliveries({ projectId: "p2" });
    expect(failed?.status).toBe("failed");
  });
});

describe("notification configs", () => {
  const globalConfigs: NotificationConfig[] = [
    { name: "feishu-ops", type: "feishu", url: "https://feishu.example/global" },
    { name: "wecom-ops", type: "wecom", url: "https://wecom.example/global" },
  ];

  it("lets a project override, add and disable inherited channels by name", () => {
    const merged = mergeNotifications(globalConfigs, [
      { name: "FEISHU-OPS", type: "feishu", url: "https://feishu.example/project" },
      { name: "wecom-ops", type: "wecom", enabled: false },
      { name: "project-hook", type: "webhook", url: "https://webhook.example/proj" },
    ]);
    expect(merged.map((c) => [c.name, c.url, c.enabled])).toEqual([
      ["FEISHU-OPS", "https://feishu.example/project", undefined],
      ["wecom-ops", undefined, false],
      ["project-hook", "https://webhook.example/proj", undefined],
    ]);
    expect(new NotificationHub(quiet()).select(merged, { title: "t" }).map((c) => c.name)).toEqual([
      "FEISHU-OPS",
      "project-hook",
    ]);
  });

  it("checks what each channel type needs, unless it is disabled", () => {
    const issues = (config: unknown) =>
      notificationConfigSchema.safeParse(config).error?.issues.map((issue) => issue.message);
    expect(issues({ name: "f", type: "feishu" })).toEqual(["feishu notification needs url"]);
    expect(issues({ name: "t", type: "telegram", botToken: "x" })).toEqual([
      "telegram notification needs botToken and chatId",
    ]);
    expect(issues({ name: "t", type: "telegram", enabled: false })).toBeUndefined();
    expect(issues({ name: "l", type: "log", levels: [] })).toHaveLength(1);
    expect(
      notificationConfigSchema.parse({ name: "t", type: "telegram", botToken: "x", chatId: 42 }),
    ).toMatchObject({ chatId: "42" });
  });
});

describe("Feishu cards", () => {
  it("renders every part in a JSON 2.0 card", () => {
    expect(feishuCard(full)).toEqual({
      schema: "2.0",
      config: { summary: { content: "构建节点超时" } },
      header: {
        title: { tag: "plain_text", content: "交付流水线失败：修复登录" },
        subtitle: { tag: "plain_text", content: "构建节点超时" },
        template: "red",
      },
      body: {
        elements: [
          {
            tag: "column_set",
            horizontal_spacing: "8px",
            columns: [
              {
                tag: "column",
                width: "weighted",
                weight: 1,
                elements: [{ tag: "markdown", content: "**节点**\nbuild" }],
              },
              {
                tag: "column",
                width: "weighted",
                weight: 1,
                elements: [{ tag: "markdown", content: "**状态**\n失败" }],
              },
            ],
          },
          {
            tag: "column_set",
            horizontal_spacing: "8px",
            columns: [
              {
                tag: "column",
                width: "weighted",
                weight: 1,
                elements: [{ tag: "markdown", content: "**耗时**\n12 分钟" }],
              },
            ],
          },
          { tag: "markdown", content: "**原因**\n\n- 测试超时\n- `bun test` 退出码 1" },
          {
            tag: "column_set",
            flex_mode: "flow",
            horizontal_spacing: "8px",
            columns: [
              {
                tag: "column",
                width: "auto",
                elements: [
                  {
                    tag: "button",
                    text: { tag: "plain_text", content: "PROJ-12" },
                    type: "primary",
                    behaviors: [
                      { type: "open_url", default_url: "https://jira.example.com/PROJ-12" },
                    ],
                  },
                ],
              },
              {
                tag: "column",
                width: "auto",
                elements: [
                  {
                    tag: "button",
                    text: { tag: "plain_text", content: "查看运行" },
                    type: "default",
                    behaviors: [
                      {
                        type: "open_url",
                        default_url: "https://agents.example.com/shop/pipelines/deliver/runs/run_1",
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    });
  });

  it("sends a title-only notification as a blue card too", () => {
    expect(feishuCard({ title: "纯标题" })).toEqual({
      schema: "2.0",
      config: { summary: { content: "纯标题" } },
      header: { title: { tag: "plain_text", content: "纯标题" }, template: "blue" },
      body: { elements: [] },
    });
  });

  it("drops a leading heading that repeats the title and keeps code blocks as they are", () => {
    const card = feishuCard({
      title: "Issue 需求待补充信息",
      level: "warning",
      body: "### ⚠️ Issue 需求待补充信息\n- **状态**：`needs-info`\n\n### 待确认\n```md\n### 不是标题\n```",
    }) as any;
    expect(card.header.template).toBe("orange");
    expect(card.body.elements).toEqual([
      {
        tag: "markdown",
        content: "- **状态**：`needs-info`\n\n**待确认**\n```md\n### 不是标题\n```",
      },
    ]);
  });

  it("posts the card with a signature when the channel has a secret", async () => {
    const calls = captureFetch(() => new Response(JSON.stringify({ code: 0 })));
    await new FeishuNotificationProvider().send(full, {
      name: "feishu",
      type: "feishu",
      url: "https://feishu.example/hook",
      secret: "sign-key",
    });
    expect(calls[0]?.body).toMatchObject({
      msg_type: "interactive",
      card: feishuCard(full),
      timestamp: expect.any(String),
      sign: expect.any(String),
    });
  });

  it("fails with Feishu's error code", async () => {
    captureFetch(() => new Response(JSON.stringify({ code: 11232, msg: "frequency limited" })));
    await expect(
      new FeishuNotificationProvider().send(full, {
        name: "feishu",
        type: "feishu",
        url: "https://feishu.example/hook",
      }),
    ).rejects.toThrow("feishu webhook error (11232): frequency limited");
  });
});

describe("WeCom markdown_v2", () => {
  it("renders every part, with the level as a badge", () => {
    expect(wecomMarkdown(full)).toBe(
      [
        "## 🚨 交付流水线失败：修复登录",
        "> 构建节点超时",
        "**节点**：build\n**状态**：失败\n**耗时**：12 分钟",
        "### 原因\n\n- 测试超时\n- `bun test` 退出码 1",
        "[PROJ-12](https://jira.example.com/PROJ-12) ｜ [查看运行](https://agents.example.com/shop/pipelines/deliver/runs/run_1)",
      ].join("\n\n"),
    );
    expect(wecomMarkdown({ title: "纯标题" })).toBe("## ℹ️ 纯标题");
  });

  it("cuts only the body to stay within 4096 bytes", () => {
    const content = wecomMarkdown({ ...full, body: "很长的正文。".repeat(1000) });
    expect(new TextEncoder().encode(content).length).toBeLessThanOrEqual(4096);
    expect(content.startsWith("## 🚨 交付流水线失败：修复登录")).toBe(true);
    expect(content).toContain("…（内容已截断）");
    expect(
      content.endsWith("[查看运行](https://agents.example.com/shop/pipelines/deliver/runs/run_1)"),
    ).toBe(true);
  });

  it("posts markdown_v2 for every notification", async () => {
    const calls = captureFetch(() => new Response(JSON.stringify({ errcode: 0 })));
    await new WeComNotificationProvider().send(
      { title: "纯标题" },
      { name: "wecom", type: "wecom", url: "https://wecom.example/hook" },
    );
    expect(calls[0]?.body).toEqual({
      msgtype: "markdown_v2",
      markdown_v2: { content: "## ℹ️ 纯标题" },
    });
  });
});

describe("Telegram messages", () => {
  const config: NotificationConfig = {
    name: "telegram",
    type: "telegram",
    botToken: "123:ABC",
    chatId: "-100987",
  };

  it("renders the text as HTML and the links as URL buttons", () => {
    expect(telegramHtml(full)).toBe(
      [
        "🚨 <b>交付流水线失败：修复登录</b>",
        "<i>构建节点超时</i>",
        "<b>节点</b>：build\n<b>状态</b>：失败\n<b>耗时</b>：12 分钟",
        "<b>原因</b>\n\n• 测试超时\n• <code>bun test</code> 退出码 1",
      ].join("\n\n"),
    );
    expect(telegramKeyboard(full)).toEqual({
      inline_keyboard: [
        [
          { text: "PROJ-12", url: "https://jira.example.com/PROJ-12" },
          { text: "查看运行", url: "https://agents.example.com/shop/pipelines/deliver/runs/run_1" },
        ],
      ],
    });
    expect(telegramKeyboard({ title: "t" })).toBeUndefined();
  });

  it("escapes HTML and shows Markdown tables as a monospace block", () => {
    const html = telegramHtml({
      title: "<Script> & Alerts",
      body: "| 服务 | 状态 |\n| --- | --- |\n| api | ok |\n\n<tag>",
    });
    expect(html).toBe(
      "ℹ️ <b>&lt;Script&gt; &amp; Alerts</b>\n\n<pre>| 服务 | 状态 |\n| api | ok |</pre>\n\n&lt;tag&gt;",
    );
  });

  it("leaves underscores and asterisks inside links and code untouched", () => {
    const html = telegramHtml({
      title: "News",
      body: "• [Claude *on* ML](https://www.reddit.com/r/x/claude_isnt_just/): see `snake_case` and _this_",
    });
    expect(html).toContain(
      '<a href="https://www.reddit.com/r/x/claude_isnt_just/">Claude *on* ML</a>',
    );
    expect(html).toContain("<code>snake_case</code>");
    expect(html).toContain("<i>this</i>");
  });

  it("sends HTML with buttons and without link previews", async () => {
    const calls = captureFetch(() => new Response(JSON.stringify({ ok: true })));
    await new TelegramNotificationProvider().send(full, config);
    expect(calls).toEqual([
      {
        url: "https://api.telegram.org/bot123:ABC/sendMessage",
        body: {
          chat_id: "-100987",
          link_preview_options: { is_disabled: true },
          text: telegramHtml(full),
          parse_mode: "HTML",
          reply_markup: telegramKeyboard(full),
        },
      },
    ]);
  });

  it("falls back to plain text with the links inline when Telegram refuses the message", async () => {
    const calls = captureFetch((call) =>
      call === 1
        ? new Response(
            JSON.stringify({ ok: false, description: "Bad Request: BUTTON_URL_INVALID" }),
            {
              status: 400,
            },
          )
        : new Response(JSON.stringify({ ok: true })),
    );
    await new TelegramNotificationProvider().send(full, { ...config, url: "https://tg.example/" });

    expect(calls.map((call) => call.url)).toEqual([
      "https://tg.example/bot123:ABC/sendMessage",
      "https://tg.example/bot123:ABC/sendMessage",
    ]);
    expect(calls[1]?.body).toEqual({
      chat_id: "-100987",
      link_preview_options: { is_disabled: true },
      text: notificationPlainText(full),
    });
    expect(calls[1]?.body.text).toContain("查看运行：https://agents.example.com/");
  });

  it("fails with Telegram's description when the fallback is refused too", async () => {
    captureFetch(
      () =>
        new Response(
          JSON.stringify({ ok: false, error_code: 400, description: "chat not found" }),
          {
            status: 400,
          },
        ),
    );
    await expect(new TelegramNotificationProvider().send(full, config)).rejects.toThrow(
      "telegram sendMessage failed (400): chat not found",
    );
  });
});

describe("notification text", () => {
  it("writes every part as plain text", () => {
    expect(notificationPlainText(full)).toBe(
      [
        "🚨 交付流水线失败：修复登录",
        "构建节点超时",
        "节点：build\n状态：失败\n耗时：12 分钟",
        "### 原因\n\n- 测试超时\n- `bun test` 退出码 1",
        "PROJ-12：https://jira.example.com/PROJ-12\n查看运行：https://agents.example.com/shop/pipelines/deliver/runs/run_1",
      ].join("\n\n"),
    );
  });

  it("cuts a body on a character boundary", () => {
    const cut = truncateBody("一二三四五六七八九十", 0, 30);
    expect(new TextEncoder().encode(cut).length).toBeLessThanOrEqual(30);
    expect(cut).not.toContain("�");
    expect(truncateBody("short", 10, 100)).toBe("short");
  });
});

describe("WebhookNotificationProvider", () => {
  it("forwards the message unchanged", async () => {
    const calls = captureFetch(() => new Response("ok"));
    await new WebhookNotificationProvider().send(
      { ...full, metadata: { runId: "run_1" } },
      { name: "webhook", type: "webhook", url: "https://webhook.example/hook", secret: "tok" },
    );
    expect(calls[0]?.body).toEqual({ ...full, metadata: { runId: "run_1" } });
  });
});
