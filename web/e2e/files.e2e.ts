import { expect, test, type Page } from "@playwright/test";

/**
 * Real-browser layout guard for the grouped Files table
 * (odd/tasks/deudas-verificacion-y-changelog.md, G1, S1).
 *
 * Two defects shipped on the Archivos screen and only a real browser could see
 * either: jsdom lays nothing out, so no vitest in this repo can.
 *
 * 1. The black band. A `<td>` with `display: flex` leaves table layout: the
 *    browser wraps it in an anonymous table-cell that stretches to the row
 *    height while the flex box keeps only its content height, and the space
 *    between the two has no background -- the page background shows through as
 *    a black band under any row taller than its content (a row with an opened
 *    Perfil/Hojas panel). The fix was to make `.d-files-size-cell` plain block
 *    flow; this spec samples every cell with `document.elementsFromPoint` so
 *    the anonymous wrapper cannot come back unnoticed.
 *
 * 2. The picker hijack. `Subir a:` lives inside the dropzone, whose root opens
 *    the OS file dialog on any click that bubbles to it. The destination now
 *    stops its own clicks; a click elsewhere in the dropzone must still open
 *    the picker. Both directions are counted through the `filechooser` event.
 *
 * The fixtures arrive by intercepting `/api/*` with `page.route` before
 * `page.goto`, so the guard measures the real rendered table, not a skeleton.
 * This file is `*.e2e.ts` on purpose: vitest's include also matches
 * `*.spec.ts`, and a spec here would be picked up by `npm test`.
 */

const SESSION_A = {
  id: "files-session-a",
  title: "Ventas Q1",
  created_at: "2026-01-02T10:00:00Z",
  updated_at: "2026-01-03T10:00:00Z",
};
const SESSION_B = {
  id: "files-session-b",
  title: "Marketing",
  created_at: "2025-12-20T10:00:00Z",
  updated_at: "2025-12-21T10:00:00Z",
};

const XLSX_NAME = "ventas_2026.xlsx";
const CSV_NAME = "precios_proveedores_2025.csv";

/** `GET /api/files/groups`, newest first: the first group opens by default. */
const GROUPS = [
  {
    session_id: SESSION_A.id,
    session_title: SESSION_A.title,
    updated_at: SESSION_A.updated_at,
    file_count: 2,
  },
  {
    session_id: SESSION_B.id,
    session_title: SESSION_B.title,
    updated_at: SESSION_B.updated_at,
    file_count: 1,
  },
];

/** `GET /api/sessions/{id}/files`: bare `FileResponse[]`, no session metadata. */
const FILES_A = [
  {
    id: 101,
    filename: XLSX_NAME,
    format: "xlsx",
    size_bytes: 52_428_800,
    row_count: 12_000,
    created_at: "2026-01-03T09:00:00Z",
    has_profile: true,
  },
  {
    id: 102,
    filename: CSV_NAME,
    format: "csv",
    size_bytes: 1_048_576,
    row_count: 320,
    created_at: "2026-01-02T09:00:00Z",
    has_profile: true,
  },
];

const FILES_B = [
  {
    id: 201,
    filename: "leads_campana.csv",
    format: "csv",
    size_bytes: 2_048,
    row_count: 40,
    created_at: "2025-12-21T09:00:00Z",
    has_profile: true,
  },
];

/** `GET /api/settings`: the resolved per-file cap the size bar measures against. */
const SETTINGS = {
  user_id: 1,
  has_api_key: true,
  default_model: "openai/gpt-4o-mini",
  max_upload_bytes: 104_857_600,
  number_format: "es",
  date_format: "relative",
  currency_symbol: "US$",
  open_behavior: "new_session",
};

/** `GET /api/sessions/{id}/privacy`: the per-row privacy select reads it. */
const PRIVACY_A = {
  session_id: SESSION_A.id,
  privacy_level: "aggregates",
  levels: ["full", "aggregates", "schema", "masked"],
  files: [
    {
      file_id: 101,
      filename: XLSX_NAME,
      privacy_level: null,
      effective_level: "aggregates",
      column_aliases: null,
    },
    {
      file_id: 102,
      filename: CSV_NAME,
      privacy_level: "full",
      effective_level: "full",
      column_aliases: null,
    },
  ],
};

/** `GET /api/files/{id}/profile`: enough columns that the opened panel makes
 * the row clearly taller than the size cell's own content. */
const PROFILE_101 = {
  file_id: 101,
  schema: {
    columns: [
      { name: "fecha", dtype: "datetime64[ns]" },
      { name: "producto", dtype: "object" },
      { name: "cantidad", dtype: "int64" },
      { name: "precio_unitario", dtype: "float64" },
      { name: "total", dtype: "float64" },
    ],
  },
  stats: {
    fecha: { null_count: 0, unique_count: 365, min: "2026-01-01", max: "2026-12-31" },
    producto: { null_count: 4, unique_count: 128, min: "Aceite", max: "Yerba" },
    cantidad: { null_count: 0, unique_count: 96, min: 1, max: 480 },
    precio_unitario: { null_count: 2, unique_count: 610, min: 0.99, max: 9999.5 },
    total: { null_count: 0, unique_count: 7200, min: 1.5, max: 123456.78 },
  },
  sample: [],
  generated_at: "2026-01-03T09:30:00Z",
};

/**
 * One DOM pass over the file rows that returns every measurement the two table
 * invariants need. It runs in the browser, so it references nothing outside its
 * own body -- Playwright serializes the function source, which is why the
 * helper lives inside it.
 */
function collectFilesLayoutReport() {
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

  // A file row is the one that owns a size cell; the group-header and
  // pagination rows do not, so they are not measured here.
  const fileRows = Array.from(
    document.querySelectorAll<HTMLTableRowElement>(".d-files-table tbody tr"),
  ).filter((tr) => tr.querySelector(".d-files-size-cell") !== null);

  const cellPaintOffenders: unknown[] = [];
  const cellHeightOffenders: unknown[] = [];

  fileRows.forEach((tr) => {
    // Bring the row fully into view first: `elementsFromPoint` only sees the
    // viewport, and a row below the fold would report phantom offenders.
    tr.scrollIntoView({ block: "center" });
    const rowRect = tr.getBoundingClientRect();
    // Only the row's OWN cells: an opened Perfil panel renders a nested
    // `<table>` whose cells are not the row's and are not row-tall by design.
    const cells = Array.from(tr.children).filter(
      (child): child is HTMLTableCellElement => child.tagName === "TD",
    );
    cells.forEach((td) => {
      const cellRect = td.getBoundingClientRect();

      // Invariant 1: every cell is as tall as its row. A cell that left table
      // layout (`display: flex`) shrinks to its content height and fails here.
      if (Math.abs(cellRect.height - rowRect.height) > 1) {
        cellHeightOffenders.push({
          selector: describeElement(td),
          cellHeight: Math.round(cellRect.height * 100) / 100,
          rowHeight: Math.round(rowRect.height * 100) / 100,
          text: (td.textContent ?? "").trim().slice(0, 40),
        });
      }

      // Invariant 2: the cell paints itself. Sample the ROW's vertical centre
      // and 90% of the ROW height (not the cell's, which is exactly what
      // shrinks under the bug) at the cell's horizontal centre. The topmost hit
      // must be the cell or one of its descendants -- never `body`/`html` and
      // never the bare `<tr>` an anonymous table-cell wrapper would leave.
      const x = cellRect.left + cellRect.width / 2;
      [rowRect.top + rowRect.height / 2, rowRect.top + rowRect.height * 0.9].forEach(
        (y) => {
          // A row taller than the viewport cannot be sampled end to end; the
          // harness rows are not, so an off-screen sample is skipped rather
          // than reported as a phantom offender.
          if (y < 0 || y > window.innerHeight - 1) return;
          const top = document.elementsFromPoint(x, y)[0] as Element | undefined;
          const owned = top !== undefined && (top === td || td.contains(top));
          if (!owned) {
            cellPaintOffenders.push({
              selector: describeElement(td),
              sampleX: Math.round(x),
              sampleY: Math.round(y),
              topmost: top ? describeElement(top) : "(none)",
              text: (td.textContent ?? "").trim().slice(0, 40),
            });
          }
        },
      );
    });
  });

  return {
    fileRowCount: fileRows.length,
    cellPaintOffenders,
    cellHeightOffenders,
  };
}

/** Intercept every read the Files screen issues, then land on real content. */
async function openFilesHarness(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route(/\/api\/sessions$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([SESSION_A, SESSION_B]),
    }),
  );
  await page.route(/\/api\/files\/groups$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(GROUPS),
    }),
  );
  await page.route(new RegExp(`/api/sessions/${SESSION_A.id}/files(\\?.*)?$`), (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(FILES_A),
    }),
  );
  await page.route(new RegExp(`/api/sessions/${SESSION_B.id}/files(\\?.*)?$`), (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(FILES_B),
    }),
  );
  await page.route(/\/api\/settings$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(SETTINGS),
    }),
  );
  await page.route(new RegExp(`/api/sessions/${SESSION_A.id}/privacy$`), (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(PRIVACY_A),
    }),
  );
  await page.route(/\/api\/files\/(\d+)\/profile$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(PROFILE_101),
    }),
  );

  await page.goto("/visual-check.html?surface=files");
  // Wait for real content: the group header and its expanded rows, not a
  // loading skeleton.
  await expect(page.getByRole("button", { name: /Ventas Q1/ })).toBeVisible();
  await expect(page.getByText(XLSX_NAME)).toBeVisible();
}

/** Open the first row's `Perfil` panel, so its row is taller than the size
 * cell's own content -- the state the black band showed up in. */
async function openProfilePanel(page: Page, filename: string) {
  await page.getByRole("button", { name: `Más opciones de ${filename}` }).click();
  await page.getByRole("menuitem", { name: "Perfil" }).click();
  await expect(page.locator(".d-actions-panel")).toBeVisible();
}

test("every cell of a grown Files row paints itself", async ({ page }) => {
  await openFilesHarness(page);
  await openProfilePanel(page, XLSX_NAME);

  const report = await page.evaluate(collectFilesLayoutReport);
  expect(report.fileRowCount, "the harness must render file rows").toBeGreaterThan(0);
  expect(
    report.cellPaintOffenders,
    `cells whose sample point is painted by another element (the black-band class):\n${JSON.stringify(report.cellPaintOffenders, null, 2)}`,
  ).toEqual([]);
});

test("a grown row keeps every cell as tall as the row", async ({ page }) => {
  await openFilesHarness(page);
  await openProfilePanel(page, XLSX_NAME);

  const report = await page.evaluate(collectFilesLayoutReport);
  expect(report.fileRowCount, "the harness must render file rows").toBeGreaterThan(0);
  expect(
    report.cellHeightOffenders,
    `cells shorter than their row (a <td> that left table layout):\n${JSON.stringify(report.cellHeightOffenders, null, 2)}`,
  ).toEqual([]);
});

test("clicking the Subir a select does not open the file picker", async ({ page }) => {
  await openFilesHarness(page);

  let chooserCount = 0;
  page.on("filechooser", () => {
    chooserCount += 1;
  });
  await page.locator("#files-upload-dest").click();
  // Negative assertion: give an (incorrect) file chooser a beat to fire.
  await page.waitForTimeout(300);
  expect(
    chooserCount,
    "the Subir a select must stop its own click before it reaches the dropzone root",
  ).toBe(0);
});

test("a click elsewhere in the dropzone still opens the picker once", async ({ page }) => {
  await openFilesHarness(page);

  let chooserCount = 0;
  page.on("filechooser", () => {
    chooserCount += 1;
  });
  await page.locator(".d-dropzone p").first().click();
  await page.waitForTimeout(300);
  expect(
    chooserCount,
    "a click outside the destination must still reach the dropzone root exactly once",
  ).toBe(1);
});

/**
 * The guard's own control, so a green run can never be a green that checks
 * nothing: put `display: flex` back on the size cell and prove the
 * cell-painting invariant flags it. `page.addStyleTag` injects the rule into
 * the served page; the production source is untouched. Mirrors the control in
 * `layout.e2e.ts`.
 */
test("the guard catches the black band it exists for", async ({ page }) => {
  await openFilesHarness(page);
  await openProfilePanel(page, XLSX_NAME);

  const clean = await page.evaluate(collectFilesLayoutReport);
  expect(
    clean.cellPaintOffenders,
    "the shipped fix must be clean before the control mutates it",
  ).toEqual([]);

  await page.addStyleTag({
    content: ".d-files-size-cell { display: flex; flex-direction: column; gap: 5px; }",
  });

  const broken = await page.evaluate(collectFilesLayoutReport);
  expect(
    broken.cellPaintOffenders.length,
    `display:flex back on the size cell must produce offenders, got:\n${JSON.stringify(broken.cellPaintOffenders, null, 2)}`,
  ).toBeGreaterThan(0);
});
