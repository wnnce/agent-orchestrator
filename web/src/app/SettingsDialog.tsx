import { RotateCcw, Settings } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { type Locale, useI18n } from "@/lib/i18n";
import { type SendKey, type TimeDisplay, usePreferences } from "@/lib/preferences";
import { type ThemeMode, useTheme } from "@/lib/theme";
import { Button } from "@/ui/Button";
import { SectionLabel } from "@/ui/Card";
import { Switch } from "@/ui/Checkbox";
import { Dialog } from "@/ui/Dialog";
import { IconButton } from "@/ui/IconButton";
import { SegmentedControl } from "@/ui/SegmentedControl";
import { Tooltip } from "@/ui/Tooltip";

function SettingRow({
  label,
  hint,
  control,
  stacked = false,
}: {
  label: string;
  hint?: string;
  control: ReactNode;
  stacked?: boolean;
}) {
  if (stacked) {
    return (
      <div className="space-y-2 py-2.5">
        <div>
          <div className="text-small font-medium text-fg">{label}</div>
          {hint && <p className="mt-0.5 text-caption text-fg-muted">{hint}</p>}
        </div>
        {control}
      </div>
    );
  }
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <div className="text-small font-medium text-fg">{label}</div>
        {hint && <p className="mt-0.5 text-caption text-fg-muted">{hint}</p>}
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}

export function SettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { locale, setLocale, t } = useI18n();
  const { mode, setMode } = useTheme();
  const { preferences, setPreference, resetPreferences } = usePreferences();

  const handleReset = () => {
    setMode("system");
    resetPreferences();
    toast.success(t("settings.resetDone"));
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("settings.title")}
      description={t("settings.description")}
      footer={
        <div className="flex w-full flex-col-reverse gap-2 lg:flex-row lg:items-center lg:justify-between">
          <Button variant="ghost" size="sm" onClick={handleReset}>
            <RotateCcw className="size-3.5" />
            {t("settings.resetDefaults")}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => onOpenChange(false)}>
            {t("common.close")}
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        <section>
          <SectionLabel className="mb-1.5">{t("settings.appearance")}</SectionLabel>
          <div className="divide-y divide-border-subtle rounded-md border border-border-subtle bg-surface-elevated/40 px-3.5">
            <SettingRow
              stacked
              label={t("settings.language")}
              hint={t("settings.languageHint")}
              control={
                <SegmentedControl<Locale>
                  label={t("settings.language")}
                  value={locale}
                  onValueChange={setLocale}
                  items={[
                    { value: "en", label: t("settings.languageEn") },
                    { value: "zh", label: t("settings.languageZh") },
                  ]}
                />
              }
            />
            <SettingRow
              stacked
              label={t("settings.theme")}
              control={
                <SegmentedControl<ThemeMode>
                  label={t("settings.theme")}
                  value={mode}
                  onValueChange={setMode}
                  items={[
                    { value: "system", label: t("settings.themeSystem") },
                    { value: "light", label: t("settings.themeLight") },
                    { value: "dark", label: t("settings.themeDark") },
                  ]}
                />
              }
            />
          </div>
        </section>

        <section>
          <SectionLabel className="mb-1.5">{t("settings.chat")}</SectionLabel>
          <div className="divide-y divide-border-subtle rounded-md border border-border-subtle bg-surface-elevated/40 px-3.5">
            <SettingRow
              stacked
              label={t("settings.sendKey")}
              hint={t("settings.sendKeyHint")}
              control={
                <SegmentedControl<SendKey>
                  label={t("settings.sendKey")}
                  value={preferences.sendKey}
                  onValueChange={(next) => setPreference("sendKey", next)}
                  items={[
                    { value: "enter", label: t("settings.sendKeyEnter") },
                    { value: "mod-enter", label: t("settings.sendKeyModEnter") },
                  ]}
                />
              }
            />
            <SettingRow
              stacked
              label={t("settings.timeDisplay")}
              hint={t("settings.timeDisplayHint")}
              control={
                <SegmentedControl<TimeDisplay>
                  label={t("settings.timeDisplay")}
                  value={preferences.timeDisplay}
                  onValueChange={(next) => setPreference("timeDisplay", next)}
                  items={[
                    { value: "relative", label: t("settings.timeRelative") },
                    { value: "absolute", label: t("settings.timeAbsolute") },
                  ]}
                />
              }
            />
            <SettingRow
              label={t("settings.expandReasoning")}
              hint={t("settings.expandReasoningHint")}
              control={
                <Switch
                  aria-label={t("settings.expandReasoning")}
                  checked={preferences.expandReasoning}
                  onCheckedChange={(checked) => setPreference("expandReasoning", Boolean(checked))}
                />
              }
            />
          </div>
        </section>
      </div>
    </Dialog>
  );
}

export function SettingsButton({ side = "right" }: { side?: "top" | "right" | "bottom" | "left" }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Tooltip content={t("settings.title")} side={side}>
        <IconButton
          label={t("settings.title")}
          icon={<Settings />}
          size="sm"
          tooltip={false}
          onClick={() => setOpen(true)}
        />
      </Tooltip>
      <SettingsDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
