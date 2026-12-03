import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import PlotlyChart from "../components/PlotlyChart";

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
