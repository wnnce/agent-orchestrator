import { Monitor, Moon, Sun } from "lucide-react";
import { type ThemeMode, useTheme } from "@/lib/theme";
import { DropdownMenu } from "@/ui/DropdownMenu";
import { IconButton } from "@/ui/IconButton";

const ICONS: Record<ThemeMode, typeof Sun> = { light: Sun, dark: Moon, system: Monitor };

export function ThemeMenu() {
  const { mode, setMode } = useTheme();
  const Current = ICONS[mode];
  return (
    <DropdownMenu
      trigger={<IconButton label="Theme" icon={<Current />} />}
      items={(["system", "light", "dark"] as const).map((m) => {
        const Icon = ICONS[m];
        return {
          label: m === "system" ? "System" : m === "light" ? "Light" : "Dark",
          icon: <Icon />,
          onSelect: () => setMode(m),
        };
      })}
    />
  );
}
