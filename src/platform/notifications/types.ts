import type { NotificationMessage } from "../../domain/notification.ts";
import type { OriginRef } from "../../domain/origin.ts";
import type { NotificationConfig, NotificationDeliveryDetail } from "../../domain/types.ts";
import type { TraceRef } from "../observability/telemetry.ts";

export type {
  NotificationField,
  NotificationLevel,
  NotificationLink,
  NotificationMessage,
} from "../../domain/notification.ts";
export type { NotificationDeliveryDetail } from "../../domain/types.ts";

export interface NotificationOptions {
  /**
   * Which of the project's channels to send to; all of them by default. A channel matches by its
   * `type` (`"feishu"`) or its `name` (`"ops-feishu"`). A channel limited to some `levels` gets
   * only those either way.
   */
  target?: "all" | string | string[] | undefined;
}

/** What `notify` did: the names of the channels the notification is on its way to. */
export interface NotificationReceipt {
  /** False when no channel matched, so nobody will receive it. */
  readonly queued: boolean;
  readonly deliveryId?: string | undefined;
  readonly targets: readonly string[];
}

export interface NotificationResult {
  total: number;
  sent: number;
  failed: number;
  details: NotificationDeliveryDetail[];
}

export interface NotificationProvider {
  readonly type: string;
  send(message: NotificationMessage, config: NotificationConfig): Promise<void>;
}

export interface EnqueuedNotification {
  readonly deliveryId: string;
  readonly projectId: string;
  readonly origin?: OriginRef | undefined;
  readonly targets: NotificationConfig[];
  readonly message: NotificationMessage;
  /** Whoever sent the notification; its delivery continues that trace. */
  readonly trace?: TraceRef | undefined;
}
