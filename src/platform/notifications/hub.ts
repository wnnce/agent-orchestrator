import { Logger } from "../observability/logger.ts";
import type { NotificationConfig, NotificationDeliveryDetail } from "../../domain/types.ts";
import type {
  NotificationMessage,
  NotificationOptions,
  NotificationResult,
  NotificationProvider,
} from "./types.ts";
import { NotificationRegistry } from "./registry.ts";
import { LogNotificationProvider } from "./providers/log.ts";
import { WebhookNotificationProvider } from "./providers/webhook.ts";
import { FeishuNotificationProvider } from "./providers/feishu.ts";
import { WeComNotificationProvider } from "./providers/wecom.ts";
import { TelegramNotificationProvider } from "./providers/telegram.ts";

/** Picks the channels a notification goes to and hands it to their providers. */
export class NotificationHub {
  readonly registry: NotificationRegistry;

  constructor(
    private readonly logger = new Logger(),
    registry?: NotificationRegistry,
  ) {
    this.registry = registry ?? new NotificationRegistry();
    if (!registry) {
      this.registry.register(new LogNotificationProvider(this.logger));
      this.registry.register(new WebhookNotificationProvider());
      this.registry.register(new FeishuNotificationProvider());
      this.registry.register(new WeComNotificationProvider());
      this.registry.register(new TelegramNotificationProvider());
    }
  }

  register(provider: NotificationProvider): this {
    this.registry.register(provider);
    return this;
  }

  /**
   * The enabled channels that `target` names (all by default) and that take the message's level.
   */
  select(
    configs: readonly NotificationConfig[] | undefined,
    message: NotificationMessage,
    options?: NotificationOptions,
  ): NotificationConfig[] {
    const level = message.level ?? "info";
    const target = options?.target ?? "all";
    const wanted = (Array.isArray(target) ? target : [target]).map((t) => t.toLowerCase());
    return (configs ?? []).filter(
      (config) =>
        config.enabled !== false &&
        (!config.levels || config.levels.includes(level)) &&
        (wanted.includes("all") ||
          wanted.includes(config.type.toLowerCase()) ||
          wanted.includes(config.name.toLowerCase())),
    );
  }

  /** Sends to each of `targets` independently; one failing does not stop the others. */
  async send(
    targets: readonly NotificationConfig[],
    message: NotificationMessage,
  ): Promise<NotificationResult> {
    const details = await Promise.all(targets.map((config) => this.sendOne(config, message)));
    const sent = details.filter((detail) => detail.success).length;
    return { total: targets.length, sent, failed: targets.length - sent, details };
  }

  private async sendOne(
    config: NotificationConfig,
    message: NotificationMessage,
  ): Promise<NotificationDeliveryDetail> {
    const provider = this.registry.get(config.type);
    if (!provider) {
      const error = `no notification provider for type ${config.type}`;
      this.logger.warn("notification channel has no provider", {
        name: config.name,
        type: config.type,
      });
      return { name: config.name, type: config.type, success: false, error };
    }
    try {
      await provider.send(message, config);
      return { name: config.name, type: config.type, success: true };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.logger.error("notification delivery failed", {
        name: config.name,
        type: config.type,
        error,
      });
      return { name: config.name, type: config.type, success: false, error };
    }
  }
}
