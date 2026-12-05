import { readFile } from "node:fs/promises";
import { pool } from "./lib/db";
import { ingest } from "./lib/import";
const [action, a, b] = process.argv.slice(2);
try {
  if (action === "migrate")
    await pool.query(await readFile("migration.sql", "utf8"));
  else if (action === "import" && a && b) console.log(await ingest(a, b));
  else if (action === "activate" && a) {
    const r = await pool.query("select id from import_batches where id=$1", [
      a,
    ]);
    if (!r.rowCount) throw Error("Unknown batch");
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("update import_batches set active=false where active");
      await c.query("update import_batches set active=true where id=$1", [a]);
      await c.query("commit");
    } catch (e) {
      await c.query("rollback");
      throw e;
    } finally {
      c.release();
    }
  } else
    throw Error(
      "Expected migrate, import ICD.xlsx Validation.xlsx, or activate UUID",
    );
} finally {
  await pool.end();
}
