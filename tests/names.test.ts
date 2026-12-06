import { expect, test } from "vitest";
import { compareDrugs } from "../lib/compare";
import { english, nameIndex, nameKey } from "../lib/names";

test("one key per substance, the way the importer matches names", () => {
  expect(nameKey("5-フルオロウラシル")).toBe(
    nameKey("フルオロウラシル（5-FU）"),
  );
  expect(nameKey("ｼｸﾛﾎｽﾌｧﾐﾄﾞ水和物")).toBe(nameKey("シクロホスファミド"));
  expect(nameKey("トリフルリジン・チピラシル塩酸塩")).toBe(
    nameKey("トリフルリジン・チピラシル"),
  );
  expect(nameKey("ﾃｶﾞﾌｰﾙ・ｷﾞﾒﾗｼﾙ・ｵﾃﾗｼﾙ")).toBe(
    nameKey("テガフール・ギメラシル・オテラシルカリウム"),
  );
  expect(nameKey("トラスツズマブ デルクステカン")).toBe(
    nameKey("トラスツズマブデルクステカン(遺伝子組換え)"),
  );
  // A formulation is a different product.
  expect(nameKey("パクリタキセル(アルブミン懸濁型)")).not.toBe(
    nameKey("パクリタキセル"),
  );
});

test("English names: workbook first, then RxNorm, then the app's own list", () => {
  const index = nameIndex([
    { ja: "ドセタキセル水和物", en: "docetaxel", source: "RxNorm" },
    { ja: "ドセタキセル", en: "Docetaxel", source: "Workbook" },
    {
      ja: "ペグフィルグラスチム(遺伝子組換え)",
      en: "pegfilgrastim",
      source: "RxNorm",
    },
  ]);
  expect(english("ドセタキセル", index)).toEqual({
    en: "Docetaxel",
    source: "Workbook",
  });
  expect(english("ペグフィルグラスチム", index)).toEqual({
    en: "Pegfilgrastim",
    source: "RxNorm",
  });
  expect(english("アプレピタント", index)).toEqual({
    en: "Aprepitant",
    source: "app",
  });
  expect(english("ｱﾌﾟﾚﾋﾟﾀﾝﾄ", null)?.en).toBe("Aprepitant");
  expect(english("未知の薬", index)).toBeNull();
});

test("drug comparison works across a workbook regimen and a Kyushu record", () => {
  // Workbook ingredients against the drugs a Kyushu record's dosing names.
  const rows = compareDrugs(
    [
      { ja: "フルオロウラシル（5-FU）", en: "Fluorouracil (5-FU)", id: "i1" },
      { ja: "オキサリプラチン", en: "Oxaliplatin", id: "i2" },
      { ja: "レボホリナートカルシウム", en: "Levofolinate", id: "i3" },
    ],
    [
      { ja: "5-フルオロウラシル" },
      { ja: "5-フルオロウラシル" },
      { ja: "オキサリプラチン" },
      { ja: "レボホリナート" },
      { ja: "ニボルマブ" },
    ],
  );
  expect(rows.map((r) => [r.key, r.state])).toEqual([
    ["フルオロウラシル", "shared"],
    ["オキサリプラチン", "shared"],
    ["レボホリナート", "shared"],
    ["ニボルマブ", "currentOnly"],
  ]);
  expect(rows[0].a?.id).toBe("i1");
  expect(compareDrugs([{ ja: "シスプラチン" }], [])).toEqual([
    { key: "シスプラチン", a: { ja: "シスプラチン" }, state: "pinnedOnly" },
  ]);
});
