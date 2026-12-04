import { describe, it, expect } from "vitest";
import {
  colors,
  elevation,
  font,
  glass,
  layout,
  palette,
  radii,
  radius,
  space,
  spacing,
  text,
  typography,
} from "../design/tokens";
import { duration, easing, shift, transition } from "../design/motion";

/**
 * Receipt of the Dark Cockpit repaint (feature: odd/tasks/repintado-dark-cockpit.md).
 *
 * The earlier version of this file pinned the light-theme literals extracted
 * from ChatMessage.tsx and said, in its own words, that intentional value
 * changes "belong to the design overhaul and must update these expectations
 * deliberately". This is that deliberate update: the colour values now come
 * from the Dark Cockpit design system (design/system.md), the legacy geometry
 * stays byte-identical so no surface's layout shifts behind its own
 * migration, and the motion layer is pinned for the first time.
 */
describe("design tokens — Dark Cockpit", () => {
  it("pins the Dark Cockpit palette (one accent, three surfaces, three ink tiers)", () => {
    expect(palette).toEqual({
      bgBase: "#0A0B0D",
      surfaceSunken: "#0d0e10",
      surface: "#101216",
      surfaceRaised: "#16181D",
      ink: "#E6E8EC",
      inkDim: "#9AA0AA",
      inkFaint: "#6B7280",
      accent: "#2E7DFF",
      onAccent: "#FFFFFF",
      accentSoft: "#afc6ff",
      accentSubtle: "rgba(46, 125, 255, 0.08)",
      accentFocusRing: "rgba(46, 125, 255, 0.25)",
      borderSubtle: "rgba(255, 255, 255, 0.08)",
      borderHover: "rgba(255, 255, 255, 0.12)",
      borderGlass: "rgba(255, 255, 255, 0.10)",
      gridline: "rgba(255, 255, 255, 0.06)",
      success: "#3FB68B",
      warning: "#D9A03F",
      error: "#E5625E",
      errorText: "#ffb4ab",
      errorSurface: "rgba(229, 98, 94, 0.10)",
      warningText: "#D9A03F",
      warningSurface: "rgba(217, 160, 63, 0.10)",
      info: "#2E7DFF",
      infoText: "#afc6ff",
      infoSurface: "rgba(46, 125, 255, 0.08)",
    });
  });

  /**
   * The legacy names are what the surfaces not yet migrated import, so their
   * keys must not change and their values must be the dark ones: a single
   * light literal surviving here would show up as a white card on a near-black
   * page.
   */
  it("remaps every legacy colour name onto the dark palette", () => {
    expect(colors).toEqual({
      accent: "#2E7DFF",
      onAccent: "#FFFFFF",
      surfaceBubble: "#101216",
      surfaceSubtle: "#0d0e10",
      textPrimary: "#E6E8EC",
      textMuted: "#9AA0AA",
      borderLight: "rgba(255, 255, 255, 0.08)",
      codeSurface: "#0d0e10",
      codeHeaderSurface: "#16181D",
      codeBorder: "rgba(255, 255, 255, 0.08)",
      codeText: "#E6E8EC",
      codeHeaderText: "#9AA0AA",
      codeButtonSurface: "#16181D",
      codeButtonSurfaceError: "rgba(229, 98, 94, 0.15)",
      codeButtonText: "#E6E8EC",
      danger: "#E5625E",
      dangerText: "#ffb4ab",
      dangerSurface: "rgba(229, 98, 94, 0.10)",
      warning: "#D9A03F",
      warningText: "#D9A03F",
      warningSurface: "rgba(217, 160, 63, 0.10)",
      info: "#2E7DFF",
      infoText: "#afc6ff",
      infoSurface: "rgba(46, 125, 255, 0.08)",
    });
  });

  it("leaves no light-theme literal behind anywhere in the token layer", () => {
    const dump = JSON.stringify({ colors, palette, radii, spacing, typography, elevation, glass });
    for (const lightLiteral of ["#f8f9fa", "#f0f0f0", "#fafafa", "#333", "#888", "#007bff", "#e0e0e0", "#fdf0ef", "#fdf3ec", "#ebf5fb"]) {
      expect(dump).not.toContain(lightLiteral);
    }
  });

  /**
   * Geometry is deliberately NOT part of the flip. Paddings and radii still
   * feed every pre-repaint surface, and growing them from here would change
   * layouts nobody has looked at yet. Each surface adopts the Dark Cockpit
   * scale as the repaint reaches it (T2-T5).
   */
  it("keeps the legacy geometry byte-identical until each surface migrates", () => {
    expect(spacing).toEqual({ none: 0, xs: 2, sm: 4, md: 8, lg: 10, xl: 12, xxl: 16 });
    expect(radii).toEqual({ sm: 4, md: 6, lg: 8, xl: 12 });
    expect(typography.fontSize).toEqual({ xs: "0.75em", sm: "0.85em" });
  });

  it("exposes the Dark Cockpit grid, radius scale, layout and type scale", () => {
    expect(space).toEqual({
      xs: 4,
      sm: 8,
      md: 12,
      lg: 16,
      xl: 20,
      gutter: 16,
      gutterLg: 24,
      margin: 16,
      marginMd: 24,
      marginLg: 32,
    });
    expect(radius).toEqual({ sm: 4, md: 8, card: 10, lg: 12, xl: 16, pill: 9999 });
    expect(layout).toEqual({
      sidebarWidth: 240,
      railWidth: 64,
      topbarHeight: 56,
      contentMaxWidth: 760,
      breakpoint: { mobile: 768, desktop: 1024 },
    });
    // `lineHeight` is pinned as a unit-carrying string on purpose: see the
    // unitless guard below and the note in `design/tokens.ts`.
    expect(text.h1).toEqual({ fontSize: 28, lineHeight: "36px", fontWeight: 500, letterSpacing: "-0.02em" });
    expect(text.body).toEqual({ fontSize: 14, lineHeight: "22.4px", fontWeight: 400, letterSpacing: "0" });
    expect(text.numeral).toEqual({ fontSize: 13, lineHeight: "18px", fontWeight: 500, letterSpacing: "0" });
    expect(elevation).toEqual({
      sm: "0 1px 2px rgba(0, 0, 0, 0.4)",
      lg: "0 12px 32px rgba(0, 0, 0, 0.55)",
    });
    expect(glass).toEqual({ fill: "rgba(22, 24, 29, 0.75)", blur: "blur(20px)" });
  });

  /**
   * In CSS a bare `line-height: 22.4` is not 22.4 pixels: it is 22.4 TIMES the
   * font size, so over 14px text that is 313px per line. React forwards the
   * number untouched, and the type scale goes straight into inline styles
   * (`PrivacyPanel`, `SaveAnalysisDialog` spread it), which is how a unitless
   * value tore both dialogs apart with one text line per screen.
   *
   * jsdom cannot lay text out, so no behavioural test can see this: the only
   * place that can is the token layer's own contract.
   */
  it("never lets the type scale emit a unitless line-height", () => {
    for (const [name, style] of Object.entries(text)) {
      expect(
        String(style.lineHeight),
        `${name}.lineHeight must carry a CSS unit`,
      ).toMatch(/^\d+(\.\d+)?(px|em|rem)$/);
    }
  });

  /**
   * Neither font is bundled or fetched: the stack must keep platform
   * fallbacks after the intended family, or every machine without Inter
   * installed falls back to a serif default.
   */
  it("keeps platform fallbacks behind the intended font families", () => {
    expect(font.sans).toBe('"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif');
    expect(font.mono).toBe('"JetBrains Mono", ui-monospace, "SF Mono", Menlo, monospace');
    expect(typography.fontMono).toBe(font.mono);
  });
});

describe("design tokens — motion layer", () => {
  it("pins the duration ladder, easing curves and travel distances", () => {
    expect(duration).toEqual({ instant: 0, fast: 120, base: 180, slow: 280, slower: 420 });
    expect(easing).toEqual({
      standard: "cubic-bezier(0.2, 0, 0, 1)",
      decelerate: "cubic-bezier(0, 0, 0.2, 1)",
      accelerate: "cubic-bezier(0.4, 0, 1, 1)",
      overshoot: "cubic-bezier(0.34, 1.2, 0.64, 1)",
    });
    expect(shift).toEqual({ sm: 4, md: 8, lg: 16 });
  });

  it("builds CSS transition values from the tokens, never from a hand-written duration", () => {
    expect(transition("background-color")).toBe("background-color 180ms cubic-bezier(0.2, 0, 0, 1)");
    expect(transition("border-color", { durationMs: duration.fast })).toBe(
      "border-color 120ms cubic-bezier(0.2, 0, 0, 1)",
    );
    expect(
      transition(["background-color", "color"], { durationMs: duration.fast, easingValue: easing.accelerate }),
    ).toBe("background-color 120ms cubic-bezier(0.4, 0, 1, 1), color 120ms cubic-bezier(0.4, 0, 1, 1)");
    expect(transition("opacity", { durationMs: duration.slower, delayMs: 60 })).toBe(
      "opacity 420ms cubic-bezier(0.2, 0, 0, 1) 60ms",
    );
  });
});
