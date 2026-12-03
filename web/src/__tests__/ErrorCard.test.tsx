import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  ErrorCard,
  QueryError,
  RouteErrorBoundary,
  type ErrorCardVariant,
} from "../components/ErrorCard";
import { colors } from "../design/tokens";

/**
 * jsdom normalizes a colour when inline styles are read back: a hex becomes
 * `rgb()`, and a translucent tint loses the trailing zero of its alpha. The
 * assertions below therefore convert the token values through `asComputed`
 * instead of hardcoding strings. The exact-value receipt for the tokens
 * themselves lives in tokens.test.ts.
 *
 * The status surfaces became `rgba()` tints in the Dark Cockpit repaint
 * (feature: odd/tasks/repintado-dark-cockpit.md): on a near-black page a
 * lighter solid card is a fifth colour, while a 10% tint of the status colour
 * is the opacity tier the design system asks for. This helper grew the case
 * for them.
 */
const asComputed = (value: string): string => {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
  }
  const functional = /^rgba?\(([^)]+)\)$/i.exec(value);
  if (functional) {
    const [r, g, b, a] = functional[1].split(",").map((part) => part.trim());
    return a === undefined
      ? `rgb(${r}, ${g}, ${b})`
      : `rgba(${r}, ${g}, ${b}, ${Number(a)})`;
  }
  return value;
};

/** Per-variant expected triple straight from the design tokens. */
const VARIANT_CASES: Array<
  [ErrorCardVariant, string, string, string]
> = [
  ["error", colors.danger, colors.dangerText, colors.dangerSurface],
  ["warning", colors.warning, colors.warningText, colors.warningSurface],
  ["info", colors.info, colors.infoText, colors.infoSurface],
];

describe("ErrorCard", () => {
  beforeEach(() => {
    cleanup();
  });

  it("renders the danger treatment by default (existing consumers get the default triple)", () => {
    render(<ErrorCard title="Algo salió mal" message="boom" />);
    const card = screen.getByRole("alert");
    expect(card.style.borderColor).toBe(asComputed(colors.danger));
    expect(card.style.backgroundColor).toBe(asComputed(colors.dangerSurface));
    expect(
      screen.getByRole("heading").style.color,
    ).toBe(asComputed(colors.dangerText));
  });

  it.each(VARIANT_CASES)(
    "renders variant %s with its token triple",
    (variant, border, heading, surface) => {
      render(<ErrorCard title="T" variant={variant} />);
      const card = screen.getByRole("alert");
      expect(card.style.borderColor).toBe(asComputed(border));
      expect(card.style.backgroundColor).toBe(asComputed(surface));
      expect(screen.getByRole("heading").style.color).toBe(asComputed(heading));
    },
  );

  it("labels the retry button 'Reintentar' by default", () => {
    render(<ErrorCard title="T" onRetry={() => {}} />);
    expect(screen.getByRole("button").textContent).toBe("Reintentar");
  });

  it("honors an explicit actionLabel override", () => {
    render(
      <ErrorCard title="T" actionLabel="Volver a intentar" onRetry={() => {}} />,
    );
    expect(screen.getByRole("button").textContent).toBe("Volver a intentar");
  });

  it("renders no button when onRetry is absent", () => {
    render(<ErrorCard title="T" message="no action" />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("wires the click to onRetry", () => {
    const onRetry = vi.fn();
    render(<ErrorCard title="T" onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("falls back to error.message when message is omitted", () => {
    render(<ErrorCard title="T" error={new Error("wrapped failure")} />);
    expect(screen.getByText("wrapped failure")).toBeTruthy();
  });
});

describe("QueryError (existing consumer)", () => {
  beforeEach(() => {
    cleanup();
  });

  it("renders the default danger card and hides children on error", () => {
    render(
      <QueryError error={new Error("load failed")} onRetry={() => {}}>
        <div>content</div>
      </QueryError>,
    );
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("Algo salió mal")).toBeTruthy();
    expect(screen.getByText("load failed")).toBeTruthy();
    expect(screen.getByText("Reintentar")).toBeTruthy();
    expect(screen.queryByText("content")).toBeNull();
    // An existing consumer keeps the default treatment: it reads the danger
    // triple and never names a colour of its own.
    const card = screen.getByRole("alert");
    expect(card.style.borderColor).toBe(asComputed(colors.danger));
    expect(card.style.backgroundColor).toBe(asComputed(colors.dangerSurface));
  });

  it("titles a non-Error failure with its own neutral-Spanish copy", () => {
    render(
      <QueryError error="boom" onRetry={() => {}}>
        <div>content</div>
      </QueryError>,
    );
    expect(screen.getByText("Ocurrió un error")).toBeTruthy();
  });

  it("renders children when there is no error", () => {
    render(
      <QueryError error={null} onRetry={() => {}}>
        <div>content</div>
      </QueryError>,
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("content")).toBeTruthy();
  });
});

describe("RouteErrorBoundary (existing consumer)", () => {
  function Boom(): ReactNode {
    throw new Error("route boom");
  }

  beforeEach(() => {
    cleanup();
    // React logs caught render errors via console.error; silence the
    // expected noise so test output stays clean.
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders the default danger card when a child throws", () => {
    render(
      <RouteErrorBoundary viewName="Files">
        <Boom />
      </RouteErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("Error en Files")).toBeTruthy();
    expect(screen.getByText("route boom")).toBeTruthy();
    const card = screen.getByRole("alert");
    expect(card.style.borderColor).toBe(asComputed(colors.danger));
    expect(card.style.backgroundColor).toBe(asComputed(colors.dangerSurface));
  });

  it("recovers and renders children again after the retry", () => {
    const { rerender } = render(
      <RouteErrorBoundary viewName="Files">
        <Boom />
      </RouteErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toBeTruthy();
    // Swap to healthy children while the boundary still holds the error
    // state (children are not rendered until the state is reset).
    rerender(
      <RouteErrorBoundary viewName="Files">
        <div>healthy</div>
      </RouteErrorBoundary>,
    );
    expect(screen.queryByText("healthy")).toBeNull();
    fireEvent.click(screen.getByText("Reintentar"));
    expect(screen.getByText("healthy")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
