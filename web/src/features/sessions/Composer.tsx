import { ArrowUp, Loader2, Square } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { usePreferences } from "@/lib/preferences";

/** Max height of the auto-growing textarea before it scrolls internally (160px / max-h-40). */
const MAX_TEXTAREA_HEIGHT = 160;
/** Extra vertical growth (px) beyond one line before promoting from inline pill to stacked box. */
const MULTILINE_THRESHOLD = 6;
/** Character hysteresis so deleting near a wrap edge does not oscillate between layouts. */
const COLLAPSE_HYSTERESIS = 6;

/**
 * Adaptive floating composer modeled on ChatGPT:
 * - Single-line: compact full pill with the input and circular action button side-by-side.
 * - Multi-line: smoothly opens the bottom toolbar beneath a full-width input (capped at 160px)
 *   while keeping the same `<textarea>` node mounted so IME composition and caret stay intact.
 */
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
  const { t } = useI18n();
  const { preferences } = usePreferences();
  const [text, setText] = useState("");
  const [multiline, setMultiline] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const singleLineHeightRef = useRef<number | null>(null);
  const currentHeightRef = useRef<number | null>(null);
  /** Text length when soft-wrapping promoted to multiline; `null` when promoted by explicit `\n`. */
  const wrapLengthRef = useRef<number | null>(null);
  const composing = useRef(false);
  const canSend = text.trim().length > 0 && !running && !sending;

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;

    const applyHeight = (targetHeight: number, overflowing: boolean) => {
      const prevHeight = currentHeightRef.current;
      el.style.overflowY = overflowing ? "auto" : "hidden";
      if (prevHeight === null) {
        el.style.height = `${targetHeight}px`;
        currentHeightRef.current = targetHeight;
        return;
      }
      if (prevHeight === targetHeight) {
        el.style.height = `${targetHeight}px`;
        return;
      }
      // Restore previous numeric height without transitioning, then trigger a smooth CSS height transition.
      el.style.transition = "none";
      el.style.height = `${prevHeight}px`;
      void el.offsetHeight;
      el.style.transition = "";
      el.style.height = `${targetHeight}px`;
      currentHeightRef.current = targetHeight;
    };

    if (!text) {
      el.style.transition = "none";
      el.style.height = "auto";
      const natural = el.scrollHeight;
      if (singleLineHeightRef.current === null || !multiline) {
        singleLineHeightRef.current = natural;
      }
      const baseHeight = singleLineHeightRef.current;
      applyHeight(baseHeight, false);
      if (multiline) setMultiline(false);
      wrapLengthRef.current = null;
      return;
    }

    el.style.transition = "none";
    el.style.height = "auto";
    const scrollHeight = el.scrollHeight;
    const baseHeight = singleLineHeightRef.current ?? 36;
    const targetHeight = Math.max(baseHeight, Math.min(scrollHeight, MAX_TEXTAREA_HEIGHT));
    applyHeight(targetHeight, scrollHeight > MAX_TEXTAREA_HEIGHT);

    const hasNewline = text.includes("\n");
    const wrapped = scrollHeight > baseHeight + MULTILINE_THRESHOLD;

    if (!multiline && (hasNewline || wrapped)) {
      wrapLengthRef.current = !hasNewline && wrapped ? text.length : null;
      setMultiline(true);
    } else if (multiline && !hasNewline && !wrapped) {
      const wrapLen = wrapLengthRef.current;
      if (wrapLen === null || text.length <= Math.max(0, wrapLen - COLLAPSE_HYSTERESIS)) {
        wrapLengthRef.current = null;
        setMultiline(false);
      }
    }
  }, [text, multiline]);

  const send = async () => {
    if (!canSend) return;
    if (await onSend(text.trim())) setText("");
  };

  return (
    <form
      className={cn(
        "relative flex flex-col border border-border-subtle bg-surface-elevated shadow-composer transition-[border-color,box-shadow,border-radius,padding] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] focus-within:border-border focus-within:shadow-composer-focus",
        multiline ? "rounded-[22px] px-3 pt-2.5 pb-2" : "rounded-3xl py-1.5 pr-1.5 pl-5",
      )}
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <textarea
        ref={textareaRef}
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
          if (coarse || composing.current || e.nativeEvent.isComposing) return;
          const shouldSend =
            preferences.sendKey === "mod-enter"
              ? e.key === "Enter" && (e.ctrlKey || e.metaKey)
              : e.key === "Enter" && !e.shiftKey;
          if (shouldSend) {
            e.preventDefault();
            void send();
          }
        }}
        rows={1}
        placeholder={running ? t("sessions.composerWorking") : t("sessions.composerPlaceholder")}
        aria-label={t("sessions.composerAria")}
        className={cn(
          "max-h-40 min-h-9 w-full resize-none bg-transparent py-1.5 text-body text-fg transition-[height] duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] outline-none placeholder:text-fg-faint lg:py-2",
          multiline ? "px-1.5" : "pr-11",
        )}
      />

      <div
        aria-hidden={!multiline}
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
          multiline ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
      >
        <div className="overflow-hidden">
          <div className="flex h-10 items-center pr-11 pl-1.5">
            <span className="hidden text-micro text-fg-faint select-none lg:inline">
              {running
                ? t("sessions.composerWorkingHint")
                : preferences.sendKey === "mod-enter"
                  ? t("sessions.composerHintModEnter")
                  : t("sessions.composerHintEnter")}
            </span>
          </div>
        </div>
      </div>

      <div
        className={cn(
          "absolute transition-[right,bottom] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
          multiline ? "right-2.5 bottom-2" : "right-1.5 bottom-1.5",
        )}
      >
        {running ? (
          <button
            type="button"
            onClick={onStop}
            aria-label={t("common.stop")}
            title={t("common.stop")}
            className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-accent text-on-accent transition-all duration-150 outline-none hover:bg-accent-hover focus-visible:ring-2 focus-visible:ring-focus/25 active:scale-95"
          >
            <Square className="size-3 fill-current" />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!canSend}
            aria-label={t("common.send")}
            title={t("common.send")}
            className={cn(
              "inline-flex size-9 shrink-0 items-center justify-center rounded-full transition-all duration-150 outline-none focus-visible:ring-2 focus-visible:ring-focus/25",
              canSend
                ? "cursor-pointer bg-accent text-on-accent hover:bg-accent-hover active:scale-95"
                : "cursor-not-allowed bg-muted text-fg-faint",
            )}
          >
            {sending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <ArrowUp className="size-4 stroke-[2.25]" />
            )}
          </button>
        )}
      </div>
    </form>
  );
}
