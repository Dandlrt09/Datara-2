import { useState } from "react";
import { useLatestRelease } from "../queries/useLatestRelease";
import { font, palette, radius, space, text } from "../design/tokens";

/**
 * Which version the user has already dismissed.
 *
 * Remembered per version, not forever: the notice is meant to be seen once when
 * a new release is published, and to come back for the next one. Nothing else
 * is stored — no timestamps, no history.
 */
const DISMISSED_KEY = "datara.update-notice.dismissed";

function readDismissed(): string | null {
  try {
    return window.localStorage.getItem(DISMISSED_KEY);
  } catch {
    // A private window with storage denied must still render the notice.
    return null;
  }
}

const BANNER = {
  display: "flex",
  alignItems: "flex-start",
  gap: space.md,
  marginBottom: space.lg,
  padding: `${space.md}px ${space.lg}px`,
  background: palette.surfaceRaised,
  border: `1px solid ${palette.borderSubtle}`,
  borderLeft: `2px solid ${palette.accent}`,
  borderRadius: radius.card,
} as const;

const TITLE = {
  ...text.body,
  display: "block",
  color: palette.ink,
  fontWeight: 500,
} as const;

const BODY = {
  ...text.bodySm,
  margin: "2px 0 0",
  color: palette.inkDim,
} as const;

const LINK = {
  ...text.bodySm,
  display: "inline-block",
  marginTop: 6,
  color: palette.accentSoft,
  textDecoration: "underline",
  textUnderlineOffset: 2,
} as const;

const CLOSE = {
  flex: "none",
  width: 24,
  height: 24,
  display: "grid",
  placeItems: "center",
  background: "transparent",
  border: "none",
  borderRadius: radius.sm,
  color: palette.inkDim,
  fontFamily: font.sans,
  fontSize: 16,
  lineHeight: 1,
  cursor: "pointer",
} as const;

/**
 * Only an `https` URL may become a link. The backend already drops anything
 * else, but the banner refuses it too: a second line of defence costs nothing.
 */
function isHttpsUrl(url: string): boolean {
  return url.startsWith("https://");
}

/**
 * F8/S2: the in-app update notice.
 *
 * It reads the latest published GitHub Release and, only when it is newer than
 * the version running, says so, links to the release page and — when the
 * backend could read it — shows the SHA-256 of the Windows zip so the user can
 * verify the download by hand. The application never downloads, replaces or
 * runs anything.
 *
 * It lives in the shell, not in Ajustes: the question "is there a newer
 * version?" is answered once, when the app starts, not only to someone who
 * opened the settings screen. It is dismissible for the version it announces,
 * so the next release is announced again.
 */
export default function UpdateNotice() {
  const { data } = useLatestRelease();
  const [dismissed, setDismissed] = useState<string | null>(() => readDismissed());

  if (
    !data?.update_available ||
    !data.latest_version ||
    !data.release_url ||
    !isHttpsUrl(data.release_url)
  ) {
    return null;
  }

  const version = data.latest_version;
  if (dismissed === version) return null;

  const dismiss = () => {
    try {
      window.localStorage.setItem(DISMISSED_KEY, version);
    } catch {
      // Storage denied: the notice comes back on the next load, which is not
      // worse than not being able to dismiss it at all.
    }
    setDismissed(version);
  };

  return (
    <section role="status" style={BANNER}>
      <div style={{ minWidth: 0, flex: 1 }}>
        <strong style={TITLE}>{`Hay una versión nueva: ${version}`}</strong>
        <p style={BODY}>
          Puedes descargarla desde la página de la versión en GitHub; la aplicación no
          actualiza sola.
          {data.sha256 ? ` La descarga se verifica con su SHA-256: ${data.sha256}.` : ""}
        </p>
        <a href={data.release_url} target="_blank" rel="noreferrer" style={LINK}>
          {`Ver la versión ${version}`}
        </a>
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Ocultar el aviso de actualización"
        style={CLOSE}
      >
        ×
      </button>
    </section>
  );
}
