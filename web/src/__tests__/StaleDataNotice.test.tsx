/* F7-advisories / T7 (D2) — the shared "sin actualizar" marker.
 *
 * One piece for every screen that keeps showing data whose revalidation
 * failed: the old result stays on screen and this line says it is old, with
 * the retry that re-runs the read.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { StaleDataNotice } from "../components/StaleDataNotice";

describe("StaleDataNotice", () => {
  beforeEach(() => {
    cleanup();
  });

  it("says the data is not up to date and retries on click", () => {
    const onRetry = vi.fn();
    render(<StaleDataNotice onRetry={onRetry} />);

    expect(screen.getByText(/Sin actualizar/)).toBeTruthy();
    const button = screen.getByRole("button", { name: "Reintentar" });
    // Safe to reuse inside a form, like every other shared button.
    expect(button.getAttribute("type")).toBe("button");

    fireEvent.click(button);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
