/* F8/S2 — the in-app update banner.
 *
 * The banner is derived from the latest-release read: it appears only when a
 * newer version is published, links to the release page and shows the SHA-256
 * when the backend has it. No update, or a failed read, renders nothing — a
 * failed update check is not an error the user needs to see.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, cleanup, fireEvent } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";
import UpdateNotice from "../components/UpdateNotice";

const { useLatestReleaseMock } = vi.hoisted(() => ({
  useLatestReleaseMock: vi.fn(),
}));

vi.mock("../queries/useLatestRelease", () => ({
  useLatestRelease: () => useLatestReleaseMock(),
}));

const DIGEST = "a".repeat(64);
const RELEASE_URL = "https://github.com/Dandlrt09/Datara-2/releases/tag/v0.2.0";

function renderNotice(data: unknown, isError = false) {
  useLatestReleaseMock.mockReturnValue({ data, isError });
  return renderWithProviders(<UpdateNotice />);
}

beforeEach(() => {
  cleanup();
  useLatestReleaseMock.mockReset();
  // The dismissal is remembered per version in localStorage.
  window.localStorage.clear();
});

describe("UpdateNotice", () => {
  it("can be dismissed, and stays dismissed for that version", () => {
    // It shows up at start, so it must be dismissible; the decision is
    // remembered per version so the next release is announced again.
    const data = {
      latest_version: "0.2.0",
      release_url: RELEASE_URL,
      sha256: null,
      update_available: true,
    };
    const first = renderNotice(data);
    fireEvent.click(screen.getByRole("button", { name: "Ocultar el aviso de actualización" }));
    expect(screen.queryByRole("status")).toBeNull();
    first.unmount();

    // A reload keeps it dismissed…
    cleanup();
    renderNotice(data);
    expect(screen.queryByRole("status")).toBeNull();

    // …and a newer version brings it back.
    cleanup();
    renderNotice({ ...data, latest_version: "0.3.0" });
    expect(screen.getByText("Hay una versión nueva: 0.3.0")).toBeTruthy();
  });


  it("renders nothing when there is no update", () => {
    renderNotice({
      latest_version: "0.1.0",
      release_url: RELEASE_URL,
      sha256: null,
      update_available: false,
    });

    expect(screen.queryByRole("status")).toBeNull();
  });

  it("renders nothing when the read failed", () => {
    renderNotice(undefined, true);

    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows the new version and links to the release page", () => {
    renderNotice({
      latest_version: "0.2.0",
      release_url: RELEASE_URL,
      sha256: null,
      update_available: true,
    });

    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.getByText("Hay una versión nueva: 0.2.0")).toBeTruthy();

    const link = screen.getByRole("link") as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe(RELEASE_URL);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noreferrer");
  });

  it("shows the SHA-256 and says the download is verified with it", () => {
    renderNotice({
      latest_version: "0.2.0",
      release_url: RELEASE_URL,
      sha256: DIGEST,
      update_available: true,
    });

    expect(screen.getByText(new RegExp(DIGEST))).toBeTruthy();
    expect(screen.getByText(/verifica/)).toBeTruthy();
  });

  it("still shows the notice when the backend has no digest", () => {
    renderNotice({
      latest_version: "0.2.0",
      release_url: RELEASE_URL,
      sha256: null,
      update_available: true,
    });

    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.queryByText(/SHA-256/)).toBeNull();
  });

  it("renders no link when the release URL is not https", () => {
    renderNotice({
      latest_version: "0.2.0",
      release_url: "http://github.com/Dandlrt09/Datara-2/releases/tag/v0.2.0",
      sha256: null,
      update_available: true,
    });

    expect(screen.queryByRole("link")).toBeNull();
  });

  it("renders no link for a javascript URL", () => {
    renderNotice({
      latest_version: "0.2.0",
      release_url: "javascript:alert(1)",
      sha256: null,
      update_available: true,
    });

    expect(screen.queryByRole("link")).toBeNull();
  });
});
