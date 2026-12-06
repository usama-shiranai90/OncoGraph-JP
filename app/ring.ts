// Draws a regimen schedule as a ring: one turn is one cycle, one track per
// drug, dots for injection days, bars for oral days, an arc for continuous
// infusions and an outer band for emetic risk. Days the remarks state for a
// drug are dashed: on the drug's own track when it is dosed too, else on a
// track of their own inside the dosing tracks. The same shapes feed the
// drawer (React) and the map nodes (an SVG data URI for cytoscape).
import {
  RAW,
  parseSchedule,
  type Component,
  type Emetic,
  type Extra,
  type Schedule,
} from "../lib/schedule";

export type Focus = "same" | "changed" | "added" | "removed";
export type Shape =
  | {
      t: "circle";
      cx: number;
      cy: number;
      r: number;
      fill: string;
      stroke?: string;
      w?: number;
      dash?: string;
      o?: number;
      tip?: string;
    }
  | {
      t: "path";
      d: string;
      fill: string;
      stroke?: string;
      w?: number;
      dash?: string;
      o?: number;
      cap?: "butt" | "round";
      tip?: string;
    }
  | {
      t: "text";
      x: number;
      y: number;
      s: string;
      size: number;
      fill: string;
      bold?: boolean;
    };

export const trackColors = [
  "#880340",
  "#1f6fb2",
  "#c26a0a",
  "#2b7a4b",
  "#6d4aa8",
  "#5c5c63",
];
export const emeticColor: Record<Emetic, string> = {
  high: "#d0392b",
  moderate: "#f0913a",
  low: "#f3cf6f",
  minimal: "#dcd3d7",
};
export const gcsfColor = "#0e7c86";
const faint = "#d9ced3",
  warn = "#9a5a12";

// Remark drugs that get a track of their own: not dosed, with days to draw.
export const ownTracks = (s: Schedule): Extra[] =>
  s.extras.filter((x) => x.track === null && x.add.length > 0);
// The G-CSF the remarks name, if any.
export const gcsfOf = (s: Schedule) => s.extras.find((x) => x.gcsf);

// Consecutive days → [first, last] runs: 1,2,3,8 → [1,3],[8,8].
export function runs(days: number[]) {
  const out: [number, number][] = [];
  for (const d of days) {
    const last = out[out.length - 1];
    if (last && d === last[1] + 1) last[1] = d;
    else out.push([d, d]);
  }
  return out;
}

export function ring(
  s: Schedule,
  o: {
    size: number;
    small?: boolean;
    // Shrink rings with shorter cycles, so a 14-day ring reads smaller.
    scale?: boolean;
    focus?: Map<string, Focus>;
    colors?: Map<string, string>;
    label?: string;
    // A second, smaller line under the label, such as "+G-CSF".
    note?: string;
    ghost?: boolean;
    // Draw what the remarks state. The map glyph leaves it out and shows
    // only a G-CSF dot, so a regimen's own drugs stay readable at 40px.
    extras?: boolean;
  },
): Shape[] {
  const { size, small } = o;
  const c = size / 2;
  const k = o.scale
    ? Math.min(1, Math.max(0.55, Math.sqrt((s.cycle || s.span) / 28)))
    : 1;
  const R = (small ? c - 1 : c - 13) * k;
  const band = small ? size * 0.07 : Math.max(4, size * 0.028);
  const ticks = small ? 0 : 5;
  const own = o.extras ? ownTracks(s) : [];
  const n = s.components.length + own.length;
  const inner = R * (small ? 0.3 : 0.38);
  const top = R - band - ticks - (small ? 2 : 6);
  // The map glyph is shown at about 40px, so it spreads its tracks and
  // draws bolder marks than the drawer ring.
  const gap =
    n > 1 ? Math.min(R * (small ? 0.22 : 0.17), (top - inner) / (n - 1)) : 0;
  const m = small
    ? Math.max(2.4, Math.min(4.6, (gap || 10) * 0.45))
    : Math.max(2.8, Math.min(5.5, (gap || 12) * 0.4));
  const span = s.span;
  const angle = (t: number) => (t / span) * 2 * Math.PI - Math.PI / 2;
  const at = (r: number, t: number) => [
    c + r * Math.cos(angle(t)),
    c + r * Math.sin(angle(t)),
  ];
  const f = (v: number) => +v.toFixed(2);
  const arc = (r: number, t0: number, t1: number) => {
    if (t1 - t0 >= span)
      return `M${f(c)} ${f(c - r)}A${f(r)} ${f(r)} 0 1 1 ${f(c)} ${f(c + r)}A${f(r)} ${f(r)} 0 1 1 ${f(c)} ${f(c - r)}`;
    const [x0, y0] = at(r, t0),
      [x1, y1] = at(r, t1);
    return `M${f(x0)} ${f(y0)}A${f(r)} ${f(r)} 0 ${t1 - t0 > span / 2 ? 1 : 0} 1 ${f(x1)} ${f(y1)}`;
  };
  const shapes: Shape[] = [];
  const dim = o.ghost ? 0.6 : 1;

  // Emetic-risk band, with week numbers outside it on the large ring.
  shapes.push({
    t: "circle",
    cx: c,
    cy: c,
    r: R - band / 2,
    fill: "none",
    stroke: s.emetic ? emeticColor[s.emetic] : faint,
    w: s.emetic ? band : 1,
    dash: o.ghost ? (small ? "3 2" : "6 4") : undefined,
    o: dim,
  });
  if (!small) {
    const step = span > 56 ? 14 : 7;
    for (let d = 1; d <= span; d++) {
      const week = (d - 1) % step === 0;
      const [x0, y0] = at(R - band - 1, d - 1),
        [x1, y1] = at(R - band - (week ? ticks + 2 : ticks - 1), d - 1);
      shapes.push({
        t: "path",
        d: `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`,
        fill: "none",
        stroke: week ? "#a8979f" : faint,
        w: week ? 1.2 : 0.8,
      });
      if (week) {
        const [x, y] = at(R + 7, d - 1);
        shapes.push({
          t: "text",
          x: f(x),
          y: f(y),
          s: String(d),
          size: 9.5,
          fill: "#8d7d85",
        });
      }
    }
  }
  // The stated cycle ends before the last dose: mark where it restarts.
  if (s.cycle && span > s.cycle) {
    const [x0, y0] = at(inner * 0.7, s.cycle),
      [x1, y1] = at(R, s.cycle);
    shapes.push({
      t: "path",
      d: `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`,
      fill: "none",
      stroke: warn,
      w: small ? 1 : 1.6,
      dash: small ? "2 1.5" : "4 3",
    });
  }

  const opOf = (focus?: Focus) => (focus === "same" ? 0.25 : 1) * dim;
  const colorOf = (key: string, i: number) =>
    o.colors?.get(key) || trackColors[i % trackColors.length];
  s.components.forEach((x: Component, i) => {
    const r = top - i * gap;
    const color = colorOf(x.key, i);
    const op = opOf(o.focus?.get(x.key));
    const tip = x.line;
    const unsure = x.note === "noRoute" || x.note === "trailing";
    shapes.push({
      t: "circle",
      cx: c,
      cy: c,
      r,
      fill: "none",
      stroke: faint,
      w: small ? 0.6 : 1,
      dash: unsure ? "3 3" : undefined,
      o: op,
    });
    if (x.route === "oral")
      for (const [a, b] of runs(x.days))
        shapes.push({
          t: "path",
          d: arc(r, a - 1, b),
          fill: "none",
          stroke: color,
          w: m * 1.35,
          cap: "butt",
          o: op,
          tip,
        });
    else
      for (const d of x.days) {
        const [px, py] = at(r, d - 1);
        if (x.route === "infusion" && x.hours)
          shapes.push({
            t: "path",
            d: arc(r, d - 1, d - 1 + x.hours / 24),
            fill: "none",
            stroke: color,
            w: m * 0.9,
            cap: "round",
            o: op,
            tip,
          });
        if (x.route === "sc") {
          const h = m * 1.3;
          shapes.push({
            t: "path",
            d: `M${f(px)} ${f(py - h)}L${f(px + h)} ${f(py)}L${f(px)} ${f(py + h)}L${f(px - h)} ${f(py)}Z`,
            fill: color,
            o: op,
            tip,
          });
        } else
          shapes.push({
            t: "circle",
            cx: f(px),
            cy: f(py),
            r: x.route === "unknown" ? m * 0.85 : m,
            fill: x.route === "unknown" ? "#ffffff" : color,
            stroke: x.route === "unknown" ? color : undefined,
            w: x.route === "unknown" ? 1.4 : undefined,
            o: op,
            tip,
          });
      }
  });
  if (o.extras) {
    const dash = small ? "1.6 1.3" : `${f(m * 0.75)} ${f(m * 0.55)}`;
    const marks = (x: Extra, r: number, color: string, op: number) => {
      for (const [a, b] of runs(x.add))
        shapes.push({
          t: "path",
          d: arc(r, a - 1, b),
          fill: "none",
          stroke: color,
          w: m * 1.05,
          dash,
          cap: "butt",
          o: op,
          tip: x.printed + ": " + x.text.join(" "),
        });
    };
    for (const x of s.extras)
      if (x.track !== null && x.add.length) {
        const dosed = s.components[x.track];
        marks(
          x,
          top - x.track * gap,
          colorOf(dosed.key, x.track),
          opOf(o.focus?.get("+" + x.key) ?? o.focus?.get(dosed.key)),
        );
      }
    own.forEach((x, j) => {
      const i = s.components.length + j,
        r = top - i * gap,
        op = opOf(o.focus?.get("+" + x.key));
      shapes.push({
        t: "circle",
        cx: c,
        cy: c,
        r,
        fill: "none",
        stroke: faint,
        w: small ? 0.6 : 1,
        dash: "2 3",
        o: op,
      });
      marks(x, r, colorOf("+" + x.key, i), op);
    });
  }
  const g = gcsfOf(s);
  if (g && small)
    shapes.push({
      t: "circle",
      cx: c,
      cy: c,
      r: Math.max(2.5, size * 0.065),
      fill: g.gcsf === "eligible" ? "#ffffff" : gcsfColor,
      stroke: gcsfColor,
      w: 1.4,
      o: dim,
    });
  if (o.label && !small) {
    shapes.push({
      t: "text",
      x: c,
      y: o.note ? c - 6 : c,
      s: o.label,
      size: 15,
      fill: "#1d181a",
      bold: true,
    });
    if (o.note)
      shapes.push({
        t: "text",
        x: c,
        y: c + 10,
        s: o.note,
        size: 10,
        fill: gcsfColor,
        bold: true,
      });
  }
  return shapes;
}

const esc = (v: string) =>
  v
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export function svgString(shapes: Shape[], size: number) {
  const body = shapes
    .map((s) => {
      const o =
        "o" in s && s.o !== undefined && s.o < 1 ? ` opacity="${s.o}"` : "";
      if (s.t === "text")
        return `<text x="${s.x}" y="${s.y}" font-size="${s.size}" fill="${s.fill}" text-anchor="middle" dominant-baseline="central" font-family="sans-serif"${s.bold ? ' font-weight="700"' : ""}>${esc(s.s)}</text>`;
      const stroke = s.stroke
        ? ` stroke="${s.stroke}" stroke-width="${s.w ?? 1}"${s.dash ? ` stroke-dasharray="${s.dash}"` : ""}`
        : "";
      if (s.t === "circle")
        return `<circle cx="${s.cx}" cy="${s.cy}" r="${s.r}" fill="${s.fill}"${stroke}${o}/>`;
      return `<path d="${s.d}" fill="${s.fill}"${stroke}${s.cap ? ` stroke-linecap="${s.cap}"` : ""}${o}/>`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${body}</svg>`;
}

// Records the map and drawer can draw. A Kyushu record carries its own
// dosing text; a workbook regimen borrows it through the inferred
// "Same page and name" link, and says so.
type Rec = {
  id: string;
  kind: string;
  ja: string;
  en: string;
  raw?: Record<string, string>;
  line?: number;
  url?: string;
  filename?: string;
};
type Net = {
  nodes: Rec[];
  edges: { source: string; target: string; kind: string }[];
};
export type Found = {
  schedule: Schedule;
  from: Rec;
  borrowed: boolean;
  workbookCycle?: number | null;
};
export function scheduleOf(x: Rec, g?: Net): Found | null {
  if (x.kind === "Hospital regimen") {
    const s = parseSchedule(x.raw);
    return s && s.components.length
      ? { schedule: s, from: x, borrowed: false }
      : null;
  }
  if (x.kind !== "Regimen" || !g) return null;
  for (const e of g.edges) {
    if (e.kind !== "Same page and name" || e.source !== x.id) continue;
    const h = g.nodes.find(
      (n) => n.id === e.target && n.kind === "Hospital regimen",
    );
    const s = h && parseSchedule(h.raw);
    if (h && s && s.components.length) {
      const n = parseInt(x.raw?.[RAW.interval] || "", 10);
      return {
        schedule: s,
        from: h,
        borrowed: true,
        workbookCycle: n > 0 ? n : null,
      };
    }
  }
  return null;
}

export const glyphUri = (f: Found, size = 96) =>
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    svgString(
      ring(f.schedule, { size, small: true, scale: true, ghost: f.borrowed }),
      size,
    ),
  );
