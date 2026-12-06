import { expect, test } from "vitest";
import {
  emeticColor,
  gcsfColor,
  ownTracks,
  ring,
  runs,
  scheduleOf,
  svgString,
  trackColors,
  type Shape,
} from "../app/ring";
import { RAW, parseSchedule } from "../lib/schedule";

const record = (o: {
  interval: string;
  emetic?: string;
  dosing: string[];
  remarks?: string;
}) =>
  parseSchedule({
    [RAW.interval]: o.interval,
    [RAW.emetic]: o.emetic || "",
    [RAW.dosing]: o.dosing.join("\n"),
    ...(o.remarks ? { [RAW.remarks]: o.remarks } : {}),
  })!;

type Circle = Extract<Shape, { t: "circle" }>;
type Path = Extract<Shape, { t: "path" }>;
type Text = Extract<Shape, { t: "text" }>;
const circles = (l: Shape[]) => l.filter((s): s is Circle => s.t === "circle");
const paths = (l: Shape[]) => l.filter((s): s is Path => s.t === "path");
const texts = (l: Shape[]) => l.filter((s): s is Text => s.t === "text");
// Where a mark sits on the ring: its radius and the day its angle stands
// for, with day 1 at twelve o'clock and the cycle running clockwise. The
// drawing rounds coordinates to 0.01px, so compare to 3 places.
const polar = (x: number, y: number, c: number, span: number) => {
  const turn =
    (Math.atan2(y - c, x - c) + Math.PI / 2 + 2 * Math.PI) % (2 * Math.PI);
  return {
    r: Math.hypot(x - c, y - c),
    day: 1 + (turn / (2 * Math.PI)) * span,
  };
};

const weekly = record({
  interval: "21",
  emetic: "軽度",
  dosing: ["ゲムシタビン · 1000mg/m2 · 点滴静注 · day1,8,15"],
});

test("runs join consecutive days", () => {
  expect(runs([1, 2, 3, 8, 15, 16])).toEqual([
    [1, 3],
    [8, 8],
    [15, 16],
  ]);
  expect(runs([])).toEqual([]);
});

test("injection days are dots on the drug's track, at their day's angle", () => {
  const size = 248,
    c = size / 2,
    shapes = ring(weekly, { size });
  const dots = circles(shapes).filter((s) => s.fill === trackColors[0]);
  expect(dots).toHaveLength(3);
  const at = dots.map((d) => polar(d.cx, d.cy, c, weekly.span));
  at.forEach((p, i) => expect(p.day).toBeCloseTo([1, 8, 15][i], 3));
  // All on one track: the faint circle drawn for the drug.
  const track = circles(shapes).find(
    (s) =>
      s.fill === "none" && s.r !== undefined && Math.abs(s.r - at[0].r) < 0.01,
  );
  expect(track).toBeDefined();
  expect(at.every((p) => Math.abs(p.r - at[0].r) < 0.01)).toBe(true);
  // The tooltip is the dosing line as printed.
  expect(dots[0].tip).toContain("ゲムシタビン");
});

test("the outer band shows emetic risk; a borrowed ring is dashed and faded", () => {
  const own = circles(ring(weekly, { size: 248 }))[0];
  expect(own).toMatchObject({ stroke: emeticColor.low, o: 1 });
  expect(own.dash).toBeUndefined();
  const borrowed = circles(ring(weekly, { size: 248, ghost: true }))[0];
  expect(borrowed).toMatchObject({
    stroke: emeticColor.low,
    dash: "6 4",
    o: 0.6,
  });
  // Unknown risk: a thin neutral line.
  const none = record({
    interval: "21",
    dosing: ["ゲムシタビン · 1000mg/m2 · 点滴静注 · day1"],
  });
  expect(circles(ring(none, { size: 248 }))[0]).toMatchObject({ w: 1 });
});

test("oral days are one bar per run, and the large ring numbers its weeks", () => {
  const s = record({
    interval: "21",
    dosing: ["カペシタビン · 1000mg/m2 · 内服 · day1-14"],
  });
  const shapes = ring(s, { size: 248 });
  const bars = paths(shapes).filter((p) => p.stroke === trackColors[0]);
  expect(bars).toHaveLength(1);
  expect(bars[0]).toMatchObject({ cap: "butt", fill: "none" });
  expect(texts(shapes).map((t) => t.s)).toEqual(["1", "8", "15"]);
  // The map glyph has no tick labels.
  expect(texts(ring(s, { size: 96, small: true }))).toEqual([]);
});

test("doses past the stated cycle mark where the cycle ends", () => {
  const s = record({
    interval: "21",
    dosing: ["ゲムシタビン · 1000mg/m2 · 点滴静注 · day1,8,15,22"],
  });
  expect(s.span).toBeGreaterThan(21);
  const end = paths(ring(s, { size: 248 })).filter((p) => p.dash === "4 3");
  expect(end).toHaveLength(1);
  expect(end[0].stroke).toBe("#9a5a12");
});

test("a comparison fades unchanged drugs", () => {
  const key = weekly.components[0].key;
  const same = ring(weekly, { size: 156, focus: new Map([[key, "same"]]) });
  const changed = ring(weekly, {
    size: 156,
    focus: new Map([[key, "changed"]]),
  });
  const dot = (l: Shape[]) =>
    circles(l).find((s) => s.fill === trackColors[0])!;
  expect(dot(same).o).toBe(0.25);
  expect(dot(changed).o).toBe(1);
});

test("days stated in remarks are dashed: on the dosed track, or a track of their own", () => {
  const s = record({
    interval: "21",
    emetic: "中等度",
    dosing: ["プレドニゾロン · 100mg · 静注 · day1"],
    remarks: "プレドニゾロン 100mgはDay1は静注、Day2-5は内服。",
  });
  const size = 248,
    c = size / 2,
    shapes = ring(s, { size, extras: true });
  const dashed = paths(shapes).filter(
    (p) => p.dash && p.tip?.startsWith("プレドニゾロン"),
  );
  // Days 2-5 are one run, drawn on the prednisolone track in its colour.
  expect(dashed).toHaveLength(1);
  expect(dashed[0].stroke).toBe(trackColors[0]);
  const dot = circles(shapes).find((x) => x.fill === trackColors[0])!;
  const [, mx, my] = /^M([\d.]+) ([\d.]+)/.exec(dashed[0].d)!.map(Number);
  expect(polar(mx, my, c, s.span).r).toBeCloseTo(
    polar(dot.cx, dot.cy, c, s.span).r,
    1,
  );
  expect(polar(mx, my, c, s.span).day).toBeCloseTo(2, 3);
  // Without extras, as on the map glyph, nothing from the remarks is drawn.
  expect(
    paths(ring(s, { size, extras: false })).filter((p) => p.dash && p.tip),
  ).toEqual([]);

  const own = record({
    interval: "21",
    dosing: ["シスプラチン · 75mg/m2 · 点滴静注 · day1"],
    remarks:
      "Day1、22にアプレピタント125mg、Day2-3、23-24にアプレピタント80mg内服。",
  });
  expect(ownTracks(own).map((x) => [x.key, x.add])).toEqual([
    ["アプレピタント", [1, 2, 3]],
  ]);
  const drawn = ring(own, { size, extras: true });
  // A dashed base circle for the remark drug's own track, inside the dose track.
  const bases = circles(drawn).filter((x) => x.dash === "2 3");
  expect(bases).toHaveLength(1);
  const doseTrack = circles(drawn).find((x) => x.fill === trackColors[0])!;
  expect(bases[0].r).toBeLessThan(
    polar(doseTrack.cx, doseTrack.cy, c, own.span).r,
  );
  const marks = paths(drawn).filter((p) => p.tip?.includes("アプレピタント"));
  expect(marks).toHaveLength(1);
  expect(marks[0].stroke).toBe(trackColors[1]);
  // A comparison can colour and fade it by its "+" key.
  const faded = ring(own, {
    size,
    extras: true,
    focus: new Map([["+アプレピタント", "same"]]),
    colors: new Map([["+アプレピタント", "#123456"]]),
  });
  expect(
    paths(faded).find((p) => p.tip?.includes("アプレピタント")),
  ).toMatchObject({
    stroke: "#123456",
    o: 0.25,
  });
});

test("a G-CSF is a centre dot on the glyph and a note under the label", () => {
  const s = record({
    interval: "14",
    emetic: "高度",
    dosing: ["エピルビシン · 90mg/m2 · 点滴静注 · day1"],
    remarks: "ジーラスタ併用",
  });
  const glyph = ring(s, { size: 96, small: true });
  const centre = circles(glyph).filter(
    (x) => x.cx === 48 && x.cy === 48 && x.stroke === gcsfColor,
  );
  expect(centre).toHaveLength(1);
  expect(centre[0].fill).toBe(gcsfColor);
  const large = ring(s, { size: 248, label: "14日", note: "+G-CSF" });
  const [label, note] = texts(large).slice(-2);
  expect(label).toMatchObject({ s: "14日", y: 124 - 6, bold: true });
  expect(note).toMatchObject({ s: "+G-CSF", y: 124 + 10, fill: gcsfColor });
  // Eligible but not given: a hollow dot.
  const eligible = record({
    interval: "21",
    dosing: ["ドセタキセル · 75mg/m2 · 点滴静注 · day1"],
    remarks:
      "術後補助化学療法として4コース、ジーラスタの一次予防的投与対象レジメン",
  });
  expect(eligible.extras.map((x) => x.gcsf)).toEqual(["eligible"]);
  expect(
    circles(ring(eligible, { size: 96, small: true })).find(
      (x) => x.stroke === gcsfColor,
    )?.fill,
  ).toBe("#ffffff");
  // No G-CSF, no dot and the label stays centred.
  expect(
    circles(ring(weekly, { size: 96, small: true })).some(
      (x) => x.stroke === gcsfColor,
    ),
  ).toBe(false);
  expect(
    texts(ring(weekly, { size: 248, label: "21日" })).at(-1),
  ).toMatchObject({ y: 124 });
});

test("the SVG string escapes text and carries opacity and dashes", () => {
  const svg = svgString(
    [
      { t: "text", x: 1, y: 2, s: '<b>&"', size: 10, fill: "#000" },
      {
        t: "circle",
        cx: 5,
        cy: 5,
        r: 3,
        fill: "none",
        stroke: "#111",
        w: 2,
        dash: "2 1",
        o: 0.25,
      },
      { t: "path", d: "M0 0L1 1", fill: "none", stroke: "#222", cap: "butt" },
    ],
    10,
  );
  expect(svg).toContain("&lt;b&gt;&amp;&quot;");
  expect(svg).toContain('stroke-dasharray="2 1"');
  expect(svg).toContain('opacity="0.25"');
  expect(svg).toContain('stroke-linecap="butt"');
  expect(svg).not.toContain("<b>");
});

test("a workbook regimen borrows the ring of its linked Kyushu record", () => {
  const kyushu = {
    id: "k",
    kind: "Hospital regimen",
    ja: "AC",
    en: "",
    raw: {
      [RAW.interval]: "21",
      [RAW.dosing]: "ドキソルビシン · 60mg/m2 · 点滴静注 · day1",
    },
  };
  const workbook = {
    id: "w",
    kind: "Regimen",
    ja: "AC",
    en: "AC",
    raw: { [RAW.interval]: "14" },
  };
  const net = {
    nodes: [kyushu, workbook],
    edges: [{ source: "w", target: "k", kind: "Same page and name" }],
  };
  expect(scheduleOf(kyushu)).toMatchObject({
    borrowed: false,
    from: { id: "k" },
  });
  expect(scheduleOf(workbook, net)).toMatchObject({
    borrowed: true,
    from: { id: "k" },
    workbookCycle: 14,
  });
  // Not linked, or the link points elsewhere: no ring.
  expect(scheduleOf(workbook, { nodes: net.nodes, edges: [] })).toBeNull();
  expect(scheduleOf(workbook)).toBeNull();
});
