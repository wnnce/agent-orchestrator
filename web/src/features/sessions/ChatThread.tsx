import { ArrowDown, MessageSquare } from "lucide-react";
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

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="relative min-h-0 flex-1">
        <div ref={scrollRef} className="absolute inset-0 overflow-y-auto overscroll-contain">
          <div
            ref={contentRef}
            className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-5 lg:px-6"
          >
            {phase === "loading" ? (
              <Loading label="Loading conversation" />
            ) : phase === "error" ? (
              <EmptyState
                title="Could not load the conversation"
                description="Check the service and reload the page."
              />
            ) : messages.length === 0 ? (
              <EmptyState
                icon={<MessageSquare />}
                title="No messages yet"
                description={closed ? undefined : "Say what you want done."}
              />
            ) : (
              messages.map((message) => (
                <div key={message.id} className="offscreen-skip">
                  <MessageView message={message} />
                </div>
              ))
            )}
          </div>
        </div>

        {away && (
          <Button
            size="sm"
            icon={<ArrowDown />}
            onClick={() => scrollToBottom()}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-md"
          >
            Latest
          </Button>
        )}
      </div>

      <div className="shrink-0 border-t border-border-subtle bg-canvas pb-safe">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-2 px-3 py-2 lg:px-6 lg:py-3">
          {approvals.map((request) => (
            <ApprovalCard key={request.requestId} sessionId={sessionId} request={request} />
          ))}
          {closed ? (
            <p className="py-2 text-center text-small text-fg-muted">{closed}</p>
          ) : (
            <Composer
              running={running}
              sending={send.isPending}
              onSend={async (text) => {
                try {
                  await send.mutateAsync(text);
                  scrollToBottom("auto");
                  return true;
                } catch {
                  return false;
                }
              }}
              onStop={() => interrupt.mutate()}
            />
          )}
        </div>
      </div>
    </div>
  );
}
