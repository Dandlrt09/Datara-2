import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import PlotlyChart from "../components/PlotlyChart";
import { font, palette } from "../design/tokens";

// The component lazy-imports plotly.js-dist-min; intercept the dynamic import
// with a lightweight fake PlotlyStatic so no real plotly runs in jsdom.
vi.mock("plotly.js-dist-min", () => ({
  newPlot: vi.fn().mockResolvedValue(undefined),
  react: vi.fn().mockResolvedValue(undefined),
  toImage: vi.fn().mockResolvedValue("data:image/png;base64,AAAA"),
  Plots: { resize: vi.fn() },
}));

const plotly = (await import("plotly.js-dist-min")) as unknown as {
  newPlot: ReturnType<typeof vi.fn>;
  react: ReturnType<typeof vi.fn>;
  toImage: ReturnType<typeof vi.fn>;
  Plots: { resize: ReturnType<typeof vi.fn> };
};

const FIGURE = {
  data: [{ type: "bar", x: ["a"], y: [1] }],
  layout: {},
};

describe("PlotlyChart PNG download", () => {
  let clickSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    plotly.newPlot.mockClear();
    plotly.react.mockClear();
    plotly.toImage.mockClear();
    plotly.toImage.mockResolvedValue("data:image/png;base64,AAAA");
    clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
  });

  afterEach(() => {
    clickSpy.mockRestore();
  });

  it("renders the figure, the Descargar PNG button, and exports on click", async () => {
    render(<PlotlyChart plotlyJson={FIGURE} />);

    await waitFor(() => expect(plotly.newPlot).toHaveBeenCalled());
    const button = screen.getByText("Descargar PNG") as HTMLButtonElement;
    // Disabled until the figure is actually plotted.
    await waitFor(() => expect(button.disabled).toBe(false));

    fireEvent.click(button);

    await waitFor(() => expect(clickSpy).toHaveBeenCalled());
    expect(plotly.toImage).toHaveBeenCalledTimes(1);
    const [graphDiv, options] = plotly.toImage.mock.calls[0];
    expect(graphDiv).toBe(screen.getByTestId("plotly-chart"));
    expect(options).toMatchObject({ format: "png", scale: 2 });

    const anchor = clickSpy.mock.contexts[0] as HTMLAnchorElement;
    expect(anchor.download).toBe("datara-grafico.png");
    expect(anchor.href).toBe("data:image/png;base64,AAAA");
  });

  it("does not crash when toImage rejects", async () => {
    plotly.toImage.mockRejectedValue(new Error("export failed"));
    render(<PlotlyChart plotlyJson={FIGURE} />);

    await waitFor(() => expect(plotly.newPlot).toHaveBeenCalled());
    await waitFor(() =>
      expect(
        (screen.getByText("Descargar PNG") as HTMLButtonElement).disabled,
      ).toBe(false),
    );

    fireEvent.click(screen.getByText("Descargar PNG"));

    // Let the rejection settle: nothing should throw and the button should
    // recover to its enabled idle state.
    await waitFor(() =>
      expect(
        (screen.getByText("Descargar PNG") as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    expect(clickSpy).not.toHaveBeenCalled();
  });

  it("ignores clicks while an export is already in flight", async () => {
    let resolveImage: (v: string) => void = () => {};
    plotly.toImage.mockReturnValue(
      new Promise<string>((res) => {
        resolveImage = res;
      }),
    );

    render(<PlotlyChart plotlyJson={FIGURE} />);
    await waitFor(() => expect(plotly.newPlot).toHaveBeenCalled());
    const button = screen.getByText("Descargar PNG") as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));

    fireEvent.click(button);
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(plotly.toImage).toHaveBeenCalledTimes(1);

    resolveImage("data:image/png;base64,BBBB");
    await waitFor(() => expect(button.disabled).toBe(false));
  });
});

describe("PlotlyChart expand affordance", () => {
  it("renders only Descargar PNG when no expand handler is passed", async () => {
    render(<PlotlyChart plotlyJson={FIGURE} />);
    await waitFor(() => expect(plotly.newPlot).toHaveBeenCalled());
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual(["Descargar PNG"]);
    expect(screen.queryByText("Expandir")).toBeNull();
  });

  it("renders Expandir and calls onExpand when provided", async () => {
    const onExpand = vi.fn();
    render(<PlotlyChart plotlyJson={FIGURE} onExpand={onExpand} />);
    await waitFor(() => expect(plotly.newPlot).toHaveBeenCalled());
    const expand = screen.getByRole("button", {
      name: "Expandir el gráfico a todo el ancho",
    });
    fireEvent.click(expand);
    expect(onExpand).toHaveBeenCalledTimes(1);
  });
});

describe("PlotlyChart Dark Cockpit theme", () => {
  beforeEach(() => {
    plotly.newPlot.mockClear();
    plotly.react.mockClear();
  });

  it("paints the chrome the design system requires around the figure", async () => {
    render(<PlotlyChart plotlyJson={FIGURE} />);
    await waitFor(() => expect(plotly.newPlot).toHaveBeenCalled());
    const layout = plotly.newPlot.mock.calls[0][2] as Record<string, unknown>;

    // Without this layer Plotly draws its own defaults: a light paper and the
    // browser font, i.e. a white box inside a dark app. Every value here comes
    // from `tokens.ts` through `design/plotlyTheme.ts`.
    expect(layout.paper_bgcolor).toBe("transparent");
    expect(layout.plot_bgcolor).toBe("transparent");
    expect(layout.xaxis).toMatchObject({
      gridcolor: palette.gridline,
      tickfont: { family: font.mono, color: palette.inkDim },
    });
    expect(layout.yaxis).toMatchObject({ gridcolor: palette.gridline });
    // The tooltip and the modebar are chrome too, and both default to light.
    expect(layout.hoverlabel).toMatchObject({ bgcolor: palette.surfaceRaised });
    expect(layout.modebar).toMatchObject({ bgcolor: "transparent" });
    // No invented chart colour: the system has no multi-series ramp, so the
    // theme must not ship a `colorway` of its own.
    expect(layout.colorway).toBeUndefined();
    // `responsive` still rides along: the container refit depends on it.
    expect(layout.responsive).toBe(true);
  });

  it("keeps the figure's own values and still themes the axes it declares", async () => {
    const figure = {
      data: FIGURE.data,
      layout: {
        title: { text: "Importe por región" },
        colorway: ["#2E7DFF", "#3FB68B"],
        xaxis: { title: { text: "Región" }, gridcolor: "#ff0000" },
      },
    };
    render(<PlotlyChart plotlyJson={figure} />);
    await waitFor(() => expect(plotly.newPlot).toHaveBeenCalled());
    const layout = plotly.newPlot.mock.calls[0][2] as Record<string, unknown>;

    // A figure that styles itself is never overruled by the theme: a repaint
    // does not get to decide what the model's figure says.
    expect(layout.title).toEqual({ text: "Importe por región" });
    expect(layout.colorway).toEqual(["#2E7DFF", "#3FB68B"]);
    expect((layout.xaxis as Record<string, unknown>).gridcolor).toBe("#ff0000");
    // …but the keys it leaves unset still inherit the system, which a shallow
    // merge of `xaxis` would have silently dropped.
    expect(layout.xaxis).toMatchObject({
      title: { text: "Región" },
      tickfont: { family: font.mono },
    });
    expect(layout.yaxis).toMatchObject({ gridcolor: palette.gridline });
  });

  it("themes the update path too, and keeps the figure's layout on it", async () => {
    const { rerender } = render(<PlotlyChart plotlyJson={FIGURE} />);
    await waitFor(() => expect(plotly.newPlot).toHaveBeenCalled());

    const second = {
      data: [{ type: "line", x: ["b"], y: [2] }],
      layout: { title: { text: "Segundo cuadro" } },
    };
    rerender(<PlotlyChart plotlyJson={second} />);
    await waitFor(() => expect(plotly.react).toHaveBeenCalled());

    const [el, data, layout] = plotly.react.mock.calls[0] as [
      Element,
      unknown,
      Record<string, unknown>,
    ];
    expect(el).toBe(screen.getByTestId("plotly-chart"));
    expect(data).toEqual(second.data);
    expect(layout.paper_bgcolor).toBe("transparent");
    expect(layout.title).toEqual({ text: "Segundo cuadro" });
  });
});

describe("PlotlyChart container refit", () => {
  interface Observed {
    callback: ResizeObserverCallback;
    element: Element;
  }
  let observed: Observed[] = [];

  beforeEach(() => {
    observed = [];
    plotly.newPlot.mockClear();
    plotly.Plots.resize.mockClear();
    class FakeResizeObserver {
      private callback: ResizeObserverCallback;
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
      }
      observe(element: Element) {
        observed.push({ callback: this.callback, element });
      }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("refits the figure when the container width changes", async () => {
    render(<PlotlyChart plotlyJson={FIGURE} />);

    await waitFor(() => expect(plotly.newPlot).toHaveBeenCalled());
    expect(observed.length).toBeGreaterThan(0);

    // A container that changes width without a window resize (sidebar toggle,
    // page-zoom excursion) must re-fit: plotly's own `responsive` only listens
    // to window resizes, so the figure would keep a stale pixel width and
    // overflow its parent forever.
    observed[0].callback(
      [{ target: observed[0].element, contentRect: { width: 400 } } as unknown as ResizeObserverEntry],
      {} as ResizeObserver,
    );

    await waitFor(() => expect(plotly.Plots.resize).toHaveBeenCalledTimes(1));
    expect(plotly.Plots.resize).toHaveBeenCalledWith(observed[0].element);
  });

  it("ignores a re-report of the same width", async () => {
    render(<PlotlyChart plotlyJson={FIGURE} />);
    await waitFor(() => expect(plotly.newPlot).toHaveBeenCalled());

    const entry = [
      { target: observed[0].element, contentRect: { width: 400 } } as unknown as ResizeObserverEntry,
    ] as ResizeObserverEntry[];
    observed[0].callback(entry, {} as ResizeObserver);
    await waitFor(() => expect(plotly.Plots.resize).toHaveBeenCalledTimes(1));
    observed[0].callback(entry, {} as ResizeObserver);
    expect(plotly.Plots.resize).toHaveBeenCalledTimes(1);
  });
});

describe("PlotlyChart desktop save (S8/H10)", () => {
  interface ShellSaveResult {
    status?: string;
    path?: string | null;
  }

  interface ShellWindow extends Window {
    pywebview?: {
      api?: {
        save_file_bytes?: (
          name: string,
          data: string,
        ) => Promise<ShellSaveResult>;
      };
    };
  }

  function installShell(
    save: (name: string, data: string) => Promise<ShellSaveResult>,
  ): void {
    (window as ShellWindow).pywebview = { api: { save_file_bytes: save } };
  }

  function decodeBase64(encoded: string): number[] {
    const binary = atob(encoded);
    return Array.from(binary, (char) => char.charCodeAt(0));
  }

  const PNG_BYTES = [0x89, 0x50, 0x4e, 0x47];
  const fetchMock = vi.fn();

  beforeEach(() => {
    plotly.newPlot.mockClear();
    plotly.toImage.mockReset();
    plotly.toImage.mockResolvedValue("data:image/png;base64,AAAA");
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({
      blob: async () => new Blob([new Uint8Array(PNG_BYTES)]),
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    delete (window as ShellWindow).pywebview;
    vi.unstubAllGlobals();
  });

  it("writes the PNG bytes to the shell and confirms the path", async () => {
    const save = vi.fn(async (_name: string, _data: string) => ({
      status: "saved",
      path: "/home/ana/datara-grafico.png",
    }));
    installShell(save);

    render(<PlotlyChart plotlyJson={FIGURE} />);
    await waitFor(() => expect(plotly.newPlot).toHaveBeenCalled());
    const button = screen.getByText("Descargar PNG") as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));

    fireEvent.click(button);

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const [name, encoded] = save.mock.calls[0];
    expect(name).toBe("datara-grafico.png");
    expect(decodeBase64(encoded)).toEqual(PNG_BYTES);
    expect(fetchMock).toHaveBeenCalledWith("data:image/png;base64,AAAA");
    await screen.findByText(/\/home\/ana\/datara-grafico\.png/);
  });

  it("stays silent when the save dialog is cancelled", async () => {
    const save = vi.fn(async () => ({ status: "cancelled" }));
    installShell(save);

    render(<PlotlyChart plotlyJson={FIGURE} />);
    await waitFor(() => expect(plotly.newPlot).toHaveBeenCalled());
    const button = screen.getByText("Descargar PNG") as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));

    fireEvent.click(button);

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("announces a failed write instead of pretending the file exists", async () => {
    installShell(async () => ({ status: "failed" }));

    render(<PlotlyChart plotlyJson={FIGURE} />);
    await waitFor(() => expect(plotly.newPlot).toHaveBeenCalled());
    const button = screen.getByText("Descargar PNG") as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));

    fireEvent.click(button);

    expect((await screen.findByRole("alert")).textContent).toMatch(
      /No se pudo guardar/,
    );
  });
});
