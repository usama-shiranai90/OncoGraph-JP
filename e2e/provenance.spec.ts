import { expect, test } from "@playwright/test";

test("candidate records never acquire published component links", async ({
  request,
}) => {
  const candidates = await (
    await request.get("/api/drugs?status=Candidate")
  ).json();
  expect(candidates).toHaveLength(31);
  for (const candidate of candidates) {
    const graph = await (
      await request.get("/api/graph/neighborhood?id=" + candidate.id)
    ).json();
    expect(
      graph.edges.some((e: { kind: string }) => e.kind === "Contains"),
    ).toBe(false);
  }
});

test("ICD row evidence and bounded path agree", async ({ request }) => {
  const [code] = await (await request.get("/api/codes?q=C50.0")).json();
  expect(code.code).toBe("C50.0");
  const graph = await (
    await request.get("/api/graph/neighborhood?id=" + code.id)
  ).json();
  const edge = graph.edges.find(
    (e: { kind: string }) => e.kind === "Classifies",
  );
  expect(edge.sha256).toMatch(/^[a-f0-9]{64}$/);
  const path = await (
    await request.get("/api/graph/path?id=" + code.id + "&to=" + edge.target)
  ).json();
  expect(path.path).toEqual([code.id, edge.target]);
});

test("review evidence is readable and the graph survives table toggles", async ({
  page,
}) => {
  await page.goto("/validation");
  await page.locator("summary").first().click();
  await expect(page.getByPlaceholder("管理者トークン").first()).toBeVisible();
  await page.goto("/graph?role=researcher");
  await expect(page.locator("canvas").first()).toBeVisible();
  await page.getByRole("button", { name: "一覧表示", exact: true }).click();
  await expect(page.locator(".scroll button").first()).toBeVisible();
  await page.getByRole("button", { name: "グラフ表示", exact: true }).click();
  await expect(page.locator("canvas").first()).toBeVisible();
});
