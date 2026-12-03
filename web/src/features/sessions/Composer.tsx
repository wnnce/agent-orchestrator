import { ArrowUp, Square } from "lucide-react";
import { useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { IconButton } from "@/ui/IconButton";

/** The message box: grows with its text; Enter sends on desktop, the button sends on phones. */
export function Composer({
  running,
  sending,
  onSend,
  onStop,
}: {
  running: boolean;
  sending: boolean;
  onSend: (text: string) => Promise<boolean>;
  onStop: () => void;
}) {
  const [text, setText] = useState("");
  const composing = useRef(false);
  const canSend = text.trim().length > 0 && !running && !sending;

  const send = async () => {
    if (!canSend) return;
    if (await onSend(text.trim())) setText("");
  };

  return (
    <form
      className="flex items-end gap-2 rounded-lg border border-border bg-surface p-1.5 transition-colors focus-within:border-border-strong"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
        onKeyDown={(e) => {
          const coarse = window.matchMedia("(pointer: coarse)").matches;
          if (
            e.key === "Enter" &&
            !e.shiftKey &&
            !coarse &&
            !composing.current &&
            !e.nativeEvent.isComposing
          ) {
            e.preventDefault();
            void send();
          }
        }}
        rows={1}
        placeholder={running ? "The agent is working…" : "Message the agent"}
        aria-label="Message"
        className="field-sizing-content max-h-48 min-h-control flex-1 resize-none bg-transparent px-2.5 py-2 text-fg outline-none placeholder:text-fg-faint"
      />
      {running ? (
        <IconButton
          label="Stop"
          icon={<Square className="fill-current" />}
          variant="secondary"
          onClick={onStop}
        />
      ) : (
        <IconButton
          label="Send"
          type="submit"
          icon={<ArrowUp />}
          variant="primary"
          disabled={!canSend}
          className={cn(!canSend && "opacity-40")}
        />
      )}
    </form>
  );
}
