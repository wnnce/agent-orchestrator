import { ShieldAlert } from "lucide-react";
import type { ApprovalRequest } from "@/live/session";
import { useResolveApproval } from "@/queries/sessions";
import { Button } from "@/ui/Button";

const ACTION_LABEL: Record<ApprovalRequest["actionType"], string> = {
  command: "Run a command",
  file_change: "Change files",
  tool_call: "Call a tool",
  custom: "Take an action",
};

/** The agent asks for permission; it waits until someone answers. */
export function ApprovalCard({
  sessionId,
  request,
}: {
  sessionId: string;
  request: ApprovalRequest;
}) {
  const resolve = useResolveApproval(sessionId);
  const decide = (decision: "approved" | "rejected") =>
    resolve.mutate({ requestId: request.requestId, decision });
  const detail =
    Object.keys(request.payload ?? {}).length > 0 ? JSON.stringify(request.payload, null, 2) : "";

  return (
    <div className="rounded-xl border border-warning-line/60 bg-warning-soft p-3.5 shadow-xs">
      <div className="flex items-center gap-2 text-small font-semibold text-warning-text">
        <ShieldAlert className="size-4" />
        {ACTION_LABEL[request.actionType]}?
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
          Approve
        </Button>
        <Button
          className="flex-1 lg:flex-none"
          loading={resolve.isPending && resolve.variables?.decision === "rejected"}
          disabled={resolve.isPending}
          onClick={() => decide("rejected")}
        >
          Deny
        </Button>
      </div>
    </div>
  );
}
