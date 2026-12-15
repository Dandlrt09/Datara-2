import { useEffect, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  LOCAL_PASSWORD_MIN_LENGTH,
  useActiveSessions,
  useLocalProfileLock,
  useLocalProfileStatus,
  useMe,
  useLogout,
} from "../queries/useAuth";
import { useAppConfig } from "../queries/useAppConfig";
import { useUsage } from "../queries/useUsage";
import {
  formatCost,
  formatNumber,
  formatTimestamp,
  usePreferences,
} from "../lib/preferences";
import {
  ChangePasswordDialog,
  PASSWORD_CHANGED_NOTICE,
} from "../components/ChangePasswordDialog";
import { Loading } from "../components/Loading";
import { ErrorCard } from "../components/ErrorCard";
import { queryUiState } from "../lib/queryState";
import PreferencesCard from "../components/PreferencesCard";
import ActiveSessionsCard from "../components/ActiveSessionsCard";
import ActivityLogCard from "../components/ActivityLogCard";
import UsageCard from "../components/UsageCard";
import ExportAccountCard from "../components/ExportAccountCard";
import NewSessionNotice from "../components/NewSessionNotice";
import {
  DeleteAccountDialog,
  DELETE_CONFIRMATION_WORD,
  DELETION_SCHEDULED_NOTICE,
} from "../components/DeleteAccountDialog";
import {
  NameDialog,
  NAME_UPDATED_NOTICE,
  MAX_NAME_LENGTH,
} from "../components/NameDialog";
import {
  ProfileSectionIcon,
  type ProfileSectionIconName,
} from "../components/profile/ProfileSectionIcon";
import { resolveDisplayName } from "../lib/displayName";
import { LOCK_SECTION_ID } from "../lib/desktopBridge";
import { COPY } from "./setup/copy";
import { font, palette, radius, text } from "../design/tokens";

/* Dark Cockpit (T7b.1). The screen is a console: three instruments on top, an
 * index of sections on the left and exactly one section mounted at a time.
 * The cards keep their own internal markup for now (each one migrates in its
 * own session, T7b.3-T7b.6); this file only owns the shell and migrates its
 * own colours so nothing light is left inside it. */

const cardStyle = {
  background: palette.surface,
  border: `1px solid ${palette.borderSubtle}`,
  borderRadius: radius.md,
  padding: 24,
  marginBottom: 16,
} as const;

const rowStyle = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 16,
} as const;

const rowLabelStyle = {
  color: palette.ink,
  display: "block",
} as const;

const rowSublabelStyle = {
  color: palette.inkDim,
  fontSize: "0.85em",
} as const;

const secondaryButtonStyle = {
  padding: "6px 12px",
  fontSize: 13,
  borderRadius: 6,
  border: `1px solid ${palette.borderSubtle}`,
  background: palette.surfaceRaised,
  color: palette.ink,
  cursor: "pointer",
  flexShrink: 0,
} as const;

const sectionTitleStyle = {
  margin: "0 0 8px",
  ...text.h2,
  color: palette.ink,
} as const;

// The S1 notice: a line of copy that is itself the link into the lock section.
const noLockNoticeLinkStyle = {
  color: palette.accent,
  textDecoration: "underline",
} as const;

/* Dark Cockpit pieces the two B boards (04 and 05) add: the page eyebrow and
 * title, the field help line, the status pill, the informational notice and
 * the index identity block. All values are palette/text tokens, never raw
 * hex (T7b.2). */
const eyebrowStyle = {
  margin: "0 0 4px",
  ...text.eyebrow,
  textTransform: "uppercase",
  color: palette.inkDim,
} as const;

const pageTitleStyle = {
  margin: "0 0 16px",
  ...text.h1,
  color: palette.ink,
  overflowWrap: "anywhere",
} as const;

const hintStyle = {
  margin: "4px 0 0",
  ...text.bodySm,
  color: palette.inkDim,
} as const;

const helpStyle = {
  display: "block",
  margin: "2px 0 0",
  fontSize: 12,
  lineHeight: "18px",
  color: palette.inkDim,
} as const;

const tagStyle = {
  flexShrink: 0,
  fontSize: 11,
  lineHeight: "16px",
  padding: "1px 8px",
  borderRadius: radius.pill,
  color: palette.inkDim,
  background: palette.surfaceRaised,
  border: `1px solid ${palette.borderSubtle}`,
} as const;

const noticeStyle = {
  display: "flex",
  alignItems: "flex-start",
  gap: 8,
  background: palette.infoSurface,
  border: `1px solid ${palette.infoSurface}`,
  borderLeft: `2px solid ${palette.info}`,
  borderRadius: radius.card,
  padding: "12px 14px",
  margin: "16px 0 0",
} as const;

const noticeTitleStyle = {
  margin: "0 0 2px",
  ...text.bodySm,
  fontWeight: 500,
  color: palette.ink,
} as const;

const noticeDetailStyle = {
  margin: 0,
  ...text.bodySm,
  color: palette.inkDim,
} as const;

const ghostButtonStyle = {
  ...secondaryButtonStyle,
  background: "none",
  borderColor: "transparent",
  color: palette.inkDim,
} as const;

const stageHeadStyle = {
  marginBottom: 18,
} as const;

/* Board 10 (`Eliminar cuenta`, T7b.6): the two field rows share the `.d-profile-field`
 * grid (the stylesheet owns it so the board's `<=760px` collapse can be a media
 * query); the doomed list, the waiting tag and the safeguard live here. */
const fieldLabelStyle = {
  ...text.bodySm,
  fontWeight: 500,
  color: palette.ink,
} as const;

const fieldValueStyle = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  flexWrap: "wrap",
} as const;

const tagWarnStyle = {
  ...tagStyle,
  color: palette.warning,
  background: palette.warningSurface,
  border: `1px solid ${palette.warningSurface}`,
} as const;

const dangerZoneStyle = {
  border: `1px solid ${palette.error}`,
  borderRadius: radius.lg,
  padding: "18px 20px",
  background: palette.errorSurface,
  marginTop: 14,
} as const;

const dangerZoneTitleStyle = {
  margin: "0 0 4px",
  ...text.h3,
  color: palette.errorText,
} as const;

const dangerListStyle = {
  listStyle: "none",
  margin: "12px 0 0",
  padding: 0,
  display: "flex",
  flexDirection: "column",
  gap: 10,
} as const;

const dangerListItemStyle = {
  display: "flex",
  gap: 10,
  alignItems: "flex-start",
  ...text.bodySm,
  color: palette.ink,
} as const;

const dangerIconStyle = {
  display: "inline-flex",
  flexShrink: 0,
  marginTop: 2,
  color: palette.errorText,
} as const;

const dangerButtonStyle = {
  ...secondaryButtonStyle,
  color: palette.errorText,
  borderColor: palette.error,
  padding: "8px 14px",
} as const;

/** Everything the purge removes: the same cascade `purge_due_user` follows
 * (every child table through the users foreign key, plus the upload bytes). */
const DELETED_ITEMS = [
  "Tus chats y todos sus mensajes",
  "Los archivos que subiste, del disco incluido",
  "Los análisis guardados y sus tablas",
  "Preferencias y los totales de la bitácora",
] as const;

const indexWhoStyle = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  padding: "10px 10px 14px",
  borderBottom: `1px solid ${palette.gridline}`,
  marginBottom: 6,
} as const;

const monogramStyle = {
  width: 34,
  height: 34,
  flexShrink: 0,
  borderRadius: radius.pill,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  fontFamily: font.mono,
  fontSize: 12,
  fontWeight: 500,
  color: palette.accentSoft,
  background: palette.surfaceRaised,
  border: `1px solid ${palette.borderHover}`,
} as const;

const indexNameStyle = {
  fontSize: 13,
  fontWeight: 500,
  color: palette.ink,
} as const;

const indexAddressStyle = {
  fontFamily: font.mono,
  fontSize: 11,
  color: palette.inkDim,
  overflowWrap: "anywhere",
} as const;

const inputStyle = {
  width: "100%",
  padding: 8,
  boxSizing: "border-box",
  background: palette.surfaceSunken,
  color: palette.ink,
  border: `1px solid ${palette.borderSubtle}`,
  borderRadius: radius.md,
} as const;

/* ==================================================================== *
 * The instruments strip                                                *
 * ==================================================================== */

const gaugeStyle = {
  display: "flex",
  flexDirection: "column",
  gap: 2,
  minWidth: 0,
  padding: "14px 18px",
} as const;

const gaugeLabelStyle = {
  margin: 0,
  fontSize: 11,
  letterSpacing: "0.04em",
  textTransform: "uppercase",
  fontWeight: 500,
  color: palette.inkDim,
} as const;

const gaugeReadingStyle = {
  display: "flex",
  alignItems: "baseline",
  gap: 6,
  margin: 0,
  fontFamily: font.mono,
  fontSize: 17,
  fontWeight: 500,
  lineHeight: "24px",
  color: palette.ink,
} as const;

const gaugeUnitStyle = {
  fontSize: 12,
  fontWeight: 400,
  color: palette.inkDim,
} as const;

const gaugeSubStyle = {
  margin: 0,
  fontSize: 12,
  lineHeight: "18px",
  color: palette.inkDim,
} as const;

const ledStyle = {
  width: 7,
  height: 7,
  borderRadius: 9999,
  flex: "none",
  alignSelf: "center",
} as const;

/** One instrument of the strip. The left hairline comes from
 * `.d-profile-strip > [role="group"]` in the stylesheet, so the board's
 * responsive rules can drop it without `!important` (T7b.6). */
function Gauge({
  label,
  reading,
  unit,
  sub,
  led,
}: {
  label: string;
  reading: string;
  unit?: string;
  sub?: string;
  led?: string;
}) {
  return (
    <div role="group" aria-label={label} style={gaugeStyle}>
      <p style={gaugeLabelStyle}>{label}</p>
      <p style={gaugeReadingStyle}>
        {led !== undefined && (
          <span aria-hidden="true" style={{ ...ledStyle, background: led }} />
        )}
        {reading}
        {unit && <span style={gaugeUnitStyle}>{unit}</span>}
      </p>
      {sub && <p style={gaugeSubStyle}>{sub}</p>}
    </div>
  );
}

/** The lock instrument. Hosted accounts have no local lock at all, so the
 * reading is an em dash and the local-profile query is never asked (same rule
 * `AppShell`'s lock step follows). */
function LockGauge() {
  const config = useAppConfig();
  if (config.data?.mode !== "local") {
    return <Gauge label="Bloqueo" reading="—" />;
  }
  return <LocalLockGauge />;
}

function LocalLockGauge() {
  const status = useLocalProfileStatus();
  if (!status.data) {
    return <Gauge label="Bloqueo" reading="—" />;
  }
  if (status.data.locked) {
    return (
      <Gauge
        label="Bloqueo"
        reading="Bloqueado"
        led={palette.success}
        sub="Pide contraseña al abrir"
      />
    );
  }
  return (
    <Gauge
      label="Bloqueo"
      reading="Sin bloqueo"
      led={palette.inkDim}
      sub="Actívalo para que pida contraseña"
    />
  );
}

/** Open sessions right now: how many, and when the newest one was last seen. */
function SessionsGauge() {
  const { data, isPending, isError } = useActiveSessions();
  const { dateFormat } = usePreferences();
  if (isPending || isError || !data) {
    return <Gauge label="Sesiones" reading="—" />;
  }
  const sessions = data.sessions ?? [];
  const latest = sessions.reduce<string | null>((acc, session) => {
    if (!session.last_seen_at) return acc;
    if (!acc || session.last_seen_at > acc) return session.last_seen_at;
    return acc;
  }, null);
  return (
    <Gauge
      label="Sesiones"
      reading={String(sessions.length)}
      unit={sessions.length === 1 ? "dispositivo" : "dispositivos"}
      sub={
        latest
          ? `La última, ${formatTimestamp(latest, dateFormat)}`
          : "Sin sesiones abiertas"
      }
    />
  );
}

/** The current UTC month's consumption. `GET /api/usage` does not promise the
 * newest month is first, so the entry is matched by `YYYY-MM`, never `months[0]`;
 * no match, loading or error reads as an em dash. */
function UsageGauge() {
  const { data, isPending, isError } = useUsage();
  const { numberFormat, currencySymbol } = usePreferences();
  if (isPending || isError || !data) {
    return <Gauge label="Consumo" reading="—" />;
  }
  const currentMonth = new Date().toISOString().slice(0, 7);
  const month = data.months.find((entry) => entry.month === currentMonth);
  if (!month) {
    return <Gauge label="Consumo" reading="—" />;
  }
  const tokens = month.tokens_in + month.tokens_out;
  const cost =
    month.cost_known && month.cost_usd !== null
      ? formatCost(month.cost_usd, currencySymbol)
      : "—";
  return (
    <Gauge
      label="Consumo"
      reading={cost}
      sub={`${formatNumber(tokens, numberFormat)} tokens este mes`}
    />
  );
}

/**
 * The optional local lock (F1 / T4, D4), rendered only in local mode.
 *
 * There is deliberately NO "turn the lock off" path: D4 grants the one-time
 * rescue key as the way back, not a removal, and inventing one is out of scope.
 * A locked profile changes its password from the Contraseña row above, which
 * writes the same column the lock reads.
 *
 * The rescue key lives only in this component's state, never in a store: the
 * backend keeps only its hash, so this is the single chance to copy it.
 */
function LocalLockSection({ onCancel }: { onCancel: () => void }) {
  const status = useLocalProfileStatus();
  const lock = useLocalProfileLock();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [rescueKey, setRescueKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // The key is revealed once: replace the form and keep it on screen until the
  // analyst has copied it (nothing here persists it).
  if (rescueKey !== null) {
    return (
      <section style={cardStyle}>
        <h2 style={sectionTitleStyle}>Guarda tu clave de rescate</h2>
        <p style={{ ...rowSublabelStyle, marginTop: 0 }}>
          Esta clave se muestra una sola vez. Si olvidas la contraseña, es la
          única forma de volver a entrar.
        </p>
        <pre
          style={{
            fontFamily: font.mono,
            background: palette.surfaceSunken,
            padding: 12,
            borderRadius: 6,
            overflowWrap: "anywhere",
            whiteSpace: "pre-wrap",
          }}
        >
          <code>{rescueKey}</code>
        </pre>
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 12 }}>
          <button
            type="button"
            onClick={() => {
              if (navigator.clipboard) {
                void navigator.clipboard.writeText(rescueKey);
              }
              setCopied(true);
            }}
            style={secondaryButtonStyle}
          >
            {copied ? "Copiada" : "Copiar"}
          </button>
          <span role="alert" style={{ color: palette.warning, fontSize: "0.9em" }}>
            Guárdala en un lugar seguro. No se vuelve a mostrar.
          </span>
        </div>
      </section>
    );
  }

  if (status.isLoading) return null;

  if (status.data?.locked) {
    return (
      <section style={cardStyle}>
        <h2 style={sectionTitleStyle}>Bloqueo del perfil</h2>
        <p style={{ margin: 0 }}>Tu perfil está bloqueado con una contraseña.</p>
        <p style={{ ...rowSublabelStyle, marginBottom: 0 }}>
          Para cambiar la contraseña, usa la fila Contraseña en Tu cuenta. El
          bloqueo no tiene un interruptor para apagarlo: mientras exista la
          contraseña, Datara la pide al abrir.
        </p>
      </section>
    );
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (password.length < LOCAL_PASSWORD_MIN_LENGTH) {
      setError(
        `La contraseña debe tener al menos ${LOCAL_PASSWORD_MIN_LENGTH} caracteres.`,
      );
      return;
    }
    if (password !== confirm) {
      setError("Las contraseñas no coinciden.");
      return;
    }
    lock.mutate(
      { password },
      {
        onSuccess: (data) => setRescueKey(data.rescue_key),
        onError: () =>
          setError("No se pudo activar el bloqueo. Vuelve a intentarlo."),
      },
    );
  };

  return (
    <section style={cardStyle}>
      <h2 style={sectionTitleStyle}>Bloqueo del perfil</h2>
      <p style={{ ...rowSublabelStyle, marginTop: 0 }}>
        Protege tu perfil con una contraseña. Cada vez que abras Datara en este
        equipo, te la vamos a pedir.
      </p>

      <div style={{ ...rowStyle, marginTop: 20 }}>
        <div>
          <span style={rowLabelStyle}>Estado</span>
          <span style={rowSublabelStyle}>
            Cualquiera que abra Datara en este equipo entra directo a tu perfil.
          </span>
        </div>
        <span style={tagStyle}>Sin bloqueo</span>
      </div>

      <form onSubmit={handleSubmit} style={{ marginTop: 16 }}>
        <div style={{ marginBottom: 12 }}>
          <label
            htmlFor="local-lock-password"
            style={{ display: "block", marginBottom: 4 }}
          >
            Contraseña
          </label>
          <input
            id="local-lock-password"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            style={inputStyle}
          />
          <p style={helpStyle}>
            Al menos {LOCAL_PASSWORD_MIN_LENGTH} caracteres. Mezclar mayúsculas,
            números y algún símbolo la vuelve más difícil de adivinar.
          </p>
        </div>
        <div style={{ marginBottom: 12 }}>
          <label
            htmlFor="local-lock-confirm"
            style={{ display: "block", marginBottom: 4 }}
          >
            Repite la contraseña
          </label>
          <input
            id="local-lock-confirm"
            type="password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            style={inputStyle}
          />
          <p style={helpStyle}>Si las dos no coinciden, no se guarda nada.</p>
        </div>
        {error && (
          <p role="alert" style={{ color: palette.errorText, margin: "0 0 12px" }}>
            {error}
          </p>
        )}
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button
            type="submit"
            disabled={lock.isPending}
            style={{ ...secondaryButtonStyle, padding: "8px 14px" }}
          >
            {lock.isPending ? "Activando..." : "Activar bloqueo"}
          </button>
          <button type="button" onClick={onCancel} style={ghostButtonStyle}>
            Ahora no
          </button>
        </div>
      </form>

      <div role="note" style={noticeStyle}>
        <p style={noticeTitleStyle}>
          El bloqueo no tiene un interruptor para apagarlo
        </p>
        <p style={noticeDetailStyle}>
          La contraseña y el bloqueo son el mismo dato: mientras exista la
          contraseña, Datara la pide al abrir. No hay un camino para
          desactivarlo sin más.
        </p>
      </div>
    </section>
  );
}

/**
 * The generic password row (F1/T2, S2).
 *
 * The local password IS the lock: a profile without a lock has no password at
 * all, so the generic "Cambiar" form cannot work there and must not be offered.
 * The row stays for hosted accounts and for a local profile whose lock is on;
 * the lock section owns the password otherwise and points to this one place.
 */
function PasswordRow({ onChange }: { onChange: () => void }) {
  const config = useAppConfig();
  if (config.data?.mode === "local") {
    return <LocalPasswordRow onChange={onChange} />;
  }
  return <ChangePasswordRow onChange={onChange} />;
}

function LocalPasswordRow({ onChange }: { onChange: () => void }) {
  const status = useLocalProfileStatus();
  // An unlocked local profile has no password at all: the row states that and
  // points at the section that configures it, instead of hiding the fact or
  // offering a change form that cannot work. While the status is still unknown
  // the row stays out, so it never claims something it cannot know yet.
  if (status.data?.locked === false) {
    return (
      <div style={{ ...rowStyle, marginTop: 20 }}>
        <div>
          <span style={rowLabelStyle}>Contraseña</span>
          <span style={rowSublabelStyle}>
            Sin contraseña: el perfil no está bloqueado.
          </span>
          <span style={helpStyle}>
            La contraseña y el bloqueo del perfil son el mismo dato: se
            configuran juntos en Bloqueo del perfil.
          </span>
        </div>
        <span style={tagStyle}>No configurada</span>
      </div>
    );
  }
  if (status.data?.locked === true) {
    return <ChangePasswordRow onChange={onChange} />;
  }
  return null;
}

function ChangePasswordRow({ onChange }: { onChange: () => void }) {
  return (
    <div style={{ ...rowStyle, marginTop: 20 }}>
      <div>
        <span style={rowLabelStyle}>Contraseña</span>
        <span style={rowSublabelStyle}>Se usa para proteger tu cuenta.</span>
      </div>
      <button type="button" onClick={onChange} style={secondaryButtonStyle}>
        Cambiar
      </button>
    </div>
  );
}

/**
 * The Sesión row (S1), mounted inside `Tu cuenta` (T7b.1).
 *
 * A local profile without a lock has no logout semantics: signing out deletes
 * the session and `/first-run` opens the profile straight back, so the control
 * is refused and the notice points at the lock section. The status query is
 * local-only, so the row is split the way `AppShell`'s lock step is: a hosted
 * account never asks for the local profile.
 */
function LogoutRowGroup({
  onLogout,
  isPending,
  onOpenLock,
}: {
  onLogout: () => void;
  isPending: boolean;
  onOpenLock: () => void;
}) {
  const config = useAppConfig();
  if (config.data?.mode === "local") {
    return (
      <LocalLogoutCard
        onLogout={onLogout}
        isPending={isPending}
        onOpenLock={onOpenLock}
      />
    );
  }
  return <LogoutRow onLogout={onLogout} isPending={isPending} />;
}

function LocalLogoutCard({
  onLogout,
  isPending,
  onOpenLock,
}: {
  onLogout: () => void;
  isPending: boolean;
  onOpenLock: () => void;
}) {
  const status = useLocalProfileStatus();
  // Only an EXPLICIT "no lock" refuses the logout: while the status is still
  // unknown the button keeps working, so a slow read never blocks sign-out.
  const noLock = status.data?.locked === false;
  return (
    <LogoutRow
      onLogout={onLogout}
      isPending={isPending}
      disabled={noLock}
      notice={noLock ? COPY.PROFILE.NO_LOCK_LOGOUT_NOTICE : null}
      onOpenLock={onOpenLock}
    />
  );
}

function LogoutRow({
  onLogout,
  isPending,
  disabled = false,
  notice = null,
  onOpenLock,
}: {
  onLogout: () => void;
  isPending: boolean;
  disabled?: boolean;
  notice?: string | null;
  onOpenLock?: () => void;
}) {
  const blocked = disabled || isPending;
  return (
    <div style={{ marginTop: 20 }}>
      <div style={rowStyle}>
        <div>
          <span style={rowLabelStyle}>Sesión</span>
          <span style={rowSublabelStyle}>Cierra la sesión en este navegador.</span>
        </div>
        <button
          type="button"
          onClick={onLogout}
          disabled={blocked}
          style={{
            ...secondaryButtonStyle,
            cursor: blocked ? "not-allowed" : "pointer",
          }}
        >
          Cerrar sesión
        </button>
      </div>
      {notice && (
        <div role="note" style={noticeStyle}>
          <p style={noticeDetailStyle}>
            <a
              href={`#${LOCK_SECTION_ID}`}
              onClick={
                onOpenLock
                  ? (event) => {
                      // The same activation path the index uses, instead of
                      // relying on the browser's scroll to the anchor.
                      event.preventDefault();
                      onOpenLock();
                    }
                  : undefined
              }
              style={noLockNoticeLinkStyle}
            >
              {notice}
            </a>
          </p>
        </div>
      )}
    </div>
  );
}

/* ==================================================================== *
 * The section index                                                    *
 * ==================================================================== */

type SectionId =
  | "account"
  | "lock"
  | "sessions"
  | "preferences"
  | "activity"
  | "usage"
  | "export"
  | "danger";

interface NavSection {
  id: SectionId;
  label: string;
  icon: ProfileSectionIconName;
  danger?: boolean;
}

/** The eight sections of the console, in the board's order. `Bloqueo del
 * perfil` exists only in local mode: hosted has no lock at all, so the entry
 * (and its section) are not drawn there. */
function navSections(isLocalMode: boolean): NavSection[] {
  const sections: NavSection[] = [
    { id: "account", label: "Tu cuenta", icon: "user" },
  ];
  if (isLocalMode) {
    sections.push({ id: "lock", label: "Bloqueo del perfil", icon: "lock" });
  }
  sections.push(
    { id: "sessions", label: "Sesiones activas", icon: "devices" },
    { id: "preferences", label: "Preferencias", icon: "sliders" },
    { id: "activity", label: "Bitácora", icon: "activity" },
    { id: "usage", label: "Consumo", icon: "bars" },
    { id: "export", label: "Exportar mi cuenta", icon: "export" },
    { id: "danger", label: "Eliminar cuenta", icon: "trash", danger: true },
  );
  return sections;
}

/** `#local-lock` (the close-guard and logout links) opens the lock section. */
const HASH_SECTIONS: Record<string, SectionId> = {
  [LOCK_SECTION_ID]: "lock",
};

/** The one mounted section's column. It is a plain cell (the cards keep their
 * own chrome until their own session repaints them), but it must be a single
 * grid child so both cards of `Tu cuenta` stack instead of landing in two
 * different cells. */
const stageStyle = {
  minWidth: 0,
} as const;

function indexItemStyle(active: boolean, danger: boolean) {
  return {
    display: "flex",
    alignItems: "center",
    gap: 10,
    width: "100%",
    padding: "8px 10px",
    border: 0,
    borderRadius: radius.md,
    background: active ? palette.accentSubtle : "none",
    color: danger ? palette.errorText : active ? palette.accent : palette.inkDim,
    fontFamily: "inherit",
    fontSize: 13,
    textAlign: "left",
    cursor: "pointer",
    transition: "var(--d-transition-control)",
  } as const;
}

/**
 * The Perfil screen: the account console (F1 / T7b.1).
 *
 * Reached from the sidebar user block (S6). The name is editable here (T1) and
 * the email itself is read-only (S3); logout lives here rather than in the
 * sidebar (D1). Exactly one section is mounted at a time; the index marks the
 * active one with `aria-current`, and the section stays reachable through the
 * `#local-lock` hash the close-guard and the logout notice already use.
 */
export default function ProfileView() {
  const navigate = useNavigate();
  const location = useLocation();
  const { data: user, isPending, isFetching, fetchStatus, isError, error, refetch } =
    useMe();
  // F7 (T10): resolve the profile observer's real state, so a paused (offline)
  // query never renders as a blank page or an empty profile.
  const state = queryUiState({ isPending, isError, isFetching, fetchStatus });
  const config = useAppConfig();
  const logout = useLogout();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [nameDialogOpen, setNameDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [active, setActive] = useState<SectionId>("account");
  // The danger section repeats the scheduled deadline the same way the
  // pending-deletion wall does, so it reads with the user's date preference.
  const { dateFormat } = usePreferences();

  // The hash is a real navigable target (`DesktopCloseGuard` navigates to
  // `/app/profile#local-lock` and the logout notice points at the same anchor),
  // so it opens the matching section on mount, when the router's hash changes
  // and when a plain anchor changes the browser hash.
  useEffect(() => {
    const applyHash = () => {
      const raw = window.location.hash || location.hash;
      const target = HASH_SECTIONS[raw.replace(/^#/, "")];
      if (target) setActive(target);
    };
    applyHash();
    window.addEventListener("hashchange", applyHash);
    return () => window.removeEventListener("hashchange", applyHash);
  }, [location.hash]);

  const handleLogout = async () => {
    await logout.mutateAsync();
    // Local mode has no email login (F1/T1, S1): signing out returns to the
    // local landing, which asks for the password when the profile is locked
    // and opens it otherwise. Hosted keeps the email login, and an unreadable
    // mode falls back to it too, so nothing changes before the mode loads.
    const landing = config.data?.mode === "local" ? "/first-run" : "/login";
    navigate(landing, { replace: true });
  };

  const handleDeletionScheduled = () => {
    setDeleteDialogOpen(false);
    // Requesting deletion closes every session server-side (S5), so the app
    // leaves the authenticated shell. Local mode has no email login (F1/T4):
    // it returns to the local landing, and the pending-deletion screen repeats
    // the deadline as soon as the profile is unlocked. Hosted keeps the login
    // screen with the notice, where the user signs in again to cancel. An
    // unreadable or still-loading mode falls back to the login, the same rule
    // `handleLogout` follows.
    if (config.data?.mode === "local") {
      navigate("/first-run", { replace: true });
      return;
    }
    navigate("/login", {
      replace: true,
      state: { notice: DELETION_SCHEDULED_NOTICE },
    });
  };

  // F7 (S3/D3): a screen that is still fetching says so, and a screen whose
  // query failed shows an error with a retry — never a blank page that reads
  // like "there is nothing here".
  if (state === "paused") {
    return (
      <ErrorCard
        variant="warning"
        title="Sin conexión"
        message="No se pudieron consultar tus datos porque el navegador está sin conexión. Vuelve a intentarlo cuando recuperes la red."
        actionLabel="Reintentar"
        onRetry={() => refetch()}
      />
    );
  }
  if (state === "loading") {
    return <Loading label="Cargando perfil…" />;
  }
  if (state === "error") {
    return (
      <ErrorCard
        title="No se pudo cargar el perfil"
        error={error}
        onRetry={() => refetch()}
        actionLabel="Reintentar"
      />
    );
  }
  if (!user) return null;

  // One resolver feeds Perfil and the sidebar, so they cannot disagree (T1/D6).
  const name = resolveDisplayName(user.name, user.email);
  const initial = name.charAt(0).toUpperCase();

  // A local profile has no address at all (F1/T5): show a neutral label where
  // the email used to be, and never let the missing value reach the screen as
  // "null". A hosted account keeps its real address byte for byte.
  const email = user.email?.trim() ? user.email : null;
  const address = email ?? "Perfil local";

  const sections = navSections(config.data?.mode === "local");
  // A hash can name a section the current mode does not have (a hosted account
  // asked for the lock); fall back to the account section rather than render a
  // section the index does not list.
  const activeSection = sections.some((section) => section.id === active)
    ? active
    : "account";

  return (
    <div style={{ maxWidth: 1120, margin: "0 auto", width: "100%" }}>
      <p style={eyebrowStyle}>Tu cuenta</p>
      <h1 style={pageTitleStyle}>{name}</h1>

      {notice && (
        <p
          role="status"
          style={{ marginTop: 0, marginBottom: 16, color: palette.inkDim }}
        >
          {notice}
        </p>
      )}

      <NewSessionNotice />

      <section className="d-profile-strip" aria-label="Estado de la cuenta">
        <LockGauge />
        <SessionsGauge />
        <UsageGauge />
      </section>

      <div className="d-profile-console">
        <nav className="d-profile-index" aria-label="Secciones del perfil">
          {/* The board's `.index-who` identity block: the monogram, the name
           * and the address line (the email on a hosted account, the neutral
           * `Perfil local` label on a local one). T7b.2 moved the old avatar
           * block from the card to here. */}
          <div style={indexWhoStyle}>
            <span aria-hidden="true" style={monogramStyle}>
              {initial}
            </span>
            <div style={{ minWidth: 0 }}>
              <div style={indexNameStyle}>{name}</div>
              <div style={indexAddressStyle}>{address}</div>
            </div>
          </div>
          {sections.map((section) => {
            const isActive = section.id === activeSection;
            return (
              <button
                key={section.id}
                type="button"
                id={section.id === "lock" ? LOCK_SECTION_ID : undefined}
                aria-current={isActive ? "true" : undefined}
                onClick={() => setActive(section.id)}
                style={indexItemStyle(isActive, section.danger === true)}
              >
                <ProfileSectionIcon name={section.icon} />
                {section.label}
              </button>
            );
          })}
        </nav>

        <div style={stageStyle}>
          {activeSection === "account" && (
            <section style={cardStyle}>
              {/* Board 04's `.stage-head`: the card does not carry this
               * heading anywhere else, so the section draws it. */}
              <div style={stageHeadStyle}>
                <h2 style={{ ...sectionTitleStyle, margin: 0 }}>Tu cuenta</h2>
                <p style={hintStyle}>
                  {email
                    ? "Tu nombre y la identidad de este perfil."
                    : "Tu nombre y la identidad de este perfil. Datara corre en este equipo: la cuenta es local y no tiene correo asociado."}
                </p>
              </div>

              <div style={rowStyle}>
                <div>
                  <span style={rowLabelStyle}>Nombre</span>
                  <span style={rowSublabelStyle}>
                    Es el nombre que aparece en el saludo del chat.
                  </span>
                  <span style={helpStyle}>
                    Hasta {MAX_NAME_LENGTH} caracteres.
                  </span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <span style={{ color: palette.ink, overflowWrap: "anywhere" }}>
                    {name}
                  </span>
                  <button
                    type="button"
                    onClick={() => setNameDialogOpen(true)}
                    style={secondaryButtonStyle}
                  >
                    Editar
                  </button>
                </div>
              </div>

              <div style={{ ...rowStyle, marginTop: 20 }}>
                <div>
                  <span style={rowLabelStyle}>
                    {email ? "Correo electrónico" : "Cuenta"}
                  </span>
                  <span style={rowSublabelStyle}>
                    {email
                      ? "Se usa para iniciar sesión."
                      : "Este equipo. No hay correo ni cuenta en la nube."}
                  </span>
                </div>
                {email ? (
                  <span
                    style={{
                      fontFamily: font.mono,
                      fontSize: "0.85em",
                      color: palette.ink,
                    }}
                  >
                    {email}
                  </span>
                ) : (
                  <span style={tagStyle}>Perfil local</span>
                )}
              </div>

              <PasswordRow onChange={() => setDialogOpen(true)} />

              <LogoutRowGroup
                onLogout={handleLogout}
                isPending={logout.isPending}
                onOpenLock={() => setActive("lock")}
              />
            </section>
          )}

          {activeSection === "lock" && (
            <LocalLockSection onCancel={() => setActive("account")} />
          )}

          {activeSection === "sessions" && <ActiveSessionsCard />}

          {activeSection === "preferences" && <PreferencesCard />}

          {activeSection === "activity" && <ActivityLogCard />}

          {activeSection === "usage" && <UsageCard />}

          {activeSection === "export" && <ExportAccountCard />}

          {activeSection === "danger" && (
            <section style={cardStyle}>
              {/* Board 10's `.stage-head`: the danger section explains itself
               * before it shows what the purge takes. */}
              <div style={stageHeadStyle}>
                <h2 style={{ ...sectionTitleStyle, margin: 0 }}>
                  Eliminar cuenta
                </h2>
                <p style={hintStyle}>
                  Eliminar no es cerrar sesión ni empezar de cero: es borrar.
                  Por eso tiene su propio lugar, separado de todo lo demás.
                </p>
              </div>

              <div className="d-profile-field">
                <span className="d-profile-field-label" style={fieldLabelStyle}>
                  Estado
                </span>
                <div style={fieldValueStyle}>
                  {user.pending_deletion_at ? (
                    <>
                      <span style={tagWarnStyle}>Eliminación programada</span>
                      <span style={hintStyle}>
                        Se elimina el{" "}
                        {formatTimestamp(user.pending_deletion_at, dateFormat)}.
                      </span>
                    </>
                  ) : (
                    <>
                      <span style={tagStyle}>Sin pedido</span>
                      <span style={hintStyle}>
                        Nada programado: la cuenta sigue activa.
                      </span>
                    </>
                  )}
                </div>
              </div>

              <div style={dangerZoneStyle}>
                <h3 style={dangerZoneTitleStyle}>
                  Se borra todo lo que está abajo, y no hay vuelta atrás
                </h3>
                <ul style={dangerListStyle}>
                  {DELETED_ITEMS.map((item) => (
                    <li key={item} style={dangerListItemStyle}>
                      <span aria-hidden="true" style={dangerIconStyle}>
                        <ProfileSectionIcon name="trash" />
                      </span>
                      {item}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="d-profile-field">
                <span className="d-profile-field-label" style={fieldLabelStyle}>
                  Qué pasa después
                </span>
                <div>
                  <p style={{ ...hintStyle, margin: "0 0 6px" }}>
                    Se borra en 7 días. Puedes cancelarlo antes de esa fecha.
                  </p>
                  <span style={tagWarnStyle}>Espera de 7 días</span>
                </div>
              </div>

              <div className="d-profile-field" style={{ borderBottom: 0 }}>
                <span className="d-profile-field-label" style={fieldLabelStyle}>
                  Escribe{" "}
                  <span style={{ fontFamily: font.mono }}>
                    {DELETE_CONFIRMATION_WORD}
                  </span>
                </span>
                <div>
                  <button
                    type="button"
                    onClick={() => setDeleteDialogOpen(true)}
                    style={dangerButtonStyle}
                  >
                    Eliminar mi cuenta
                  </button>
                  <p style={helpStyle}>
                    Junto con la contraseña, es la salvaguarda: nadie borra una
                    cuenta sin querer.
                  </p>
                </div>
              </div>

              <div role="note" style={noticeStyle}>
                <div>
                  <p style={noticeTitleStyle}>
                    Una vez programado, este perfil deja de abrirse
                  </p>
                  <p style={noticeDetailStyle}>
                    Se cierran todas tus sesiones y la app no deja entrar: al
                    iniciar aparece una pantalla con la fecha de borrado y dos
                    salidas, cancelar el borrado o quedar afuera. No se cancela
                    desde este perfil, porque ya no se llega a él.
                  </p>
                </div>
              </div>
            </section>
          )}
        </div>
      </div>

      <NameDialog
        open={nameDialogOpen}
        initialName={user.name}
        onSuccess={() => {
          setNameDialogOpen(false);
          setNotice(NAME_UPDATED_NOTICE);
        }}
        onCancel={() => setNameDialogOpen(false)}
      />

      <DeleteAccountDialog
        open={deleteDialogOpen}
        onSuccess={handleDeletionScheduled}
        onCancel={() => setDeleteDialogOpen(false)}
      />

      <ChangePasswordDialog
        open={dialogOpen}
        onSuccess={() => {
          setDialogOpen(false);
          setNotice(PASSWORD_CHANGED_NOTICE);
        }}
        onCancel={() => setDialogOpen(false)}
      />
    </div>
  );
}
