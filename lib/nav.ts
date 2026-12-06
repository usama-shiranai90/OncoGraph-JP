// Where a reader has been in this tab. Every recentre, trace or product
// route is a browser history entry; this keeps, per entry, how the view was
// left (what was loaded, selected, opened, filtered and where the map was
// panned), so Back, Forward, a reload or a return from another page puts
// the view back as it was. Pure, so it can be tested without a browser.

// What the map was showing for its root.
export type Src =
  | { t: "n" }
  | { t: "path"; to: string; strict: boolean }
  | { t: "chain"; links: string[] };
export type View = "map" | "lattice" | "list";
export type Snapshot = {
  root: string;
  src: Src;
  depth: number;
  // Records whose neighbours were added to the map, in order.
  grown: string[];
  selected: string;
  tab: string;
  drawer: boolean;
  expanded: string[];
  off: string[];
  keep: string[];
  filter: string;
  view: View;
  // Map pan and zoom, for the graph it was taken on.
  viewport?: {
    root: string;
    nodes: number;
    zoom: number;
    x: number;
    y: number;
  };
  // Drawer scroll position.
  scroll?: number;
};
// One history entry: its key in history.state and what to call it, with
// the end of a traced path or a product route when it shows one. root is
// empty for the start picker; page names a page without a map (sources,
// validation, overview), which Back passes through but the trail hides.
export type Entry = {
  k: string;
  root: string;
  ja: string;
  en: string;
  toJa?: string;
  toEn?: string;
  mode?: "chain";
  page?: string;
};
// Pages with no map.
export const PAGES = ["sources", "validation", "overview"];
export type Stack = { entries: Entry[]; at: number };

export const emptyStack: Stack = { entries: [], at: -1 };
export const newKey = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// A new entry after the current one; anything forward of it is dropped, as
// the browser drops it.
export function push(s: Stack, e: Entry, max = 60): Stack {
  const entries = [...s.entries.slice(0, s.at + 1), e].slice(-max);
  return { entries, at: entries.length - 1 };
}
// The entry the browser moved to, if this tab made it.
export function seek(s: Stack, k: string): Stack | null {
  const at = s.entries.findIndex((e) => e.k === k);
  return at < 0 ? null : { entries: s.entries, at };
}
export function rename(s: Stack, k: string, names: Partial<Entry>): Stack {
  return {
    at: s.at,
    entries: s.entries.map((e) => (e.k === k ? { ...e, ...names } : e)),
  };
}
// Entries to show as breadcrumbs: up to max map views around the current
// one, with how far each is from it in browser history (for history.go),
// counting the pages without a map that lie between. The same view twice
// in a row (left for the sources page and back) shows once, as the
// current entry if it is one of them, else the later.
export function crumbs(s: Stack, max = 5) {
  const same = (a: Entry, b: Entry) =>
    a.root === b.root && a.mode === b.mode && a.toJa === b.toJa;
  const list: (Entry & { delta: number })[] = [];
  s.entries.forEach((e, i) => {
    if (e.page) return;
    const x = { ...e, delta: i - s.at },
      prev = list.at(-1);
    if (prev && same(prev, x)) {
      if (prev.delta !== 0) list[list.length - 1] = x;
    } else list.push(x);
  });
  const here = list.findIndex((e) => e.delta === 0);
  if (here < 0) return [];
  const from = Math.max(0, Math.min(here - max + 2, list.length - max));
  return list.slice(from, from + max);
}
// The key for a history entry that arrived without one. Next.js can rewrite
// an entry's state without the key this tab put there (when it cannot
// restore a route from its own state, say), and the map then mounts as if
// the entry were new. If the stack had just moved to this very page, the
// page is that entry: keeping its key keeps its view and the steps after
// it. Otherwise it is a new entry, and null says so.
export function adopt(
  s: Stack,
  url: string,
  last: { url: string | null; k: string | null },
) {
  const top = s.entries[s.at];
  return top && !top.page && top.k === last.k && url === last.url
    ? top.k
    : null;
}
// Snapshot keys to keep: those the stack can still reach.
export const reachable = (s: Stack) => new Set(s.entries.map((e) => e.k));

// Reads a stored snapshot defensively: anything malformed is ignored.
export function parseSnapshot(raw: string | null): Snapshot | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    const list = (x: unknown) =>
      Array.isArray(x) && x.every((i) => typeof i === "string");
    if (
      typeof v?.root !== "string" ||
      !v.root ||
      !["n", "path", "chain"].includes(v.src?.t) ||
      !list(v.grown) ||
      !list(v.expanded) ||
      !list(v.off) ||
      !list(v.keep) ||
      !["map", "lattice", "list"].includes(v.view)
    )
      return null;
    return v as Snapshot;
  } catch {
    return null;
  }
}
