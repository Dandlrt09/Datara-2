/* F7-advisories / T6 — every boot route goes through `LazyRoute`.
 *
 * The defect found in live validation: with the network cut, the dynamic
 * `import()` of a boot route (login, first-run, the shell) rejects. `App` used
 * to render every route through a bare `lazy()`, so the rejection escaped to the
 * top-level `Suspense` and tore the whole tree down: a blank page, no message.
 *
 * `LazyRoute`'s own boundary behaviour (catch the rejected import, warn, retry)
 * is covered in `LazyRoute.test.tsx`; what this file pins is the wiring: no boot
 * route is left outside it.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// Stand-in for the real boundary: proves each route is rendered through it.
vi.mock("../components/LazyRoute", () => ({
  LazyRoute: ({ viewName }: { viewName: string }) => (
    <div>lazy-route:{viewName}</div>
  ),
}));

import App from "../App";

function renderApp(route: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[route]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("App boot routes go through LazyRoute (T6)", () => {
  it.each([
    ["/first-run", "lazy-route:First run"],
    ["/login", "lazy-route:Login"],
    ["/check-email", "lazy-route:Check email"],
    ["/verify-email?token=abc", "lazy-route:Verify email"],
    ["/forgot-password", "lazy-route:Forgot password"],
    ["/reset-password?token=abc", "lazy-route:Reset password"],
    ["/terminos", "lazy-route:Terms"],
    ["/app/chat", "lazy-route:App shell"],
  ])("routes %s through the boundary", async (route, marker) => {
    renderApp(route);

    expect(await screen.findByText(marker)).toBeTruthy();
  });
});
