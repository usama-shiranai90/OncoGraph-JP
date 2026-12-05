import Excel from "exceljs";
import { createHash } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { pool, norm } from "./db";
const hash = (x: string | Buffer) =>
  createHash("sha256").update(x).digest("hex");
export const uid = (...x: string[]) =>
  hash(JSON.stringify(x))
    .slice(0, 32)
    .replace(/(.{8})(.{4}).(.{3}).(.{3})(.{12})/, "$1-$2-5$3-a$4-$5");
export const split = (s: string) => {
  const i = s.indexOf(" / ");
  return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i + 3)];
};
type Row = string[] & { ref: string };
export async function ingest(icd: string, rx: string) {
  const paths = [icd, rx],
    buffers = await Promise.all(paths.map((p) => readFile(p))),
    sums = buffers.map(hash),
    fingerprint = hash("v1" + sums.join()),
    batch = uid(fingerprint);
  await mkdir("data/raw", { recursive: true });
  const books = await Promise.all(
    buffers.map(async (b, i) => {
      await writeFile("data/raw/" + sums[i] + ".xlsx", b, { flag: "wx" }).catch(
        (e) => {
          if (e.code !== "EEXIST") throw e;
        },
      );
      const w = new Excel.Workbook();
      await w.xlsx.load(b as unknown as Parameters<typeof w.xlsx.load>[0]);
      return w;
    }),
  );
  const c = await pool.connect(),
    q = (s: string, v: unknown[] = []) => c.query(s, v);
  try {
    await q("begin");
    await q("lock table import_batches in exclusive mode");
    const old = (
      await q("select report,active from import_batches where id=$1", [batch])
    ).rows[0];
    if (old) {
      await q("commit");
      return { batch, reused: true, ...old };
    }
    await q("insert into import_batches(id,fingerprint) values($1,$2)", [
      batch,
      fingerprint,
    ]);
    for (const [i, p] of paths.entries())
      await q("insert into source_versions values($1,$2,$3,$4,$5)", [
        batch,
        uid(sums[i]),
        basename(p),
        sums[i],
        [
          "https://www.mhlw.go.jp/toukei/sippei/dl/naiyou02.pdf",
          "https://www.gan.med.kyushu-u.ac.jp/medical/regimen/",
        ][i],
      ]);
    async function rows(i: number, name: string, headers: string[], n = 1) {
      const s = books[i].worksheets.find((s) => s.name.startsWith(name));
      if (!s) throw Error("Missing sheet " + name);
      const cells = (j: number) =>
        Array.from({ length: s.columnCount }, (_, k) =>
          s
            .getRow(j)
            .getCell(k + 1)
            .text.trim(),
        );
      const h = cells(n);
      headers.forEach((v, k) => {
        if (!h[k]?.startsWith(v))
          throw Error("Unexpected column " + name + " " + k);
      });
      const result: Row[] = [];
      for (let j = n + 1; j <= s.rowCount; j++) {
        const a = cells(j);
        if (!a.some(Boolean) || (!i && !/^C\d/.test(a[0]))) continue;
        const ref = uid(sums[i], s.name, String(j));
        await q("insert into evidence_references values($1,$2,$3,$4,$5,$6)", [
          batch,
          ref,
          uid(sums[i]),
          s.name,
          j,
          Object.fromEntries(a.map((v, k) => [h[k] || "Column " + (k + 1), v])),
        ]);
        result.push(Object.assign(a, { ref }));
      }
      return result;
    }
    let issues = 0,
      links = 0,
      candidates = 0;
    const seen = new Set<string>(),
      drugs = new Map<string, Row>(),
      regs = new Map<string, Row>(),
      used = new Set<string>(),
      counts = new Map<string, number>();
    async function issue(message: string, ref: string | null) {
      await q("insert into validation_issues values($1,$2,$3,$4)", [
        batch,
        uid(message, String(ref), String(issues++)),
        message,
        ref,
      ]);
    }
    async function node(
      kind: string,
      label: string,
      r: Row,
      status = "Source-supported",
      code = "",
      key = label,
      extra = "",
    ) {
      if (!label) throw Error("Empty " + kind + " at " + r.ref);
      const id = uid(kind, key),
        [ja, en] = split(label);
      if (!seen.has(id)) {
        await q("insert into entities values($1,$2,$3,$4,$5,$6,$7,$8,$9)", [
          batch,
          id,
          kind,
          ja,
          en,
          code,
          status,
          norm([label, code, extra].join(" ")),
          r.ref,
        ]);
        seen.add(id);
      }
      return id;
    }
    async function edge(
      source: string,
      target: string,
      kind: string,
      r: Row,
      status = "Source-supported",
    ) {
      await q("insert into relationships values($1,$2,$3,$4,$5,$6,$7)", [
        batch,
        uid(source, target, kind, r.ref),
        source,
        target,
        kind,
        status,
        r.ref,
      ]);
    }
    for (const r of await rows(1, "薬剤マスタ", [
      "薬剤名",
      "商品名",
      "薬効分類コード",
      "薬効分類名",
      "院内公開",
    ])) {
      const k = norm(r[0]);
      if (drugs.has(k)) throw Error("Duplicate ingredient " + k);
      drugs.set(k, r);
      const listed = r[4].startsWith("掲載あり");
      if (!listed) candidates++;
      const d = await node(
        "Ingredient",
        r[0],
        r,
        listed ? "Listed" : "Candidate",
        "",
        k,
        r[1],
      );
      if (r[1] && !/^[-ー—]$/.test(r[1]))
        await edge(
          await node("Brand example", r[1], r, "Unverified"),
          d,
          "Example for",
          r,
          "Unverified",
        );
      const status = r[6].includes("推定")
        ? "Inferred"
        : r[6].includes("未確認")
          ? "Unverified"
          : "Source-supported";
      if (/^\d{3}$/.test(r[2]))
        await edge(
          d,
          await node("Category", r[3] || r[2], r, "Workbook", r[2], r[2]),
          "Category mapping",
          r,
          status,
        );
      else await issue("Missing category · " + r[0], r.ref);
    }
    const cancer = (label: string, r: Row) =>
      node("Cancer", label, r, "Workbook", "", split(label)[0]);
    for (const r of await rows(1, "レジメン一覧", [
      "レジメンID",
      "がん種",
      "レジメン名",
      "投与間隔",
      "構成薬剤数",
      "構成薬剤",
      "42x",
      "出典",
      "関連ICD",
      "PDF頁",
      "出典PDF",
    ])) {
      if (!r[0] || regs.has(r[0])) throw Error("Invalid internal ID " + r[0]);
      regs.set(r[0], r);
      const id = await node(
        "Regimen",
        r[2] + (r[11] ? " / " + r[11] : ""),
        r,
        "Published",
        r[0],
        r[0],
      );
      await edge(await cancer(r[1], r), id, "Listed under", r);
      if (!r[10] || !r[9]) await issue("Missing PDF or page · " + r[0], r.ref);
    }
    for (const r of await rows(0, "ICD-10", [
      "ICD-10",
      "がん種",
      "日本語分類名",
      "抽出区分",
      "MHLW出典頁",
    ])) {
      const d = await node("Disease", r[2] || r[1], r, "Workbook", "", r[0]),
        code = await node("ICD-10", r[0], r, "Workbook", r[0]);
      await edge(code, d, "Classifies", r);
      await edge(
        d,
        await cancer(r[1] + (r[6] ? " / " + r[6] : ""), r),
        "Grouped under",
        r,
      );
    }
    for (const r of await rows(1, "レジメン別薬剤", [
      "レジメンID",
      "がん種",
      "レジメン名",
      "薬剤名",
      "投与経路",
      "薬効分類コード",
    ])) {
      const k = norm(r[3]),
        d = drugs.get(k),
        reg = regs.get(r[0]);
      if (
        !reg ||
        !d ||
        !d[4].startsWith("掲載あり") ||
        reg[1] !== r[1] ||
        reg[2] !== r[2]
      ) {
        await issue("Unresolved component · " + r[0] + " " + r[3], r.ref);
        continue;
      }
      if (d[2] !== r[5]) await issue("Conflicting category · " + r[3], r.ref);
      await edge(uid("Regimen", r[0]), uid("Ingredient", k), "Contains", r);
      links++;
      used.add(k);
      counts.set(r[0], 1 + (counts.get(r[0]) || 0));
    }
    for (const [k, r] of regs)
      if (counts.get(k) !== Number(r[4]))
        await issue("Component count · " + k, r.ref);
    for (const [k, r] of drugs)
      if (r[4].startsWith("掲載あり") && !used.has(k))
        await issue("Listed without component · " + k, r.ref);
    for (const r of await rows(1, "確認事項", ["優先度", "領域", "項目"], 4))
      await issue(r.slice(0, 5).filter(Boolean).join(" · "), r.ref);
    for (const r of await rows(1, "薬剤確認", ["原本行", "薬剤名"], 4))
      await issue(r[1] + " · " + r[5] + " · " + r[6], r.ref);
    const totals = {
      regimens: regs.size,
      components: links,
      ingredients: drugs.size,
      listed: used.size,
      candidates,
    };
    for (const [k, v] of Object.entries({
      regimens: 208,
      components: 467,
      ingredients: 73,
      listed: 42,
      candidates: 31,
    }))
      if (totals[k as keyof typeof totals] !== v)
        await issue(k + " expected " + v, null);
    const report = { ...totals, issues, entities: seen.size };
    await q("update import_batches set active=false where active");
    await q("update import_batches set active=true,report=$2 where id=$1", [
      batch,
      report,
    ]);
    await q("commit");
    return { batch, report };
  } catch (e) {
    await q("rollback");
    throw e;
  } finally {
    c.release();
  }
}
