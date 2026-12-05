import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import { useCopyFeedback } from "@/lib/clipboard";
import { useI18n } from "@/lib/i18n";
import { IconButton } from "./IconButton";

export function CopyButton({ text, label }: { text: string; label?: string }) {
  const { t } = useI18n();
  const { copied, copy } = useCopyFeedback(1600);
  return (
    <IconButton
      label={copied ? t("common.copied") : (label ?? t("common.copy"))}
      size="sm"
      icon={copied ? <Check className="text-success-text" /> : <Copy />}
      onClick={async (event) => {
        event.stopPropagation();
        if (!(await copy(text))) {
          toast.error(t("ui.copyFailed"));
        }
      }}
    />
  );
}
