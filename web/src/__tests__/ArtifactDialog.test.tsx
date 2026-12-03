import { useState } from "react";
import { describe, it, expect } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ArtifactDialog } from "../components/ArtifactDialog";

/** Minimal opener that mirrors the real artifact card: the trigger keeps focus
 * when it opens the dialog, so closing can return it there. */
function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        onClick={(event) => {
          event.currentTarget.focus();
          setOpen(true);
        }}
      >
        Expandir
      </button>
      {open && (
        <ArtifactDialog title="df_ventas" onClose={() => setOpen(false)}>
          <p>contenido del artifact</p>
        </ArtifactDialog>
      )}
    </div>
  );
}

function openDialog() {
  render(<Harness />);
  const trigger = screen.getByRole("button", { name: "Expandir" });
  fireEvent.click(trigger);
  return { trigger, dialog: screen.getByRole("dialog") };
}

describe("ArtifactDialog", () => {
  it("uses the modal dialog pattern with a visible title", () => {
    const { dialog } = openDialog();
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    const titleId = dialog.getAttribute("aria-labelledby")!;
    expect(document.getElementById(titleId)?.textContent).toBe("df_ventas");
    expect(screen.getByText("contenido del artifact")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cerrar" })).toBeTruthy();
  });

  it("gives an unnamed artifact an honest accessible name", () => {
    const { unmount } = render(
      <ArtifactDialog title="" kind="table" onClose={() => {}}>
        <p>contenido del artifact</p>
      </ArtifactDialog>,
    );
    expect(screen.getByRole("dialog", { name: "Tabla" })).toBeTruthy();
    unmount();

    // A whitespace-only name is just as unusable as an empty one.
    render(
      <ArtifactDialog title="   " kind="figure" onClose={() => {}}>
        <p>contenido del artifact</p>
      </ArtifactDialog>,
    );
    expect(screen.getByRole("dialog", { name: "Gráfico" })).toBeTruthy();
  });

  it("moves focus into the panel on open", () => {
    const { dialog } = openDialog();
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("Escape closes the dialog and returns focus to the trigger", () => {
    const { trigger, dialog } = openDialog();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("Cerrar closes the dialog and returns focus to the trigger", () => {
    const { trigger } = openDialog();
    fireEvent.click(screen.getByRole("button", { name: "Cerrar" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
