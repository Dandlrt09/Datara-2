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
 * lie.
 */
const SURFACES = [
  "../components/PrivacyPanel.tsx",
  "../components/PrivacySelect.tsx",
  "../components/SelectFrame.tsx",
  "../components/SheetPicker.tsx",
  "../components/SaveAnalysisDialog.tsx",
  "../components/CrossingPanel.tsx",
  "../components/modalChrome.ts",
  "../components/DataFrameTable.tsx",
  "../components/PlotlyChart.tsx",
  "../routes/ChatView.tsx",
  "../routes/FilesView.tsx",
  "../routes/SettingsView.tsx",
  "../routes/settings/parts.tsx",
  "../routes/settings/theme.ts",
  "../routes/settings/ProviderGuide.tsx",
  "../components/ProfileTable.tsx",
  "../components/ConfirmDialog.tsx",
  "../components/ErrorCard.tsx",
  "../components/ExposureMeter.tsx",
  // The profile console (T7b.7): the shell, the cards each session repainted
  // and the pending-deletion wall. `components/ActiveSessionsCard.tsx` joined
  // in T7b.7b, the last surface of the front to reach zero hex.
  "../routes/ProfileView.tsx",
  "../components/PreferencesCard.tsx",
  "../components/ExportAccountCard.tsx",
  "../components/ActivityLogCard.tsx",
  "../components/ActiveSessionsCard.tsx",
  "../components/UsageCard.tsx",
  "../components/DeleteAccountDialog.tsx",
  "../components/PendingDeletionScreen.tsx",
  "../components/profile/ProfileSectionIcon.tsx",
  // The two dialogs the profile console opens but never painted (T7b.7c): the
  // name editor and the password change kept the light-theme literals of the
  // pre-cockpit shell — hard hex, `em` sizes and their own panel chrome — while
  // every surface around them had already been repainted. They now borrow the
  // same `.d-dialog*` family as the deletion dialog.
  "../components/NameDialog.tsx",
  "../components/ChangePasswordDialog.tsx",
  // The local entry family (entrada front, T1-T4): the welcome screen, the
  // data-folder picker and the mandatory lock wall. They reached zero hex with
  // the `.d-entry*` / `.d-wall*` classes, so the guard can hold them.
  "../routes/FirstRunScreen.tsx",
  "../routes/DataFolderScreen.tsx",
  "../routes/LockStepScreen.tsx",
];

/** The file the guard's own control case reads. It is the design system itself:
 * `tokens.ts` is where hex literals are *defined*, so it must keep them forever.
 * Pinning the control there instead of on a surface still waiting for its
 * repaint means the control can never stop being a control the day that surface
 * joins the list above. */
const CONTROL_SOURCE = "../design/tokens.ts";

/**
 * The sources, read through the bundler as raw text. Not through `node:fs`:
 * this project has one tsconfig with no Node types, so a test that reaches for
 * `process` or a `node:` import breaks `tsc -b` while vitest stays green — the
 * exact trap this guard was written to catch elsewhere.
 */
const SOURCES = import.meta.glob("../{components,routes,design}/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** One level deeper: `routes/settings/*`, `routes/setup/*` and
 * `components/profile/*` are out of reach of the pattern above. Kept separate
 * from {@link SOURCES} so the unitless line-height scan keeps its current
 * scope (the hex guard reads {@link ALL_SOURCES}). */
const NESTED_SOURCES = import.meta.glob(
  ["../routes/{settings,setup}/*.{ts,tsx}", "../components/profile/*.{ts,tsx}"],
  {
    query: "?raw",
    import: "default",
    eager: true,
  },
) as Record<string, string>;

const ALL_SOURCES = { ...SOURCES, ...NESTED_SOURCES };

/** A hex colour literal, the shape the design system forbids in components. */
const RAW_HEX = /#[0-9a-fA-F]{3,8}\b/g;

describe("Dark Cockpit surfaces", () => {
  it.each(SURFACES)("%s carries no raw hex literal", (file) => {
    const source = ALL_SOURCES[file];

    // A missing key would make the assertion below pass for the wrong reason.
    expect(source, `${file} was not picked up by the glob`).toBeTypeOf(
      "string",
    );
    expect(source.match(RAW_HEX) ?? []).toEqual([]);
  });

  it("would still catch a raw hex literal", () => {
    // The guard's own control: a file that HAS hex must still match, so a green
    // run above can never be a green that checks nothing.
    const control = SOURCES[CONTROL_SOURCE];

    expect(control, `${CONTROL_SOURCE} was not picked up by the glob`).toBeTypeOf(
      "string",
    );
    expect(control.match(RAW_HEX)?.length ?? 0).toBeGreaterThan(0);
  });
});

/**
 * A bare numeric `lineHeight` on its way into an inline style. In CSS that is
 * not a pixel height: it is a MULTIPLIER of the font size, so `22.4` over 14px
 * text is 313.6px per line. React forwards the number untouched, and that is
 * what tore `PrivacyPanel` and `SaveAnalysisDialog` apart, one line of text per
 * screen, in 0.2.0.
 *
 * Legitimate unitless line-heights are small multipliers (`1`, `1.4`, `1.5`),
 * so everything at or above this bound is a pixel value written without its
 * unit. jsdom cannot lay text out and this repo runs no browser, so this scan
 * is the only thing that can notice the class of bug at all.
 */
const PIXEL_LINE_HEIGHT = 4;

const NUMERIC_LINE_HEIGHT = /lineHeight:\s*(\d+(?:\.\d+)?)\s*[,}]/g;

/** Every numeric `lineHeight` at or above {@link PIXEL_LINE_HEIGHT}. */
function unitlessPixelLineHeights(source: string): number[] {
  return [...source.matchAll(NUMERIC_LINE_HEIGHT)]
    .map((match) => Number(match[1]))
    .filter((value) => value >= PIXEL_LINE_HEIGHT);
}

describe("CSS values that need a unit", () => {
  it("no source writes a pixel line-height without its unit", () => {
    const offenders = Object.entries(SOURCES)
      .map(([file, source]) => [file, unitlessPixelLineHeights(source)] as const)
      .filter(([, values]) => values.length > 0);

    expect(offenders).toEqual([]);
  });

  it("would still catch a pixel line-height, and leaves a multiplier alone", () => {
    // The guard's own control, so a green run can never be a green that checks
    // nothing: the bug shape matches, and this repo's deliberate multipliers do
    // not.
    expect(unitlessPixelLineHeights("style={{ lineHeight: 22.4 }}")).toEqual([
      22.4,
    ]);
    expect(unitlessPixelLineHeights("style={{ lineHeight: 1.5 }}")).toEqual([]);
  });
});
