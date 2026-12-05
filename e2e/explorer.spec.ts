import { test, expect } from "@playwright/test";
const baselineRegimen = process.env.ONCOGRAPH_E2E_REGIMEN ?? "";
const comparisonRegimen = process.env.ONCOGRAPH_E2E_COMPARISON ?? "";

test("bilingual search, component evidence and comparison", async ({
  page,
}) => {
  test.skip(
    !baselineRegimen || !comparisonRegimen,
    "Requires workbook regimen codes",
  );
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/regimens?role=researcher");
  await expect(page.locator("canvas").first()).toBeVisible();
  await page.getByLabel("検索", { exact: true }).fill(baselineRegimen);
  await page.locator(".results").getByText(baselineRegimen).first().click();
  await page.getByText("比較用に固定").click();
  await page.getByLabel("検索", { exact: true }).fill(comparisonRegimen);
  await page.locator(".results").getByText(comparisonRegimen).first().click();
  await expect(
    page.getByText(`比較対象：${baselineRegimen}`, { exact: false }),
  ).toBeVisible();
  await page.getByRole("button", { name: "一覧表示", exact: true }).click();
  await page
    .locator(".scroll button")
    .filter({ hasText: "構成薬剤" })
    .first()
    .click();
  await expect(page.getByText(/投与経路/).first()).toBeVisible();
  await page.goto("/drugs?role=researcher");
  for (const q of ["Oxaliplatin", "オキサリプラチン"]) {
    await page.getByLabel("検索", { exact: true }).fill(q);
    await expect(
      page
        .locator(".results")
        .getByText(/Oxaliplatin/i)
        .first(),
    ).toBeVisible();
  }
  expect(errors).toEqual([]);
});
test("counts, provenance, bounds and admin protection", async ({
  request: r,
}) => {
  expect((await (await r.get("/api/overview")).json()).report).toMatchObject({
    regimens: 208,
    components: 467,
    listed: 42,
    candidates: 31,
    ingredients: 73,
  });
  const [drug] = await (await r.get("/api/drugs?q=levofolinate")).json();
  const g = await (await r.get("/api/graph/neighborhood?id=" + drug.id)).json();
  expect(g.nodes.some((n: { code: string }) => n.code === "392")).toBeTruthy();
  expect(g.edges.every((e: { sheet: string }) => e.sheet)).toBeTruthy();
  expect((await r.get("/api/search?limit=999")).status()).toBe(400);
  expect((await r.post("/api/imports")).status()).toBe(401);
  expect((await r.patch("/api/reviews/test")).status()).toBe(401);
});
