import { describe, expect, it } from "vitest";

/**
 * S8 — `web/src/design/tokens.ts` is the single source of visual values.
 *
 * An S8 failure is invisible to every other test in this repo: a raw hex
 * literal renders exactly like the token it was copied from, so a surface
 * drifts out of the design system without a single assertion going red. This
 * file is the one place that notices, and it exists because the chat batch
 * reached zero raw hex in these components by hand and nothing was keeping it
 * there for the sessions that still have to repaint (T3-T6).
 *
 * Scope note: it lists the surfaces this batch repainted, not the whole app.
 * A file joins the list when its own session takes it to zero — adding a
 * surface that still carries legacy hex would only make this guard lie. Right
 * now `ChatView.tsx`, `DataFrameTable.tsx` and `PlotlyChart.tsx` are
 * deliberately absent for exactly that reason.
 */
const SURFACES = [
  "PrivacyPanel.tsx",
  "PrivacySelect.tsx",
  "SelectFrame.tsx",
  "SheetPicker.tsx",
  "SaveAnalysisDialog.tsx",
  "CrossingPanel.tsx",
  "modalChrome.ts",
];

/**
 * The component sources, read through the bundler as raw text. Not through
 * `node:fs`: this project has one tsconfig with no Node types, so a test that
 * reaches for `process` or a `node:` import breaks `tsc -b` while vitest stays
 * green — the exact trap this guard was written to catch elsewhere.
 */
const SOURCES = import.meta.glob("../components/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** A hex colour literal, the shape the design system forbids in components. */
const RAW_HEX = /#[0-9a-fA-F]{3,8}\b/g;

describe("Dark Cockpit surfaces", () => {
  it.each(SURFACES)("%s carries no raw hex literal", (file) => {
    const source = SOURCES[`../components/${file}`];

    // A missing key would make the assertion below pass for the wrong reason.
    expect(source, `${file} was not picked up by the glob`).toBeTypeOf(
      "string",
    );
    expect(source.match(RAW_HEX) ?? []).toEqual([]);
  });

  it("would still catch a raw hex literal", () => {
    // The guard's own control. `DataFrameTable` is deliberately out of scope
    // precisely because it still carries legacy hex (T3 will take it to
    // zero), so it proves the pattern and the glob agree on a file that HAS
    // hex. Without this, a typo in the glob key would turn every assertion
    // above into a green that checks nothing.
    const outOfScope = SOURCES["../components/DataFrameTable.tsx"];

    expect(outOfScope).toBeTypeOf("string");
    expect(outOfScope.match(RAW_HEX)?.length ?? 0).toBeGreaterThan(0);
  });
});
