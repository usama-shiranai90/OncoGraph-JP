import { expect, test } from "vitest";
import {
  RAW,
  diffSchedules,
  drugKey,
  expandDays,
  parseLine,
  parseSchedule,
} from "../lib/schedule";

const block = (interval: string, emetic: string, ...lines: string[]) => ({
  [RAW.interval]: interval,
  [RAW.emetic]: emetic,
  [RAW.dosing]: lines.join("\n"),
});

test("day lists expand ranges and keep trailing text", () => {
  expect(expandDays("day1,8,15")).toEqual({ days: [1, 8, 15], rest: "" });
  expect(expandDays("day1-14,22-35")?.days).toHaveLength(28);
  expect(expandDays("day1～5")?.days).toEqual([1, 2, 3, 4, 5]);
  expect(expandDays("day1,2,3,4,9,10,11,12デキサメタゾン 経口 day8")).toEqual({
    days: [1, 2, 3, 4, 9, 10, 11, 12],
    rest: "デキサメタゾン 経口 day8",
  });
  expect(expandDays("備考")).toBeNull();
});

test("weekly gemcitabine draws three IV days in a 21-day cycle", () => {
  const s = parseSchedule(
    block("21", "軽度", "ゲムシタビン · 1000mg/m2 · 点滴静注 · day1,8,15"),
  )!;
  expect(s.cycle).toBe(21);
  expect(s.span).toBe(21);
  expect(s.emetic).toBe("low");
  expect(s.components[0]).toMatchObject({ route: "iv", days: [1, 8, 15] });
  expect(s.warnings).toEqual([]);
});

test("a wrapped 46-hour infusion line is rejoined and flagged", () => {
  const c = parseLine(
    "5-フルオロウラシル · 2400mg/m2 · 持続静注(46 · day1時間)",
  )!;
  expect(c).toMatchObject({
    route: "infusion",
    hours: 46,
    days: [1],
    note: "repaired",
    routeText: "持続静注(46時間)",
  });
  expect(c.rest).toBeUndefined();
});

test("a line without a route keeps an unknown route", () =>
  expect(parseLine("アベルマブ 10mg/kg day1")).toMatchObject({
    drug: "アベルマブ",
    dose: "10mg/kg",
    route: "unknown",
    note: "noRoute",
  }));

test("doses after the stated cycle widen the ring and warn", () => {
  const s = parseSchedule(
    block(
      "21",
      "軽度",
      "ペルツズマブ・トラスツズマブ · 10mL/body · 皮下注射 · day1",
      "テガフール・ギメラシル・オテラシル · 80mg/m2 · 経口 · day1-28",
      "見出しだけの行",
    ),
  )!;
  expect(s.span).toBe(28);
  expect(s.components.map((c) => c.route)).toEqual(["sc", "oral"]);
  expect(s.warnings).toEqual([
    { kind: "unparsed", line: "見出しだけの行" },
    {
      kind: "beyond",
      drug: "テガフール・ギメラシル・オテラシル",
      day: 28,
      cycle: 21,
    },
  ]);
});

test("hydrate and width variants match; formulations do not", () => {
  expect(drugKey("シクロホスファミド水和物")).toBe(
    drugKey("シクロホスファミド"),
  );
  expect(drugKey("ﾃｶﾞﾌｰﾙ")).toBe(drugKey("テガフール"));
  expect(drugKey("パクリタキセル(アルブミン懸濁型)")).not.toBe(
    drugKey("パクリタキセル"),
  );
});

test("EC to dose-dense EC changes the cycle and the epirubicin dose", () => {
  const ec = parseSchedule(
    block(
      "21",
      "高度",
      "エピルビシン · 75mg/m2 · 点滴静注 · day1",
      "シクロホスファミド · 600mg/m2 · 点滴静注 · day1",
    ),
  )!;
  const ddec = parseSchedule(
    block(
      "14",
      "高度",
      "エピルビシン · 90mg/m2 · 点滴静注 · day1",
      "シクロホスファミド · 600mg/m2 · 点滴静注 · day1",
      "ペグフィルグラスチム · 3.6mg/body · 皮下注射 · day2",
    ),
  )!;
  const d = diffSchedules(ec, ddec);
  expect(d.cycle).toEqual([21, 14]);
  expect(d.emetic).toEqual(["high", "high"]);
  expect(d.rows.map((r) => [r.drug, r.status, r.changes])).toEqual([
    ["エピルビシン", "changed", ["dose"]],
    ["シクロホスファミド", "same", []],
    ["ペグフィルグラスチム", "added", []],
  ]);
});

test("remarks are kept and compared, though never drawn", () => {
  const withRemarks = (remarks: string) =>
    parseSchedule({
      ...block("14", "高度", "エピルビシン · 90mg/m2 · 点滴静注 · day1"),
      [RAW.remarks]: remarks,
    })!;
  const a = withRemarks("術前・術後補助化学療法として4クール");
  const b = withRemarks(" ・ジーラスタ皮下注3.6mg、4クール ");
  expect(b.remarks).toBe("・ジーラスタ皮下注3.6mg、4クール");
  expect(b.components).toHaveLength(1);
  expect(diffSchedules(a, b).remarks).toEqual([a.remarks, b.remarks]);
  expect(
    parseSchedule(block("21", "軽度", "x · 1mg · 経口 · day1"))!.remarks,
  ).toBeNull();
});

test("records without dosing text have no schedule", () => {
  expect(parseSchedule(undefined)).toBeNull();
  expect(parseSchedule({ [RAW.interval]: "21" })).toBeNull();
});
