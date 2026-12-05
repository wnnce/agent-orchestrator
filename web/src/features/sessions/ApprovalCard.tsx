import { ShieldAlert } from "lucide-react";
import { type MessageKey, useI18n } from "@/lib/i18n";
import type { ApprovalRequest } from "@/live/session";
import { useResolveApproval } from "@/queries/sessions";
import { Button } from "@/ui/Button";

const ACTION_LABEL_KEY: Record<ApprovalRequest["actionType"], MessageKey> = {
  command: "sessions.approvalRunCommand",
  file_change: "sessions.approvalFileChange",
  tool_call: "sessions.approvalToolCall",
  custom: "sessions.approvalCustomAction",
};

/** The agent asks for permission; it waits until someone answers. */
export function ApprovalCard({
  sessionId,
  request,
}: {
  sessionId: string;
  request: ApprovalRequest;
}) {
  const { t } = useI18n();
  const resolve = useResolveApproval(sessionId);
  const decide = (decision: "approved" | "rejected") =>
    resolve.mutate({ requestId: request.requestId, decision });
  const detail =
    Object.keys(request.payload ?? {}).length > 0 ? JSON.stringify(request.payload, null, 2) : "";

  return (
    <div className="rounded-xl border border-warning-line/60 bg-warning-soft p-3.5 shadow-xs">
      <div className="flex items-center gap-2 text-small font-semibold text-warning-text">
        <ShieldAlert className="size-4" />
        {t(ACTION_LABEL_KEY[request.actionType])}
      </div>
      <p className="mt-1 text-body break-words text-fg">{request.description}</p>
      {detail && (
        <pre className="mt-2 max-h-40 overflow-auto rounded-sm bg-surface/70 p-2 font-mono text-caption text-fg-muted">
          {detail}
        </pre>
      )}
      <div className="mt-3 flex gap-2">
        <Button
          className="flex-1 lg:flex-none"
          variant="primary"
          loading={resolve.isPending && resolve.variables?.decision === "approved"}
          disabled={resolve.isPending}
          onClick={() => decide("approved")}
        >
          {t("sessions.approve")}
        </Button>
        <Button
          className="flex-1 lg:flex-none"
          loading={resolve.isPending && resolve.variables?.decision === "rejected"}
          disabled={resolve.isPending}
          onClick={() => decide("rejected")}
        >
          {t("sessions.deny")}
        </Button>
      </div>
    </div>
  );
}
