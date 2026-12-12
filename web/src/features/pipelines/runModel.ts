import type {
  PipelineActionRecord,
  PipelineHumanWait,
  PipelineNodeRunRecord,
  PipelineNodeSnapshot,
  PipelineRunDetail,
  PipelineRunRecord,
} from "@/api/types";
import { isFinalRunStatus, isFlowOpen } from "@/queries/pipelines";

export interface RunTiming {
  startedAt: string;
  finishedAt?: string | undefined;
  running: boolean;
}

/** A failed run stops its clock at the failed attempt's end and restarts it on retry. */
export function runTiming(run: PipelineRunRecord, active?: PipelineNodeRunRecord): RunTiming {
  const failed = run.status === "failed";
  return {
    startedAt: run.createdAt,
    finishedAt: run.finishedAt ?? (failed ? active?.finishedAt : undefined),
    running: !failed && !isFinalRunStatus(run.status),
  };
}

export function nodeRunning(nodeRun: PipelineNodeRunRecord): boolean {
  return (
    nodeRun.status !== "failed" && nodeRun.status !== "completed" && nodeRun.status !== "cancelled"
  );
}

/** The run's topology, falling back to the nodes its attempts name for runs without a snapshot. */
export function runNodes(detail: PipelineRunDetail): PipelineNodeSnapshot[] {
  const snapshot = detail.revision?.nodesSnapshot;
  if (snapshot && snapshot.length > 0) return snapshot;
  const seen = new Map<string, PipelineNodeSnapshot>();
  for (const nr of detail.nodeRuns) {
    if (seen.has(nr.nodeId)) continue;
    seen.set(nr.nodeId, {
      id: nr.nodeId,
      name: nr.nodeId,
      executor: nr.executorType,
      gate: "auto",
      allowPrev: false,
      prevTargets: [],
      maxLoops: 0,
      allowFinish: false,
    });
  }
  return [...seen.values()];
}

/** Each node's attempts, oldest first. */
export function attemptsByNode(
  nodeRuns: readonly PipelineNodeRunRecord[],
): Map<string, PipelineNodeRunRecord[]> {
  const byNode = new Map<string, PipelineNodeRunRecord[]>();
  for (const nr of nodeRuns.toSorted((a, b) => a.sequence - b.sequence)) {
    byNode.set(nr.nodeId, [...(byNode.get(nr.nodeId) ?? []), nr]);
  }
  return byNode;
}

export function activeNodeRun(detail: PipelineRunDetail): PipelineNodeRunRecord | undefined {
  return detail.nodeRuns.find((nr) => nr.nodeRunId === detail.run.activeNodeRunId);
}

/** What the run waits for a person to do, if it does. */
export function humanWaitOf(detail: PipelineRunDetail): PipelineHumanWait | undefined {
  return detail.run.status === "waiting_human" ? activeNodeRun(detail)?.humanWait : undefined;
}

/** True when the user is already looking at the currently active node attempt. */
export function isViewingActiveNode(detail: PipelineRunDetail, view: RunView): boolean {
  return (
    view.kind === "node" &&
    detail.run.activeNodeRunId !== undefined &&
    view.nodeRun.nodeRunId === detail.run.activeNodeRunId
  );
}

/**
 * True when the user is viewing the active human node while it waits for a person.
 * In that view the node canvas renders the inline decision form directly, so the top banner hides.
 */
export function isViewingActiveHumanNode(detail: PipelineRunDetail, view: RunView): boolean {
  return (
    isViewingActiveNode(detail, view) &&
    view.kind === "node" &&
    view.nodeRun.executorType === "human" &&
    humanWaitOf(detail) !== undefined
  );
}

/** Display name of the currently active node, if any. */
export function activeStageName(detail: PipelineRunDetail): string | undefined {
  const active = activeNodeRun(detail);
  const nodeId = active?.nodeId ?? detail.run.currentNodeId;
  if (!nodeId) return undefined;
  return runNodes(detail).find((n) => n.id === nodeId)?.name ?? nodeId;
}

/** Collapses multi-line wait copy into a single-line preview for the collapsed top banner. */
export function waitPreviewLine(text?: string | undefined): string | undefined {
  const clean = text?.trim().replace(/\s+/g, " ");
  return clean || undefined;
}

export interface RunPermissions {
  approve: boolean;
  /** Only an agent can rework what it proposed. */
  revise: boolean;
  respond: boolean;
  reject: boolean;
  retry: boolean;
  signal: boolean;
  finish: boolean;
  cancel: boolean;
}

export function runPermissions(detail: PipelineRunDetail): RunPermissions {
  const { run } = detail;
  const wait = humanWaitOf(detail);
  const active = activeNodeRun(detail);
  const node = runNodes(detail).find((n) => n.id === run.currentNodeId);
  const open = isFlowOpen(run.status);
  return {
    approve: wait?.kind === "approval",
    revise: wait?.kind === "approval" && active?.executorType === "agent",
    respond: wait?.kind === "input",
    reject: wait !== undefined && Boolean(node?.allowPrev && node.prevTargets.length > 0),
    retry: run.status === "failed",
    signal: run.status === "waiting",
    finish: open,
    cancel: open,
  };
}

export type RunView = { kind: "overview" } | { kind: "node"; nodeRun: PipelineNodeRunRecord };

/**
 * What the run page shows. `?node=` picks an attempt or `overview`; without it the page follows
 * the active attempt while the flow is open, and shows the overview once it has ended.
 */
export function selectView(detail: PipelineRunDetail, nodeParam: string | null): RunView {
  if (nodeParam === "overview") return { kind: "overview" };
  const picked = nodeParam ? detail.nodeRuns.find((nr) => nr.nodeRunId === nodeParam) : undefined;
  if (picked) return { kind: "node", nodeRun: picked };
  const active = activeNodeRun(detail);
  if (active && isFlowOpen(detail.run.status)) return { kind: "node", nodeRun: active };
  return { kind: "overview" };
}

export interface RunLink {
  url: string;
  label: string;
}

function isHttpUrl(value: unknown): value is string {
  return typeof value === "string" && /^https?:\/\/\S+$/i.test(value.trim());
}

function labelFor(key: string, data: Record<string, unknown>): string {
  if (/^pr[-_]?url$/i.test(key) && typeof data.prNumber === "number") return `PR #${data.prNumber}`;
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\burl\b/gi, "")
    .trim();
  if (!words) return "Link";
  return words
    .split(/\s+/)
    .map((w) => (w.length <= 2 ? w.toUpperCase() : w[0]!.toUpperCase() + w.slice(1)))
    .join(" ");
}

/**
 * The run's deliverables: its external link and every URL its nodes reported (newest first), and
 * the working branch if one was reported.
 */
export function runLinks(
  run: PipelineRunRecord,
  actions: readonly PipelineActionRecord[],
): { links: RunLink[]; branch?: string | undefined } {
  const links: RunLink[] = [];
  const seen = new Set<string>();
  let branch: string | undefined;
  const add = (url: string, label: string) => {
    const clean = url.trim();
    if (seen.has(clean)) return;
    seen.add(clean);
    links.push({ url: clean, label });
  };

  if (isHttpUrl(run.externalUrl)) add(run.externalUrl, run.externalKey?.trim() || "External link");

  const scan = (payload: Record<string, unknown> | undefined) => {
    if (!payload) return;
    if (!branch && typeof payload.branch === "string" && payload.branch.trim())
      branch = payload.branch.trim();
    if (Array.isArray(payload.links)) {
      for (const item of payload.links) {
        const record = item as Record<string, unknown> | null;
        if (record && isHttpUrl(record.url)) {
          add(
            record.url,
            typeof record.label === "string" && record.label.trim() ? record.label.trim() : "Link",
          );
        }
      }
    }
    for (const [key, value] of Object.entries(payload)) {
      if (isHttpUrl(value)) add(value, labelFor(key, payload));
    }
  };
  for (const action of actions.toReversed()) {
    scan(action.context.data);
    scan(action.context.metadata);
  }
  scan(run.data);
  scan(run.metadata);
  return { links, branch: branch ?? run.branchName };
}
