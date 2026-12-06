// One cancer's regimen records grouped by the drugs they list, one column
// per number of drugs. An arrow runs from a combination to the smallest
// listed combinations that contain it, and each record is a small schedule
// ring inside its card. Reference only: an arrow is not a treatment
// sequence, a recommendation or a claim that two regimens are equivalent.
import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import { Maximize, Minus, Plus } from "lucide-react";
import type { Lang } from "./i18n";
import { DrugList, DrugName, drugText, type Names } from "./fingerprint";
import { glyphUri, runs, type Found } from "./ring";
import type { Emetic, Extra } from "../lib/schedule";
import {
  agents,
  cardModel,
  laneRoutes,
  layoutLattice,
  lineage,
  pathOf,
  route,
  type Lattice,
  type SetNode,
} from "../lib/lattice";

const L = (lang: Lang, ja: string, en: string) => (lang === "ja" ? ja : en);
// Zoom and scroll per cancer, so the lattice is as it was left after a
// record is opened and Back is pressed.
const VIEW = "oncograph.lat.";
function readView(id: string): { z: number; top: number; left: number } | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(VIEW + id) || "null");
    return v && typeof v.z === "number" ? v : null;
  } catch {
    return null;
  }
}
function writeView(id: string, v: { z: number; top: number; left: number }) {
  try {
    sessionStorage.setItem(VIEW + id, JSON.stringify(v));
  } catch {}
}

// Card geometry in px. Five 30px rings with 3px gaps fill the inner width.
const W = 182,
  PAD = 9,
  LINE = 18,
  RING = 30,
  GAP = 3,
  PER_ROW = 5,
  MAX = 10;
const rows = (n: number) => Math.ceil(Math.min(n, MAX) / PER_ROW);
const size = (s: SetNode) => ({
  w: W,
  // Borders, padding, one line per drug, a 6px gap, then rows of rings.
  h:
    2 +
    PAD * 2 +
    s.drugs.length * LINE +
    6 +
    rows(s.members.length) * (RING + GAP) -
    GAP,
});
const SPACING = { gapX: 84, gapY: 14, top: 30 };
const INK = { n: "#bfaeb6", l: "#880340", d: "#e8e0e4" } as const;
const TWIN = "#c98a3a";

const recName = (f: Found, lang: Lang) =>
  (lang === "ja" ? f.from.ja : f.from.en) || f.from.ja || f.from.en;
const cycle = (f: Found, lang: Lang) =>
  f.schedule.cycle
    ? L(lang, `${f.schedule.cycle}日周期`, `${f.schedule.cycle}-day cycle`)
    : L(lang, "周期の記載なし", "No cycle stated");
const emetic = (e: Emetic | null, lang: Lang) =>
  L(lang, "催吐リスク ", "Emetic risk ") +
  (e
    ? {
        high: L(lang, "高度", "high"),
        moderate: L(lang, "中等度", "moderate"),
        low: L(lang, "軽度", "low"),
        minimal: L(lang, "最小度", "minimal"),
      }[e]
    : L(lang, "記載なし", "not stated"));
const drugs = (s: SetNode, lang: Lang, names?: Names) =>
  s.drugs.map((d) => drugText(d, lang, names)).join(" + ");
// The drugs a record's remarks name, briefly: when the remarks date them,
// or why they do not.
function remarkDrugs(list: Extra[], lang: Lang, names?: Names) {
  return list.map((x, i) => {
    const when = x.gcsf
      ? "G-CSF"
      : x.daily
        ? L(lang, "連日", "daily")
        : x.days.length
          ? L(lang, "", "day ") +
            runs(x.days)
              .map(([a, b]) => (a === b ? a : a + "–" + b))
              .join(", ") +
            L(lang, "日目", "")
          : x.condition === "optional"
            ? L(lang, "任意", "optional")
            : x.condition === "conditional"
              ? L(lang, "条件付き", "conditional")
              : x.timed
                ? L(lang, "日付は本文", "timing in text")
                : "";
    return (
      <Fragment key={x.key}>
        {i > 0 && L(lang, "、", ", ")}
        <DrugName ja={x.key} lang={lang} names={names} />
        {when && ` (${when})`}
      </Fragment>
    );
  });
}
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
// Columns count listed drug names, so a combined product counts once.
const listed = (n: number, lang: Lang) =>
  L(lang, `${n}剤`, plural(n, "listed drug"));
const combined = (s: SetNode) => s.keys.some((k) => agents(k).length > 1);
const byName = (ids: string[], records: Map<string, Found>, lang: Lang) =>
  [...ids].sort((a, b) =>
    recName(records.get(a)!, lang).localeCompare(
      recName(records.get(b)!, lang),
      "ja",
    ),
  );

// What the lattice had to repair or could not read for one record.
function flags(l: Lattice, id: string, lang: Lang) {
  const m = l.members.get(id),
    out: string[] = [];
  if (!m) return out;
  const back = m.drugs
    .filter((d) => m.recovered.includes(d.key))
    .map((d) => d.name);
  if (back.length)
    out.push(
      L(
        lang,
        `${back.join("、")}は、前の行の日付に続けて書かれた文から読み取っています。`,
        `${back.join(", ")}: read from text run on after the previous line's days.`,
      ),
    );
  if (m.partial)
    out.push(
      L(
        lang,
        "投与内容の一部を読み取れていません。薬剤が欠けている可能性があります。",
        "Part of the dosing text was not read, so a drug may be missing.",
      ),
    );
  return out;
}

export type LatticeNotes = {
  truncated: boolean;
  skipped: number;
  // The regimen in view has no place in the lattice, and why.
  missing?: "regimen" | "record";
  // A workbook regimen shown at the place of its linked Kyushu record.
  borrowed?: string;
};

export function LatticeView({
  id,
  lattice: l,
  records,
  title,
  focusSet,
  focusRecord,
  selected,
  notes,
  lang,
  names,
  onSelect,
}: {
  // The cancer, for keeping zoom and scroll.
  id: string;
  lattice: Lattice;
  records: Map<string, Found>;
  title: string;
  focusSet?: string;
  focusRecord?: string;
  selected?: string;
  notes: LatticeNotes;
  lang: Lang;
  names?: Names;
  onSelect: (key: string) => void;
}) {
  const uid = useId().replace(/[^\w-]/g, "");
  const scroller = useRef<HTMLDivElement>(null),
    plot = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<string>();
  // Zoom, kept per cancer; and a drug whose combinations to pick out.
  const [z, setZ] = useState(() => readView(id)?.z ?? 1),
    [drug, setDrug] = useState("");
  const lay = useMemo(() => layoutLattice(l, size, SPACING), [l]);
  const by = useMemo(() => new Map(l.sets.map((s) => [s.key, s])), [l]);
  // Cards in reading order, column by column, so Tab follows the layout.
  const order = useMemo(
    () =>
      [...l.sets].sort((a, b) => {
        const p = lay.boxes.get(a.key)!,
          q = lay.boxes.get(b.key)!;
        return p.x - q.x || p.y - q.y;
      }),
    [l, lay],
  );
  const rings = useMemo(
    () => new Map([...records].map(([id, f]) => [id, glyphUri(f)])),
    [records],
  );
  const paths = useMemo(() => {
    // Links through the same gap between cards each get a lane.
    const all = laneRoutes(
      l.links.map((k) => ({
        from: lay.boxes.get(k.from)!,
        to: lay.boxes.get(k.to)!,
      })),
      lay,
    );
    return l.links.map((k, i) => {
      const pts = all[i];
      const [x0, y0] = pts[pts.length - 2],
        [x1, y1] = pts[pts.length - 1];
      // The middle of the last stretch, in the gap before the target.
      return { ...k, d: pathOf(pts), x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
    });
  }, [l, lay]);
  // Same agents, other product: a bracket beside a column, or a link
  // between columns when the combined product counts as one listed name.
  const pairs = useMemo(
    () =>
      l.twins.map((t) => {
        let a = lay.boxes.get(t.a)!,
          b = lay.boxes.get(t.b)!;
        if (b.x < a.x) [a, b] = [b, a];
        if (a.x !== b.x) return { ...t, d: pathOf(route(a, b, lay)) };
        const x = a.x + a.w,
          y0 = a.y + a.h / 2,
          y1 = b.y + b.h / 2;
        return {
          ...t,
          d: `M${x} ${y0}C${x + 30} ${y0} ${x + 30} ${y1} ${x} ${y1}`,
        };
      }),
    [l, lay],
  );
  const active = hover ?? selected ?? focusSet;
  // Drugs in this lattice, most widely listed first, for the filter.
  const drugList = useMemo(() => {
    const m = new Map<string, { name: string; n: number }>();
    for (const s of l.sets)
      s.keys.forEach((k, i) =>
        m.set(k, { name: s.drugs[i], n: (m.get(k)?.n || 0) + 1 }),
      );
    return [...m].sort(
      (a, b) => b[1].n - a[1].n || a[1].name.localeCompare(b[1].name, "ja"),
    );
  }, [l]);
  const lit = useMemo(() => {
    if (hover) return lineage(l, hover);
    if (drug)
      return new Set(
        l.sets.filter((s) => s.keys.includes(drug)).map((s) => s.key),
      );
    return active ? lineage(l, active) : undefined;
  }, [l, active, hover, drug]);
  const twinOf = useMemo(
    () =>
      new Set(
        l.twins.flatMap((t) =>
          t.a === active ? [t.b] : t.b === active ? [t.a] : [],
        ),
      ),
    [l, active],
  );
  const on = (k: { from: string; to: string }) =>
    !!lit && lit.has(k.from) && lit.has(k.to);

  // Bring the chosen combination into view when it is off screen. The top
  // bar (with the trail under it) and the footer cover the edges of the
  // scroller, which pads its top by as much.
  const target = selected ?? focusSet;
  const cover = (el: HTMLElement) =>
    parseFloat(getComputedStyle(el).paddingTop) || 74;
  // Set by "Fit": once drawn at the new size, show the lattice from its top.
  const fitted = useRef(false);
  // The scroll position as it was left, once.
  useEffect(() => {
    const el = scroller.current,
      v = readView(id);
    if (el && v) el.scrollTo({ top: v.top, left: v.left });
  }, [id]);
  useEffect(() => {
    const el = scroller.current,
      p = plot.current?.parentElement;
    if (el && p && fitted.current) {
      fitted.current = false;
      el.scrollTo({ top: p.offsetTop - cover(el) - 30, left: 0 });
      return;
    }
    const b = target ? lay.boxes.get(target) : undefined;
    if (!el || !p || !b) return;
    const top = p.offsetTop + b.y * z,
      left = p.offsetLeft + b.x * z,
      h = b.h * z,
      w = b.w * z;
    const seen =
      top >= el.scrollTop + cover(el) &&
      top + h <= el.scrollTop + el.clientHeight - 50 &&
      left >= el.scrollLeft &&
      left + w <= el.scrollLeft + el.clientWidth;
    if (!seen)
      el.scrollTo({
        top: top + h / 2 - (el.clientHeight + 24) / 2,
        left: left + w / 2 - el.clientWidth / 2,
        behavior: "smooth",
      });
  }, [target, lay, z]);
  const keep = (next = z) => {
    const el = scroller.current;
    if (el) writeView(id, { z: next, top: el.scrollTop, left: el.scrollLeft });
  };
  const zoom = (next: number) => {
    const v = Math.round(Math.max(0.3, Math.min(1.6, next)) * 100) / 100;
    setZ(v);
    keep(v);
  };
  // The whole lattice in view, never larger than life.
  const fit = () => {
    const el = scroller.current,
      p = plot.current?.parentElement;
    if (!el || !p) return;
    const next =
      Math.round(
        Math.max(
          0.3,
          Math.min(
            1,
            (el.clientWidth - 32) / (lay.width + 40),
            (el.clientHeight - cover(el) - 100) / (lay.height + 16),
          ),
        ) * 100,
      ) / 100;
    if (next === z) el.scrollTo({ top: p.offsetTop - cover(el) - 30, left: 0 });
    else fitted.current = true;
    zoom(next);
  };

  const lines = [
    notes.missing === "regimen" &&
      L(
        lang,
        "このワークブックのレジメンは九州大学病院の記録とつながっていないため、図には配置されていません。",
        "This workbook regimen is not linked to a Kyushu record, so it has no place here.",
      ),
    notes.missing === "record" &&
      L(
        lang,
        "この記録は投与内容を読み取れなかったため、図には配置されていません。",
        "This record's dosing could not be read, so it has no place here.",
      ),
    notes.borrowed &&
      L(
        lang,
        `ワークブックのレジメンは、推定リンク（同一頁・同名）でつながる九州大学病院の記録「${notes.borrowed}」の位置に示しています。`,
        `The workbook regimen is shown at the place of the Kyushu record “${notes.borrowed}”, linked by an inferred same-page-and-name match.`,
      ),
    notes.skipped > 0 &&
      L(
        lang,
        `投与内容を読み取れなかった記録${notes.skipped}件は配置していません。`,
        `${notes.skipped} record${notes.skipped > 1 ? "s" : ""} whose dosing could not be read ${notes.skipped > 1 ? "are" : "is"} not placed.`,
      ),
    notes.truncated &&
      L(
        lang,
        "このがん種はつながりが多いため、一部の記録を読み込めていない可能性があります。",
        "This cancer has more links than one view loads, so some records may be missing.",
      ),
  ].filter((x): x is string => !!x);

  return (
    <div className="lattice" ref={scroller} onScroll={() => keep()}>
      <div className="lat-head">
        <h3>
          {L(lang, `${title}：薬剤の組み合わせ`, `${title}: drug combinations`)}
        </h3>
        <p className="muted">
          {L(
            lang,
            `九州大学病院の記録${records.size}件を、投与内容に記載された薬剤の組み合わせ${l.sets.length}通りにまとめ、薬剤数の順に左から並べています（配合剤は1剤と数えます）。カードに触れると系統を、クリックすると記録の一覧を表示します。`,
            `${plural(records.size, "Kyushu University Hospital record")}, grouped into ${plural(l.sets.length, "drug combination")} as listed in their dosing and arranged left to right by number of listed drugs (a combined product counts as one). Hover a card to trace its family; click it to list its records. English drug names come from the workbook, RxNorm or the app's own list (dotted underline: to be checked); hover a name for the printed Japanese.`,
          )}
        </p>
        <div className="lat-tools">
          <label className="lat-filter">
            {L(lang, "薬剤で絞り込み", "Show combinations with")}
            <select value={drug} onChange={(e) => setDrug(e.target.value)}>
              <option value="">{L(lang, "すべての薬剤", "Any drug")}</option>
              {drugList.map(([k, v]) => (
                <option key={k} value={k}>
                  {drugText(v.name, lang, names)} · {v.n}
                </option>
              ))}
            </select>
          </label>
          <span
            className="lat-zoom"
            role="group"
            aria-label={L(lang, "拡大・縮小", "Zoom")}
          >
            <button
              className="ghost"
              title={L(lang, "縮小", "Zoom out")}
              aria-label={L(lang, "縮小", "Zoom out")}
              onClick={() => zoom(z / 1.25)}
            >
              <Minus />
            </button>
            <output>{Math.round(z * 100)}%</output>
            <button
              className="ghost"
              title={L(lang, "拡大", "Zoom in")}
              aria-label={L(lang, "拡大", "Zoom in")}
              onClick={() => zoom(z * 1.25)}
            >
              <Plus />
            </button>
            <button
              className="ghost"
              title={L(lang, "全体を表示", "Fit the whole lattice")}
              aria-label={L(lang, "全体を表示", "Fit the whole lattice")}
              onClick={fit}
            >
              <Maximize />
            </button>
          </span>
        </div>
        <ul className="lat-key">
          {l.links.length > 0 && (
            <>
              <li>
                <svg viewBox="0 0 26 12" aria-hidden="true">
                  <path d="M1 6H21" stroke={INK.l} strokeWidth="1.6" />
                  <path d="M19 2L25 6L19 10z" fill={INK.l} />
                </svg>
                {L(
                  lang,
                  "矢印：その組み合わせを含み、薬剤が加わった組み合わせへ",
                  "Arrow: to a listed combination that contains it, with drugs added",
                )}
              </li>
              <li>
                <b className="lat-plus">＋</b>
                {L(lang, "加わった薬剤", "The drug added")}
              </li>
            </>
          )}
          {l.twins.length > 0 && (
            <li>
              <svg viewBox="0 0 26 12" aria-hidden="true">
                <path
                  d="M1 6H25"
                  stroke={TWIN}
                  strokeWidth="1.6"
                  strokeDasharray="5 4"
                />
              </svg>
              {L(
                lang,
                "点線：成分が同じで製品が異なる組み合わせ（要確認）",
                "Dashed: same agents, different product (check)",
              )}
            </li>
          )}
          <li>
            <span className="lat-dot" aria-hidden="true" />
            {L(
              lang,
              "リング：1件の記録の投与スケジュール（外周＝催吐リスク）",
              "Ring: one record's schedule (outer band = emetic risk)",
            )}
          </li>
        </ul>
        <p className="caveat">
          {L(
            lang,
            "参照用の図です。矢印は記載された組み合わせ同士の包含関係を示すだけで、治療の順序・推奨・同等性を示すものではありません。同じ組み合わせでも、用量・日程・適応は記録ごとに異なります。備考にだけ書かれた薬剤（G-CSFや制吐剤など）は組み合わせに含めず、カードをクリックすると記録ごとに表示します。",
            "Reference only. An arrow shows that one listed combination contains another; it is not a treatment sequence, a recommendation or a claim of equivalence. Records with the same drugs can differ in dose, schedule and indication. Drugs named only in remarks, such as a G-CSF or an antiemetic, are not part of any combination; click a card to see them for each record.",
          )}
        </p>
        {lines.map((x) => (
          <p key={x} className="caveat">
            {x}
          </p>
        ))}
        {!l.sets.length && (
          <p className="muted">
            {L(
              lang,
              "投与内容を読み取れる記録がありません。",
              "No record here has dosing that could be read.",
            )}
          </p>
        )}
      </div>
      <div
        className="lat-frame"
        style={{ width: (lay.width + 40) * z, height: (lay.height + 16) * z }}
      >
        <div
          className="lat-plot"
          ref={plot}
          style={{
            width: lay.width + 40,
            height: lay.height + 16,
            ...(z !== 1 ? { transform: `scale(${z})` } : {}),
          }}
          onMouseLeave={() => setHover(undefined)}
        >
          <svg
            width={lay.width + 40}
            height={lay.height + 16}
            aria-hidden="true"
          >
            <defs>
              {(["n", "l", "d"] as const).map((v) => (
                <marker
                  key={v}
                  id={`${uid}-${v}`}
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  markerUnits="userSpaceOnUse"
                  orient="auto"
                >
                  <path d="M0 1L10 5L0 9z" fill={INK[v]} />
                </marker>
              ))}
            </defs>
            {pairs.map((p) => {
              const near = p.a === active || p.b === active;
              return (
                <path
                  key={p.a + "|" + p.b}
                  d={p.d}
                  fill="none"
                  stroke={TWIN}
                  strokeWidth={near ? 2 : 1.4}
                  strokeDasharray="5 4"
                  opacity={lit && !near ? 0.35 : 1}
                />
              );
            })}
            {[...paths]
              .sort((a, b) => Number(on(a)) - Number(on(b)))
              .map((p) => {
                const v = lit ? (on(p) ? "l" : "d") : "n";
                return (
                  <path
                    key={p.from + ">" + p.to}
                    d={p.d}
                    fill="none"
                    stroke={INK[v]}
                    strokeWidth={v === "l" ? 2 : v === "d" ? 1 : 1.3}
                    markerEnd={`url(#${uid}-${v})`}
                  />
                );
              })}
          </svg>
          {lay.columns.map((c) => (
            <div
              key={c.level}
              className="lat-col"
              style={{ left: c.x, width: c.w }}
            >
              {listed(c.level, lang)}
              <span>
                {L(lang, ` · ${c.n}通り`, ` · ${c.n} set${c.n > 1 ? "s" : ""}`)}
              </span>
            </div>
          ))}
          {order.map((s) => {
            const b = lay.boxes.get(s.key)!;
            // With one parent, the drugs it lacks are the ones this set adds.
            const parent =
              s.parents.length === 1 ? by.get(s.parents[0]) : undefined;
            const card = cardModel(
              s,
              l,
              (ids) => byName(ids, records, lang),
              MAX,
            );
            return (
              <button
                key={s.key}
                className={[
                  "lat-card",
                  s.key === focusSet && "focus",
                  s.key === selected && "picked",
                  twinOf.has(s.key) && "pair",
                  lit && !lit.has(s.key) && !twinOf.has(s.key) && "dim",
                ]
                  .filter(Boolean)
                  .join(" ")}
                style={{ left: b.x, top: b.y, width: b.w, height: b.h }}
                aria-pressed={s.key === selected}
                aria-label={L(
                  lang,
                  `${drugs(s, lang, names)}、記録${s.members.length}件`,
                  `${drugs(s, lang, names)}, ${s.members.length} record${s.members.length > 1 ? "s" : ""}`,
                )}
                onMouseEnter={() => setHover(s.key)}
                onFocus={() => setHover(s.key)}
                onBlur={() => setHover(undefined)}
                onClick={() => onSelect(s.key)}
              >
                <span className="lat-drugs">
                  {s.drugs.map((d, i) => (
                    <span
                      key={s.keys[i]}
                      className={
                        parent && !parent.keys.includes(s.keys[i]) ? "add" : ""
                      }
                      title={d}
                    >
                      <DrugName ja={d} lang={lang} names={names} />
                    </span>
                  ))}
                </span>
                <span className="lat-rings">
                  {card.shown.map((id) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={id}
                      src={rings.get(id)}
                      width={RING}
                      height={RING}
                      alt=""
                      title={`${recName(records.get(id)!, lang)} · ${cycle(records.get(id)!, lang)}`}
                      className={id === focusRecord ? "me" : ""}
                    />
                  ))}
                  {card.more > 0 && <b>+{card.more}</b>}
                </span>
                {card.warn.length > 0 && (
                  <span
                    className="lat-flag"
                    title={L(
                      lang,
                      "読み取りを補った、または読み取れなかった記録を含みます",
                      "Includes a record whose dosing text was repaired or not fully read",
                    )}
                  >
                    !
                  </span>
                )}
              </button>
            );
          })}
          {lit &&
            paths.filter(on).map((p) => (
              <span
                key={p.from + ">" + p.to}
                className="lat-label"
                style={{ left: p.x, top: p.y }}
              >
                + <DrugList list={p.added} lang={lang} names={names} />
              </span>
            ))}
        </div>
      </div>
    </div>
  );
}

// The drawer for one combination: its records, then the combinations it
// links to and any listed with the same agents as another product.
export function LatticePanel({
  lattice: l,
  records,
  set,
  focusRecord,
  lang,
  names,
  onSelect,
  onOpen,
}: {
  lattice: Lattice;
  records: Map<string, Found>;
  set: string;
  focusRecord?: string;
  lang: Lang;
  names?: Names;
  onSelect: (key: string) => void;
  onOpen: (id: string) => void;
}) {
  const by = new Map(l.sets.map((s) => [s.key, s]));
  const s = by.get(set);
  if (!s) return null;
  const parents = s.parents.map((k) => by.get(k)!);
  const children = s.children.map((k) => ({
    c: by.get(k)!,
    added: l.links.find((x) => x.from === set && x.to === k)?.added || [],
  }));
  const twins = l.twins
    .filter((t) => t.a === set || t.b === set)
    .map((t) => ({ kind: t.kind, t: by.get(t.a === set ? t.b : t.a)! }));
  const n = s.members.length;
  return (
    <>
      <div className="chiprow">
        <span className="badge" style={{ "--c": "#6d4aa8" } as never}>
          {L(lang, "薬剤の組み合わせ", "Drug combination")}
        </span>
      </div>
      <h2>
        <DrugList list={s.drugs} lang={lang} names={names} />
      </h2>
      <p className="alt">
        {listed(s.level, lang)}
        {combined(s) &&
          L(
            lang,
            "（配合剤を1剤と数えます）",
            " (the combined product counts as one)",
          )}
        {L(lang, ` · 記録${n}件`, ` · ${plural(n, "record")}`)}
      </p>
      <h4>{L(lang, "この組み合わせの記録", "Records listing these drugs")}</h4>
      <div className="list">
        {byName(s.members, records, lang).map((id) => {
          const f = records.get(id)!;
          return (
            <button
              key={id}
              className={"row lat-rec" + (id === focusRecord ? " me" : "")}
              title={L(lang, "この記録を中心に表示", "Center on this record")}
              onClick={() => onOpen(id)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={glyphUri(f)} width={40} height={40} alt="" />
              <span>
                {recName(f, lang)}
                <small>
                  {cycle(f, lang)} · {emetic(f.schedule.emetic, lang)}
                </small>
                <small className="lat-doses">
                  {f.schedule.components.map((c, i) => (
                    <Fragment key={i}>
                      {i > 0 && " / "}
                      <DrugName ja={c.drug} lang={lang} names={names} />
                      {c.dose && " " + c.dose}
                    </Fragment>
                  ))}
                </small>
                {/* Remarks can name drugs the dosing leaves out, such as a
                    G-CSF, and are often all that tells two records apart. */}
                {f.schedule.extras.length > 0 && (
                  <small className="lat-extras">
                    {L(lang, "備考の薬剤：", "In remarks: ")}
                    {remarkDrugs(f.schedule.extras, lang, names)}
                  </small>
                )}
                {f.schedule.remarks && (
                  <small className="lat-remarks" title={f.schedule.remarks}>
                    {L(lang, "備考：", "Remarks: ")}
                    {f.schedule.remarks}
                  </small>
                )}
                {flags(l, id, lang).map((x) => (
                  <small key={x} className="warntext">
                    {x}
                  </small>
                ))}
              </span>
            </button>
          );
        })}
      </div>
      {parents.length > 0 && (
        <>
          <h4>
            {L(
              lang,
              "含まれる組み合わせ（薬剤が少ない）",
              "Smaller listed combinations inside it",
            )}
          </h4>
          <div className="chips">
            {parents.map((p) => (
              <button key={p.key} onClick={() => onSelect(p.key)}>
                <span>
                  <DrugList list={p.drugs} lang={lang} names={names} />
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      {children.length > 0 && (
        <>
          <h4>
            {L(
              lang,
              "これを含む組み合わせ（薬剤が多い）",
              "Larger listed combinations containing it",
            )}
          </h4>
          <div className="chips">
            {children.map(({ c, added }) => (
              <button
                key={c.key}
                title={drugs(c, lang, names)}
                onClick={() => onSelect(c.key)}
              >
                <span>
                  + <DrugList list={added} lang={lang} names={names} />
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      {twins.length > 0 && (
        <>
          <h4>
            {L(
              lang,
              "要確認：成分が同じで製品が異なる",
              "Check: same agents, different product",
            )}
          </h4>
          <div className="chips">
            {twins.map(({ kind, t }) => (
              <button
                key={t.key}
                className="lat-twin"
                onClick={() => onSelect(t.key)}
              >
                <span>
                  <DrugList list={t.drugs} lang={lang} names={names} />
                </span>
                <small>
                  {kind === "combined"
                    ? L(lang, "配合剤と単剤", "Combined product vs separate")
                    : L(lang, "製剤の違い", "Other formulation")}
                </small>
              </button>
            ))}
          </div>
          <p className="caveat">
            {L(
              lang,
              "出典では別々に記載されています。この図は同等とはみなしていません。原本で確認してください。",
              "The source lists these separately. The lattice does not treat them as equivalent; check the originals.",
            )}
          </p>
        </>
      )}
      <p className="caveat">
        {L(
          lang,
          "参照用です。組み合わせ同士の包含関係を示すだけで、治療の順序や推奨ではありません。同じ薬剤でも、用量・日程・適応は記録ごとに異なります。備考にだけ書かれた薬剤は組み合わせに含めず、上の記録ごとに表示しています。",
          "Reference only. Containment between listed combinations is not a treatment sequence or a recommendation, and records with the same drugs differ in dose, schedule and indication. Drugs named only in remarks are not part of the combination; they are listed with each record above.",
        )}
      </p>
    </>
  );
}
