import type { SessionRoute, SessionStatus } from "@/api/types";
import { shortId } from "@/lib/formatters";
import { type MessageKey, t } from "@/lib/i18n";

export type SessionGroup = "active" | "idle" | "suspended" | "closed";

const GROUP: Record<SessionStatus, SessionGroup> = {
  active: "active",
  idle: "idle",
  suspended: "suspended",
  closing: "closed",
  closed: "closed",
  archived: "closed",
  failed: "closed",
};

export function sessionGroup(status: SessionStatus): SessionGroup {
  return GROUP[status];
}

export function sessionTitle(session: Pick<SessionRoute, "title" | "sessionId">): string {
  return session.title?.trim() || t("sessions.untitled", { id: shortId(session.sessionId) });
}

/** Runtime, model and where the session came from, for a row's second line. */
export function sessionMeta(session: SessionRoute): string {
  return [
    session.runtime,
    session.model,
    session.externalChannel ?? session.source,
    shortId(session.sessionId),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Why a session cannot take messages, or undefined when it can. */
export function readOnlyReasonKey(session: SessionRoute | undefined): MessageKey | undefined {
  if (!session) return undefined;
  if (session.source === "task") return "sessions.readOnlyTask";
  if (
    session.status === "archived" ||
    session.status === "closed" ||
    session.status === "closing"
  ) {
    return "sessions.readOnlyEnded";
  }
  if (session.deletedAt) return "sessions.readOnlyDeleted";
  return undefined;
}
