// Groups a cancer's regimen records by the drugs they list, and links each
// drug set to the smallest listed sets that contain it. Reference only: a
// link says one listed combination contains another. It is not a treatment
// sequence, a recommendation or a claim that two regimens are equivalent.
import { drugKey, type Schedule } from "./schedule";

export type Member = {
  id: string;
  drugs: { key: string; name: string }[];
  // Drugs read back from text the dosing parser left over, so the record's
  // place rests partly on that repair.
  recovered: string[];
  // Some dosing text was not read at all, so a drug may be missing.
  partial: boolean;
};

// A record's drugs. When the PDF ran the next drug into a day list
// ("day1,2,3,4デキサメタゾン 経口 day8"), that drug is read back if other
// records name it too; anything else left over marks the record partial.
export function memberOf(id: string, s: Schedule, known: Set<string>): Member {
  const drugs = s.components.map((c) => ({ key: c.key, name: c.drug }));
  const recovered: string[] = [];
  let partial = s.warnings.some((w) => w.kind === "unparsed");
  for (const c of s.components) {
    if (!c.rest) continue;
    const head = c.rest.normalize("NFKC").split(/\s/)[0];
    const key = drugKey(head);
    if (!known.has(key)) partial = true;
    else if (!drugs.some((d) => d.key === key)) {
      drugs.push({ key, name: head });
      recovered.push(key);
    }
  }
  return { id, drugs, recovered, partial };
}

export type SetNode = {
  // Sorted drug keys joined by "+": the set's identity.
  key: string;
  // Drug keys and display names, most widely used first, so a drug keeps
  // the same place in every card.
  keys: string[];
  drugs: string[];
  members: string[];
  level: number;
  parents: string[];
  children: string[];
};
export type Link = { from: string; to: string; added: string[] };
// Sets whose listed names differ only by product: a combined product
// against its separate parts, or another formulation of the same agent.
// Shown for review, never merged.
export type Twin = { a: string; b: string; kind: "combined" | "formulation" };
export type Lattice = {
  sets: SetNode[];
  links: Link[];
  twins: Twin[];
  levels: number[];
  setOf: Map<string, string>;
  members: Map<string, Member>;
};

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// The agents behind a listed name: a combined product's parts, without a
// formulation in brackets or a hyaluronidase added for subcutaneous use.
export const agents = (key: string) =>
  key
    .replace(/\(.*?\)/g, "")
    .split("・")
    .map((p) => p.trim())
    .filter((p) => p && !/ヒアルロニダーゼ/.test(p));

export function latticeOf(records: { id: string; schedule: Schedule }[]) {
  const known = new Set(
    records.flatMap((r) => r.schedule.components.map((c) => c.key)),
  );
  return buildLattice(records.map((r) => memberOf(r.id, r.schedule, known)));
}

export function buildLattice(list: Member[]): Lattice {
  const names = new Map<string, string>(),
    freq = new Map<string, number>();
  for (const m of list) {
    for (const d of m.drugs) {
      const n = names.get(d.key);
      // Full-width katakana for names the PDF set in half-width, then the
      // shortest spelling: シクロホスファミド over its 水和物 form.
      const v = d.name.normalize("NFKC").trim();
      if (!n || v.length < n.length || (v.length === n.length && v < n))
        names.set(d.key, v);
    }
    for (const k of new Set(m.drugs.map((d) => d.key)))
      freq.set(k, (freq.get(k) || 0) + 1);
  }
  const order = (a: string, b: string) =>
    freq.get(b)! - freq.get(a)! || byText(names.get(a)!, names.get(b)!);

  const groups = new Map<string, string[]>(),
    setOf = new Map<string, string>();
  for (const m of list) {
    const keys = [...new Set(m.drugs.map((d) => d.key))].sort(byText);
    if (!keys.length) continue;
    const key = keys.join("+");
    groups.set(key, [...(groups.get(key) || []), m.id]);
    setOf.set(m.id, key);
  }
  const sets: SetNode[] = [...groups]
    .map(([key, members]) => {
      const keys = key.split("+").sort(order);
      return {
        key,
        keys,
        drugs: keys.map((k) => names.get(k)!),
        members,
        level: keys.length,
        parents: [],
        children: [],
      };
    })
    .sort(
      (a, b) =>
        a.level - b.level ||
        b.members.length - a.members.length ||
        byText(a.key, b.key),
    );

  // A link where one set contains another with no listed set in between.
  const has = new Map(sets.map((s) => [s.key, new Set(s.keys)]));
  const inside = (a: SetNode, b: SetNode) =>
    a.level < b.level && a.keys.every((k) => has.get(b.key)!.has(k));
  const links: Link[] = [];
  for (const b of sets)
    for (const a of sets) {
      if (!inside(a, b) || sets.some((c) => inside(a, c) && inside(c, b)))
        continue;
      links.push({
        from: a.key,
        to: b.key,
        added: b.keys
          .filter((k) => !has.get(a.key)!.has(k))
          .map((k) => names.get(k)!),
      });
      a.children.push(b.key);
      b.parents.push(a.key);
    }

  const sig = (s: SetNode) =>
    [...new Set(s.keys.flatMap(agents))].sort(byText).join("+");
  const alike = new Map<string, SetNode[]>();
  for (const s of sets) alike.set(sig(s), [...(alike.get(sig(s)) || []), s]);
  const twins: Twin[] = [];
  for (const group of alike.values())
    for (let i = 0; i < group.length; i++)
      for (let j = i + 1; j < group.length; j++) {
        const [a, b] = [group[i], group[j]];
        const combined = [...a.keys, ...b.keys].some(
          (k) =>
            agents(k).length > 1 &&
            !(has.get(a.key)!.has(k) && has.get(b.key)!.has(k)),
        );
        twins.push({
          a: a.key,
          b: b.key,
          kind: combined ? "combined" : "formulation",
        });
      }

  return {
    sets,
    links,
    twins,
    levels: [...new Set(sets.map((s) => s.level))].sort((a, b) => a - b),
    setOf,
    members: new Map(list.map((m) => [m.id, m])),
  };
}

// A set with everything it contains and everything that contains it.
export function lineage(l: Lattice, key: string) {
  const by = new Map(l.sets.map((s) => [s.key, s]));
  const out = new Set([key]);
  const walk = (k: string, dir: "parents" | "children") => {
    for (const n of by.get(k)?.[dir] || [])
      if (!out.has(n)) {
        out.add(n);
        walk(n, dir);
      }
  };
  walk(key, "parents");
  walk(key, "children");
  return out;
}

export type Box = { x: number; y: number; w: number; h: number };

// One column per number of listed drugs. Within a column, sets are ordered
// by the average place of what they link to (a few up and down passes), then
// each card sits level with its parents where there is room.
export function layoutLattice(
  l: Lattice,
  size: (s: SetNode) => { w: number; h: number },
  o: { gapX: number; gapY: number; top: number },
) {
  const by = new Map(l.sets.map((s) => [s.key, s]));
  const reach = new Map<string, number>();
  const below = (s: SetNode): number => {
    if (!reach.has(s.key)) {
      const seen = new Set<string>();
      const walk = (k: string) => {
        for (const c of by.get(k)!.children)
          if (!seen.has(c)) {
            seen.add(c);
            walk(c);
          }
      };
      walk(s.key);
      reach.set(s.key, seen.size);
    }
    return reach.get(s.key)!;
  };
  const cols = l.levels.map((lv) => l.sets.filter((s) => s.level === lv));
  const pos = new Map<string, number>();
  const place = (col: SetNode[]) =>
    col.forEach((s, i) => pos.set(s.key, (i + 0.5) / col.length));
  if (cols.length) {
    // The biggest families first, so the main chains start at the top.
    cols[0].sort(
      (a, b) =>
        below(b) - below(a) ||
        b.members.length - a.members.length ||
        byText(a.key, b.key),
    );
    place(cols[0]);
  }
  const sweep = (col: SetNode[], near: (s: SetNode) => string[]) => {
    const at = new Map(
      col.map((s) => {
        const ps = near(s)
          .filter((k) => pos.has(k))
          .map((k) => pos.get(k)!);
        const v = ps.length
          ? ps.reduce((a, b) => a + b, 0) / ps.length
          : (pos.get(s.key) ?? 2);
        return [s.key, v] as const;
      }),
    );
    col.sort((a, b) => at.get(a.key)! - at.get(b.key)! || byText(a.key, b.key));
    place(col);
  };
  for (let i = 1; i < cols.length; i++) sweep(cols[i], (s) => s.parents);
  for (let i = cols.length - 2; i >= 0; i--) sweep(cols[i], (s) => s.children);
  for (let i = 1; i < cols.length; i++) sweep(cols[i], (s) => s.parents);

  const boxes = new Map<string, Box>(),
    columns: { level: number; x: number; w: number; n: number }[] = [],
    stacks: Box[][] = [];
  let x = 0,
    height = o.top;
  cols.forEach((col, i) => {
    const w = Math.max(...col.map((s) => size(s).w));
    const stack: Box[] = [];
    let y = o.top;
    for (const s of col) {
      const { h } = size(s);
      const ps = s.parents
        .map((k) => boxes.get(k))
        .filter((b): b is Box => !!b);
      const want = ps.length
        ? ps.reduce((a, b) => a + b.y + b.h / 2, 0) / ps.length - h / 2
        : y;
      const top = Math.max(y, Math.round(want));
      const box = { x, y: top, w, h };
      boxes.set(s.key, box);
      stack.push(box);
      y = top + h + o.gapY;
      height = Math.max(height, top + h);
    }
    columns.push({ level: l.levels[i], x, w, n: col.length });
    stacks.push(stack);
    x += w + o.gapX;
  });
  return { boxes, columns, stacks, width: Math.max(0, x - o.gapX), height };
}
export type Layout = ReturnType<typeof layoutLattice>;

// Where a link crosses a column it skips: which gap between cards, the
// free space there, and the index of its first waypoint in the route.
export type Crossing = {
  col: number;
  gap: number;
  lo: number;
  hi: number;
  at: number;
};

// Waypoints from the right edge of a to the left edge of b. A link that
// skips a column crosses it through the gap between two cards nearest its
// straight path, so it never seems to end at a card it only passes.
export function routeOf(a: Box, b: Box, lay: Layout) {
  const start: [number, number] = [a.x + a.w, a.y + a.h / 2],
    end: [number, number] = [b.x, b.y + b.h / 2];
  const pts = [start],
    cross: Crossing[] = [];
  lay.columns.forEach((col, i) => {
    if (col.x <= a.x || col.x >= b.x) return;
    const t = (col.x + col.w / 2 - start[0]) / (end[0] - start[0]);
    const want = start[1] + t * (end[1] - start[1]);
    const cards = lay.stacks[i];
    let best = { y: want, gap: 0, lo: -Infinity, hi: Infinity },
      dist = Infinity;
    const consider = (y: number, gap: number, lo: number, hi: number) => {
      if (Math.abs(y - want) < dist) {
        best = { y, gap, lo, hi };
        dist = Math.abs(y - want);
      }
    };
    if (cards.length) {
      consider(Math.min(want, cards[0].y - 10), 0, -Infinity, cards[0].y);
      for (let j = 1; j < cards.length; j++) {
        const lo = cards[j - 1].y + cards[j - 1].h;
        consider((lo + cards[j].y) / 2, j, lo, cards[j].y);
      }
      const last = cards[cards.length - 1];
      consider(
        Math.max(want, last.y + last.h + 10),
        cards.length,
        last.y + last.h,
        Infinity,
      );
    }
    cross.push({
      col: i,
      gap: best.gap,
      lo: best.lo,
      hi: best.hi,
      at: pts.length,
    });
    pts.push([col.x - 8, best.y], [col.x + col.w + 8, best.y]);
  });
  pts.push(end);
  return { pts, cross };
}
export const route = (a: Box, b: Box, lay: Layout) => routeOf(a, b, lay).pts;

// Routes for many links at once. Links that cross a column through the same
// gap each get a lane of their own, spread across the gap in the order they
// arrive, so they never run on top of each other.
export function laneRoutes(list: { from: Box; to: Box }[], lay: Layout) {
  const rs = list.map((k) => routeOf(k.from, k.to, lay));
  const groups = new Map<string, { r: number; c: Crossing }[]>();
  rs.forEach((r, i) =>
    r.cross.forEach((c) => {
      const k = c.col + ":" + c.gap;
      groups.set(k, [...(groups.get(k) || []), { r: i, c }]);
    }),
  );
  const LANE = 5;
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    // Top to bottom by where each comes from, then where it goes, so the
    // lanes do not cross inside the gap.
    const y0 = (x: { r: number }) => rs[x.r].pts[0][1],
      y1 = (x: { r: number }) => rs[x.r].pts[rs[x.r].pts.length - 1][1];
    g.sort((p, q) => y0(p) - y0(q) || y1(p) - y1(q));
    const { lo, hi } = g[0].c;
    g.forEach((x, k) => {
      const y =
        isFinite(lo) && isFinite(hi)
          ? lo + ((hi - lo) * (k + 1)) / (g.length + 1)
          : isFinite(hi)
            ? // Above the first card: lanes stack upwards from it.
              Math.min(rs[x.r].pts[x.c.at][1], hi - 10) -
              (g.length - 1 - k) * LANE
            : // Below the last card: lanes stack downwards.
              Math.max(rs[x.r].pts[x.c.at][1], lo + 10) + k * LANE;
      const pts = rs[x.r].pts;
      pts[x.c.at] = [pts[x.c.at][0], y];
      pts[x.c.at + 1] = [pts[x.c.at + 1][0], y];
    });
  }
  return rs.map((r) => r.pts);
}

// What one card shows: up to max rings, "+n" for the records left over,
// and a warning when any record's place rests on dosing text that was
// repaired or not fully read.
export function cardModel(
  s: SetNode,
  l: Lattice,
  order: (ids: string[]) => string[] = (ids) => ids,
  max = 10,
) {
  const ids = order(s.members);
  const shown = ids.length > max ? ids.slice(0, max - 1) : ids;
  const warn = ids.filter((id) => {
    const m = l.members.get(id);
    return !!m && (m.partial || m.recovered.length > 0);
  });
  return { shown, more: ids.length - shown.length, warn };
}

// Smooth through the waypoints: level runs are straight, the rest curve.
export function pathOf(pts: [number, number][]) {
  const f = (v: number) => Math.round(v * 10) / 10;
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1],
      [x1, y1] = pts[i];
    if (y0 === y1) d += `L${f(x1)} ${f(y1)}`;
    else {
      const m = f((x0 + x1) / 2);
      d += `C${m} ${f(y0)} ${m} ${f(y1)} ${f(x1)} ${f(y1)}`;
    }
  }
  return d;
}
