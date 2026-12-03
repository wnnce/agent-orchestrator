import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import { useCopyFeedback } from "@/lib/clipboard";
import { IconButton } from "./IconButton";

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const { copied, copy } = useCopyFeedback(1600);
  return (
    <IconButton
      label={copied ? "Copied" : label}
      size="sm"
      icon={copied ? <Check className="text-success-text" /> : <Copy />}
      onClick={async (event) => {
        event.stopPropagation();
        if (!(await copy(text))) {
          toast.error("Copy failed");
        }
      }}
    />
  );
}
