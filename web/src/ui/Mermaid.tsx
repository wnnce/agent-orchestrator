import { renderMermaidSVG } from "beautiful-mermaid";
import { Code, Eye } from "lucide-react";
import { useState } from "react";
import { t, useI18n } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";
import { CodeBlock } from "./CodeBlock";
import { IconButton } from "./IconButton";
import { ZoomableCanvas } from "./ZoomableCanvas";

const PALETTE = {
  light: {
    bg: "#ffffff",
    fg: "#111111",
    muted: "#666666",
    line: "#a3a3a3",
    accent: "#0070f3",
    surface: "#fafafa",
    border: "#dfdfdf",
  },
  dark: {
    bg: "#000000",
    fg: "#ededed",
    muted: "#a1a1a1",
    line: "#6e6e6e",
    accent: "#3291ff",
    surface: "#0a0a0a",
    border: "#2c2c2c",
  },
};

function render(code: string, theme: "light" | "dark"): { svg: string } | { error: string } {
  try {
    const svg = renderMermaidSVG(code.trim(), { ...PALETTE[theme], transparent: true });
    return { svg };
  } catch (error) {
    return { error: error instanceof Error ? error.message : t("ui.diagramRenderError") };
  }
}

export function Mermaid({ code }: { code: string }) {
  const { t: tr } = useI18n();
  const { resolved } = useTheme();
  const [showCode, setShowCode] = useState(false);
  const result = render(code, resolved);

  if ("error" in result || showCode) {
    return (
      <div className="relative">
        {"svg" in result && (
          <IconButton
            label={tr("ui.showDiagram")}
            icon={<Eye />}
            size="sm"
            className="absolute top-0.5 right-9 z-10"
            onClick={() => setShowCode(false)}
          />
        )}
        <CodeBlock code={code} language="mermaid" />
        {"error" in result && <p className="-mt-2 text-caption text-danger-text">{result.error}</p>}
      </div>
    );
  }

  return (
    <div className="my-3 overflow-hidden rounded-md border border-border-subtle bg-surface">
      <div className="flex h-8 items-center justify-between border-b border-border-subtle pr-1 pl-3 text-caption text-fg-muted">
        <span>{tr("ui.diagram")}</span>
        <IconButton
          label={tr("ui.showSource")}
          icon={<Code />}
          size="sm"
          onClick={() => setShowCode(true)}
        />
      </div>
      <ZoomableCanvas label={tr("ui.diagram")}>
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: the SVG is rendered locally from the diagram source */}
        <div className="mermaid-diagram" dangerouslySetInnerHTML={{ __html: result.svg }} />
      </ZoomableCanvas>
    </div>
  );
}
