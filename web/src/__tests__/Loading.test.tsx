import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { Loading } from "../components/Loading";
import { colors } from "../design/tokens";

/** jsdom normalizes hex colors to `rgb()` when inline styles are read back.
 * Accepts both 3-digit (`#888`) and 6-digit (`#e0e0e0`) tokens. */
const rgb = (hex: string): string => {
  const raw = hex.slice(1);
  const full =
    raw.length === 3
      ? raw
          .split("")
          .map((c) => c + c)
          .join("")
      : raw;
  const n = parseInt(full, 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};

/**
 * F7 (S3): the shared loading state. One piece for every in-session screen,
 * text only — no skeletons, no animation (D4).
 */
describe("Loading", () => {
  beforeEach(() => {
    cleanup();
  });

  it("announces itself to assistive tech as a status region", () => {
    render(<Loading label="Cargando archivos…" />);
    expect(screen.getByRole("status").textContent).toBe("Cargando archivos…");
  });

  it("renders the caller's label verbatim", () => {
    render(<Loading label="Cargando análisis…" />);
    expect(screen.getByText("Cargando análisis…")).toBeTruthy();
  });

  it("uses the muted text token so it reads as secondary", () => {
    render(<Loading label="Cargando…" />);
    expect(screen.getByRole("status").style.color).toBe(rgb(colors.textMuted));
  });
});
