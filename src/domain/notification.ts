export const NOTIFICATION_LEVELS = ["info", "success", "warning", "error"] as const;
export type NotificationLevel = (typeof NOTIFICATION_LEVELS)[number];

/** A short fact shown next to the others, e.g. the node and status of a run. */
export interface NotificationField {
  readonly label: string;
  readonly value: string;
}

/** A link shown as a button where the channel has them. */
export interface NotificationLink {
  readonly label: string;
  readonly url: string;
}

/**
 * What a notification says. Each channel renders it natively; none of the parts but the title is
 * required, and a channel shows every part it is given.
 */
export interface NotificationMessage {
  readonly title: string;
  /** Colors the card or badge; `info` when absent. Channels can be limited to some levels. */
  readonly level?: NotificationLevel | undefined;
  /** One line under the title. */
  readonly summary?: string | undefined;
  readonly fields?: readonly NotificationField[] | undefined;
  /** Markdown. Prefer `fields` to tables, which not every channel can show. */
  readonly body?: string | undefined;
  readonly links?: readonly NotificationLink[] | undefined;
  /** Not shown; carried to webhooks and the delivery record. */
  readonly metadata?: Readonly<Record<string, unknown>> | undefined;
}
