import { defineConfig, devices } from "@playwright/test";

/**
 * Real-browser layout guard (odd/tasks/repintado-dark-cockpit.md, T4b).
 *
 * Chromium only, one worker, a fixed port and a Vite dev server the runner
 * owns: `reuseExistingServer: false` means a stale dev server on the port can
 * never make the guard pass against the wrong bundle. The spec-loading page is
 * `web/visual-check.html`, which `vite build` does not include in the app.
 *
 * The spec file is matched as `*.e2e.ts` on purpose: this repo runs the web
 * suite with vitest, whose default include also matches `*.spec.ts`, and
 * `vite.config.ts` (where vitest is configured) is out of this unit's edit
 * surface. A `.spec.ts` here would be picked up by `npm test` and fail.
 */
const PORT = 5199;
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.e2e.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: [["list"]],
  timeout: 30_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: BASE_URL,
    viewport: { width: 1280, height: 800 },
    trace: "off",
    screenshot: "off",
    video: "off",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
  ],
  webServer: {
    // `--host 127.0.0.1` is not decoration: vite's default host is `localhost`,
    // which on some runners resolves to `::1` only, so the guard would wait out
    // its whole timeout for a server that is up but not on the address the URL
    // asks for. That is exactly how this job failed its first CI run.
    command: `npx vite --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `${BASE_URL}/visual-check.html`,
    reuseExistingServer: false,
    timeout: 120_000,
    // Without these the runner reports only the timeout, never what vite said.
    stdout: "pipe",
    stderr: "pipe",
  },
});
