import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { copyToClipboard } from "@/lib/clipboard";
import { IconButton } from "./IconButton";

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <IconButton
      label={copied ? "Copied" : label}
      size="sm"
      icon={copied ? <Check className="text-success-text" /> : <Copy />}
      onClick={async (event) => {
        event.stopPropagation();
        if (await copyToClipboard(text)) {
          setCopied(true);
          setTimeout(() => setCopied(false), 1600);
        } else {
          toast.error("Copy failed");
        }
      }}
    />
  );
}
