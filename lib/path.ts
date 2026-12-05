import { pool } from "./db";
// Undirected breadth-first traversal. Keep the actual edge IDs so the result
// cannot silently include a second, weaker assertion between the same nodes.
export async function trace(
  batch: string,
  start: string,
  end: string,
  strict: boolean,
) {
  const parents = new Map<string, { prev: string; edge: string }>();
  const seen = new Set([start]);
  let frontier = [start];
  for (let depth = 0; depth < 9 && frontier.length && !seen.has(end); depth++) {
    const { rows } = await pool.query(
      "select id,source,target from relationships where batch=$1 and (source=any($2) or target=any($2)) and (not $3 or status='Source-supported') order by (status='Source-supported') desc,id limit 30001",
      [batch, frontier, strict],
    );
    if (rows.length > 30000) throw new RangeError("Path search limit");
    frontier = [];
    for (const r of rows) {
      const next = seen.has(r.source) ? r.target : r.source;
      if (seen.has(next)) continue;
      parents.set(next, {
        prev: next === r.source ? r.target : r.source,
        edge: r.id,
      });
      seen.add(next);
      frontier.push(next);
    }
  }
  if (!seen.has(end)) return null;
  const path = [end],
    edges: string[] = [];
  while (path[0] !== start) {
    const step = parents.get(path[0])!;
    path.unshift(step.prev);
    edges.unshift(step.edge);
  }
  return { path, edges };
}
