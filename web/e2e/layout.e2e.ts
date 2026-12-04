import { expect, test, type Page } from "@playwright/test";

/**
 * Real-browser layout guard (odd/tasks/repintado-dark-cockpit.md, T4b).
 *
 * The 0.2.0 bug: `web/src/design/tokens.ts` declared the type scale with a
 * numeric `lineHeight` (e.g. `body.lineHeight: 22.4`). In CSS a bare number in
 * `line-height` is a MULTIPLIER of the font size, so 22.4 over 14px text laid
 * out 313.6px per line and tore `PrivacyPanel` and `SaveAnalysisDialog` apart.
 * jsdom cannot lay text out and this repo runs no browser, so neither the token
 * invariant nor the source scan in `darkCockpitSurfaces.test.ts` could see the
 * real layout. This spec does: it mounts the two dialogs on the harness page
 * (`web/visual-check.html`) and measures them in Chromium.
 *
 * Everything below asserts a layout invariant that the whole family of
 * unitless-pixel bugs violates, not a pixel-perfect snapshot, so a deliberate
 * restyle does not have to update numbers here.
 */

const SESSION_ID = "visual-check-session";

/** Static answers for `PrivacyPanel`'s react-query reads (2 files, no scroll). */
const PRIVACY_FIXTURE = {
  session_id: SESSION_ID,
  privacy_level: "aggregates",
  levels: ["full", "aggregates", "schema", "masked"],
  files: [
    {
      file_id: 1,
      filename: "ventas_2026.xlsx",
      privacy_level: "full",
      effective_level: "full",
      column_aliases: null,
    },
    {
      file_id: 2,
      filename: "precios_proveedores_2025.csv",
      privacy_level: null,
      effective_level: "aggregates",
      column_aliases: null,
    },
  ],
};

const SURFACES = [
  { id: "save-analysis", title: "Guardar análisis" },
  { id: "privacy", title: "Privacidad" },
] as const;

/**
 * One DOM pass that returns every measurement the invariants need. It runs in
 * the browser, so it references nothing outside its own body — Playwright
 * serializes the function source, which is why the helpers live inside it.
 */
function collectLayoutReport() {
  function describeElement(el: Element): string {
    if (el.id) return `#${el.id}`;
    const testId = el.getAttribute("data-testid");
    if (testId) return `[data-testid="${testId}"]`;
    const parts: string[] = [];
    let node: Element | null = el;
    while (node && node !== document.body && node.parentElement) {
      let part = node.tagName.toLowerCase();
      const parent: Element = node.parentElement;
      const sameTag: Element[] = Array.prototype.filter.call(
        parent.children,
        (child: Element) => child.tagName === node!.tagName,
      );
      if (sameTag.length > 1) part += `:nth-of-type(${sameTag.indexOf(node) + 1})`;
      parts.unshift(part);
      node = node.parentElement;
    }
    return `body > ${parts.join(" > ")}`;
  }

  const bodyAndDescendants: Element[] = [
    document.body,
    ...Array.from(document.body.querySelectorAll("*")),
  ];

  // Invariant 1: a line box may not be more than 3x its own font size. A bare
  // numeric line-height fails here by construction (22.4x, 28x, ...).
  const lineHeightOffenders: unknown[] = [];
  bodyAndDescendants.forEach((el) => {
    const style = getComputedStyle(el);
    const fontSize = parseFloat(style.fontSize);
    if (!Number.isFinite(fontSize) || fontSize <= 0) return;
    const raw = style.lineHeight;
    if (raw === "normal") return;
    const lineHeight = parseFloat(raw);
    if (!Number.isFinite(lineHeight)) return;
    if (lineHeight > fontSize * 3) {
      lineHeightOffenders.push({
        selector: describeElement(el),
        fontSize: style.fontSize,
        lineHeight: raw,
        ratio: Math.round((lineHeight / fontSize) * 100) / 100,
        text: (el.textContent ?? "").trim().slice(0, 60),
      });
    }
  });

  // Invariant 2: panel geometry against the viewport.
  const panels = Array.from(
    document.querySelectorAll<HTMLElement>('[role="dialog"]'),
  ).map((panel) => {
    const rect = panel.getBoundingClientRect();
    return {
      selector: describeElement(panel),
      width: rect.width,
      height: rect.height,
      scrollHeight: panel.scrollHeight,
      clientHeight: panel.clientHeight,
      scrollTop: panel.scrollTop,
      overflowY: getComputedStyle(panel).overflowY,
    };
  });

  // Invariant 3: the title-to-next-element gap. Measured from the title's TEXT
  // box (`Range`, font-sized), not its line box: with a unitless line-height
  // the line box is huge but the visible text sits centred inside it, so the
  // element box would understate the whitespace the user actually sees.
  const titleGaps: unknown[] = [];
  document.querySelectorAll<HTMLElement>('[role="dialog"]').forEach((panel) => {
    const title = panel.querySelector<HTMLElement>('h1, h2, h3, h4, [role="heading"]');
    const next = title?.nextElementSibling;
    if (!title || !next) return;
    const range = document.createRange();
    range.selectNodeContents(title);
    const titleRect = range.getBoundingClientRect();
    const nextRect = next.getBoundingClientRect();
    titleGaps.push({
      panel: describeElement(panel),
      titleSelector: describeElement(title),
      nextSelector: describeElement(next),
      titleTextBottom: Math.round(titleRect.bottom),
      nextTop: Math.round(nextRect.top),
      gap: Math.round(nextRect.top - titleRect.bottom),
    });
  });

  // Invariant 4: no element is wider than the viewport. `body` clips with
  // `overflow-x: hidden`, so `scrollWidth` alone cannot be trusted; the
  // per-element rects are the honest signal.
  const viewportWidth = window.innerWidth;
  const documentScrollWidth = Math.max(
    document.documentElement.scrollWidth,
    document.body.scrollWidth,
  );
  const horizontalOffenders: unknown[] = [];
  bodyAndDescendants.forEach((el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    if (rect.right > viewportWidth + 1 || rect.left < -1) {
      horizontalOffenders.push({
        selector: describeElement(el),
        left: Math.round(rect.left),
        right: Math.round(rect.right),
      });
    }
  });

  return {
    viewportWidth,
    viewportHeight: window.innerHeight,
    lineHeightOffenders,
    panels,
    titleGaps,
    documentScrollWidth,
    horizontalOffenders,
  };
}

type PanelMetrics = {
  selector: string;
  width: number;
  height: number;
  scrollHeight: number;
  clientHeight: number;
  scrollTop: number;
  overflowY: string;
};
type TitleGap = {
  panel: string;
  titleSelector: string;
  nextSelector: string;
  titleTextBottom: number;
  nextTop: number;
  gap: number;
};

function defineLayoutInvariants() {
  test("no element lays out a line box taller than 3x its font size", async ({ page }) => {
    const report = await page.evaluate(collectLayoutReport);
    expect(
      report.lineHeightOffenders,
      `elements whose line-height exceeds 3x their font-size:\n${JSON.stringify(report.lineHeightOffenders, null, 2)}`,
    ).toEqual([]);
  });

  test("the dialog fits the viewport and does not scroll when its content fits", async ({ page }) => {
    const report = await page.evaluate(collectLayoutReport);
    const panels = report.panels as PanelMetrics[];
    expect(panels.length, "the harness must mount exactly one dialog").toBe(1);
    for (const panel of panels) {
      const context = `${panel.selector} ${JSON.stringify(panel)}`;
      expect(panel.width, context).toBeLessThanOrEqual(report.viewportWidth + 1);
      expect(panel.height, context).toBeLessThanOrEqual(report.viewportHeight * 0.85 + 1);
      expect(panel.scrollHeight, context).toBeLessThanOrEqual(panel.clientHeight + 1);
      expect(panel.scrollTop, context).toBe(0);
    }
  });

  test("the title sits less than 120px above the element below it", async ({ page }) => {
    const report = await page.evaluate(collectLayoutReport);
    const gaps = report.titleGaps as TitleGap[];
    expect(gaps.length, "the harness must render a dialog with a title and a sibling").toBe(1);
    for (const gap of gaps) {
      expect(
        gap.gap,
        `the gap under the title is the concrete 0.2.0 regression:\n${JSON.stringify(gap, null, 2)}`,
      ).toBeLessThan(120);
    }
  });

  test("nothing overflows the document horizontally", async ({ page }) => {
    const report = await page.evaluate(collectLayoutReport);
    expect(
      report.documentScrollWidth,
      `document scrollWidth > viewport ${report.viewportWidth}; offending elements:\n${JSON.stringify(report.horizontalOffenders, null, 2)}`,
    ).toBeLessThanOrEqual(report.viewportWidth + 1);
    expect(
      report.horizontalOffenders,
      `elements past the viewport edge:\n${JSON.stringify(report.horizontalOffenders, null, 2)}`,
    ).toEqual([]);
  });
}

async function openHarness(page: Page, id: string, title: string) {
  // Land on the final state: the dialogs honour `prefers-reduced-motion`, so
  // skipping their entrance animation keeps measurements off a moving target.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route(new RegExp(`/api/sessions/${SESSION_ID}/privacy$`), (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(PRIVACY_FIXTURE),
    }),
  );
  await page.goto(`/visual-check.html?surface=${id}`);
  await expect(page.locator('[role="dialog"]')).toBeVisible();
  await expect(page.locator('[role="dialog"] h2')).toHaveText(title);
  if (id === "privacy") {
    // Wait for the query fixture to resolve so the panel is measured with its
    // real content, not its loading skeleton.
    await expect(page.getByText("precios_proveedores_2025.csv")).toBeVisible();
  }
}

for (const surface of SURFACES) {
  test.describe(`${surface.title} (${surface.id})`, () => {
    test.beforeEach(async ({ page }) => {
      await openHarness(page, surface.id, surface.title);
    });
    defineLayoutInvariants();
  });
}

/**
 * The guard's own control, so a green run can never be a green that checks
 * nothing: serve the type scale with its `lineHeight` back in numeric form and
 * prove the line-height invariant flags it. `page.route` rewrites the module
 * Vite hands the browser; the production source is untouched.
 */
test("the guard catches the unitless type scale it exists for", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  let rewrote = false;
  await page.route(/\/src\/design\/tokens\.ts(\?.*)?$/, async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    const broken = body.replace(/lineHeight:\s*"([0-9.]+)px"/g, "lineHeight: $1");
    rewrote = broken !== body;
    await route.fulfill({ response, body: broken });
  });
  await page.goto("/visual-check.html?surface=save-analysis");
  await expect(page.locator('[role="dialog"]')).toBeVisible();

  const report = await page.evaluate(collectLayoutReport);
  expect(rewrote, "the fixture must actually rewrite the served type scale").toBe(true);
  expect(
    report.lineHeightOffenders.length,
    `a unitless type scale must produce offenders, got:\n${JSON.stringify(report.lineHeightOffenders, null, 2)}`,
  ).toBeGreaterThan(0);
});
