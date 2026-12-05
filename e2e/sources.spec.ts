import { test, expect } from "@playwright/test";
const baselineRegimen = process.env.ONCOGRAPH_E2E_REGIMEN;

test.skip(!baselineRegimen, "Requires a workbook regimen code");

test("trace a selected package with evidence for every hop", async ({
  page,
  request,
}) => {
  const [reg] = await (
    await request.get("/api/regimens", { params: { q: baselineRegimen! } })
  ).json();
  const routes = await (
    await request.get("/api/graph/branches?id=" + reg.id)
  ).json();
  expect(new Set(routes.map((x: { kind: string }) => x.kind))).toEqual(
    new Set(["ATC", "YJ", "HOT7", "HOT9", "HOT13", "NHI", "Claims", "Product"]),
  );
  const listings = routes.filter((r: { kind: string }) => r.kind === "NHI");
  expect(listings.length).toBeGreaterThan(0);
  for (const listing of listings) {
    const g = await (
      await request.get(
        "/api/graph/chain?id=" + reg.id + "&links=" + listing.steps.join(),
      )
    ).json();
    expect(g.edges[0].raw["投与経路 / Route"]).toBe("静注 / IV");
    expect(g.edges[1].raw.dosageGroup).toBe("注射薬");
  }
  await page.goto("/graph/" + reg.id + "?role=pharmacist");
  await page.getByRole("tab", { name: "製品・コード" }).click();
  await page
    .locator(".cross")
    .getByRole("button", { name: "HOT13", exact: true })
    .click();
  await page.locator(".choices button").first().click();
  await expect(page.getByText("根拠をたどる")).toBeVisible();
  await expect(page.locator(".steps button")).toHaveCount(4);
  await expect(
    page.locator(".steps").getByText("成分名一致", { exact: false }).first(),
  ).toBeVisible();
  await page.getByText("経路表示を終了").click();
  await expect(page.locator(".cross")).toBeVisible();
});
test("a workbook listing matches its source page and strict paths exclude suggestions", async ({
  request,
}) => {
  const [reg] = await (
    await request.get("/api/regimens", { params: { q: baselineRegimen! } })
  ).json();
  const graph = await (
    await request.get("/api/graph/neighborhood?id=" + reg.id)
  ).json();
  const pdf = graph.nodes.find(
    (n: { kind: string }) => n.kind === "Hospital regimen",
  );
  expect(pdf.url).toContain(".pdf");
  expect(pdf.line).toBe(1);
  const atc = (
    await (await request.get("/api/graph/branches?id=" + reg.id)).json()
  ).find((r: { kind: string }) => r.kind === "ATC");
  const chain = await (
    await request.get(
      "/api/graph/chain?id=" + reg.id + "&links=" + atc.steps.join(),
    )
  ).json();
  expect(
    chain.edges.every((e: { sha256: string }) => e.sha256.length === 64),
  ).toBe(true);
  expect(
    (
      await request.get(
        "/api/graph/path?strict=1&id=" + reg.id + "&to=" + chain.path.at(-1),
      )
    ).status(),
  ).toBe(404);
});
