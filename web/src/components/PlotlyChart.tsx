import { useEffect, useRef, useState } from "react";
import type { Config, Data, Layout, PlotlyStatic } from "plotly.js-dist-min";
import { ErrorCard } from "./ErrorCard";
import { themedLayout } from "../design/plotlyTheme";
import { saveDownload } from "../lib/downloadSurface";

/** The Plotly config both render paths share. */
const CONFIG = { displayModeBar: true, responsive: true } as unknown as Partial<Config>;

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

/** The honest outcome of the last PNG save attempt, or null before the first. */
type DownloadMessage = { kind: "saved"; path: string } | { kind: "failed" };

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
  const [downloadMessage, setDownloadMessage] = useState<DownloadMessage | null>(
    null,
  );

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
      // Both paths go through the same theme layer, so a chart cannot look
      // themed on its first paint and untamed after an update.
      const data = (plotlyJson.data as Data[]) ?? [];
      const layout = {
        ...themedLayout(plotlyJson.layout),
        responsive: true,
      } as unknown as Partial<Layout>;
      if (rendered.current) {
        // Already rendered: use Plotly.react for updates. It must receive the
        // new `data` and the figure's layout: passing the whole payload as
        // `data` and an empty layout used to drop both on the floor.
        p.react(containerRef.current, data, layout, CONFIG);
      } else {
        p.newPlot(containerRef.current, data, layout, CONFIG);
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

  /** Export the current figure as a PNG. The desktop shell gets the bytes
   * through the system save dialog; a browser tab keeps the anchor download. */
  async function handleDownloadPng() {
    if (!containerRef.current || !Plotly || exporting) return;
    setExporting(true);
    setDownloadMessage(null);
    try {
      const graphDiv = containerRef.current;
      const dataUrl = await Plotly.toImage(graphDiv, {
        format: "png",
        scale: 2,
      });
      const result = await saveDownload(
        "datara-grafico.png",
        async () => (await fetch(dataUrl)).blob(),
        () => {
          const a = document.createElement("a");
          a.href = dataUrl;
          a.download = "datara-grafico.png";
          document.body.appendChild(a);
          a.click();
          a.remove();
        },
      );
      if (result.status === "saved") {
        setDownloadMessage({ kind: "saved", path: result.path });
      } else if (result.status === "failed") {
        setDownloadMessage({ kind: "failed" });
      }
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
      <div className="d-artifact-tools">
        <button
          type="button"
          onClick={handleDownloadPng}
          disabled={!ready || exporting}
          className="d-btn d-btn-secondary d-btn-sm"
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
      {downloadMessage !== null &&
        (downloadMessage.kind === "saved" ? (
          <p className="d-status" role="status">
            {`Guardado en ${downloadMessage.path}`}
          </p>
        ) : (
          <p className="d-alert d-alert-error" role="alert">
            No se pudo guardar el archivo. Prueba de nuevo.
          </p>
        ))}
      <div
        ref={containerRef}
        data-testid="plotly-chart"
        style={{ width: "100%", minHeight: 400, overflow: "hidden" }}
      />
    </div>
  );
}
