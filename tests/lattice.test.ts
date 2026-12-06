import { expect, test } from "vitest";
import { RAW, parseSchedule } from "../lib/schedule";
import {
  agents,
  buildLattice,
  cardModel,
  laneRoutes,
  latticeOf,
  layoutLattice,
  lineage,
  memberOf,
  pathOf,
  route,
  type Layout,
  type Member,
} from "../lib/lattice";

const rec = (id: string, ...drugs: string[]) => ({
  id,
  schedule: parseSchedule({
    [RAW.interval]: "21",
    [RAW.dosing]: drugs.map((d) => `${d} · 1mg · 点滴静注 · day1`).join("\n"),
  })!,
});

const chain = () =>
  latticeOf([
    rec("doc", "ドセタキセル"),
    rec("her", "ドセタキセル", "トラスツズマブ"),
    rec("per", "ドセタキセル", "トラスツズマブ", "ペルツズマブ"),
    rec("cb", "カルボプラチン"),
    rec("skip", "カルボプラチン", "ペメトレキセド", "ペムブロリズマブ"),
  ]);

test("records that list the same drugs share one set", () => {
  const l = latticeOf([
    rec("a", "シクロホスファミド水和物", "エピルビシン"),
    rec("b", "エピルビシン", "シクロホスファミド"),
  ]);
  expect(l.sets).toHaveLength(1);
  expect(l.sets[0]).toMatchObject({ level: 2, members: ["a", "b"] });
  expect(l.sets[0].drugs).toContain("シクロホスファミド");
  expect(l.setOf.get("b")).toBe(l.sets[0].key);
  // A name the PDF set in half-width katakana is shown full-width.
  const h = latticeOf([rec("s1", "ﾃｶﾞﾌｰﾙ・ｷﾞﾒﾗｼﾙ・ｵﾃﾗｼﾙ")]);
  expect(h.sets[0].drugs).toEqual(["テガフール・ギメラシル・オテラシル"]);
});

test("each set links to the smallest listed sets that contain it", () => {
  const l = chain();
  const of = (k: string) => l.sets.find((s) => s.key === k)!.members[0];
  const links = l.links
    .map((k) => [of(k.from), of(k.to), k.added] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : 1));
  expect(links).toEqual([
    // No two-drug carboplatin set is listed, so the link skips a column.
    ["cb", "skip", ["ペムブロリズマブ", "ペメトレキセド"]],
    ["doc", "her", ["トラスツズマブ"]],
    ["her", "per", ["ペルツズマブ"]],
  ]);
  expect(l.levels).toEqual([1, 2, 3]);
});

test("combined products and formulations are paired for review, never merged", () => {
  const l = latticeOf([
    rec("phesgo", "ドセタキセル", "ペルツズマブ・トラスツズマブ"),
    rec("separate", "ドセタキセル", "トラスツズマブ", "ペルツズマブ"),
    rec("nab", "パクリタキセル(アルブミン懸濁型)", "カルボプラチン"),
    rec("ptx", "パクリタキセル", "カルボプラチン"),
    rec("dara-sc", "ダラツムマブ・ボルヒアルロニダーゼアルファ"),
    rec("dara-iv", "ダラツムマブ"),
    rec("s1", "テガフール・ギメラシル・オテラシル"),
  ]);
  expect(l.sets).toHaveLength(7);
  const ids = (k: string) => l.sets.find((s) => s.key === k)!.members[0];
  expect(l.twins.map((t) => [...[ids(t.a), ids(t.b)].sort(), t.kind])).toEqual(
    expect.arrayContaining([
      ["phesgo", "separate", "combined"],
      ["nab", "ptx", "formulation"],
      ["dara-iv", "dara-sc", "formulation"],
    ]),
  );
  expect(l.twins).toHaveLength(3);
  expect(agents("テガフール・ギメラシル・オテラシル")).toHaveLength(3);
});

test("a drug run into the previous day list is read back and flagged", () => {
  const s = parseSchedule({
    [RAW.interval]: "28",
    [RAW.dosing]: [
      "レナリドミド · 25mg/body · 経口 · day1-21",
      "ボルテゾミブ · 1.3mg/m2 · 皮下注射 · day1,4,8,11デキサメタゾン C1:20mg 経口 day8",
    ].join("\n"),
  })!;
  const known = new Set(["デキサメタゾン", "レナリドミド", "ボルテゾミブ"]);
  expect(memberOf("x", s, known)).toMatchObject({
    recovered: ["デキサメタゾン"],
    partial: false,
  });
  expect(memberOf("x", s, known).drugs).toHaveLength(3);
  // A name no other record uses is not guessed at: the record is partial.
  expect(memberOf("x", s, new Set())).toMatchObject({
    recovered: [],
    partial: true,
  });
});

test("lineage follows containment both ways; columns never overlap", () => {
  const l = chain();
  const key = (id: string) => l.setOf.get(id)!;
  expect([...lineage(l, key("her"))].sort()).toEqual(
    [key("doc"), key("her"), key("per")].sort(),
  );
  const lay = layoutLattice(l, () => ({ w: 100, h: 40 }), {
    gapX: 50,
    gapY: 10,
    top: 20,
  });
  for (const s of l.sets)
    expect(lay.boxes.get(s.key)!.x).toBe(l.levels.indexOf(s.level) * 150);
  for (const level of l.levels) {
    const ys = l.sets
      .filter((s) => s.level === level)
      .map((s) => lay.boxes.get(s.key)!.y)
      .sort((a, b) => a - b);
    for (let i = 1; i < ys.length; i++)
      expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(50);
    expect(ys[0]).toBeGreaterThanOrEqual(20);
  }
  expect(lay.width).toBe(400);
});

test("a link that skips a column crosses it between cards, never through one", () => {
  const l = latticeOf([
    rec("cb", "カルボプラチン"),
    rec("skip", "カルボプラチン", "ペメトレキセド", "ペムブロリズマブ"),
    rec("p1", "ドセタキセル", "ラムシルマブ"),
    rec("p2", "ゲムシタビン", "シスプラチン"),
    rec("p3", "ペメトレキセド", "シスプラチン"),
  ]);
  const lay = layoutLattice(l, () => ({ w: 100, h: 40 }), {
    gapX: 50,
    gapY: 10,
    top: 20,
  });
  const k = l.links.find((x) => x.from === l.setOf.get("cb"))!;
  const pts = route(lay.boxes.get(k.from)!, lay.boxes.get(k.to)!, lay);
  expect(pts).toHaveLength(4);
  const [, [, y]] = pts;
  for (const b of lay.stacks[1]) expect(y < b.y || y > b.y + b.h).toBe(true);
  expect(pathOf(pts)).toMatch(/^M100 \d+(\.\d)?C/);
});

test("links through the same gap get lanes of their own, inside the gap", () => {
  const box = (x: number, y: number) => ({ x, y, w: 100, h: 40 });
  const lay: Layout = {
    boxes: new Map(),
    columns: [0, 150, 300].map((x, i) => ({ level: i + 1, x, w: 100, n: 2 })),
    stacks: [
      [box(0, 20), box(0, 74)],
      [box(150, 20), box(150, 74)],
      [box(300, 20), box(300, 74)],
    ],
    width: 400,
    height: 114,
  };
  const links = [
    { from: box(0, 74), to: box(300, 74) },
    { from: box(0, 20), to: box(300, 20) },
  ];
  // Alone, both cross the middle column at the same height.
  const [a, b] = links.map((k) => route(k.from, k.to, lay)[1][1]);
  expect(a).toBe(b);
  const [low, high] = laneRoutes(links, lay).map((pts) => pts[1][1]);
  expect(low).not.toBe(high);
  // In arrival order: the link from the upper card takes the upper lane.
  expect(high).toBeLessThan(low);
  for (const y of [low, high]) {
    expect(y).toBeGreaterThan(60);
    expect(y).toBeLessThan(74);
  }
  // Both waypoints of a crossing move together, so the run stays level.
  for (const pts of laneRoutes(links, lay)) expect(pts[1][1]).toBe(pts[2][1]);
});

test("a card shows up to ten rings, then +n, and warns for repaired or partial records", () => {
  const member = (id: string, extra: Partial<Member> = {}): Member => ({
    id,
    drugs: [{ key: "A", name: "A" }],
    recovered: [],
    partial: false,
    ...extra,
  });
  const many = buildLattice(
    Array.from({ length: 11 }, (_, i) =>
      member("r" + String(i).padStart(2, "0"), { partial: i === 3 }),
    ),
  );
  const card = cardModel(many.sets[0], many, (ids) => [...ids].sort());
  expect(card.shown).toHaveLength(9);
  expect(card.more).toBe(2);
  expect(card.warn).toEqual(["r03"]);
  const ten = buildLattice(
    Array.from({ length: 10 }, (_, i) => member("t" + i)),
  );
  expect(cardModel(ten.sets[0], ten)).toMatchObject({ more: 0, warn: [] });
  expect(cardModel(ten.sets[0], ten).shown).toHaveLength(10);
  const repaired = buildLattice([
    member("x", {
      drugs: [
        { key: "A", name: "A" },
        { key: "B", name: "B" },
      ],
      recovered: ["B"],
    }),
  ]);
  expect(cardModel(repaired.sets[0], repaired).warn).toEqual(["x"]);
});
