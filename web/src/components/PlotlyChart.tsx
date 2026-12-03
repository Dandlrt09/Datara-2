import { useEffect, useRef, useState } from "react";
import type { Config, Data, Layout, PlotlyStatic } from "plotly.js-dist-min";
import { ErrorCard } from "./ErrorCard";

/**
 * Lazy import of plotly.js-dist-min. Only loaded when a chart renders.
 */
let Plotly: PlotlyStatic | null = null;

async function getPlotly(): Promise<PlotlyStatic> {
  if (!Plotly) {
    Plotly = (await import("plotly.js-dist-min")) as unknown as PlotlyStatic;
  }
  return Plotly;
}

interface PlotlyChartProps {
  plotlyJson: Record<string, unknown>;
  /** Optional expand affordance. When provided, a real `Expandir` control is
   * rendered next to `Descargar PNG`; when absent (every non-chat consumer)
   * the controls stay exactly as they were. */
  onExpand?: () => void;
}

export default function PlotlyChart({ plotlyJson, onExpand }: PlotlyChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const rendered = useRef(false);
  // Last width we re-fitted to: a ResizeObserver re-report at the same width
  // must not trigger another resize (that would be a feedback loop).
  const lastWidth = useRef(0);
  // True once the figure is actually plotted: the export button is
  // meaningless (and toImage would reject) before that.
  const [ready, setReady] = useState(false);
  const [exporting, setExporting] = useState(false);
  // F7-advisories (T6): a rejected dynamic import used to leave a silent blank
  // box (an empty container and a disabled export button, no message). The
  // failure is now reported, and `attempt` re-runs the import on retry.
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let p: PlotlyStatic;
      try {
        p = await getPlotly();
      } catch {
        // Offline, or the chunk was cut mid-navigation: the import rejects and
        // nothing would ever be plotted.
        if (!cancelled) setLoadError(true);
        return;
      }
      if (cancelled || !containerRef.current) return;
      if (rendered.current) {
        // Already rendered: use Plotly.react for updates
        p.react(containerRef.current, plotlyJson as unknown as Data[], {
          responsive: true,
        } as unknown as Partial<Layout>);
      } else {
        // First render
        const data = (plotlyJson.data as Data[]) ?? [];
        const layout = (plotlyJson.layout as Partial<Layout>) ?? {};
        p.newPlot(
          containerRef.current,
          data,
          { ...layout, responsive: true } as Partial<Layout>,
          {
            displayModeBar: true,
            responsive: true,
          } as unknown as Partial<Config>,
        );
        rendered.current = true;
        setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [plotlyJson, attempt]);

  // Re-fit the figure when the CONTAINER's width changes without a window
  // resize: a sidebar/panel toggle, or a browser page-zoom excursion. plotly's
  // own `responsive` listens only to window resizes, so without this the plot
  // keeps a stale pixel width, overflows its parent forever, and (through the
  // flex column's automatic minimum size) leaves the whole chat wider than the
  // viewport with a horizontal scrollbar.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      if (width <= 0 || Math.abs(width - lastWidth.current) < 1) return;
      lastWidth.current = width;
      if (!rendered.current || !Plotly) return;
      Plotly.Plots.resize(el);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  /** Export the current figure as a PNG data URL and trigger a download. */
  async function handleDownloadPng() {
    if (!containerRef.current || !Plotly || exporting) return;
    setExporting(true);
    try {
      const dataUrl = await Plotly.toImage(containerRef.current, {
        format: "png",
        scale: 2,
      });
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = "datara-grafico.png";
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch {
      // toImage rejected (e.g. plotly not ready) — do nothing, never crash.
    } finally {
      setExporting(false);
    }
  }

  if (loadError) {
    return (
      <ErrorCard
        variant="warning"
        title="No se pudo cargar el gráfico"
        message="Revisa tu conexión e inténtalo de nuevo."
        actionLabel="Reintentar"
        onRetry={() => {
          setLoadError(false);
          setAttempt((current) => current + 1);
        }}
      />
    );
  }

  return (
    <div style={{ width: "100%" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "flex-end",
          gap: 8,
          marginBottom: 4,
        }}
      >
        <button
          onClick={handleDownloadPng}
          disabled={!ready || exporting}
          style={{
            background: "#fff",
            color: "#555",
            border: "1px solid #ccc",
            borderRadius: 4,
            cursor: ready && !exporting ? "pointer" : "default",
            fontSize: "0.75em",
            padding: "2px 8px",
          }}
          title="Descarga el gráfico como imagen PNG"
        >
          Descargar PNG
        </button>
        {onExpand && (
          <button
            type="button"
            className="d-btn d-btn-secondary d-btn-sm"
            onClick={(event) => {
              // Move focus to the trigger before opening: the dialog returns
              // focus here when it closes.
              event.currentTarget.focus();
              onExpand();
            }}
            aria-label="Expandir el gráfico a todo el ancho"
            title="Saca el gráfico de la columna de 760px y lo muestra a todo el ancho"
          >
            Expandir
          </button>
        )}
      </div>
      <div
        ref={containerRef}
        data-testid="plotly-chart"
        style={{ width: "100%", minHeight: 400, overflow: "hidden" }}
      />
    </div>
  );
}
