import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ActionMenu } from "../components/ActionMenu";

/**
 * Behaviour contract of the shared menu-button component (W3C ARIA APG).
 * The component owns the open/closed state, the roving focus and the focus
 * return; the caller owns what each item does.
 */
function setup(triggerLabel = "Opciones de la sesión") {
  const onRename = vi.fn();
  const onDelete = vi.fn();
  render(
    <ActionMenu
      label={triggerLabel}
      items={[
        { label: "Renombrar", onSelect: onRename },
        { label: "Eliminar", onSelect: onDelete },
      ]}
    >
      ⋯
    </ActionMenu>,
  );
  return {
    trigger: screen.getByRole("button", { name: triggerLabel }),
    onRename,
    onDelete,
  };
}

describe("ActionMenu", () => {
  it("renders a menu-button trigger with no menu while closed", () => {
    const { trigger } = setup();

    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens on click, exposes non-focusable menu items and focuses the first", () => {
    const { trigger } = setup();

    fireEvent.click(trigger);

    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const menu = screen.getByRole("menu");
    // The menu container itself is not in the tab order: focus moves to items.
    expect(menu.getAttribute("tabindex")).toBeNull();

    const items = screen.getAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Renombrar",
      "Eliminar",
    ]);
    expect(items.every((item) => item.getAttribute("tabindex") === "-1")).toBe(
      true,
    );
    expect(document.activeElement).toBe(
      screen.getByRole("menuitem", { name: "Renombrar" }),
    );
  });

  it("opens with Enter and focuses the first item", () => {
    const { trigger } = setup();
    trigger.focus();

    fireEvent.keyDown(trigger, { key: "Enter" });

    expect(screen.getByRole("menu")).toBeTruthy();
    expect(document.activeElement).toBe(
      screen.getByRole("menuitem", { name: "Renombrar" }),
    );
  });

  it("opens with Space and focuses the first item", () => {
    const { trigger } = setup();
    trigger.focus();

    fireEvent.keyDown(trigger, { key: " " });

    expect(screen.getByRole("menu")).toBeTruthy();
    expect(document.activeElement).toBe(
      screen.getByRole("menuitem", { name: "Renombrar" }),
    );
  });

  it("moves between items with ArrowDown and ArrowUp, wrapping around", () => {
    const { trigger } = setup();
    fireEvent.click(trigger);

    fireEvent.keyDown(screen.getByRole("menuitem", { name: "Renombrar" }), {
      key: "ArrowDown",
    });
    expect(document.activeElement).toBe(
      screen.getByRole("menuitem", { name: "Eliminar" }),
    );

    // Past the last item wraps to the first.
    fireEvent.keyDown(screen.getByRole("menuitem", { name: "Eliminar" }), {
      key: "ArrowDown",
    });
    expect(document.activeElement).toBe(
      screen.getByRole("menuitem", { name: "Renombrar" }),
    );

    // And back up wraps to the last.
    fireEvent.keyDown(screen.getByRole("menuitem", { name: "Renombrar" }), {
      key: "ArrowUp",
    });
    expect(document.activeElement).toBe(
      screen.getByRole("menuitem", { name: "Eliminar" }),
    );
  });

  it("Escape closes the menu and returns focus to the trigger", () => {
    const { trigger } = setup();
    fireEvent.click(trigger);

    fireEvent.keyDown(screen.getByRole("menuitem", { name: "Renombrar" }), {
      key: "Escape",
    });

    expect(screen.queryByRole("menu")).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
  });

  it("closes on an outside click", () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    expect(screen.getByRole("menu")).toBeTruthy();

    fireEvent.mouseDown(document.body);

    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("clicking an item runs its action, closes the menu and returns focus to the trigger", () => {
    const { trigger, onRename } = setup();
    fireEvent.click(trigger);

    fireEvent.click(screen.getByRole("menuitem", { name: "Renombrar" }));

    expect(onRename).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
  });

  it("Enter on a focused item activates it", () => {
    const { trigger, onDelete } = setup();
    fireEvent.click(trigger);

    const item = screen.getByRole("menuitem", { name: "Eliminar" });
    item.focus();
    fireEvent.keyDown(item, { key: "Enter" });

    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("wires aria-controls and aria-labelledby between trigger and menu", () => {
    const { trigger } = setup();
    fireEvent.click(trigger);

    const menu = screen.getByRole("menu");
    expect(trigger.getAttribute("aria-controls")).toBe(menu.id);
    expect(menu.getAttribute("aria-labelledby")).toBe(trigger.id);
  });

  it("keeps aria-controls on the trigger while the menu is closed", () => {
    const { trigger } = setup();

    // Assistive tech can discover the controlled element even before opening.
    const controls = trigger.getAttribute("aria-controls");
    expect(controls).toBeTruthy();
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.click(trigger);
    expect(screen.getByRole("menu").id).toBe(controls);
  });

  it("restarts the item refs when the item set shrinks between opens", () => {
    const items2 = [
      { label: "Uno", onSelect: vi.fn() },
      { label: "Dos", onSelect: vi.fn() },
    ];
    const items3 = [...items2, { label: "Tres", onSelect: vi.fn() }];

    const { rerender } = render(
      <ActionMenu label="Opciones" items={items2}>
        ⋯
      </ActionMenu>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Opciones" }));
    // Grow so a third ref slot exists, then shrink: that slot goes stale while
    // the ref array keeps its previous length.
    rerender(
      <ActionMenu label="Opciones" items={items3}>
        ⋯
      </ActionMenu>,
    );
    rerender(
      <ActionMenu label="Opciones" items={items2}>
        ⋯
      </ActionMenu>,
    );

    // ArrowDown from the last item must wrap to the first, never land on the
    // stale third slot.
    const dos = screen.getByRole("menuitem", { name: "Dos" });
    dos.focus();
    fireEvent.keyDown(dos, { key: "ArrowDown" });

    expect(document.activeElement).toBe(
      screen.getByRole("menuitem", { name: "Uno" }),
    );
  });

  it("renders a disabled item as disabled and never activates it", () => {
    const onSelect = vi.fn();
    render(
      <ActionMenu
        label="Más opciones"
        items={[{ label: "Privacidad", onSelect, disabled: true }]}
      >
        +
      </ActionMenu>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Más opciones" }));
    const item = screen.getByRole("menuitem", {
      name: "Privacidad",
    }) as HTMLButtonElement;

    expect(item.disabled).toBe(true);
    fireEvent.click(item);
    expect(onSelect).not.toHaveBeenCalled();
  });
});
