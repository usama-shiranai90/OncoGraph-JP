import { readFile } from "node:fs/promises";
import { pool, norm } from "../lib/db";
import { uid } from "../lib/import";
import { parseRegimenText } from "../lib/regimen-text";
type Raw = Record<string, string>;
type Row = Record<string, unknown>;
type Snapshot = Record<
  "icd" | "prices" | "hot" | "pdf" | "atc" | "errors",
  string[][]
> & { registry: Record<string, { hash: string; retrieved: string }> };
const data: Snapshot = JSON.parse(
  await readFile("data/official/snapshot.json", "utf8"),
);
const c = await pool.connect();
const q = async (s: string, ...args: unknown[]) =>
  (await c.query(s, args)).rows;
// Keep only filled source cells so empty flags do not crowd the key facts.
const present = (r: Record<string, string>) =>
  Object.fromEntries(Object.entries(r).filter(([, v]) => v));
const canonical = (x: string) => norm(x).replace(/\s/g, "");
const salt = (x: string) =>
  canonical(x).replace(
    /(?:酒石酸塩|塩酸塩|水和物|カルシウム|酢酸塩|硫酸塩|メシル酸塩|リン酸塩)+$/u,
    "",
  );
async function run() {
  await q("begin");
  await q("lock table import_batches in exclusive mode");
  const old = (await q("select * from import_batches where active"))[0];
  const base = process.argv.includes("--standalone")
    ? null
    : old?.report?.base === undefined
      ? old?.id || null
      : old.report.base;
  const fingerprint = "official-v6:" + uid(JSON.stringify(data), base || ""),
    batch = uid(fingerprint);
  if ((await q("select id from import_batches where id=$1", batch)).length) {
    await q("commit");
    console.log(
      "Existing snapshot",
      batch,
      "Use cli.ts activate to restore if inactive",
    );
    return;
  }
  await q(
    "insert into import_batches(id,fingerprint) values($1,$2)",
    batch,
    fingerprint,
  );
  if (base)
    for (const table of [
      "source_versions",
      "evidence_references",
      "entities",
      "relationships",
      "validation_issues",
    ]) {
      await q(
        "insert into " +
          table +
          " select (jsonb_populate_record(null::" +
          table +
          ",to_jsonb(t)||jsonb_build_object('batch',$1::uuid))).* from " +
          table +
          " t where batch=$2",
        batch,
        base,
      );
    }
  const tables: Record<string, Map<string, Row>> = Object.fromEntries(
    [
      "source_versions",
      "evidence_references",
      "entities",
      "relationships",
      "validation_issues",
    ].map((t) => [t, new Map()]),
  );
  const put = (table: string, id: string, row: Row) => {
    if (!tables[table].has(id)) tables[table].set(id, { batch, id, ...row });
    return id;
  };
  const evidence = (url: string, line: string, sheet: string, raw: Raw) => {
    const { hash, retrieved } = data.registry[url],
      source = put("source_versions", uid(url, hash), {
        filename: sheet + " · " + new URL(url).pathname.split("/").pop(),
        url,
        sha256: hash,
      });
    return put("evidence_references", uid(source, line, JSON.stringify(raw)), {
      source,
      sheet,
      line: Number(line),
      raw: { ...raw, Retrieved: retrieved },
    });
  };
  const node = (
    kind: string,
    ja: string,
    ref: string,
    code = "",
    key = code || ja,
    status = "Source-supported",
    en = "",
  ) =>
    put("entities", uid(kind, key), {
      kind,
      ja,
      en,
      code,
      status,
      ref,
      search: norm([kind, ja, en, code].join(" ")),
    });
  const edge = (
    source: string,
    target: string,
    kind: string,
    ref: string,
    status = "Source-supported",
  ) =>
    put("relationships", uid(source, target, kind, ref), {
      source,
      target,
      kind,
      ref,
      status,
    });
  const issue = (message: string, ref: string | null) =>
    put("validation_issues", uid(message, ref || ""), { message, ref });
  const original = await q(
    "select t.*,e.raw from entities t join evidence_references e on e.batch=t.batch and e.id=t.ref where t.batch=$1",
    batch,
  );
  const by = (kind: string) => original.filter((x) => x.kind === kind);
  const drugs = by("Ingredient"),
    cancers = new Map(by("Cancer").map((x) => [x.ja, x.id]));
  const updates: unknown[][] = [];
  const codes = new Map<string, string>();
  for (const [url, line, code, ja] of new Map(
    data.icd.map((r) => [r[2], r]),
  ).values()) {
    const ref = evidence(url, line, "MHLW ICD-10 · 2013", { code, ja });
    const existing = by("ICD-10").find((x) => x.code === code);
    if (existing) {
      updates.push([
        "update entities set ja=$1,search=$2,ref=$3,status=$4 where batch=$5 and id=$6",
        ja,
        norm(code + " " + ja),
        ref,
        "Source-supported",
        batch,
        existing.id,
      ]);
      codes.set(code, existing.id);
    } else codes.set(code, node("ICD-10", ja, ref, code));
    if (code.includes(".") && codes.has(code.slice(0, 3)))
      edge(codes.get(code.slice(0, 3))!, codes.get(code)!, "Subcategory", ref);
  }
  for (const x of by("Regimen")) {
    const value = x.raw["関連ICD-10 / Reference ICD-10"] || "";
    for (const code of (value === "C18–C20" ? "C18・C19・C20" : value).split(
      "・",
    ))
      if (codes.has(code))
        edge(codes.get(code)!, x.id, "Workbook reference", x.ref, "Unverified");
  }
  const substances = new Map<string, string>(),
    nhi = new Map<string, string>();
  for (const [
    url,
    line,
    code,
    ingredient,
    strength,
    name,
    maker,
    expiry,
    dosageGroup,
    price,
    generic,
    brand,
    brandWithGeneric,
    notes,
    pharmacopoeia,
    narcotic,
  ] of data.prices) {
    if (!dosageGroup || price === undefined)
      throw Error(
        "Refresh the source cache with sources:fetch before publishing",
      );
    // Match the entire normalized ingredient string. Keep biosimilar qualifiers,
    // combination constituents and conjugate names. Never infer interchangeability.
    const lexical = (v: string) =>
      salt(
        v
          .replaceAll("（遺伝子組換え）", "")
          .replace("（5-FU）", "")
          .replace("（S-1）", "配合剤"),
      );
    const special = name.startsWith("アブラキサン")
      ? [
          "パクリタキセル（アルブミン懸濁型）",
          "https://www.pmda.go.jp/PmdaSearch/rdDetail/iyaku/4240409D1023_1?user=1",
        ]
      : name.startsWith("オニバイド")
        ? [
            "イリノテカン（リポソーム製剤）",
            "https://www.pmda.go.jp/drugs/2020/P20200407001/530457000_30200AMX00427_D100_1.pdf",
          ]
        : name.startsWith("ドキシル")
          ? [
              "",
              "https://www.pmda.go.jp/PmdaSearch/rdDetail/iyaku/4235402A1025_3?user=1",
            ]
          : null;
    const matches = drugs.filter((x) =>
      special ? x.ja === special[0] : lexical(x.ja) === lexical(ingredient),
    );
    // Biosimilars carry a ［…後続N］ qualifier. They get their own link kind to
    // the reference ingredient so they are visible but never merged with it.
    const reference = /［[^］]*後続[0-9０-９]*］$/u.test(ingredient)
      ? ingredient.replace(/［[^］]*後続[0-9０-９]*］$/u, "")
      : "";
    const biosimilarOf = reference
      ? drugs.filter((x) => lexical(x.ja) === lexical(reference))
      : [];
    if (
      !/^42[1-9]/.test(code) &&
      !matches.length &&
      !biosimilarOf.length &&
      !/ホリナート|メドロキシプロゲステロン|ゴセレリン|リュープロレリン|オクトレオチド|ランレオチド/.test(
        ingredient,
      )
    )
      continue;
    const ref = evidence(url, line, "MHLW price list", {
      NHI: code,
      ingredient,
      strength,
      name,
      maker,
      expiry,
      dosageGroup,
      ...present({
        "薬価（円） / NHI price (yen)": price,
        "後発医薬品 / Generic": generic,
        "先発医薬品 / Brand": brand,
        "後発品のある先発品 / Brand with generic": brandWithGeneric,
        "バイオ後続品 / Biosimilar": reference ? "○" : "",
        "日本薬局方 / Japanese Pharmacopoeia": pharmacopoeia,
        "麻薬 / Narcotic": narcotic,
        "備考 / Notes": notes,
      }),
      ...(special ? { "Formulation reference": special[1] } : {}),
      "Matching method":
        "Local candidate only. Full ingredient names with selected salt, recombinant and abbreviation normalization, or a separately flagged formulation reference. Confirm exact formulation and route.",
    });
    const substance = node("Listed substance", ingredient, ref),
      id = node("NHI", name, ref, code);
    substances.set(canonical(ingredient), substance);
    nhi.set(code, id);
    edge(substance, id, "Price listing", ref);
    for (const d of matches)
      edge(d.id, id, "Ingredient name match", ref, "Inferred");
    for (const d of biosimilarOf)
      edge(d.id, id, "Biosimilar listing", ref, "Inferred");
  }
  const identifiers = new Map<string, Row>();
  for (const [
    url,
    line,
    h13,
    h7,
    n,
    yj,
    claim,
    claim2,
    name,
    strength,
    maker,
    change,
    date,
    packForm,
    packCount,
    packUnit,
    packTotal,
    packTotalUnit,
    distributor,
  ] of data.hot) {
    if (!nhi.has(n) || change === "4") continue;
    if (!/^\d{13}$/.test(h13) || !h13.startsWith(h7) || h7.length !== 7)
      throw Error("Unexpected HOT structure");
    const h9 = h13.slice(0, 9),
      ref = evidence(url, line, "MEDIS HOT", {
        HOT13: h13,
        HOT9: h9,
        HOT7: h7,
        NHI: n,
        YJ: yj,
        claim,
        claim2,
        name,
        strength,
        maker,
        change,
        date,
        ...present({
          "包装 / Package": [
            packForm,
            packCount && packCount + packUnit,
            packTotal && packTotal !== packCount && packTotal + packTotalUnit,
          ]
            .filter(Boolean)
            .join(" · "),
          "販売会社 / Distributor": distributor,
        }),
      });
    const product = node("Product", name, ref, h9, h9);
    for (const [kind, code] of [
      ["NHI", n],
      ["YJ", yj],
      ["HOT7", h7],
      ["HOT9", h9],
      ["HOT13", h13],
      ["Claims", claim],
      ["Claims", claim2],
    ]) {
      if (!code) continue;
      const id = kind === "NHI" ? nhi.get(n)! : node(kind, code, ref, code);
      const key = uid(product, id, kind === "HOT13" ? ref : "");
      if (identifiers.has(key)) continue;
      identifiers.set(key, {
        batch,
        product,
        identifier: uid(kind, data.registry[url].hash, code),
        ref,
        status: "Source-supported",
        kind,
        code,
        edition: data.registry[url].hash,
      });
      edge(product, id, kind === "NHI" ? "Listed as" : "Has " + kind, ref);
    }
  }
  const aliases: Raw = {
    methotrexate: "メトトレキサート",
    docetaxel: "ドセタキセル",
    gemcitabine: "ゲムシタビン",
    epirubicin: "エピルビシン",
    anastrozole: "アナストロゾール",
    letrozole: "レトロゾール",
    tamoxifen: "タモキシフェン",
    cetuximab: "セツキシマブ",
    panitumumab: "パニツムマブ",
    pertuzumab: "ペルツズマブ",
    atezolizumab: "アテゾリズマブ",
    durvalumab: "デュルバルマブ",
    ipilimumab: "イピリムマブ",
    ramucirumab: "ラムシルマブ",
    olaparib: "オラパリブ",
    abemaciclib: "アベマシクリブ",
    palbociclib: "パルボシクリブ",
    everolimus: "エベロリムス",
    vinorelbine: "ビノレルビン",
    eribulin: "エリブリン",
    exemestane: "エキセメスタン",
    fulvestrant: "フルベストラント",
    imatinib: "イマチニブ",
    lenvatinib: "レンバチニブ",
    sorafenib: "ソラフェニブ",
    regorafenib: "レゴラフェニブ",
    sunitinib: "スニチニブ",
    cabozantinib: "カボザンチニブ",
    oxaliplatin: "オキサリプラチン",
    cisplatin: "シスプラチン",
    carboplatin: "カルボプラチン",
    doxorubicin: "ドキソルビシン",
    cyclophosphamide: "シクロホスファミド",
    fluorouracil: "フルオロウラシル",
    paclitaxel: "パクリタキセル",
    irinotecan: "イリノテカン",
    capecitabine: "カペシタビン",
    nivolumab: "ニボルマブ",
    pembrolizumab: "ペムブロリズマブ",
    trastuzumab: "トラスツズマブ",
    bevacizumab: "ベバシズマブ",
  };
  const stem = (ja: string) => salt(ja.replace(/\(遺伝子組換え\)$/u, ""));
  for (const [url, line, name, rxcui, code, properties] of data.atc) {
    const ref = evidence(url, line, "NLM RxNorm", {
      name,
      rxcui,
      ATC: code,
      properties,
      "Concept checksum": data.registry[properties].hash,
    });
    const rx = node("RxCUI", name, ref, rxcui),
      atc = node("ATC", code, ref, code);
    edge(rx, atc, "ATC property", ref);
    for (const d of drugs.filter(
      (x) => norm(x.en.replace(" (5-FU)", "")) === name,
    ))
      edge(d.id, atc, "RxNorm name match", ref, "Inferred");
    for (const [ja, id] of substances)
      if (aliases[name] && stem(ja) === aliases[name])
        edge(id, rx, "Translation match", ref, "Inferred");
  }
  // The hospital's own four-level label, as printed in each regimen header.
  const emeticEn: Raw = {
    高度: "High",
    中等度: "Moderate",
    軽度: "Low",
    最小度: "Minimal",
  };
  for (const [
    url,
    page,
    cancer,
    name,
    document,
    excerpt,
    heading,
  ] of data.pdf) {
    const parsed = parseRegimenText(excerpt);
    const ref = evidence(url, page, "Kyushu University Hospital PDF", {
      document,
      page: String(page),
      cancer,
      heading,
      "Extracted text · check original layout": excerpt,
      ...present({
        "投与間隔（日） / Interval (days)": parsed.interval,
        "催吐リスク / Emetic risk": parsed.emetic,
        "投与内容（抽出・原本確認） / Dosing (extracted, check original)":
          parsed.dosing.join("\n"),
        "備考（抽出） / Remarks (extracted)": parsed.remarks,
      }),
    });
    const id = node("Hospital regimen", name, ref, "", ref, "PDF extraction");
    if (parsed.emetic)
      edge(
        id,
        node(
          "Emetic risk",
          parsed.emetic,
          ref,
          "",
          "emetic:" + parsed.emetic,
          "Source-supported",
          emeticEn[parsed.emetic] || "",
        ),
        "Emetic risk",
        ref,
      );
    const group =
      cancers.get(cancer) ||
      node("Cancer", cancer, ref, "", "hospital:" + cancer);
    edge(group, id, "Published under", ref);
    const matches = by("Regimen").filter(
      (x) =>
        x.raw["出典PDF / Source PDF"] === url &&
        String(x.raw["PDF頁 / PDF page"]) === String(page) &&
        canonical(x.ja) === canonical(name),
    );
    if (matches.length === 1)
      edge(matches[0].id, id, "Same page and name", ref, "Inferred");
    else issue("Review PDF extraction · " + name, ref);
    for (const row of excerpt.split("\n").slice(1)) {
      if (/^備考/.test(row)) break;
      const token = canonical(
        row
          .trim()
          .split(/\s+/)[0]
          .replace(/^5-フルオロウラシル$/, "フルオロウラシル"),
      );
      const sub = substances.get(token);
      if (token.length >= 4 && !sub)
        for (const [ja, substance] of substances)
          if (stem(ja) === stem(token))
            edge(id, substance, "PDF ingredient candidate", ref, "Inferred");
      if (sub) edge(id, sub, "PDF name match", ref, "Inferred");
      for (const d of drugs)
        if (
          d.status === "Listed" &&
          canonical(d.ja.replace("（5-FU）", "")) === token
        )
          edge(id, d.id, "PDF name match", ref, "Inferred");
    }
  }
  // Site headings are broader than diagnoses. These are navigation suggestions only.
  const sites: Record<string, string[]> = {
    乳がん: ["C50"],
    胃がん: ["C16"],
    肺がん: ["C34"],
    大腸がん: ["C18", "C19", "C20"],
    食道がん: ["C15"],
    膵がん: ["C25"],
    肝臓がん: ["C22"],
  };
  const grouped = new Set<string>();
  for (const [url, page, cancer, , document] of data.pdf) {
    if (grouped.has(cancer)) continue;
    grouped.add(cancer);
    const group = cancers.get(cancer) || uid("Cancer", "hospital:" + cancer);
    for (const code of sites[cancer] || []) {
      const ref = evidence(url, page, "Kyushu site heading", {
        document,
        cancer,
        code,
        method:
          "Local anatomical grouping suggestion. The hospital heading does not assert this diagnosis or indication. Inspect the MHLW code definition separately.",
      });
      if (codes.has(code)) {
        edge(codes.get(code)!, group, "Possible site", ref, "Inferred");
        issue(
          "Check suggested anatomical grouping · " + cancer + " " + code,
          ref,
        );
      }
    }
  }
  for (const [url, error] of data.errors)
    issue("Source check · " + url + " " + error, null);
  for (const d of drugs)
    if (
      !Array.from(tables.relationships.values()).some(
        (e) => e.source === d.id && e.kind === "RxNorm name match",
      )
    )
      issue("No exact RxNorm ATC match · " + d.en, d.ref);
  async function insert(table: string, rows: Row[]) {
    for (let i = 0; i < rows.length; i += 750)
      await q(
        "insert into " +
          table +
          " select * from jsonb_populate_recordset(null::" +
          table +
          ",$1::jsonb)",
        JSON.stringify(rows.slice(i, i + 750)),
      );
  }
  for (const [table, rows] of Object.entries(tables))
    await insert(table, [...rows.values()]);
  for (const [sql, ...args] of updates) await q(String(sql), ...args);
  const ids = [...identifiers.values()];
  await q(
    "create temporary table mappings(kind text,edition text,code text,identifier uuid) on commit drop",
  );
  await insert("mappings", ids);
  await q(
    "insert into code_systems(name,edition) select distinct kind,edition from mappings on conflict do nothing",
  );
  await q(
    "insert into terminology_codes(id,system_id,code) select distinct m.identifier,s.id,m.code from mappings m join code_systems s on s.name=m.kind and s.edition=m.edition on conflict do nothing",
  );
  await insert("product_identifiers", ids);
  const counts = Object.fromEntries(
    (
      await q(
        "select kind,count(*)::int n from entities where batch=$1 group by kind",
        batch,
      )
    ).map((x) => [x.kind, x.n]),
  );
  const report = {
    ...(base
      ? (await q("select report from import_batches where id=$1", base))[0]
          .report
      : {}),
    base,
    ...counts,
    entities: Object.values<number>(counts).reduce((a, b) => a + b, 0),
    issues: Number(
      (
        await q(
          "select count(*) n from validation_issues where batch=$1",
          batch,
        )
      )[0].n,
    ),
  };
  await q("update import_batches set active=false where active");
  await q(
    "update import_batches set report=$1,active=true where id=$2",
    report,
    batch,
  );
  if (!process.argv.includes("--dry-run"))
    await q("analyze entities, relationships, evidence_references");
  await q(process.argv.includes("--dry-run") ? "rollback" : "commit");
  console.log(batch, report);
}
try {
  await run();
} catch (e) {
  await q("rollback");
  throw e;
} finally {
  c.release();
  await pool.end();
}
