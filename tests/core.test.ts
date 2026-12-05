import { expect, test } from "vitest";
import { uid, split } from "../lib/import";
import { norm } from "../lib/db";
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
test("stable IDs", () =>
  expect(uid("Regimen", "example")).toEqual(uid("Regimen", "example")));
