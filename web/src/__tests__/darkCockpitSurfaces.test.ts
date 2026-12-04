import { describe, expect, it } from "vitest";

/**
 * S8 — `web/src/design/tokens.ts` is the single source of visual values.
 *
 * An S8 failure is invisible to every other test in this repo: a raw hex
 * literal renders exactly like the token it was copied from, so a surface
 * drifts out of the design system without a single assertion going red. This
 * file is the one place that notices, and it exists because the chat batch
 * reached zero raw hex by hand and nothing was keeping it there for the
 * sessions that still have to repaint (T3-T6).
 *
 * Scope note: a file joins the list when its own session takes it to zero.
 * Adding a surface that still carries legacy hex would only make this guard
 * lie, which is why `DataFrameTable.tsx` and `PlotlyChart.tsx` are still
 * absent — they are T3's, and the control case below leans on one of them.
 */
const SURFACES = [
  "../components/PrivacyPanel.tsx",
  "../components/PrivacySelect.tsx",
  "../components/SelectFrame.tsx",
  "../components/SheetPicker.tsx",
  "../components/SaveAnalysisDialog.tsx",
  "../components/CrossingPanel.tsx",
  "../components/modalChrome.ts",
  "../routes/ChatView.tsx",
];

/** The surface the guard's own control case reads: in scope for the repaint,
 * out of scope for now because it still carries legacy hex. */
const OUT_OF_SCOPE = "../components/DataFrameTable.tsx";

/**
 * The sources, read through the bundler as raw text. Not through `node:fs`:
 * this project has one tsconfig with no Node types, so a test that reaches for
 * `process` or a `node:` import breaks `tsc -b` while vitest stays green — the
 * exact trap this guard was written to catch elsewhere.
 */
const SOURCES = import.meta.glob("../{components,routes}/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** A hex colour literal, the shape the design system forbids in components. */
const RAW_HEX = /#[0-9a-fA-F]{3,8}\b/g;

describe("Dark Cockpit surfaces", () => {
  it.each(SURFACES)("%s carries no raw hex literal", (file) => {
    const source = SOURCES[file];

    // A missing key would make the assertion below pass for the wrong reason.
    expect(source, `${file} was not picked up by the glob`).toBeTypeOf(
      "string",
    );
    expect(source.match(RAW_HEX) ?? []).toEqual([]);
  });

  it("would still catch a raw hex literal", () => {
    // The guard's own control: a file that HAS legacy hex must still match, so
    // a green run above can never be a green that checks nothing.
    const outOfScope = SOURCES[OUT_OF_SCOPE];

    expect(outOfScope).toBeTypeOf("string");
    expect(outOfScope.match(RAW_HEX)?.length ?? 0).toBeGreaterThan(0);
  });
});
