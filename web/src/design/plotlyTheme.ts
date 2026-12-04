import { font, palette } from "./tokens";

/**
 * The chrome Plotly paints *around* a figure, taken from the design system.
 *
 * Why this exists: the figure arrives from the model as raw JSON, and the
 * component used to hand its `layout` straight to Plotly. The model defines
 * data, not app skin, so it almost never sets the paper background, the
 * gridlines or the fonts — which left Plotly's own defaults (a white paper and
 * the browser font) rendering inside a dark app. This module is that missing
 * layer: the values come from `tokens.ts`, never from a literal.
 *
 * The rules are the ones `design/dark-cockpit/01-shell-and-chat.html` draws:
 * transparent plot background, gridlines at the system's `gridline` tier, mono
 * axis labels, one accent.
 */

/** Per-axis chrome. Axes are merged one level deeper than everything else, so
 * a figure that declares `xaxis.title` keeps its title *and* inherits the
 * gridline and tick treatment. */
const AXIS = {
  gridcolor: palette.gridline,
  zerolinecolor: palette.gridline,
  linecolor: palette.borderSubtle,
  tickfont: { family: font.mono, size: 11, color: palette.inkDim },
  automargin: true,
};

/**
 * The chrome the theme supplies when the figure stays silent. Deliberately
 * absent: `colorway`. The design system has no multi-series ramp, and shipping
 * one here would be inventing a colour the system never defined.
 */
const CHROME: Record<string, unknown> = {
  paper_bgcolor: "transparent",
  plot_bgcolor: "transparent",
  font: { family: font.sans, size: 12, color: palette.inkDim },
  margin: { l: 56, r: 20, t: 32, b: 44 },
  legend: {
    bgcolor: "transparent",
    font: { family: font.sans, size: 11, color: palette.inkDim },
  },
  // The hover tooltip and the modebar are chrome too, and both default to a
  // light box that would float over a dark figure.
  hoverlabel: {
    bgcolor: palette.surfaceRaised,
    bordercolor: palette.borderSubtle,
    font: { family: font.sans, size: 12, color: palette.ink },
  },
  modebar: {
    bgcolor: "transparent",
    color: palette.inkDim,
    activecolor: palette.ink,
  },
};

const AXIS_KEY = /^[xy]axis\d*$/;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Merge the axis chrome under one axis of the figure. */
function mergeAxis(axis: unknown): Record<string, unknown> {
  if (!isObject(axis)) return { ...AXIS };
  const tickfont = isObject(axis.tickfont) ? axis.tickfont : {};
  return { ...AXIS, ...axis, tickfont: { ...AXIS.tickfont, ...tickfont } };
}

/**
 * Layer the system chrome under a figure's own layout and return the layout to
 * hand to Plotly.
 *
 * The figure always wins on anything it states: the theme supplies defaults,
 * so a repaint can never silently overrule what the model's figure says.
 * `undefined`/`null` count as "the figure did not say", because a JSON payload
 * has no way to mean "and also leave the paper light".
 */
export function themedLayout(layout?: unknown): Record<string, unknown> {
  const figure = isObject(layout) ? layout : {};
  const themed: Record<string, unknown> = { ...figure };

  for (const [key, chrome] of Object.entries(CHROME)) {
    const own = figure[key];
    if (own === undefined || own === null) {
      themed[key] = isObject(chrome) ? { ...chrome } : chrome;
    } else if (isObject(chrome) && isObject(own)) {
      themed[key] = { ...chrome, ...own };
    }
  }

  // Axes can also arrive numbered (`xaxis2`, `yaxis3`…), so the theme follows
  // whichever ones the figure declares instead of only the first pair.
  const axes = new Set<string>(["xaxis", "yaxis"]);
  for (const key of Object.keys(figure)) {
    if (AXIS_KEY.test(key)) axes.add(key);
  }
  for (const key of axes) {
    themed[key] = mergeAxis(figure[key]);
  }

  return themed;
}
