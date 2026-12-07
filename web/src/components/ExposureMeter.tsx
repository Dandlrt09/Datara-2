import { PRIVACY_LEVEL_EXPOSURE } from "../lib/privacy";
import type { PrivacyLevel } from "../lib/privacy";
import { palette, radius } from "../design/tokens";

/**
 * Monochrome exposure meter: one dot per unit of detail, decorative on
 * purpose (`aria-hidden`). The select keeps the semantics; the meter only
 * makes the degree of exposure scannable, so it never uses status colour.
 *
 * Extracted from the private copy that lived inside `PrivacyPanel` (T4) so the
 * Files screen can render the same mark beside its per-file privacy select
 * without a second definition. `data-filled` stays the test hook.
 */
export function ExposureMeter({ level }: { level: PrivacyLevel }) {
  const filled = PRIVACY_LEVEL_EXPOSURE[level];
  return (
    // The 5px gap is deliberate: the four marks must read as separate dots and
    // not fuse into one dash. Dot size (5px) and pill shape are unchanged.
    <span
      aria-hidden="true"
      data-filled={filled}
      style={{ display: "inline-flex", gap: 5, alignItems: "center", flex: "none" }}
    >
      {[0, 1, 2, 3].map((index) => (
        <i
          key={index}
          style={
            index < filled
              ? {
                  width: 5,
                  height: 5,
                  borderRadius: radius.pill,
                  background: palette.inkDim,
                }
              : {
                  width: 5,
                  height: 5,
                  borderRadius: radius.pill,
                  background: "transparent",
                  boxShadow: `inset 0 0 0 1px ${palette.borderSubtle}`,
                }
          }
        />
      ))}
    </span>
  );
}
