import { expect, test } from "vitest";
import { uid, split } from "../lib/import";
import { norm } from "../lib/db";
import { parseRegimenText } from "../lib/regimen-text";
test("Japanese width and whitespace", () =>
  expect(norm(" ＦＯＬＦＯＸ　 ６ ")).toBe("folfox 6"));
test("formulations and namespace remain distinct", () => {
  expect(uid("Ingredient", "irinotecan")).not.toBe(
    uid("Ingredient", "liposomal irinotecan"),
  );
  expect(uid("Category", "042")).not.toBe(uid("ICD", "042"));
});
test("bilingual labels retain later separators", () =>
  expect(split("薬 / Drug / salt")).toEqual(["薬", "Drug / salt"]));
test("regimen text splits header, dosing and remarks", () => {
  const r = parseRegimenText(
    [
      "FOLFIRI(150) 投与間隔 14 催吐リスク 中等度",
      "イリノテカン 150mg/m2 点滴静注 day1",
      "カルボプラチン 2AUC 点滴静注 day1",
      "5-フルオロウラシル 2400mg/m2 持続静注(46 day1",
      "時間)",
      "備考 放射線治療併用。",
      "・プレドニゾロン100mg:day1-4",
      "免責事項：本レジメン一覧は、医療従事者を対象にしたものであり",
      "2/2",
    ].join("\n"),
  );
  expect(r.interval).toBe("14");
  expect(r.emetic).toBe("中等度");
  expect(r.dosing).toEqual([
    "イリノテカン · 150mg/m2 · 点滴静注 · day1",
    "カルボプラチン · 2AUC · 点滴静注 · day1",
    "5-フルオロウラシル · 2400mg/m2 · 持続静注(46 · day1時間)",
  ]);
  expect(r.remarks).toBe("放射線治療併用。\n・プレドニゾロン100mg:day1-4");
});
test("empty remarks and page furniture are dropped", () => {
  const r = parseRegimenText(
    "w-GEM 投与間隔 21 催吐リスク 軽度\nゲムシタビン 1000mg/m2 点滴静注 day1,8,15\n備考\n6/10\n九州大学病院 がんセンター",
  );
  expect(r.remarks).toBe("");
  expect(r.dosing).toHaveLength(1);
});
test("stable IDs", () =>
  expect(uid("Regimen", "example")).toEqual(uid("Regimen", "example")));
