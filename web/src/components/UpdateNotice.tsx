import { useLatestRelease } from "../queries/useLatestRelease";
import { colors, typography } from "../design/tokens";

// Informational banner: the same light inline style as NewSessionNotice.
const bannerStyle = {
  border: `1px solid ${colors.borderLight}`,
  borderRadius: 8,
  padding: 16,
  marginBottom: 16,
  background: colors.surfaceSubtle,
  display: "flex",
  flexDirection: "column",
  gap: 8,
} as const;

const titleStyle = {
  color: colors.textPrimary,
} as const;

const bodyStyle = {
  margin: 0,
  color: colors.textMuted,
  fontSize: typography.fontSize.sm,
} as const;

const linkStyle = {
  alignSelf: "flex-start",
  color: colors.accent,
  fontSize: typography.fontSize.sm,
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
 * runs anything. No update, or a failed read, renders nothing.
 */
export default function UpdateNotice() {
  const { data } = useLatestRelease();

  if (
    !data?.update_available ||
    !data.latest_version ||
    !data.release_url ||
    !isHttpsUrl(data.release_url)
  ) {
    return null;
  }

  return (
    <section role="status" style={bannerStyle}>
      <strong
        style={titleStyle}
      >{`Hay una versión nueva: ${data.latest_version}`}</strong>
      <p style={bodyStyle}>
        Puedes descargarla desde la página de la versión en GitHub; la
        aplicación no actualiza sola.
        {data.sha256
          ? ` La descarga se verifica con su SHA-256: ${data.sha256}.`
          : ""}
      </p>
      <a href={data.release_url} target="_blank" rel="noreferrer" style={linkStyle}>
        {`Ver la versión ${data.latest_version}`}
      </a>
    </section>
  );
}
