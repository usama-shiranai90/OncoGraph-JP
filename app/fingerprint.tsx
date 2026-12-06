// The schedule ring in the drawer, and a ring-to-ring comparison for pinned
// regimens. Drawn from extracted PDF text, so every view says where it came
// from and what it could not read.
import { Fragment } from "react";
import type { Lang } from "./i18n";
import {
  diffSchedules,
  type Component,
  type Emetic,
  type Extra,
  type ExtraRow,
  type Row,
  type Schedule,
} from "../lib/schedule";
import { english, type English } from "../lib/names";
import {
  emeticColor,
  gcsfColor,
  gcsfOf,
  ownTracks,
  ring,
  runs,
  trackColors,
  type Found,
  type Shape,
} from "./ring";

export type Names = Map<string, English> | null | undefined;
const L = (lang: Lang, ja: string, en: string) => (lang === "ja" ? ja : en);
const cycleLabel = (s: Schedule, lang: Lang) =>
  s.cycle ? s.cycle + L(lang, "日", " d") : "?";
const dayText = (list: number[], lang: Lang) => {
  const r = runs(list)
    .map(([a, b]) => (a === b ? String(a) : a + "–" + b))
    .join(", ");
  return L(lang, r + "日目", "day " + r);
};
const days = (x: Component, lang: Lang) => dayText(x.days, lang);
const route = (x: Component, lang: Lang) =>
  ({
    iv: L(lang, "点滴・静注", "IV"),
    infusion: x.hours
      ? L(lang, `持続静注 ${x.hours}時間`, `${x.hours}-h continuous IV`)
      : L(lang, "持続静注", "Continuous IV"),
    oral: L(lang, "経口", "Oral"),
    sc: L(lang, "皮下注", "SC"),
    unknown: L(lang, "経路の記載なし", "No route stated"),
  })[x.route];
const emetic = (e: Emetic | null, lang: Lang) =>
  e
    ? {
        high: L(lang, "高度", "High"),
        moderate: L(lang, "中等度", "Moderate"),
        low: L(lang, "軽度", "Low"),
        minimal: L(lang, "最小度", "Minimal"),
      }[e]
    : L(lang, "記載なし", "Not stated");

// A drug's name in the reader's language, as text. English keeps the
// printed Japanese name for the tooltip.
export function drugText(ja: string, lang: Lang, names?: Names) {
  return lang === "ja" ? ja : english(ja, names)?.en || ja;
}

// A drug's name in the reader's language. Kyushu PDFs print Japanese names
// only, so an English name comes from the workbook, RxNorm or, failing
// both, the app's own list, which the tooltip says needs checking.
export function DrugName({
  ja,
  printed,
  lang,
  names,
}: {
  ja: string;
  // The name as the source prints it, when it differs (イメンド).
  printed?: string;
  lang: Lang;
  names?: Names;
}) {
  const shown = printed && printed !== ja ? printed : ja;
  if (lang === "ja")
    return <>{printed && printed !== ja ? `${printed}（${ja}）` : ja}</>;
  const e = english(ja, names);
  if (!e) return <span title={shown}>{shown}</span>;
  const from =
    e.source === "app"
      ? "English name supplied by OncoGraph, not by a source: check it before relying on it"
      : e.source === "Workbook"
        ? "English name from the workbook"
        : "English name from RxNorm";
  return (
    <span
      className={e.source === "app" ? "en-name app" : "en-name"}
      title={`${shown} · ${from}`}
    >
      {e.en}
    </span>
  );
}

// Several drug names joined by "+", each marked as DrugName marks it. Inside
// a button, which is a flex box, wrap it in one span: otherwise each name is
// a flex item of its own and can break mid-word.
export function DrugList({
  list,
  lang,
  names,
}: {
  list: string[];
  lang: Lang;
  names?: Names;
}) {
  return (
    <>
      {list.map((ja, i) => (
        <Fragment key={ja + i}>
          {i > 0 && " + "}
          <DrugName ja={ja} lang={lang} names={names} />
        </Fragment>
      ))}
    </>
  );
}

const roleOf = (x: Extra, lang: Lang) =>
  x.gcsf
    ? "G-CSF"
    : x.role === "antiemetic"
      ? L(lang, "制吐剤", "Antiemetic")
      : x.role === "premedication"
        ? L(lang, "前投薬", "Premedication")
        : x.kind === "regimen"
          ? L(lang, "レジメン薬", "Regimen drug")
          : null;

// Why a remark drug has no day on the ring.
const why = (x: Extra, s: Schedule, lang: Lang) =>
  x.gcsf
    ? {
        with: L(lang, "このレジメンと併用", "Given with this regimen"),
        device: L(lang, "ボディーポッドで投与", "Given by on-body injector"),
        eligible: L(
          lang,
          "一次予防投与の対象レジメン",
          "Regimen eligible for primary prophylaxis",
        ),
      }[x.gcsf]
    : x.condition === "optional"
      ? L(lang, "任意", "Optional")
      : x.condition === "conditional"
        ? L(lang, "条件付き", "Conditional")
        : x.timed
          ? L(
              lang,
              "日付は本文で確認（前日など）",
              "Timing in the text (such as the day before)",
            )
          : x.past.length
            ? L(
                lang,
                `${dayText(x.past, lang)}（図の${s.span}日より後）`,
                `${dayText(x.past, lang)}, after this ring's ${s.span} days`,
              )
            : L(lang, "日付の記載なし", "No day stated");

// What the remarks state for a drug, for the comparison table.
const stated = (x: Extra, s: Schedule, lang: Lang) => {
  const parts: string[] = [];
  if (x.daily) parts.push(L(lang, "連日", "every day"));
  if (x.days.length) parts.push(dayText(x.days, lang));
  if (x.onward)
    parts.push(L(lang, `${x.onward}日目以降`, `day ${x.onward} onward`));
  const base = parts.length ? parts.join(", ") : why(x, s, lang);
  return x.condition && parts.length ? `${base} (${why(x, s, lang)})` : base;
};

// Remark drugs listed beside the ring without a day on it: undated, timed
// against something else, optional, conditional or a G-CSF. A dosed drug
// whose remark adds nothing is left to its own track.
const undrawn = (s: Schedule) =>
  s.extras.filter(
    (x) =>
      !x.add.length &&
      (x.track === null || x.condition || x.timed || x.past.length),
  );

const gcsfNote = (s: Schedule, lang: Lang) => {
  const g = gcsfOf(s);
  return g
    ? g.gcsf === "eligible"
      ? L(lang, "G-CSF対象", "G-CSF elig.")
      : "+G-CSF"
    : undefined;
};

export function RingSvg({
  shapes,
  size,
  title,
}: {
  shapes: Shape[];
  size: number;
  title: string;
}) {
  return (
    <svg
      className="sched-svg"
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={title}
    >
      {shapes.map((s, i) => {
        if (s.t === "text")
          return (
            <text
              key={i}
              x={s.x}
              y={s.y}
              fontSize={s.size}
              fill={s.fill}
              fontWeight={s.bold ? 700 : 400}
              textAnchor="middle"
              dominantBaseline="central"
            >
              {s.s}
            </text>
          );
        const paint = {
          fill: s.fill,
          stroke: s.stroke,
          strokeWidth: s.stroke ? (s.w ?? 1) : undefined,
          strokeDasharray: s.dash,
          opacity: s.o,
        };
        const tip = s.tip ? <title>{s.tip}</title> : null;
        return s.t === "circle" ? (
          <circle key={i} cx={s.cx} cy={s.cy} r={s.r} {...paint}>
            {tip}
          </circle>
        ) : (
          <path key={i} d={s.d} strokeLinecap={s.cap} {...paint}>
            {tip}
          </path>
        );
      })}
    </svg>
  );
}

// One small sample per mark present, so the key only explains what is drawn.
function Key({ s, lang, names }: { s: Schedule; lang: Lang; names?: Names }) {
  const present = new Set(s.components.map((x) => x.route));
  // English names the app supplied itself are underlined with dots.
  const supplied =
    lang === "en" &&
    [...s.components.map((x) => x.drug), ...s.extras.map((x) => x.key)].some(
      (ja) => english(ja, names)?.source === "app",
    );
  const c = "#5c5c63";
  const items: [string, string, React.ReactNode][] = [
    [
      "iv",
      L(lang, "注射の日", "Injection day"),
      <circle key="iv" cx="9" cy="6" r="4" fill={c} />,
    ],
    [
      "sc",
      L(lang, "皮下注", "SC"),
      <path key="sc" d="M9 1L14 6L9 11L4 6Z" fill={c} />,
    ],
    [
      "oral",
      L(lang, "内服の期間", "Oral days"),
      <path key="oral" d="M1 6H17" stroke={c} strokeWidth="5" />,
    ],
    [
      "infusion",
      L(lang, "持続静注", "Continuous IV"),
      <path
        key="inf"
        d="M3 6H16"
        stroke={c}
        strokeWidth="3"
        strokeLinecap="round"
      />,
    ],
    [
      "unknown",
      L(lang, "経路不明", "Route not stated"),
      <circle
        key="un"
        cx="9"
        cy="6"
        r="3.5"
        fill="white"
        stroke={c}
        strokeWidth="1.4"
      />,
    ],
  ];
  return (
    <ul className="sched-key">
      {items
        .filter(([k]) => present.has(k as Component["route"]))
        .map(([k, label, mark]) => (
          <li key={k}>
            <svg viewBox="0 0 18 12" aria-hidden="true">
              {mark}
            </svg>
            {label}
          </li>
        ))}
      {s.extras.some((x) => x.add.length > 0) && (
        <li>
          <svg viewBox="0 0 18 12" aria-hidden="true">
            <path
              d="M1 6H17"
              stroke={c}
              strokeWidth="3.5"
              strokeDasharray="3 2"
            />
          </svg>
          {L(lang, "破線＝備考に記載の日", "Dashed = days stated in remarks")}
        </li>
      )}
      <li>
        <svg viewBox="0 0 18 12" aria-hidden="true">
          <path
            d="M1 6H17"
            stroke={s.emetic ? emeticColor[s.emetic] : "#dcd3d7"}
            strokeWidth="4"
          />
        </svg>
        {L(lang, "外周＝催吐リスク", "Outer band = emetic risk")}
      </li>
      {supplied && (
        <li>
          <span className="en-name app">Name</span>= English name from
          OncoGraph&apos;s own list, not a source: check it
        </li>
      )}
    </ul>
  );
}

function notes(f: Found, lang: Lang, names?: Names) {
  const s = f.schedule,
    out: string[] = [];
  if (f.workbookCycle && s.cycle && f.workbookCycle !== s.cycle)
    out.push(
      L(
        lang,
        `周期が一致しません：ワークブック ${f.workbookCycle}日、九州大学病院 ${s.cycle}日。`,
        `Cycle mismatch: the workbook says ${f.workbookCycle} days, the Kyushu record ${s.cycle} days.`,
      ),
    );
  const nm = (ja: string) => drugText(ja, lang, names);
  for (const w of s.warnings)
    out.push(
      w.kind === "beyond"
        ? L(
            lang,
            `${w.drug}：${w.day}日目まで投与があり、記載の${w.cycle}日周期を超えています。図は${s.span}日分に広げ、破線で周期の終わりを示しています。`,
            `${nm(w.drug)}: dosing runs to day ${w.day}, past the stated ${w.cycle}-day cycle. The ring spans ${s.span} days and the dashed line marks the cycle end.`,
          )
        : w.kind === "unparsed"
          ? L(lang, `描画できない行：${w.line}`, `Not drawn: ${w.line}`)
          : w.kind === "remarkOnly"
            ? L(
                lang,
                `${w.drug}：投与内容になく、備考にだけ記載のある抗がん薬です。原本で確認してください。`,
                `${nm(w.drug)}: an anticancer drug named only in the remarks, not in the dosing lines. Check the original.`,
              )
            : L(
                lang,
                `投与間隔の記載がないため、${s.span}日分で描画しています。`,
                `No interval stated; the ring spans ${s.span} days.`,
              ),
    );
  for (const x of s.components)
    if (x.note)
      out.push(
        x.note === "repaired"
          ? L(
              lang,
              `${x.drug}：PDFで改行された行をつなぎ直し、${x.hours}時間の持続静注として描画しています。`,
              `${nm(x.drug)}: the line was wrapped in the PDF; drawn after rejoining it as a ${x.hours}-hour continuous infusion.`,
            )
          : x.note === "trailing"
            ? L(
                lang,
                `${x.drug}：日付の後の「${x.rest}」は解釈していません。`,
                `${nm(x.drug)}: text after the days was not interpreted: “${x.rest}”.`,
              )
            : L(
                lang,
                `${x.drug}：投与経路の記載がありません（白抜きの印）。`,
                `${nm(x.drug)}: no route stated (hollow marks).`,
              ),
      );
  for (const x of s.extras)
    if (x.add.length && x.past.length)
      out.push(
        L(
          lang,
          `${x.printed}：備考の${dayText(x.past, lang)}は図の${s.span}日より後のため描いていません。`,
          `${nm(x.key)}: remark days after this ring's ${s.span} days are not drawn (${dayText(x.past, lang)}).`,
        ),
      );
  return out;
}

function Source({ f, lang }: { f: Found; lang: Lang }) {
  const page = f.from.line,
    doc = f.from.raw?.document || f.from.filename || "";
  return (
    <p className="sched-src">
      {L(
        lang,
        `九州大学病院PDF「${doc}」${page}頁の抽出テキストから描いた参照図です。処方やレジメン作成には使わず、原本で確認してください。`,
        `Reference drawing from text extracted from page ${page} of “${doc}” (Kyushu University Hospital). Not for prescribing or building regimens; check the original.`,
      )}{" "}
      {f.from.url && (
        <a href={f.from.url + "#page=" + page} target="_blank" rel="noreferrer">
          {L(lang, "原本の頁を開く ↗", "Open the source page ↗")}
        </a>
      )}
    </p>
  );
}

// Both sides of a comparison, each with its own page link.
function Sources({ a, b, lang }: { a: Found; b: Found; lang: Lang }) {
  const cite = (f: Found, who: string) => {
    const page = f.from.line,
      doc = f.from.raw?.document || f.from.filename || "";
    return (
      <li>
        <b>{who}</b> {L(lang, `「${doc}」${page}頁`, `“${doc}”, page ${page}`)}
        {f.borrowed &&
          L(lang, "（推定リンク経由）", " (via an inferred link)")}{" "}
        {f.from.url && (
          <a
            href={f.from.url + "#page=" + page}
            target="_blank"
            rel="noreferrer"
          >
            {L(lang, "原本 ↗", "Source ↗")}
          </a>
        )}
      </li>
    );
  };
  return (
    <div className="sched-src">
      <ul className="sched-cite">
        {cite(a, L(lang, "固定", "Pinned"))}
        {cite(b, L(lang, "現在", "Current"))}
      </ul>
      {L(
        lang,
        "九州大学病院PDFの抽出テキストから描いた参照図です。処方やレジメン作成には使わず、原本で確認してください。",
        "Reference drawings from text extracted from Kyushu University Hospital PDFs. Not for prescribing or building regimens; check the originals.",
      )}
    </div>
  );
}

// The remarks in full, as the PDF prints them: what the ring draws from
// them is only what they state plainly.
function Remarks({ text, lang }: { text: string; lang: Lang }) {
  return (
    <details className="sched-remarks" open={text.length < 160}>
      <summary>{L(lang, "備考（原文）", "Remarks as printed")}</summary>
      <p lang="ja">{text}</p>
    </details>
  );
}

export function ScheduleCard({
  found,
  lang,
  names,
  size = 248,
}: {
  found: Found;
  lang: Lang;
  names?: Names;
  size?: number;
}) {
  const s = found.schedule,
    list = notes(found, lang, names),
    own = ownTracks(s),
    rest = undrawn(s);
  return (
    <section className="sched">
      <h4>{L(lang, "投与スケジュール図", "Schedule ring")}</h4>
      {found.borrowed && (
        <p className="caveat">
          {L(
            lang,
            `このワークブックのレジメンには日単位の記載がありません。推定リンク（同一頁・同名）でつながる九州大学病院の記録「${found.from.ja}」から描いています。`,
            `This workbook regimen has no day-level schedule. The ring is drawn from the Kyushu record “${found.from.ja}”, linked by an inferred same-page-and-name match.`,
          )}
        </p>
      )}
      <div className="sched-ring">
        <RingSvg
          shapes={ring(s, {
            size,
            label: cycleLabel(s, lang),
            note: gcsfNote(s, lang),
            ghost: found.borrowed,
            extras: true,
          })}
          size={size}
          title={L(
            lang,
            `${cycleLabel(s, lang)}周期の投与スケジュール`,
            `Schedule over a ${s.cycle ?? "?"}-day cycle`,
          )}
        />
      </div>
      <Key s={s} lang={lang} names={names} />
      <ol className="sched-tracks">
        {s.components.map((x, i) => {
          const more = s.extras.filter((e) => e.track === i && e.add.length);
          return (
            <li key={i} title={x.line}>
              <i style={{ background: trackColors[i % trackColors.length] }} />
              <span>
                <b>
                  <DrugName ja={x.drug} lang={lang} names={names} />
                </b>{" "}
                {x.dose}
                <small>
                  {route(x, lang)} · {days(x, lang)}
                  {more.map((e) => (
                    <span
                      key={e.key}
                      className="sched-more"
                      title={e.text.join("\n")}
                    >
                      {" · "}
                      {L(lang, "備考", "remarks")} {dayText(e.add, lang)}
                    </span>
                  ))}
                </small>
              </span>
            </li>
          );
        })}
        {own.map((x, j) => {
          const i = s.components.length + j,
            role = roleOf(x, lang);
          return (
            <li key={"+" + x.key} className="remark" title={x.text.join("\n")}>
              <i
                className="dashed"
                style={{ color: trackColors[i % trackColors.length] }}
              />
              <span>
                <b>
                  <DrugName
                    ja={x.key}
                    printed={x.printed}
                    lang={lang}
                    names={names}
                  />
                </b>
                {role && <span className="tag">{role}</span>}
                <small>
                  {L(lang, "備考より", "From remarks")} · {dayText(x.add, lang)}
                </small>
              </span>
            </li>
          );
        })}
      </ol>
      {rest.length > 0 && (
        <div className="sched-extra">
          <h5>
            {L(
              lang,
              "備考に記載のある薬剤（日付は図にありません）",
              "Also named in remarks, with no day on the ring",
            )}
          </h5>
          <ul>
            {rest.map((x) => {
              const role = roleOf(x, lang);
              return (
                <li
                  key={x.key}
                  className={x.gcsf ? "gcsf" : undefined}
                  style={
                    x.gcsf
                      ? ({ "--g": gcsfColor } as React.CSSProperties)
                      : undefined
                  }
                  title={x.text.join("\n")}
                >
                  <b>
                    <DrugName
                      ja={x.key}
                      printed={x.printed}
                      lang={lang}
                      names={names}
                    />
                  </b>
                  {role && <span className="tag">{role}</span>}
                  <small>{why(x, s, lang)}</small>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <p className="sched-emetic">
        {L(lang, "催吐リスク", "Emetic risk")}
        <span
          style={
            {
              "--e": s.emetic ? emeticColor[s.emetic] : "#dcd3d7",
            } as React.CSSProperties
          }
        >
          {emetic(s.emetic, lang)}
        </span>
      </p>
      {list.length > 0 && (
        <ul className="sched-notes">
          {list.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      {s.remarks && <Remarks text={s.remarks} lang={lang} />}
      <Source f={found} lang={lang} />
    </section>
  );
}

// A regimen's ring shown large beside its card on the map, where the glyph
// is too small to read day marks. It follows the pointer, so it never takes
// a click.
export function RingPeek({
  found,
  name,
  lang,
  names,
  x,
  y,
}: {
  found: Found;
  name: string;
  lang: Lang;
  names?: Names;
  x: number;
  y: number;
}) {
  const s = found.schedule,
    size = 196;
  const drugs = [...new Set(s.components.map((c) => c.drug))];
  return (
    <div className="peek" style={{ left: x, top: y }} aria-hidden="true">
      <RingSvg
        shapes={ring(s, {
          size,
          label: cycleLabel(s, lang),
          note: gcsfNote(s, lang),
          ghost: found.borrowed,
          extras: true,
        })}
        size={size}
        title={name}
      />
      <b>{name}</b>
      <small>
        <DrugList list={drugs} lang={lang} names={names} /> ·{" "}
        {L(lang, "催吐リスク", "Emetic risk")} {emetic(s.emetic, lang)}
      </small>
      {found.borrowed && (
        <small className="muted">
          {L(
            lang,
            "九州大学病院の記録から（推定リンク）",
            "From the linked Kyushu record",
          )}
        </small>
      )}
    </div>
  );
}

const status = (r: { status: Row["status"] }, lang: Lang) =>
  ({
    same: L(lang, "同じ", "Same"),
    changed: L(lang, "変更", "Changed"),
    added: L(lang, "現在のみ", "Current only"),
    removed: L(lang, "固定側のみ", "Pinned only"),
  })[r.status];

function describe(r: Row, lang: Lang) {
  const one = (list: Component[]) =>
    list
      .map((x) => `${x.dose} · ${route(x, lang)} · ${days(x, lang)}`)
      .join(" / ");
  if (r.status === "added") return one(r.b);
  if (r.status !== "changed") return one(r.a);
  const pick = (list: Component[], f: (x: Component) => string) =>
    [...new Set(list.map(f))].join(" / ");
  const parts: string[] = [];
  const field = (name: string, f: (x: Component) => string) =>
    parts.push(`${name} ${pick(r.a, f)} → ${pick(r.b, f)}`);
  if (r.changes.includes("dose")) field(L(lang, "用量", "Dose"), (x) => x.dose);
  if (r.changes.includes("days"))
    field(
      L(lang, "投与日", "Days"),
      (x) => days(x, lang) + (x.hours ? ` (${x.hours}h)` : ""),
    );
  if (r.changes.includes("route"))
    field(L(lang, "経路", "Route"), (x) => route(x, lang));
  return parts.join("; ");
}

function describeExtra(r: ExtraRow, a: Schedule, b: Schedule, lang: Lang) {
  if (r.status === "changed")
    return `${stated(r.a!, a, lang)} → ${stated(r.b!, b, lang)}`;
  return r.b ? stated(r.b, b, lang) : stated(r.a!, a, lang);
}

export function ScheduleDiff({
  a,
  b,
  aName,
  bName,
  lang,
  names,
}: {
  a: Found;
  b: Found;
  aName: string;
  bName: string;
  lang: Lang;
  names?: Names;
}) {
  const d = diffSchedules(a.schedule, b.schedule);
  const match =
    d.cycle[0] === d.cycle[1] &&
    d.emetic[0] === d.emetic[1] &&
    d.remarks[0] === d.remarks[1] &&
    d.rows.every((r) => r.status === "same") &&
    d.extras.every((r) => r.status === "same");
  // Fade unchanged drugs so changes stand out, unless nothing changed.
  const focus = match
    ? undefined
    : new Map([
        ...d.rows.map((r) => [r.key, r.status] as const),
        ...d.extras.map((r) => ["+" + r.key, r.status] as const),
      ]);
  // One colour per drug across both rings, so the same drug reads the same.
  const colors = new Map([
    ...d.rows.map(
      (r, i) => [r.key, trackColors[i % trackColors.length]] as const,
    ),
    ...d.extras.map(
      (r, j) =>
        [
          "+" + r.key,
          trackColors[(d.rows.length + j) % trackColors.length],
        ] as const,
    ),
  ]);
  const size = 156;
  const side = (f: Found, title: string, who: string) => (
    <figure>
      <RingSvg
        shapes={ring(f.schedule, {
          size,
          scale: true,
          focus,
          colors,
          label: cycleLabel(f.schedule, lang),
          note: gcsfNote(f.schedule, lang),
          ghost: f.borrowed,
          extras: true,
        })}
        size={size}
        title={title}
      />
      <figcaption>
        <small>{who}</small>
        {title}
      </figcaption>
    </figure>
  );
  const fmt = (n: number | null) => (n ? n + L(lang, "日", " days") : "?");
  return (
    <div className="sched-diff">
      <h4>{L(lang, "スケジュール比較", "Schedule comparison")}</h4>
      <div className="sched-pair">
        {side(a, aName, L(lang, "固定", "Pinned"))}
        <span className="sched-arrow" aria-hidden="true">
          →
        </span>
        {side(b, bName, L(lang, "現在", "Current"))}
      </div>
      {(a.borrowed || b.borrowed) && (
        <p className="caveat">
          {L(
            lang,
            "外周が点線のリングは、日単位の記載がないワークブックのレジメンを、推定リンク（同一頁・同名）でつながる九州大学病院の記録から描いたものです。",
            "A ring with a dashed band is a workbook regimen without a day-level schedule, drawn from the Kyushu record linked to it by an inferred same-page-and-name match.",
          )}
        </p>
      )}
      {match ? (
        <p className="muted">
          {L(lang, "スケジュールは同一です。", "The schedules match.")}
        </p>
      ) : (
        <p className="muted">
          {L(
            lang,
            "変更のない薬剤は薄く表示しています。",
            "Unchanged drugs are drawn faintly.",
          )}
        </p>
      )}
      <table className="sched-rows">
        <tbody>
          <tr className={d.cycle[0] === d.cycle[1] ? "same" : "changed"}>
            <th>{L(lang, "周期", "Cycle")}</th>
            <td>
              {d.cycle[0] === d.cycle[1]
                ? fmt(d.cycle[1])
                : `${fmt(d.cycle[0])} → ${fmt(d.cycle[1])}`}
            </td>
          </tr>
          <tr className={d.emetic[0] === d.emetic[1] ? "same" : "changed"}>
            <th>{L(lang, "催吐リスク", "Emetic risk")}</th>
            <td>
              {d.emetic[0] === d.emetic[1]
                ? emetic(d.emetic[1], lang)
                : `${emetic(d.emetic[0], lang)} → ${emetic(d.emetic[1], lang)}`}
            </td>
          </tr>
          {d.rows.map((r) => (
            <tr key={r.key} className={r.status}>
              <th>
                <i style={{ background: colors.get(r.key) }} />
                <DrugName ja={r.drug} lang={lang} names={names} />
              </th>
              <td>
                <span className="chip">{status(r, lang)}</span>
                {describe(r, lang)}
              </td>
            </tr>
          ))}
          {/* Drugs the remarks name, such as a G-CSF or an antiemetic, are
              compared too: they are not part of either combination. */}
          {d.extras.length > 0 && (
            <tr className="group">
              <th colSpan={2}>
                {L(lang, "備考に記載の薬剤", "Named in remarks")}
              </th>
            </tr>
          )}
          {d.extras.map((r) => (
            <tr key={"+" + r.key} className={r.status}>
              <th>
                <i
                  className="dashed"
                  style={{ color: colors.get("+" + r.key) }}
                />
                <DrugName
                  ja={r.key}
                  printed={r.printed}
                  lang={lang}
                  names={names}
                />
              </th>
              <td>
                <span className="chip">{status(r, lang)}</span>
                {describeExtra(r, a.schedule, b.schedule, lang)}
              </td>
            </tr>
          ))}
          {(d.remarks[0] || d.remarks[1]) && (
            <tr className={d.remarks[0] === d.remarks[1] ? "same" : "changed"}>
              <th>{L(lang, "備考（原文）", "Remarks as printed")}</th>
              <td lang="ja">
                {d.remarks[0] === d.remarks[1]
                  ? d.remarks[1]
                  : `${d.remarks[0] || "—"} → ${d.remarks[1] || "—"}`}
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <Sources a={a} b={b} lang={lang} />
    </div>
  );
}
