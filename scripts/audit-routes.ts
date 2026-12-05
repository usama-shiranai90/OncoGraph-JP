import { branches } from "../lib/branches";
import { active, pool } from "../lib/db";
const b = await active();
const rows = (await pool.query("select id from regimens where batch=$1", [b]))
  .rows;
const evidence = new Map(
  (
    await pool.query(
      "select r.id,r.kind,e.raw from relationships r join evidence_references e on e.batch=r.batch and e.id=r.ref where r.batch=$1",
      [b],
    )
  ).rows.map((x) => [x.id, x]),
);
let count = 0,
  covered = 0;
for (const r of rows) {
  const links = await branches(b!, r.id);
  if (links.some((x) => x.kind === "HOT13")) covered++;
  for (const x of links) {
    if (x.kind === "ATC") continue;
    const [component, listing] = x.steps.map((id: string) => evidence.get(id));
    const route = component.raw["投与経路 / Route"];
    if (
      listing.raw.dosageGroup !== (route.includes("Oral") ? "内用薬" : "注射薬")
    )
      throw Error("Route mismatch");
    count++;
  }
}
console.log({ batch: b, regimens: rows.length, covered, checked: count });
await pool.end();
