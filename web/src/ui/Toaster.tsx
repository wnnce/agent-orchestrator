import { Toaster as Sonner } from "sonner";
import { useTheme } from "@/lib/theme";

export function Toaster() {
  const { resolved } = useTheme();
  return (
    <Sonner
      theme={resolved}
      position="top-center"
      richColors
      closeButton
      offset={{ top: "calc(env(safe-area-inset-top) + 12px)" }}
      toastOptions={{ style: { fontFamily: "inherit" } }}
    />
  );
}
