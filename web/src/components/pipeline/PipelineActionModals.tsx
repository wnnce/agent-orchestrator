import React, { useEffect, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, m } from "motion/react";
import {
  AlertTriangle,
  CheckCircle2,
  CircleStop,
  Loader2,
  MessageSquareText,
  PenLine,
  RotateCcw,
  Undo2,
  X,
  XOctagon,
} from "lucide-react";
import { toast } from "sonner";
import { ApiError, pipelinesApi } from "../../api";
import { refreshPipelineRun } from "../../hooks/pipelineRunSync";
import { queryKeys } from "../../queries";
import type {
  PipelineInputField,
  PipelineNodeRunRecord,
  PipelineNodeSnapshot,
  PipelineRunRecord,
} from "../../types";
import { EASE_OUT_EXPO } from "../../utils/motion";
import { DynamicInputFields } from "./DynamicInputForm";
import {
  createInitialFormDraft,
  validateFormDraft,
  type DynamicFormDraft,
} from "./dynamicInputFormState";

export type PipelineActionModalKind =
  "approve" | "respond" | "revise" | "reject" | "retry" | "finish" | "cancel";

interface PipelineActionModalProps {
  kind: PipelineActionModalKind | null;
  run: PipelineRunRecord;
  currentNode?: PipelineNodeSnapshot;
  activeNodeRun?: PipelineNodeRunRecord;
  nodes: PipelineNodeSnapshot[];
  onClose: () => void;
}

export function PipelineActionModal({
  kind,
  run,
  currentNode,
  activeNodeRun,
  nodes,
  onClose,
}: PipelineActionModalProps) {
  const qc = useQueryClient();
  const [humanNote, setHumanNote] = useState("");
  const [summary, setSummary] = useState("");
  const [reason, setReason] = useState("");
  const [feedback, setFeedback] = useState("");
  const [targetNodeId, setTargetNodeId] = useState("");
  const [preserveStepState, setPreserveStepState] = useState(true);
  const [formDraft, setFormDraft] = useState<DynamicFormDraft>({});
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  const prevTargets = currentNode?.prevTargets ?? [];
  const isTsNode = activeNodeRun?.executorType === "ts" || currentNode?.executor === "ts";
  const humanWait = activeNodeRun?.humanWait;
  const proposal = humanWait?.kind === "approval" ? humanWait.proposal : undefined;
  const stoppedPrev = proposal?.action === "prev" ? proposal : undefined;

  const modalFields = useMemo<readonly PipelineInputField[]>(() => {
    if (kind === "approve" && proposal?.action === "next") return proposal.fields ?? [];
    if (kind === "respond" && humanWait?.kind === "input") return humanWait.fields;
    return [];
  }, [kind, humanWait, proposal]);

  const actionMutation = useMutation({
    mutationFn: async (payload: {
      actionKind: PipelineActionModalKind;
      values?: Record<string, unknown>;
    }): Promise<PipelineRunRecord> => {
      const { actionKind, values } = payload;
      if (actionKind === "approve") {
        return pipelinesApi.approveRun(run.runId, {
          humanNote: humanNote.trim() || undefined,
          data: values,
          actorId: "studio-ui",
        });
      }
      if (actionKind === "respond") {
        return pipelinesApi.respondToRun(run.runId, {
          values: values ?? {},
          actorId: "studio-ui",
        });
      }
      if (actionKind === "revise") {
        return pipelinesApi.reviseRun(run.runId, {
          feedback: feedback.trim(),
          actorId: "studio-ui",
        });
      }
      if (actionKind === "reject") {
        return pipelinesApi.rejectRun(run.runId, {
          reason: reason.trim(),
          feedback: feedback.trim(),
          targetNodeId: targetNodeId || undefined,
          actorId: "studio-ui",
        });
      }
      if (actionKind === "retry") {
        return pipelinesApi.retryRun(run.runId, {
          preserveStepState: isTsNode ? preserveStepState : undefined,
          actorId: "studio-ui",
        });
      }
      if (actionKind === "finish") {
        return pipelinesApi.finishRun(run.runId, {
          summary: summary.trim(),
          reason: reason.trim() || undefined,
          actorId: "studio-ui",
        });
      }
      return pipelinesApi.cancelRun(run.runId, {
        reason: reason.trim() || undefined,
        actorId: "studio-ui",
      });
    },
    onSuccess: async (updated, { actionKind }) => {
      if (actionKind === "approve") toast.success("Approved");
      else if (actionKind === "respond") toast.success("Response submitted — resuming node");
      else if (actionKind === "revise") toast.success("Sent back to the agent");
      else if (actionKind === "reject") toast.success("Rejected — routed back for rework");
      else if (actionKind === "retry") toast.success("Retry queued");
      else if (actionKind === "finish") toast.success("Pipeline run finished");
      else toast.success("Pipeline run cancelled");

      await Promise.all([
        refreshPipelineRun(qc, updated.runId),
        qc.invalidateQueries({
          queryKey: queryKeys.pipelineRunsScope(updated.projectId, updated.pipelineId),
        }),
        qc.invalidateQueries({ queryKey: queryKeys.pipelines(updated.projectId) }),
      ]);
      onClose();
    },
    onError: (err: unknown) => {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Operation failed";
      toast.error(msg);
    },
  });

  const submitting = actionMutation.isPending;

  useEffect(() => {
    if (!kind) return;
    setHumanNote("");
    setSummary("");
    setReason("");
    setFeedback("");
    setTargetNodeId(stoppedPrev?.targetNodeId ?? prevTargets[0] ?? "");
    setPreserveStepState(true);
    setFormDraft(createInitialFormDraft(modalFields));
    setFormErrors({});
  }, [kind, currentNode?.id, activeNodeRun?.nodeRunId]);

  useEffect(() => {
    if (!kind) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !submitting) {
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [kind, submitting, onClose]);

  const handleFieldChange = (name: string, value: string | string[] | boolean) => {
    setFormDraft((prev) => ({ ...prev, [name]: value }));
    setFormErrors((prev) => {
      if (!prev[name]) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!kind || submitting) return;

    if (kind === "revise" && !feedback.trim()) {
      toast.error("Please tell the agent what to change");
      return;
    }
    if (kind === "reject" && (!reason.trim() || !feedback.trim())) {
      toast.error("Please provide both a rejection reason and feedback");
      return;
    }
    if (kind === "finish" && !summary.trim()) {
      toast.error("Please provide a summary of how the run ends");
      return;
    }

    if ((kind === "respond" || kind === "approve") && modalFields.length > 0) {
      const validated = validateFormDraft(modalFields, formDraft);
      if (!validated.valid) {
        setFormErrors(validated.errors);
        return;
      }
      actionMutation.mutate({ actionKind: kind, values: validated.values });
      return;
    }

    actionMutation.mutate({ actionKind: kind });
  };

  const nodeNameById = (id: string) => nodes.find((n) => n.id === id)?.name ?? id;

  return (
    <AnimatePresence>
      {kind && (
        <m.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          onClick={() => !submitting && onClose()}
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <m.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[var(--radius-lg)] bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-xl overflow-hidden"
          >
            {/* Header */}
            <div className="px-5 py-3.5 border-b border-[var(--border-default)] bg-[var(--bg-card)] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                {kind === "approve" && (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                )}
                {kind === "respond" && (
                  <MessageSquareText className="w-4 h-4 text-indigo-500 shrink-0" />
                )}
                {kind === "revise" && <PenLine className="w-4 h-4 text-sky-500 shrink-0" />}
                {kind === "reject" && <Undo2 className="w-4 h-4 text-amber-500 shrink-0" />}
                {kind === "retry" && <RotateCcw className="w-4 h-4 text-blue-500 shrink-0" />}
                {kind === "finish" && <CircleStop className="w-4 h-4 text-teal-500 shrink-0" />}
                {kind === "cancel" && <XOctagon className="w-4 h-4 text-red-500 shrink-0" />}
                <h2 className="text-sm font-semibold text-[var(--text-primary)] truncate">
                  {kind === "approve" && (stoppedPrev ? "Allow Sending Back" : "Approve & Advance")}
                  {kind === "respond" && "Provide Requested Input"}
                  {kind === "revise" && "Send Back to the Agent"}
                  {kind === "reject" && "Reject & Send Back"}
                  {kind === "retry" && "Retry Failed Node"}
                  {kind === "finish" && "Finish Pipeline Run"}
                  {kind === "cancel" && "Cancel Pipeline Run"}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => !submitting && onClose()}
                className="w-7 h-7 rounded-[var(--radius-sm)] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit}>
              <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
                {kind === "approve" && (
                  <>
                    {stoppedPrev ? (
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                        Let{" "}
                        <span className="font-mono font-medium text-[var(--text-primary)]">
                          {currentNode?.name ?? run.currentNodeId}
                        </span>{" "}
                        send the work back to{" "}
                        <span className="font-mono font-medium text-[var(--text-primary)]">
                          {nodeNameById(stoppedPrev.targetNodeId)}
                        </span>{" "}
                        past the loop limit ({stoppedPrev.loop.edge}: {stoppedPrev.loop.count}/
                        {stoppedPrev.loop.max}), with the feedback it gave.
                      </p>
                    ) : (
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                        Approve node{" "}
                        <span className="font-mono font-medium text-[var(--text-primary)]">
                          {currentNode?.name ?? run.currentNodeId}
                        </span>{" "}
                        and advance the run to the next stage.
                      </p>
                    )}
                    {modalFields.length > 0 && (
                      <DynamicInputFields
                        fields={modalFields}
                        draft={formDraft}
                        errors={formErrors}
                        disabled={submitting}
                        onChange={handleFieldChange}
                      />
                    )}
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-primary)] mb-1.5">
                        Approval Note{" "}
                        <span className="text-[var(--text-muted)] font-normal">(optional)</span>
                      </label>
                      <textarea
                        rows={3}
                        value={humanNote}
                        onChange={(e) => setHumanNote(e.target.value)}
                        placeholder="Optional guidance or notes forwarded to the next node..."
                        autoFocus={modalFields.length === 0}
                        className="w-full px-3 py-2 rounded-[var(--radius-sm)] text-xs bg-[var(--bg-input)] border border-[var(--border-default)] focus:border-[var(--border-focus)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors resize-y"
                      />
                    </div>
                  </>
                )}

                {kind === "respond" && (
                  <>
                    {humanWait?.kind === "input" && (
                      <div className="p-3 rounded-[var(--radius-sm)] bg-indigo-500/8 border border-indigo-500/20 text-xs text-[var(--text-primary)] leading-relaxed">
                        {humanWait.question}
                      </div>
                    )}
                    <DynamicInputFields
                      fields={modalFields}
                      draft={formDraft}
                      errors={formErrors}
                      disabled={submitting}
                      onChange={handleFieldChange}
                    />
                  </>
                )}

                {kind === "revise" && (
                  <>
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                      {stoppedPrev
                        ? `Instead of sending the work back to ${nodeNameById(stoppedPrev.targetNodeId)}, the agent reconsiders with your feedback and invokes a flow action again.`
                        : "The agent continues this node with your feedback and invokes a flow action again."}
                    </p>
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-primary)] mb-1.5">
                        Feedback <span className="text-red-500">*</span>
                      </label>
                      <textarea
                        rows={4}
                        value={feedback}
                        onChange={(e) => setFeedback(e.target.value)}
                        placeholder="What the agent should change or consider..."
                        autoFocus
                        className="w-full px-3 py-2 rounded-[var(--radius-sm)] text-xs bg-[var(--bg-input)] border border-[var(--border-default)] focus:border-[var(--border-focus)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors resize-y"
                      />
                    </div>
                  </>
                )}

                {kind === "reject" && (
                  <>
                    {prevTargets.length > 0 && (
                      <div>
                        <label className="block text-xs font-medium text-[var(--text-primary)] mb-1.5">
                          Target Rework Node
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                          {prevTargets.map((id) => {
                            const selected = targetNodeId === id;
                            return (
                              <button
                                key={id}
                                type="button"
                                onClick={() => setTargetNodeId(id)}
                                className={`px-2.5 py-1.5 rounded-[var(--radius-sm)] text-xs font-mono border transition-colors cursor-pointer ${
                                  selected
                                    ? "bg-[var(--bg-surface-elevated)] border-[var(--border-focus)] text-[var(--text-primary)] font-semibold"
                                    : "bg-[var(--bg-card)] border-[var(--border-default)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                                }`}
                              >
                                {nodeNameById(id)}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-primary)] mb-1.5">
                        Reason <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="Short summary of why this stage is rejected"
                        autoFocus
                        className="w-full px-3 py-2 rounded-[var(--radius-sm)] text-xs bg-[var(--bg-input)] border border-[var(--border-default)] focus:border-[var(--border-focus)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-primary)] mb-1.5">
                        Actionable Feedback <span className="text-red-500">*</span>
                      </label>
                      <textarea
                        rows={4}
                        value={feedback}
                        onChange={(e) => setFeedback(e.target.value)}
                        placeholder="Detailed feedback passed to the rework node..."
                        className="w-full px-3 py-2 rounded-[var(--radius-sm)] text-xs bg-[var(--bg-input)] border border-[var(--border-default)] focus:border-[var(--border-focus)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors resize-y"
                      />
                    </div>
                  </>
                )}

                {kind === "retry" && (
                  <>
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                      Re-queue node{" "}
                      <span className="font-mono font-medium text-[var(--text-primary)]">
                        {currentNode?.name ?? run.currentNodeId}
                      </span>{" "}
                      with a new execution attempt.
                    </p>
                    {isTsNode && (
                      <label className="flex items-start gap-2.5 p-3 rounded-[var(--radius-sm)] bg-[var(--bg-card)] border border-[var(--border-default)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={preserveStepState}
                          onChange={(e) => setPreserveStepState(e.target.checked)}
                          className="mt-0.5 accent-[var(--primary)] cursor-pointer"
                        />
                        <div className="space-y-0.5">
                          <div className="text-xs font-medium text-[var(--text-primary)]">
                            Preserve cached step state
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                            Keep completed <code className="font-mono">ctx.step</code> &{" "}
                            <code className="font-mono">waitUntil</code> results so side effects
                            (like creating a PR) are not re-executed.
                          </div>
                        </div>
                      </label>
                    )}
                  </>
                )}

                {kind === "finish" && (
                  <>
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                      End the run at{" "}
                      <span className="font-mono font-medium text-[var(--text-primary)]">
                        {currentNode?.name ?? run.currentNodeId}
                      </span>{" "}
                      because it has reached its conclusion. The remaining nodes are skipped, its
                      cleanups run, and the run completes.
                    </p>
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-primary)] mb-1.5">
                        Summary <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={summary}
                        onChange={(e) => setSummary(e.target.value)}
                        placeholder="e.g. Already fixed on main"
                        autoFocus
                        className="w-full px-3 py-2 rounded-[var(--radius-sm)] text-xs bg-[var(--bg-input)] border border-[var(--border-default)] focus:border-[var(--border-focus)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-primary)] mb-1.5">
                        Reason{" "}
                        <span className="text-[var(--text-muted)] font-normal">(optional)</span>
                      </label>
                      <input
                        type="text"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="Why there is no point in going on"
                        className="w-full px-3 py-2 rounded-[var(--radius-sm)] text-xs bg-[var(--bg-input)] border border-[var(--border-default)] focus:border-[var(--border-focus)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors"
                      />
                    </div>
                  </>
                )}

                {kind === "cancel" && (
                  <>
                    <div className="flex items-start gap-2.5 p-3 rounded-[var(--radius-sm)] bg-red-500/8 border border-red-500/20 text-xs text-red-700 dark:text-red-300">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-500" />
                      <div className="leading-relaxed">
                        Cancelling gives the run up: it stops any active node execution, runs the
                        run's cleanups, and removes the shared git worktree. This cannot be undone.
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-primary)] mb-1.5">
                        Reason{" "}
                        <span className="text-[var(--text-muted)] font-normal">(optional)</span>
                      </label>
                      <input
                        type="text"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="e.g. Superseded by another PR"
                        autoFocus
                        className="w-full px-3 py-2 rounded-[var(--radius-sm)] text-xs bg-[var(--bg-input)] border border-[var(--border-default)] focus:border-[var(--border-focus)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors"
                      />
                    </div>
                  </>
                )}
              </div>

              {/* Footer */}
              <div className="px-5 py-3.5 border-t border-[var(--border-default)] bg-[var(--bg-card)] flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => !submitting && onClose()}
                  disabled={submitting}
                  className="px-3.5 py-1.5 rounded-[var(--radius-sm)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-default)] transition-colors cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={
                    submitting ||
                    (kind === "revise" && !feedback.trim()) ||
                    (kind === "reject" && (!reason.trim() || !feedback.trim())) ||
                    (kind === "finish" && !summary.trim())
                  }
                  className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-[var(--radius-sm)] text-xs font-medium transition-opacity disabled:opacity-40 cursor-pointer ${
                    kind === "cancel"
                      ? "bg-red-600 text-white hover:bg-red-700"
                      : kind === "approve"
                        ? "bg-emerald-600 text-white hover:bg-emerald-700"
                        : kind === "respond"
                          ? "bg-indigo-600 text-white hover:bg-indigo-700"
                          : kind === "revise"
                            ? "bg-sky-600 text-white hover:bg-sky-700"
                            : kind === "finish"
                              ? "bg-teal-600 text-white hover:bg-teal-700"
                              : kind === "reject"
                                ? "bg-amber-600 text-white hover:bg-amber-700"
                                : "bg-[var(--primary)] text-[var(--text-inverted)] hover:opacity-90"
                  }`}
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {kind === "approve" && "Confirm Approval"}
                    {kind === "respond" && "Submit Response"}
                    {kind === "revise" && "Send Feedback"}
                    {kind === "reject" && "Confirm Rejection"}
                    {kind === "retry" && "Start Retry"}
                    {kind === "finish" && "Finish Run"}
                    {kind === "cancel" && "Cancel Pipeline"}
                  </span>
                </button>
              </div>
            </form>
          </m.div>
        </m.div>
      )}
    </AnimatePresence>
  );
}
