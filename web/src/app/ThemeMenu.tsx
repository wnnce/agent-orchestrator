import { Check, Monitor, Moon, Sun } from "lucide-react";
import { cn } from "@/lib/cn";
import { type ThemeMode, useTheme } from "@/lib/theme";
import { DropdownMenu } from "@/ui/DropdownMenu";
import { IconButton } from "@/ui/IconButton";

const ICONS: Record<ThemeMode, typeof Sun> = { light: Sun, dark: Moon, system: Monitor };

export function ThemeMenu({ side = "right" }: { side?: "top" | "right" | "bottom" | "left" }) {
  const { mode, setMode } = useTheme();
  const Current = ICONS[mode];
  return (
    <DropdownMenu
      side={side}
      align="end"
      trigger={<IconButton label="Appearance" icon={<Current />} size="sm" tooltip={false} />}
      items={(["system", "light", "dark"] as const).map((m) => ({
        label: m === "system" ? "System" : m === "light" ? "Light" : "Dark",
        icon: <Check className={cn(m !== mode && "invisible")} />,
        onSelect: () => setMode(m),
      }))}
    />
  );
}
