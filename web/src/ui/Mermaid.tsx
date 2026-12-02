import { renderMermaidSVG } from "beautiful-mermaid";
import { Code, Eye } from "lucide-react";
import { useState } from "react";
import { useTheme } from "@/lib/theme";
import { CodeBlock } from "./CodeBlock";
import { IconButton } from "./IconButton";
import { ZoomableCanvas } from "./ZoomableCanvas";

const PALETTE = {
  light: {
    bg: "#ffffff",
    fg: "#1c2024",
    muted: "#1c2024",
    line: "#8b8d98",
    accent: "#3e63dd",
    surface: "#f9f9fb",
    border: "#d9d9e0",
  },
  dark: {
    bg: "#111113",
    fg: "#edeef0",
    muted: "#edeef0",
    line: "#696e77",
    accent: "#9eb1ff",
    surface: "#18191b",
    border: "#363a3f",
  },
};

function render(code: string, theme: "light" | "dark"): { svg: string } | { error: string } {
  try {
    const svg = renderMermaidSVG(code.trim(), { ...PALETTE[theme], transparent: true });
    return { svg };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Could not render the diagram" };
  }
}

export function Mermaid({ code }: { code: string }) {
  const { resolved } = useTheme();
  const [showCode, setShowCode] = useState(false);
  const result = render(code, resolved);

  if ("error" in result || showCode) {
    return (
      <div className="relative">
        {"svg" in result && (
          <IconButton
            label="Show diagram"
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
        <span>diagram</span>
        <IconButton
          label="Show source"
          icon={<Code />}
          size="sm"
          onClick={() => setShowCode(true)}
        />
      </div>
      <ZoomableCanvas label="Diagram">
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: the SVG is rendered locally from the diagram source */}
        <div className="mermaid-diagram" dangerouslySetInnerHTML={{ __html: result.svg }} />
      </ZoomableCanvas>
    </div>
  );
}
