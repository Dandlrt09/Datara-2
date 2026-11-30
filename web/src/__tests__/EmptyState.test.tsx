import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { EmptyState } from "../components/EmptyState";

/**
 * F7 (S3): the shared empty state. One piece for every in-session screen:
 * a headline, an optional explanation, an optional action that fills it, and
 * optional richer content. It never renders on failure — an error is an
 * ErrorCard, never an empty state (D3).
 */
describe("EmptyState", () => {
  beforeEach(() => {
    cleanup();
  });

  it("renders the headline", () => {
    render(<EmptyState title="Todavía no hay archivos" />);
    expect(screen.getByText("Todavía no hay archivos")).toBeTruthy();
  });

  it("renders the optional explanation when given", () => {
    render(
      <EmptyState
        title="Todavía no hay archivos"
        message="Sube un archivo para empezar."
      />,
    );
    expect(screen.getByText("Sube un archivo para empezar.")).toBeTruthy();
  });

  it("omits the explanation when it is not given", () => {
    const { container } = render(<EmptyState title="Todavía no hay archivos" />);
    expect(container.querySelectorAll("p").length).toBe(1);
  });

  it("renders the action button and calls it on click", () => {
    const onAction = vi.fn();
    render(
      <EmptyState
        title="Todavía no hay archivos"
        actionLabel="Subir archivo"
        onAction={onAction}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Subir archivo" }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("does not submit a surrounding form when the action is clicked", () => {
    const onAction = vi.fn();
    const onSubmit = vi.fn();
    render(
      <form onSubmit={onSubmit}>
        <EmptyState
          title="Todavía no hay archivos"
          actionLabel="Subir archivo"
          onAction={onAction}
        />
      </form>,
    );
    const button = screen.getByRole("button", { name: "Subir archivo" });
    expect(button.getAttribute("type")).toBe("button");
    fireEvent.click(button);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("renders no button when no action is given", () => {
    render(<EmptyState title="Todavía no hay archivos" />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders richer content passed as children", () => {
    render(
      <EmptyState title="Todavía no hay archivos">
        <span data-testid="extra">extra</span>
      </EmptyState>,
    );
    expect(screen.getByTestId("extra")).toBeTruthy();
  });
});
