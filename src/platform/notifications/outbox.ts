import crypto from "node:crypto";
import type { OriginRef } from "../../domain/origin.ts";
import type { NotificationConfig, NotificationDelivery } from "../../domain/types.ts";
import type { Store } from "../persistence/store.ts";
import { Logger } from "../observability/logger.ts";
import { background, currentTrace, measure } from "../observability/telemetry.ts";
import type {
  EnqueuedNotification,
  NotificationMessage,
  NotificationOptions,
  NotificationReceipt,
} from "./types.ts";
import { NotificationHub } from "./hub.ts";

export class NotificationOutbox {
  private readonly queueBuffer: EnqueuedNotification[] = [];
  private activeWorkers = 0;
  private readonly maxConcurrency = 5;

  constructor(
    private readonly store: Store,
    private readonly hub: NotificationHub,
    private readonly logger = new Logger(),
  ) {}

  /**
   * Queues `message` for the channels it goes to and returns at once; delivery happens in the
   * background, once, and is recorded in the store.
   */
  queue(
    projectId: string,
    origin: OriginRef | undefined,
    configs: readonly NotificationConfig[] | undefined,
    message: NotificationMessage,
    options?: NotificationOptions,
  ): NotificationReceipt {
    const targets = this.hub.select(configs, message, options);
    const fields = {
      projectId,
      ...(origin ? { originKind: origin.kind, originId: origin.id } : {}),
      target: options?.target ?? "all",
      level: message.level ?? "info",
    };
    if (targets.length === 0) {
      this.logger.debug("no notification channel matched", fields);
      return { queued: false, targets: [] };
    }

    const deliveryId = `delivery_${crypto.randomUUID()}`;
    this.queueBuffer.push({
      deliveryId,
      projectId,
      ...(origin ? { origin } : {}),
      targets,
      message,
      trace: currentTrace(),
    });
    this.logger.info("notification queued", {
      ...fields,
      deliveryId,
      channels: targets.length,
      queueLength: this.queueBuffer.length,
    });

    // The pump belongs to no caller's trace; each delivery continues the trace of whoever sent it.
    void background(() => this.processNext());
    return { queued: true, deliveryId, targets: targets.map((config) => config.name) };
  }

  /**
   * Reactive worker pump consuming from the in-memory queue.
   */
  private async processNext(): Promise<void> {
    if (this.activeWorkers >= this.maxConcurrency || this.queueBuffer.length === 0) {
      return;
    }

    const item = this.queueBuffer.shift();
    if (!item) return;

    this.activeWorkers++;
    try {
      await measure(
        {
          name: "notification.deliver",
          category: "internal",
          attributes: {
            "project.id": item.projectId,
            "notification.delivery_id": item.deliveryId,
            "notification.targets": item.targets.length,
          },
        },
        () => this.dispatchItem(item),
        { parent: item.trace ?? null },
      );
    } finally {
      this.activeWorkers--;
      if (this.queueBuffer.length > 0) {
        void this.processNext();
      }
    }
  }

  /** Sends once to every target, then records the delivery. Failures are recorded, not retried. */
  private async dispatchItem(item: EnqueuedNotification): Promise<void> {
    const result = await this.hub.send(item.targets, item.message);
    const status: "sent" | "partial" | "failed" =
      result.failed === 0 ? "sent" : result.sent === 0 ? "failed" : "partial";

    const delivery: NotificationDelivery = {
      id: item.deliveryId,
      projectId: item.projectId,
      ...(item.origin ? { originKind: item.origin.kind, originId: item.origin.id } : {}),
      message: item.message,
      status,
      details: result.details,
      createdAt: new Date().toISOString(),
    };

    // Asynchronously record delivery audit into store
    try {
      await this.store.recordNotificationDelivery(delivery);
      this.logger.info("notification delivered and recorded", {
        deliveryId: item.deliveryId,
        projectId: item.projectId,
        status,
        sent: result.sent,
        failed: result.failed,
      });
    } catch (dbErr) {
      this.logger.error("failed to record notification delivery into store", {
        deliveryId: item.deliveryId,
        projectId: item.projectId,
        error: dbErr,
      });
    }
  }

  /**
   * Drains remaining items in the in-memory queue (useful for testing and graceful shutdown).
   */
  async drain(_projectId?: string): Promise<void> {
    while (this.queueBuffer.length > 0 || this.activeWorkers > 0) {
      await this.processNext();
      if (this.queueBuffer.length === 0 && this.activeWorkers === 0) break;
      await new Promise((r) => setTimeout(r, 5));
    }
  }

  get pendingCount(): number {
    return this.queueBuffer.length;
  }
}
