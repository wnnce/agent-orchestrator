import { useState, useSyncExternalStore } from "react";
import { useI18n } from "@/lib/i18n";
import { Button } from "./Button";
import { Dialog } from "./Dialog";

export interface ConfirmOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  danger?: boolean;
}

interface Pending extends ConfirmOptions {
  resolve: (ok: boolean) => void;
}

let pending: Pending | null = null;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of listeners) listener();
};

/** Asks the person to confirm; resolves to whether they did. Rendered by `ConfirmHost`. */
export function confirm(options: ConfirmOptions): Promise<boolean> {
  pending?.resolve(false);
  return new Promise((resolve) => {
    pending = { ...options, resolve };
    emit();
  });
}

function settle(ok: boolean) {
  pending?.resolve(ok);
  pending = null;
  emit();
}

export function ConfirmHost() {
  const { t } = useI18n();
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => pending,
  );
  // Keeps the text while the dialog animates out.
  const [shown, setShown] = useState<Pending | null>(null);
  if (current && current !== shown) setShown(current);

  return (
    <Dialog
      open={current !== null}
      onOpenChange={(open) => {
        if (!open) settle(false);
      }}
      title={shown?.title ?? ""}
      description={shown?.description}
      footer={
        <>
          <Button onClick={() => settle(false)}>{t("common.cancel")}</Button>
          <Button variant={shown?.danger ? "danger" : "primary"} onClick={() => settle(true)}>
            {shown?.confirmLabel ?? t("common.confirm")}
          </Button>
        </>
      }
    />
  );
}
