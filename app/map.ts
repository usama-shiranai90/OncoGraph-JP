import type { ElementDefinition } from "cytoscape";
import { kindLabel, relLabel, t, type Lang } from "./i18n";
export type Point = {
  id: string;
  kind: string;
  ja: string;
  en: string;
  code: string;
  status: string;
};
export type Line = {
  id: string;
  source: string;
  target: string;
  kind: string;
  status: string;
};
export const palette: Record<string, string> = {
  Cancer: "#880340",
  Disease: "#880340",
  Regimen: "#2f2f33",
  "Hospital regimen": "#5c5c63",
  Ingredient: "#c2185b",
  "Listed substance": "#c2185b",
  Product: "#a3135c",
  "Brand example": "#9a6b3f",
  "ICD-10": "#2b7a4b",
  ATC: "#b5600b",
  Category: "#b5600b",
  NHI: "#6b6b73",
  YJ: "#6b6b73",
  HOT7: "#8a8a92",
  HOT9: "#8a8a92",
  HOT13: "#8a8a92",
  Claims: "#8a8a92",
  "Emetic risk": "#b5600b",
  RxCUI: "#b5600b",
};
export const colorOf = (kind: string) => palette[kind] || "#6b6b73";
// Left-to-right clinical flow: diagnosis → regimen → drug → codes → products.
const rank: Record<string, number> = {
  "ICD-10": 0,
  Cancer: 1,
  Disease: 1,
  Regimen: 2,
  "Hospital regimen": 2,
  Ingredient: 3,
  "Listed substance": 3,
  "Brand example": 3,
  Category: 4,
  ATC: 4,
  RxCUI: 4,
  NHI: 4,
  Product: 5,
  YJ: 6,
  HOT7: 6,
  HOT9: 6,
  HOT13: 6,
  Claims: 6,
  "Emetic risk": 4,
};
const rankOf = (k: string) => rank[k] ?? 5;
export const supported = (s: string) => s === "Source-supported";
// Statuses that need a second look; Published, Listed and Workbook do not.
export const uncertain = (s: string) =>
  ["Candidate", "Unverified", "Inferred", "PDF extraction"].includes(s);

// Japanese has no spaces, so wrap by measured width ourselves.
const unit = (ch: string) => (ch.charCodeAt(0) > 0x2e80 ? 1 : 0.58);
function lines(text: string, per: number, max: number) {
  const out = [""];
  let w = 0;
  for (const ch of text.replace(/\s+/g, " ")) {
    if (w + unit(ch) > per) {
      if (out.length === max) {
        out[max - 1] = out[max - 1].slice(0, -1) + "…";
        return out.join("\n");
      }
      out.push("");
      w = 0;
    }
    out[out.length - 1] += ch;
    w += unit(ch);
  }
  return out.join("\n");
}
export const name = (n: Point, lang: Lang) =>
  (lang === "ja" ? n.ja : n.en) || n.ja || n.en || n.kind;
const codeFirst = new Set([
  "ICD-10",
  "ATC",
  "NHI",
  "YJ",
  "HOT7",
  "HOT9",
  "HOT13",
  "Claims",
  "RxCUI",
  "Category",
]);
export function label(n: Point, lang: Lang, per = 13, max = 2) {
  const nm = name(n, lang);
  if (n.code && n.code !== nm && codeFirst.has(n.kind))
    return n.code + "\n" + lines(nm, per, Math.max(1, max - 1));
  return lines(n.code && n.code !== nm ? n.code + " " + nm : nm, per, max);
}

export const W = 196,
  H = 50;
const GX = 14,
  GY = 12;
export type Group = {
  kind: string;
  total: number;
  shown: number;
  ids: string[];
};
export type Built = { elements: ElementDefinition[]; groups: Group[] };

function cols(n: number) {
  // Wider than tall, to suit landscape screens.
  return n <= 6 ? 1 : Math.min(8, Math.ceil(Math.sqrt(n * 0.42)));
}

export function build(
  nodes: Point[],
  edges: Line[],
  root: string,
  o: {
    lang: Lang;
    visible: (kind: string) => boolean;
    expanded: Set<string>;
    cap: (kind: string) => number;
    keep?: Set<string>;
    path?: string[];
    // An image drawn at the left of a card, such as a schedule ring. The
    // label narrows to make room for it.
    glyph?: (n: Point) => string | undefined;
  },
): Built {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const els: ElementDefinition[] = [];
  const nodeEl = (n: Point, pos: { x: number; y: number }, parent?: string) => {
    const glyph = n.id === root ? undefined : o.glyph?.(n);
    return {
      group: "nodes" as const,
      data: {
        id: n.id,
        parent,
        label:
          n.id === root
            ? label(n, o.lang, 13, 2)
            : label(n, o.lang, glyph ? 10 : 13),
        color: colorOf(n.kind),
        ...(glyph ? { glyph } : {}),
      },
      position: pos,
      classes:
        "item" +
        (n.id === root ? " root" : "") +
        (uncertain(n.status) ? " weak" : "") +
        (glyph ? " glyph" : ""),
    };
  };
  if (o.path) {
    // Trace: a readable snake, three per row, every link labelled.
    o.path.forEach((id, i) => {
      const n = byId.get(id);
      if (!n) return;
      const row = Math.floor(i / 3);
      els.push(
        nodeEl(n, {
          x: (row % 2 ? 2 - (i % 3) : i % 3) * (W + 150),
          y: row * (H + 110),
        }),
      );
    });
    for (const e of edges)
      els.push({
        group: "edges",
        data: {
          id: e.id,
          source: e.source,
          target: e.target,
          label: relLabel(o.lang, e.kind),
        },
        classes: "path" + (supported(e.status) ? "" : " uncertain"),
      });
    return { elements: els, groups: [] };
  }
  const start = byId.get(root);
  const buckets = new Map<string, Point[]>();
  for (const n of nodes)
    if (n.id !== root && o.visible(n.kind))
      buckets.set(n.kind, [...(buckets.get(n.kind) || []), n]);
  const groups: Group[] = [];
  const member = new Map<string, string>(); // node id → group kind
  const drawn = new Set<string>();
  type Box = {
    kind: string;
    w: number;
    h: number;
    items: Point[];
    more: number;
  };
  const boxes: Box[] = [];
  for (const [kind, list] of buckets) {
    list.sort(
      (a, b) =>
        Number(!!o.keep?.has(b.id)) - Number(!!o.keep?.has(a.id)) ||
        a.code.localeCompare(b.code, "ja") ||
        name(a, o.lang).localeCompare(name(b, o.lang), "ja"),
    );
    const cap = o.cap(kind);
    const open = o.expanded.has(kind) || list.length <= cap + 1;
    // Pinned records (expanded or chosen) always stay in the capped slice.
    const items = open
      ? list
      : list.filter((n, i) => i < cap || o.keep?.has(n.id));
    const more = list.length - items.length;
    const cells = items.length + (more ? 1 : 0);
    const c = cols(cells),
      r = Math.ceil(cells / c);
    boxes.push({
      kind,
      items,
      more,
      w: c * (W + GX) - GX,
      h: r * (H + GY) - GY,
    });
    for (const n of list) member.set(n.id, kind);
    for (const n of items) drawn.add(n.id);
    groups.push({
      kind,
      total: list.length,
      shown: items.length,
      ids: list.map((n) => n.id),
    });
  }
  // Columns by clinical rank; the root sits in its own rank column.
  const rootRank = start ? rankOf(start.kind) : 2;
  const columns = new Map<number, Box[]>();
  for (const b of boxes) {
    const k = rankOf(b.kind);
    columns.set(k, [...(columns.get(k) || []), b]);
  }
  if (!columns.has(rootRank)) columns.set(rootRank, []);
  const order = [...columns.keys()].sort((a, b) => a - b);
  const RW = 250,
    RH = 84,
    COLGAP = 150,
    ROWGAP = 60;
  const widths = order.map((k) =>
    Math.max(k === rootRank ? RW : 0, ...columns.get(k)!.map((b) => b.w)),
  );
  const ri = order.indexOf(rootRank);
  const xs: number[] = [];
  order.forEach((_, i) => {
    xs[i] =
      i === 0 ? 0 : xs[i - 1] + widths[i - 1] / 2 + COLGAP + widths[i] / 2;
  });
  const shift = xs[ri];
  order.forEach((k, i) => {
    const x = xs[i] - shift;
    const list = columns.get(k)!;
    list.sort((a, b) => a.kind.localeCompare(b.kind));
    const place = (b: Box, top: number) => {
      const c = cols(b.items.length + (b.more ? 1 : 0));
      const left = x - b.w / 2 + W / 2;
      b.items.forEach((n, j) =>
        els.push(
          nodeEl(
            n,
            {
              x: left + (j % c) * (W + GX),
              y: top + Math.floor(j / c) * (H + GY) + H / 2,
            },
            "grp:" + b.kind,
          ),
        ),
      );
      if (b.more) {
        const j = b.items.length;
        els.push({
          group: "nodes",
          data: {
            id: "more:" + b.kind,
            parent: "grp:" + b.kind,
            label:
              "+" +
              b.more +
              (o.lang === "ja" ? "件　" : " more · ") +
              t(o.lang, "showAll"),
            color: colorOf(b.kind),
          },
          position: {
            x: left + (j % c) * (W + GX),
            y: top + Math.floor(j / c) * (H + GY) + H / 2,
          },
          classes: "more",
        });
      }
    };
    if (i === ri) {
      // Groups sharing the root's rank go above and below it.
      let up = -RH / 2 - ROWGAP,
        down = RH / 2 + ROWGAP;
      list.forEach((b, j) => {
        if (j % 2) {
          place(b, down);
          down += b.h + ROWGAP;
        } else {
          up -= b.h;
          place(b, up);
          up -= ROWGAP;
        }
      });
    } else {
      const total =
        list.reduce((s, b) => s + b.h, 0) + ROWGAP * (list.length - 1);
      let y = -total / 2;
      for (const b of list) {
        place(b, y);
        y += b.h + ROWGAP;
      }
    }
  });
  if (start) els.push(nodeEl(start, { x: 0, y: 0 }));
  for (const g of groups)
    els.push({
      group: "nodes",
      data: {
        id: "grp:" + g.kind,
        label:
          kindLabel(o.lang, g.kind) +
          "  " +
          g.total +
          (o.lang === "ja" ? "件" : ""),
        color: colorOf(g.kind),
      },
      classes: "group",
    });
  // Bundle every relationship between the root and a group (or two groups)
  // into one edge that keeps the count and the unverified count visible.
  const bundles = new Map<
    string,
    { s: string; t: string; kind: string; n: number; weak: number }
  >();
  const end = (id: string) =>
    id === root ? root : member.has(id) ? "grp:" + member.get(id) : "";
  for (const e of edges) {
    const s = end(e.source),
      tg = end(e.target);
    if (s && tg) {
      if (
        (drawn.has(e.source) || e.source === root) &&
        (drawn.has(e.target) || e.target === root)
      )
        els.push({
          group: "edges",
          data: {
            id: e.id,
            source: e.source,
            target: e.target,
            label: relLabel(o.lang, e.kind),
          },
          classes: "detail" + (supported(e.status) ? "" : " uncertain"),
        });
      if (s === tg) continue;
      const key = s + "|" + tg + "|" + e.kind;
      const b = bundles.get(key) || { s, t: tg, kind: e.kind, n: 0, weak: 0 };
      b.n++;
      if (!supported(e.status)) b.weak++;
      bundles.set(key, b);
    }
  }
  for (const [key, b] of bundles)
    els.push({
      group: "edges",
      data: {
        id: "b:" + key,
        source: b.s,
        target: b.t,
        n: b.n,
        label:
          relLabel(o.lang, b.kind) +
          " · " +
          b.n +
          (b.weak
            ? o.lang === "ja"
              ? "（要確認 " + b.weak + "）"
              : " (" + b.weak + " to check)"
            : ""),
      },
      classes:
        "bundle" +
        (b.weak === b.n ? " uncertain" : b.weak ? " mixed" : "") +
        (b.s === root || b.t === root ? " primary" : " secondary"),
    });
  groups.sort((a, b) => rankOf(a.kind) - rankOf(b.kind));
  return { elements: els, groups };
}
