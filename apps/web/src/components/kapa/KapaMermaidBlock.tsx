import DOMPurify from "dompurify";
import { useEffect, useId, useState } from "react";

import { useTheme } from "~/hooks/useTheme";

let mermaidLoadPromise: Promise<typeof import("mermaid").default> | null = null;

function loadMermaid(): Promise<typeof import("mermaid").default> {
  if (!mermaidLoadPromise) {
    mermaidLoadPromise = import("mermaid").then((mod) => mod.default);
  }
  return mermaidLoadPromise;
}

async function renderMermaidSvg(
  id: string,
  code: string,
  theme: "light" | "dark",
): Promise<{ readonly svg: string | null; readonly error: string | null }> {
  try {
    const mermaid = await loadMermaid();
    mermaid.initialize({
      startOnLoad: false,
      theme: theme === "dark" ? "dark" : "default",
      securityLevel: "strict",
      fontFamily: "inherit",
    });
    const rendered = await mermaid.render(id, code);
    const sanitized = DOMPurify.sanitize(rendered.svg, {
      USE_PROFILES: { svg: true, svgFilters: true },
    });
    return { svg: sanitized, error: null };
  } catch (error) {
    return {
      svg: null,
      error: error instanceof Error ? error.message : "Failed to render Mermaid diagram.",
    };
  }
}

export function KapaMermaidBlock({ code }: { readonly code: string }) {
  const { resolvedTheme } = useTheme();
  const rawId = useId();
  const diagramId = `kapa-mermaid-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [state, setState] = useState<{
    readonly svg: string | null;
    readonly error: string | null;
  }>({ svg: null, error: null });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- renders async Mermaid SVG outside React's render phase whenever diagram source or theme changes
  useEffect(() => {
    let cancelled = false;
    void renderMermaidSvg(diagramId, code, resolvedTheme).then((result) => {
      if (!cancelled) {
        setState(result);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [code, diagramId, resolvedTheme]);

  if (state.error) {
    return (
      <div className="my-2 rounded-md border border-destructive/30 bg-destructive/5 p-2.5 text-xs">
        <div className="mb-1 font-medium text-destructive">Mermaid diagram error</div>
        <pre className="overflow-x-auto font-mono text-[11px] text-muted-foreground">{code}</pre>
      </div>
    );
  }

  if (!state.svg) {
    return (
      <div className="my-2 flex items-center justify-center rounded-md border border-border/60 bg-muted/30 px-3 py-6 text-xs text-muted-foreground">
        Rendering diagram…
      </div>
    );
  }

  return (
    <div
      className="my-2 overflow-x-auto rounded-md border border-border/60 bg-card/70 p-3 [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-w-full"
      dangerouslySetInnerHTML={{ __html: state.svg }}
    />
  );
}
