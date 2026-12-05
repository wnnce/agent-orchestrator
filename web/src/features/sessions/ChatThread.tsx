import { ArrowDown, Lock, MessageSquare } from "lucide-react";
import {
  useSessionApprovals,
  useSessionMessages,
  useSessionPhase,
  useSessionRunning,
} from "@/live/session";
import { useStickToBottom } from "@/lib/useStickToBottom";
import { useInterruptTurn, useSendTurn } from "@/queries/sessions";
import { Button } from "@/ui/Button";
import { EmptyState, Loading } from "@/ui/EmptyState";
import { ApprovalCard } from "./ApprovalCard";
import { Composer } from "./Composer";
import { MessageView } from "./MessageView";

/** A session's conversation, live. `readOnly` gives the reason it takes no messages. */
export function ChatThread({
  sessionId,
  readOnly,
}: {
  sessionId: string;
  readOnly?: string | undefined;
}) {
  const phase = useSessionPhase(sessionId);
  const messages = useSessionMessages(sessionId);
  const running = useSessionRunning(sessionId);
  const approvals = useSessionApprovals(sessionId);
  const send = useSendTurn(sessionId);
  const interrupt = useInterruptTurn(sessionId);
  const { scrollRef, contentRef, away, scrollToBottom } = useStickToBottom<
    HTMLDivElement,
    HTMLDivElement
  >();
  const closed = readOnly ?? (phase === "ended" ? "This session has ended." : undefined);

  const handleSend = async (text: string) => {
    try {
      await send.mutateAsync(text);
      scrollToBottom("auto");
      return true;
    } catch {
      return false;
    }
  };

  const composer = (
    <Composer
      running={running}
      sending={send.isPending}
      onSend={handleSend}
      onStop={() => interrupt.mutate()}
    />
  );

  // Empty interactive session: center the greeting and floating composer like ChatGPT / Gemini.
  const centeredEmpty =
    phase !== "loading" &&
    phase !== "error" &&
    messages.length === 0 &&
    !closed &&
    approvals.length === 0;

  if (centeredEmpty) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col pb-safe">
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-4 pb-12 lg:px-6">
          <div className="flex w-full max-w-2xl flex-col items-center gap-5">
            <h2 className="text-heading font-semibold tracking-tight text-fg">
              What are we working on?
            </h2>
            <div className="w-full">{composer}</div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="relative min-h-0 flex-1">
        <div ref={scrollRef} className="absolute inset-0 overflow-y-auto overscroll-contain">
          <div
            ref={contentRef}
            className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 pt-5 pb-8 lg:px-6"
          >
            {phase === "loading" ? (
              <Loading label="Loading conversation" />
            ) : phase === "error" ? (
              <EmptyState
                title="Could not load the conversation"
                description="Check the service and reload the page."
              />
            ) : messages.length === 0 ? (
              <EmptyState icon={<MessageSquare />} title="No messages yet" />
            ) : (
              messages.map((message) => (
                <div key={message.id} className="offscreen-skip">
                  <MessageView message={message} />
                </div>
              ))
            )}
          </div>
        </div>

        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t from-canvas to-transparent" />

        {away && (
          <Button
            size="sm"
            icon={<ArrowDown />}
            onClick={() => scrollToBottom()}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border-border bg-surface-elevated shadow-md"
          >
            Latest
          </Button>
        )}
      </div>

      <div className="shrink-0 bg-canvas pb-safe">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-2.5 px-3 pt-1 pb-3 lg:px-6 lg:pb-4">
          {approvals.map((request) => (
            <ApprovalCard key={request.requestId} sessionId={sessionId} request={request} />
          ))}
          {closed ? (
            <div className="flex justify-center py-1">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-3.5 py-1.5 text-caption text-fg-muted">
                <Lock className="size-3 shrink-0 text-fg-faint" />
                <span>{closed}</span>
              </div>
            </div>
          ) : (
            composer
          )}
        </div>
      </div>
    </div>
  );
}
