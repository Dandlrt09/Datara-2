import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";

export interface ActionMenuItem {
  /** Visible label and accessible name of the item. */
  label: string;
  /** Runs when the item is activated (click, Enter or Space). */
  onSelect: () => void;
  /** Renders the item disabled; a disabled item never activates. */
  disabled?: boolean;
  /** Hover hint; defaults to the label. */
  title?: string;
}

export interface ActionMenuProps {
  /** Accessible name of the trigger button. */
  label: string;
  /** Hover hint for the trigger; defaults to `label`. */
  title?: string;
  /** Where the menu opens relative to the trigger. Defaults to `down`. */
  placement?: "up" | "down";
  /** Extra class on the trigger button (row chrome vs. composer chrome). */
  triggerClassName?: string;
  /** The trigger's contents (a glyph or an icon). */
  children: ReactNode;
  items: ActionMenuItem[];
}

/**
 * Accessible menu button (W3C ARIA APG).
 *
 * A real `button` trigger with `aria-haspopup="menu"` and `aria-expanded`
 * owns a sibling `role="menu"` of `role="menuitem"` buttons. Enter, Space and
 * ArrowDown/ArrowUp open the menu and move focus to an item; the arrow keys
 * wrap between items; Escape closes the menu and returns focus to the trigger;
 * a click outside closes it. The menu container is never focusable — focus
 * lives on the items — and activating an item runs its action, closes the menu
 * and returns focus to the trigger.
 *
 * The caller owns the trigger's look (class + children) and what each item
 * does; this component owns only the open/closed state and the focus moves.
 */
export function ActionMenu({
  label,
  title,
  placement = "down",
  triggerClassName,
  children,
  items,
}: ActionMenuProps) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  // Whether the next open focuses the first item (false) or the last (true).
  const openFromEndRef = useRef(false);
  const triggerId = useId();
  const menuId = useId();

  // Bound by the CURRENT item count, not the ref array's length: the array can
  // keep stale slots from a previous, longer item set and `focusItem` must
  // never land on one of them.
  const focusItem = (index: number) => {
    const count = items.length;
    if (count === 0) return;
    const bounded = ((index % count) + count) % count;
    itemRefs.current[bounded]?.focus();
  };

  const openMenu = (fromEnd: boolean) => {
    openFromEndRef.current = fromEnd;
    // Drop refs past the current item set so a shrunk list cannot leave a
    // stale slot for the focus moves below.
    itemRefs.current.length = items.length;
    setOpen(true);
  };

  // Move focus into the menu once it renders, so arrows and Escape work from
  // the keyboard immediately.
  useEffect(() => {
    if (!open) return;
    focusItem(openFromEndRef.current ? items.length - 1 : 0);
    // Only the open transition should move focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Outside click closes the menu. Listening on `mousedown` closes it before
  // the click's default action reaches whatever sits behind the menu.
  useEffect(() => {
    if (!open) return;
    const onDocumentMouseDown = (event: MouseEvent) => {
      const wrapper = wrapperRef.current;
      if (!wrapper) return;
      if (!wrapper.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDocumentMouseDown);
    return () => document.removeEventListener("mousedown", onDocumentMouseDown);
  }, [open]);

  const closeMenu = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  };

  const activateItem = (item: ActionMenuItem) => {
    if (item.disabled) return;
    item.onSelect();
    closeMenu(true);
  };

  const handleTriggerClick = () => {
    if (open) {
      closeMenu(false);
      return;
    }
    openMenu(false);
  };

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Enter" || event.key === " " || event.key === "ArrowDown") {
      event.preventDefault();
      openMenu(false);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      openMenu(true);
    }
  };

  const activeIndex = () =>
    itemRefs.current.findIndex((el) => el === document.activeElement);

  const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusItem(activeIndex() + 1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      focusItem(activeIndex() - 1);
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      focusItem(0);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      focusItem(items.length - 1);
    }
  };

  return (
    <div className="d-menu-wrap" ref={wrapperRef}>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        className={triggerClassName}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={label}
        title={title ?? label}
        onClick={handleTriggerClick}
        onKeyDown={handleTriggerKeyDown}
      >
        {children}
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-labelledby={triggerId}
          className={`d-menu d-menu-${placement}`}
          onKeyDown={handleMenuKeyDown}
        >
          {items.map((item, index) => (
            <button
              key={item.label}
              ref={(el) => {
                itemRefs.current[index] = el;
              }}
              type="button"
              role="menuitem"
              tabIndex={-1}
              className="d-menu-item"
              disabled={item.disabled}
              title={item.title ?? item.label}
              onClick={() => activateItem(item)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  activateItem(item);
                }
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
