import { branches } from "../../../lib/branches";
import { trace } from "../../../lib/path";
import { z } from "zod";
import { active, norm, pool } from "../../../lib/db";
import { ingest } from "../../../lib/import";
const json = Response.json;
const fail = (error: string, status = 400) => json({ error }, { status });
const query = async (s: string, ...v: unknown[]) =>
  (await pool.query(s, v)).rows;
const params = z.object({
  q: z.string().max(150).default(""),
  kind: z.string().max(50).default(""),
  status: z.string().max(40).default(""),
  limit: z.coerce.number().int().min(1).max(100).default(40),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
  id: z.uuid().optional(),
  to: z.uuid().optional(),
  strict: z.enum(["0", "1"]).default("0"),
  depth: z.coerce.number().int().min(1).max(4).default(1),
});
const evidence =
  " left join evidence_references e on e.batch=t.batch and e.id=t.ref left join source_versions s on s.batch=e.batch and s.id=e.source ";
const fields = "t.*,e.sheet,e.line,e.raw,s.filename,s.sha256,s.url";
const kinds: Record<string, string> = {
  drugs: "All substances",
  regimens: "All regimens",
  cancers: "Cancer",
};
// The Kyushu records that workbook regimens in a graph borrow their
// schedule from, when a record is outside the graph, with the cancer it is
// published under. Sent beside the graph, never in it, so these records are
// not drawn, counted against the size limits or exported with it.
async function linked(b: string, nodes: { id: string; kind: string }[]) {
  const regimens = nodes.filter((n) => n.kind === "Regimen").map((n) => n.id),
    have = new Set(nodes.map((n) => n.id));
  if (!regimens.length) return { nodes: [], edges: [] };
  const same = (
    await query(
      "select " +
        fields +
        " from relationships t " +
        evidence +
        " where t.batch=$1 and t.kind='Same page and name' and t.source=any($2)",
      b,
      regimens,
    )
  ).filter((e) => !have.has(e.target));
  const ids = [...new Set(same.map((e) => e.target as string))];
  if (!ids.length) return { nodes: [], edges: [] };
  const [records, published] = await Promise.all([
    query(
      "select " +
        fields +
        " from entities t " +
        evidence +
        " where t.batch=$1 and t.id=any($2)",
      b,
      ids,
    ),
    query(
      "select " +
        fields +
        " from relationships t " +
        evidence +
        " where t.batch=$1 and t.kind='Published under' and t.target=any($2)",
      b,
      ids,
    ),
  ]);
  return { nodes: records, edges: [...same, ...published] };
}
export async function GET(req: Request) {
  try {
    const u = new URL(req.url),
      [, , route, sub] = u.pathname.split("/"),
      p = params.parse(Object.fromEntries(u.searchParams)),
      b = await active();
    if (route === "sources")
      return json(
        await query(
          "select s.*,b.imported,b.active,b.report from source_versions s join import_batches b on b.id=s.batch order by b.imported desc limit $1 offset $2",
          p.limit,
          p.offset,
        ),
      );
    if (!b)
      return fail(
        "Publish an official snapshot or import reference workbooks first.",
        503,
      );
    if (route === "overview")
      return json({
        batch: b,
        counts: await query(
          "select kind,count(*)::int as count from entities where batch=$1 group by kind order by kind",
          b,
        ),
        report: (
          await query("select report from import_batches where id=$1", b)
        )[0].report,
      });
    if (route === "validation")
      return json(
        await query(
          "select " +
            fields +
            ", (select json_agg(r order by created desc) from review_records r where r.batch=t.batch and r.issue=t.id) history from validation_issues t " +
            evidence +
            " where t.batch=$1 and t.message ilike $2 order by t.id limit $3 offset $4",
          b,
          "%" + p.q + "%",
          p.limit,
          p.offset,
        ),
      );
    if (route === "graph" || route === "export") {
      if (!p.id) return fail("id required");
      if (sub === "branches") return json(await branches(b, p.id));
      if (sub === "chain") {
        const links = z
          .array(z.uuid())
          .min(1)
          .max(9)
          .parse((u.searchParams.get("links") || "").split(","));
        const edges = await query(
          "select " +
            fields +
            " from relationships t " +
            evidence +
            " where t.batch=$1 and t.id=any($2) order by array_position($2::uuid[],t.id)",
          b,
          links,
        );
        if (edges.length !== links.length) return fail("Missing evidence");
        const path = [p.id];
        for (const e of edges) {
          const last = path[path.length - 1];
          if (last !== e.source && last !== e.target)
            return fail("Disconnected chain");
          path.push(last === e.source ? e.target : e.source);
        }
        const nodes = await query(
          "select " +
            fields +
            " from entities t " +
            evidence +
            " where t.batch=$1 and t.id=any($2)",
          b,
          path,
        );
        return json({
          nodes,
          edges,
          path,
          truncated: false,
          curated: true,
          linked: await linked(b, nodes),
        });
      }
      if (sub === "path") {
        if (!p.to) return fail("Choose an endpoint");
        const result = await trace(b, p.id, p.to, p.strict === "1");
        if (!result)
          return fail(
            "No connecting path within nine links under this evidence filter.",
            404,
          );
        const nodes = await query(
          "select " +
            fields +
            " from entities t " +
            evidence +
            " where t.batch=$1 and t.id=any($2)",
          b,
          result.path,
        );
        if (!nodes.length) return fail("Unknown entity", 404);
        const edges = await query(
          "select " +
            fields +
            " from relationships t " +
            evidence +
            " where t.batch=$1 and t.id=any($2) order by array_position($2::uuid[],t.id)",
          b,
          result.edges,
        );
        return json({
          nodes,
          edges,
          path: result.path,
          truncated: false,
          linked: await linked(b, nodes),
        });
      }
      const ids = new Set([p.id]),
        parent = new Map<string, string>();
      let frontier = [p.id],
        truncated = false;
      for (let i = 0; i < p.depth && frontier.length; i++) {
        const rows = await query(
          "select source,target from relationships where batch=$1 and (source=any($2) or target=any($2)) order by id limit 1001",
          b,
          frontier,
        );
        if (rows.length > 1000) truncated = true;
        frontier = [];
        for (const r of rows)
          for (const k of ["source", "target"])
            if (!ids.has(r[k])) {
              // The largest direct neighbourhood (breast cancer) has about 200
              // links; 300 keeps every first-level view complete.
              if (ids.size >= 300) {
                truncated = true;
                continue;
              }
              ids.add(r[k]);
              parent.set(r[k], r[k === "source" ? "target" : "source"]);
              frontier.push(r[k]);
            }
      }
      const keys = [...ids];
      const nodes = await query(
        "select " +
          fields +
          " from entities t " +
          evidence +
          " where t.batch=$1 and t.id=any($2)",
        b,
        keys,
      );
      if (!nodes.length) return fail("Unknown entity", 404);
      const edges = await query(
        "select " +
          fields +
          " from relationships t " +
          evidence +
          " where t.batch=$1 and t.source=any($2) and t.target=any($2)",
        b,
        keys,
      );
      return json({
        nodes,
        edges,
        truncated,
        linked: await linked(b, nodes),
      });
    }
    // English names the sources give for substances: the workbook's own
    // translation of each ingredient, then RxNorm names reached through a
    // translation match. Kyushu PDFs print Japanese names only.
    if (route === "names")
      return json(
        await query(
          "select ja,en,'Workbook' as source from entities where batch=$1 and kind='Ingredient' and en<>'' union all select s.ja,r.ja as en,'RxNorm' as source from relationships x join entities s on s.batch=x.batch and s.id=x.source join entities r on r.batch=x.batch and r.id=x.target where x.batch=$1 and x.kind='Translation match' and r.kind='RxCUI'",
          b,
        ),
      );
    if (sub && (route === "entities" || Object.hasOwn(kinds, route))) {
      const r = (
        await query(
          "select " +
            fields +
            " from entities t " +
            evidence +
            " where t.batch=$1 and t.id=$2",
          b,
          z.uuid().parse(sub),
        )
      )[0];
      return r &&
        (!kinds[route] ||
          kinds[route] === r.kind ||
          (route === "drugs" &&
            ["Ingredient", "Listed substance"].includes(r.kind)) ||
          (route === "regimens" &&
            ["Regimen", "Hospital regimen"].includes(r.kind)))
        ? json(r)
        : fail("Unknown entity", 404);
    }
    if (!["search", "drugs", "regimens", "cancers", "codes"].includes(route))
      return fail("Unknown endpoint", 404);
    return json(
      await query(
        `select id,kind,ja,en,code,status from entities where batch=$1 and ($2='' or kind=$2 or ($2='All substances' and kind in ('Ingredient','Listed substance')) or ($2='All regimens' and kind in ('Regimen','Hospital regimen'))) and ($3='' or status=$3) and (not $4 or kind in ('ICD-10','Category','ATC','RxCUI','NHI','YJ','HOT7','HOT9','HOT13','Claims')) and ($5='' or strpos(search,$5)>0 or to_tsvector('simple',search) @@ plainto_tsquery('simple',$5) or search % $5) order by (lower(code)=$5 and $5<>'') desc,(kind='Regimen' and $5='') desc,(strpos(search,$5)>0) desc,similarity(search,$5) desc,code,ja,id limit $6 offset $7`,
        b,
        kinds[route] || p.kind,
        p.status,
        route === "codes",
        norm(p.q),
        p.limit,
        p.offset,
      ),
    );
  } catch (e) {
    return e instanceof z.ZodError
      ? fail("Invalid query")
      : fail("Database unavailable. Check migrations and connection.", 503);
  }
}
function authorized(req: Request) {
  return (
    !!process.env.ADMIN_TOKEN &&
    req.headers.get("authorization") === "Bearer " + process.env.ADMIN_TOKEN
  );
}
export async function PATCH(req: Request) {
  if (!authorized(req)) return fail("Unauthorized", 401);
  try {
    const u = new URL(req.url);
    if (!u.pathname.startsWith("/api/reviews/"))
      return fail("Unknown endpoint", 404);
    const id = z.uuid().parse(u.pathname.split("/").pop()),
      v = z
        .object({
          reviewer: z.string().trim().min(1).max(100),
          decision: z.enum(["Pending", "Accepted", "Rejected"]),
          note: z.string().trim().min(1).max(2000),
          url: z
            .union([z.url({ protocol: /^https$/ }), z.literal("")])
            .default(""),
        })
        .parse(await req.json());
    return json(
      (
        await query(
          "insert into review_records(batch,issue,reviewer,decision,note,url) values($1,$2,$3,$4,$5,$6) returning *",
          await active(),
          id,
          v.reviewer,
          v.decision,
          v.note,
          v.url,
        )
      )[0],
    );
  } catch {
    return fail("Invalid review or inactive issue");
  }
}
export async function POST(req: Request) {
  if (!authorized(req)) return fail("Unauthorized", 401);
  if (new URL(req.url).pathname !== "/api/imports")
    return fail("Unknown endpoint", 404);
  try {
    return json(
      await ingest("data/inbox/icd.xlsx", "data/inbox/regimens.xlsx"),
    );
  } catch {
    return fail("Check the two authorized inbox files and their headers");
  }
}
