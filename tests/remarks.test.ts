import { expect, test } from "vitest";
import { dayList, readRemarks, unwrap } from "../lib/remarks";
import { RAW, extrasOf, parseLine, parseSchedule } from "../lib/schedule";

// Every phrase below is printed in a Kyushu University Hospital regimen PDF.
const one = (text: string, key: string) => {
  const m = readRemarks(text).find((x) => x.key === key);
  if (!m) throw new Error("not read: " + key);
  return m;
};

test("a word wrapped across a full PDF line is joined, short lines are not", () => {
  const wrapped =
    "S-1：1回40mg/m2を1日2回朝夕食後内服。Day1夕からDay15朝まで内服。Day1夕からDay15朝まで内服。Day1にアプレピタント125mg、day2-3にアプ\nレピタント80mg内服。";
  expect(unwrap(wrapped)).not.toContain("\n");
  expect(one(wrapped, "アプレピタント").days).toEqual([1, 2, 3]);
  const short =
    "最大4コースまで。以降はDurvalumab単剤維持療法\nプレドニゾロン 100mgはDay1は静注、Day2-5は内服。";
  expect(unwrap(short)).toContain("\n");
  // The maintenance phase on the line before does not make it conditional.
  const p = one(short, "プレドニゾロン");
  expect(p.days).toEqual([1, 2, 3, 4, 5]);
  expect(p.condition).toBeUndefined();
});

test("day lists: runs, repeats and lists inside brackets", () => {
  expect(
    one(
      "Day1、22にアプレピタント125mg、Day2-3、23-24にアプレピタント80mg内服。",
      "アプレピタント",
    ).days,
  ).toEqual([1, 2, 3, 22, 23, 24]);
  const dex = one(
    "・経口制吐剤：DEX8mg po（d2-4、9-11、16-18）",
    "デキサメタゾン",
  );
  expect(dex.days).toEqual([2, 3, 4, 9, 10, 11, 16, 17, 18]);
  expect(dex.role).toBe("antiemetic");
  expect(
    one(
      "・プレドニゾロン100mg(i.v. or p.o.):day1-4, 8-11, 15-18, 22-25",
      "プレドニゾロン",
    ).days,
  ).toHaveLength(16);
  const list = readRemarks(
    "・アプレピタント内服（day1:125mg、day2-3:80mg）\n・デカドロン錠内服（8mg, day2-3）\n・6サイクルまで施行、以降はNivo単剤による維持療法",
  );
  expect(list.map((m) => [m.key, m.days])).toEqual([
    ["アプレピタント", [1, 2, 3]],
    ["デキサメタゾン", [2, 3]],
  ]);
  expect(dayList("1-3、8")).toEqual([1, 2, 3, 8]);
  expect(dayList("1-400")).toEqual([]);
});

test("two drugs in one clause list each get their own days", () => {
  const text = "・内服制吐剤：オランザピン5mg(day1-5)、デカドロン8mg(day2-4)";
  expect(one(text, "オランザピン").days).toEqual([1, 2, 3, 4, 5]);
  expect(one(text, "デキサメタゾン").days).toEqual([2, 3, 4]);
  expect(one(text, "デキサメタゾン").role).toBe("antiemetic");
});

test("an evening-to-morning run reads as one run of days", () => {
  const m = one(
    "・Cape：1回1000mg/m2を1日2回朝夕食後内服。Day1夕からDay15朝まで内服。",
    "カペシタビン",
  );
  // The days are in the sentence after the drug, so none are taken.
  expect(m.days).toEqual([]);
  expect(
    one("カペシタビンをDay1夕からDay15朝まで内服。", "カペシタビン").days,
  ).toHaveLength(15);
});

test("timing against something else never becomes a day", () => {
  const before = one(
    "・day1の前日、前々日にデキサメタゾン16mg 2x朝夕の内服を行う。",
    "デキサメタゾン",
  );
  expect(before.days).toEqual([]);
  expect(before.timed).toBe(true);
  const around = one(
    "・ペメトレキセドの投与前日・翌日（もしくは翌日・翌々日）にデカドロン4mg1日2回内服。",
    "デキサメタゾン",
  );
  expect(around.days).toEqual([]);
  expect(around.timed).toBe(true);
  const folate = one("葉酸をPEMの初回投与1週間前より連日投与。", "葉酸");
  expect(folate).toMatchObject({ days: [], daily: false, timed: true });
});

test("optional and conditional drugs stay undated", () => {
  const optional = readRemarks(
    "Epcoritamab投与の30分～2時間前に必要に応じて以下の前投薬を投与すること。\n・(任意で)ジフェンヒドラミン50mg(p.o.)+アセトアミノフェン800mg(p.o.):day1,15",
  );
  for (const m of optional) {
    expect(m.days).toEqual([]);
    expect(m.condition).toBe("optional");
  }
  const crs = one(
    "・(以前の投与でGrade2以上のCRS出現があった場合)プレドニゾロン100mg(i.v. or p.o.):day1-4, 15-18",
    "プレドニゾロン",
  );
  expect(crs).toMatchObject({ days: [], condition: "conditional" });
  expect(one("ベネトクラクスと併用可能。", "ベネトクラクス").condition).toBe(
    "conditional",
  );
  const osi = one(
    "▼オシメルチニブ併用時：CBDCA AUC5、PEM 500mg/m2、オシメルチニブ 80mg/body（連日）",
    "オシメルチニブ",
  );
  expect(osi).toMatchObject({
    days: [],
    daily: false,
    condition: "conditional",
  });
  expect(
    one(
      "・4～6コースまで。その後はDurvalumab 1500mg 4週毎又はDurvalumab 1500mg 4週毎+オラパリブ内服による維持療法へ移行。",
      "オラパリブ",
    ).condition,
  ).toBe("conditional");
});

test("G-CSF wording: given with, by on-body injector, eligible", () => {
  const key = "ペグフィルグラスチム";
  expect(
    one("ジーラスタ併用、術前・術後補助化学療法として4コース", key),
  ).toMatchObject({ printed: "ジーラスタ", gcsf: "with", days: [] });
  expect(
    one(
      "・ジーラスタ皮下注3.6mgボディーポッド装着、術前・術後補助化学療法として4コース",
      key,
    ).gcsf,
  ).toBe("device");
  expect(
    one(
      "術後補助化学療法として4コース、ジーラスタの一次予防的投与対象レジメン",
      key,
    ).gcsf,
  ).toBe("eligible");
  // Not printed in any PDF: wording that must never read as given.
  for (const t of [
    "ジーラスタ併用不要",
    "ジーラスタは併用しない",
    "必要に応じてジーラスタ併用",
    "FN発症リスクが高い場合はジーラスタ併用",
  ])
    expect(one(t, key).gcsf, t).toBeUndefined();
  expect(one("FN発症リスクが高い場合はジーラスタ併用", key).condition).toBe(
    "conditional",
  );
  // A negation in another part of the sentence is about something else.
  expect(one("ジーラスタ併用、減量なし", key).gcsf).toBe("with");
});

test("every day, and from a day onward", () => {
  expect(one("レンバチニブ：20mg/日 内服(連日)", "レンバチニブ")).toMatchObject(
    {
      kind: "regimen",
      daily: true,
    },
  );
  expect(
    one(
      "初回コースのベネトクラクス内服用量：day1 100mg、day2 200mg、day3以降 400mg",
      "ベネトクラクス",
    ),
  ).toMatchObject({ days: [1, 2], onward: 3 });
});

test("names inside longer names and English words are not read twice", () => {
  const m = readRemarks("メチルプレドニゾロン125mg day1");
  expect(m.map((x) => x.key)).toEqual(["メチルプレドニゾロン"]);
  expect(readRemarks("DEXA scan")).toEqual([]);
  expect(readRemarks("TS-10 は対象外")).toEqual([]);
});

test("extras: added days on a dosed track, own track otherwise, span kept", () => {
  const pred = parseLine("プレドニゾロン · 100mg · 静注 · day1")!;
  const [onTrack] = extrasOf(
    readRemarks("プレドニゾロン 100mgはDay1は静注、Day2-5は内服。"),
    [pred],
    21,
  );
  expect(onTrack).toMatchObject({ track: 0, add: [2, 3, 4, 5], past: [] });
  const [own] = extrasOf(
    readRemarks(
      "Day1、22にアプレピタント125mg、Day2-3、23-24にアプレピタント80mg内服。",
    ),
    [pred],
    21,
  );
  expect(own).toMatchObject({
    track: null,
    add: [1, 2, 3],
    past: [22, 23, 24],
  });
  const [daily] = extrasOf(readRemarks("PSL：10mg 経口投与(連日)"), [], 7);
  expect(daily.add).toEqual([1, 2, 3, 4, 5, 6, 7]);
  const [onward] = extrasOf(
    readRemarks(
      "初回コースのベネトクラクス内服用量：day1 100mg、day2 200mg、day3以降 400mg",
    ),
    [],
    5,
  );
  expect(onward.add).toEqual([1, 2, 3, 4, 5]);
});

test("a schedule keeps remark drugs out of its components and span", () => {
  const s = parseSchedule({
    [RAW.interval]: "21",
    [RAW.dosing]: "ドセタキセル · 75mg/m2 · 点滴 · day1",
    [RAW.remarks]: "ジーラスタ併用、術前・術後補助化学療法として4コース",
  })!;
  expect(s.components.map((c) => c.key)).toEqual(["ドセタキセル"]);
  expect(s.span).toBe(21);
  expect(s.extras).toHaveLength(1);
  expect(s.extras[0]).toMatchObject({ gcsf: "with", track: null, add: [] });
  expect(s.warnings).toEqual([]);
  // A regimen drug named only in the remarks is flagged, never drawn as dosed.
  const flagged = parseSchedule({
    [RAW.interval]: "28",
    [RAW.dosing]: "ペムブロリズマブ · 200mg · 点滴 · day1",
    [RAW.remarks]: "レンバチニブ：20mg/日 内服(連日)",
  })!;
  expect(flagged.warnings).toEqual([
    { kind: "remarkOnly", drug: "レンバチニブ" },
  ]);
  expect(flagged.components).toHaveLength(1);
});
