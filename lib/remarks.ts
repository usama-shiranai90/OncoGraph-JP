// Reads the drugs a Kyushu record names in its remarks: supportive care such
// as a G-CSF, antiemetics or premedication, and regimen drugs whose
// instructions sit there instead of in the dosing lines. It adds nothing it
// cannot read. A day is taken only where the remark states it for that drug;
// anything timed against something else (the day before, a week before),
// optional or conditional stays undated, and the remark text goes with it.

export type Gcsf = "with" | "device" | "eligible";
export type Mention = {
  // Generic name. Matches the dosing key when the drug is also dosed.
  key: string;
  // As the remark prints it: イメンド, DEX, ジーラスタ…
  printed: string;
  // A regimen drug (an anticancer agent), or anything else named.
  kind: "regimen" | "other";
  // Days the remark states for this drug.
  days: number[];
  // "dayN以降": from this day on.
  onward?: number;
  // "連日": every day.
  daily: boolean;
  // Timed against something the ring cannot place, such as the day before
  // day 1 or a week before the first dose.
  timed: boolean;
  // Every mention is optional (任意, 必要に応じて) or conditional (場合,
  // 併用時, 可能, a later phase).
  condition?: "optional" | "conditional";
  // Only where the remark itself says 制吐剤 or 前投薬.
  role?: "antiemetic" | "premedication";
  // How a G-CSF is mentioned: given with the regimen (併用), by on-body
  // injector (ボディーポッド), or the regimen is eligible for it (対象).
  gcsf?: Gcsf;
  // The sentences it was read from.
  text: string[];
};

type Entry = { key: string; kind: Mention["kind"]; re: RegExp };
const word = (s: string) => `(?<![A-Za-z])(?:${s})(?![A-Za-z])`;
// Longest spellings first is not needed: overlapping matches are resolved
// in favour of the longer one (メチルプレドニゾロン over プレドニゾロン).
const LEXICON: Entry[] = (
  [
    ["ペグフィルグラスチム", "other", "ジーラスタ|ペグフィルグラスチム"],
    ["フィルグラスチム", "other", "(?<!ペグ)フィルグラスチム"],
    ["アプレピタント", "other", "(?<!プロ)イメンド|(?<!ホス)アプレピタント"],
    ["ホスアプレピタント", "other", "プロイメンド|ホスアプレピタント"],
    ["オランザピン", "other", "オランザピン"],
    ["グラニセトロン", "other", "カイトリル|グラニセトロン"],
    ["パロノセトロン", "other", "アロキシ|パロノセトロン"],
    [
      "デキサメタゾン",
      "other",
      "デカドロン|デキサメタゾン|レナデックス|" + word("DEX"),
    ],
    ["プレドニゾロン", "other", "プレドニゾロン|" + word("PSL")],
    ["メチルプレドニゾロン", "other", "メチルプレドニゾロン|" + word("mPSL")],
    ["ジフェンヒドラミン", "other", "レスタミン(?:コーワ)?|ジフェンヒドラミン"],
    ["クロルフェニラミン", "other", "ポララミン|クロルフェニラミン"],
    ["アセトアミノフェン", "other", "カロナール|アセトアミノフェン"],
    ["イブプロフェン", "other", "ブルフェン|イブプロフェン"],
    ["フェキソフェナジン", "other", "フェキソフェナジン"],
    ["モンテルカスト", "other", "モンテルカスト"],
    ["シアノコバラミン", "other", "シアノコバラミン|ビタミンB12"],
    ["葉酸", "other", "葉酸"],
    ["パンビタン", "other", "パンビタン"],
    ["アビキサバン", "other", "アビキサバン"],
    ["ロイコボリン", "other", "ロイコボリン"],
    ["カペシタビン", "regimen", "カペシタビン|" + word("Cape")],
    [
      "テガフール・ギメラシル・オテラシル",
      "regimen",
      "テガフール|(?<![A-Za-z0-9-])T?S-1(?![0-9])",
    ],
    ["トリフルリジン・チピラシル", "regimen", "トリフルリジン|TFTD"],
    ["シクロホスファミド", "regimen", "シクロホスファミド|" + word("CPA")],
    ["レンバチニブ", "regimen", "レンバチニブ|レンビマ"],
    ["アキシチニブ", "regimen", "アキシチニブ"],
    ["オラパリブ", "regimen", "オラパリブ"],
    ["ベネトクラクス", "regimen", "ベネトクラクス"],
    ["オシメルチニブ", "regimen", "オシメルチニブ"],
    ["レナリドミド", "regimen", "レナリドミド|" + word("LEN")],
    ["ポマリドミド", "regimen", "ポマリドミド|" + word("Pom")],
  ] as const
).map(([key, kind, re]) => ({ key, kind, re: new RegExp(re, "g") }));

const JP = /[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}ー]/u;
// Printed width: a full-width character counts twice.
const width = (s: string) =>
  [...s].reduce((n, c) => n + (c.charCodeAt(0) < 0x80 ? 1 : 2), 0);

// The PDF wraps long lines, sometimes inside a word (アプ / レピタント). A
// full line (the narrowest wrapped one is 127 wide, the widest short line
// 46) that breaks between two Japanese characters is joined; any other
// break, and one before a bullet, ends the item.
export function unwrap(text: string) {
  const lines = text.normalize("NFKC").split("\n");
  let out = lines[0] || "",
    last = out;
  for (const line of lines.slice(1)) {
    const b = line.trim()[0] || "";
    const wrapped =
      width(last) >= 100 &&
      JP.test(last.slice(-1)) &&
      JP.test(b) &&
      !"・※▼".includes(b);
    out += wrapped ? line.trim() : "\n" + line;
    last = line;
  }
  return out;
}

// Items: lines and bullets ("・LEN… ・DEX…"), each split into sentences.
export function items(text: string) {
  return unwrap(text)
    .split(/\n|(?:^|\s)(?=[・※▼])/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((item) =>
      item
        .split(/[。；]/)
        .map((s) => s.trim())
        .filter(Boolean),
    );
}

// "Day1夕からDay15朝まで" and "day1夕-day15朝" are one run of days.
const runText = (s: string) =>
  s.replace(
    /day\s*(\d{1,3})\s*[朝昼夕]?\s*(?:から|より|-|~)\s*、?\s*day\s*(\d{1,3})\s*[朝昼夕]?(?:まで)?/gi,
    "day$1-$2",
  );
const DAYS =
  /(?<![A-Za-z/])(?:day|d)\s*(\d{1,3}(?:\s*[-~]\s*\d{1,3})?(?:\s*[,、]\s*(?:day|d)?\s*\d{1,3}(?:\s*[-~]\s*\d{1,3})?)*)(\s*以降)?/gi;

export function dayList(expr: string) {
  const out = new Set<number>();
  for (const part of expr.split(/[,、]/)) {
    const m = /(\d{1,3})(?:\s*[-~]\s*(\d{1,3}))?/.exec(part);
    if (!m) continue;
    const a = +m[1],
      b = m[2] ? +m[2] : a;
    if (a < 1 || b < a || b - a > 180) continue;
    for (let d = a; d <= b; d++) out.add(d);
  }
  return [...out].sort((x, y) => x - y);
}

type Hit = {
  key: string;
  kind: Mention["kind"];
  at: number;
  end: number;
  printed: string;
};
function hits(s: string): Hit[] {
  const all: Hit[] = [];
  for (const e of LEXICON)
    for (const m of s.matchAll(e.re))
      all.push({
        key: e.key,
        kind: e.kind,
        at: m.index!,
        end: m.index! + m[0].length,
        printed: m[0],
      });
  // A match inside a longer one is part of that name.
  return all
    .filter(
      (h) =>
        !all.some(
          (o) =>
            o !== h &&
            o.at <= h.at &&
            o.end >= h.end &&
            o.end - o.at > h.end - h.at,
        ),
    )
    .sort((a, b) => a.at - b.at);
}
type Span = { days: number[]; onward?: number; at: number };
function spans(s: string): Span[] {
  return [...s.matchAll(DAYS)].map((m) => {
    const days = dayList(m[1]);
    return m[2]
      ? { days: days.slice(0, -1), onward: days[days.length - 1], at: m.index! }
      : { days, at: m.index! };
  });
}

const OPTIONAL = /任意|必要に応じ/;
// A condition, an alternative or a later phase: 場合, 併用時, 可能, 維持療法…
const CONDITIONAL = /場合|併用時|可能|使用条件|▼|移行|維持療法/;
const TIMED = /前日|前々日|翌日|翌々日|週間前|日前|日後|ヶ月|か月|カ月/;
// Said not to be given.
const NEGATED = /不要|不可|しない|せず|なし|禁忌/;

type Read = {
  key: string;
  kind: Mention["kind"];
  printed: string;
  days: number[];
  onward?: number;
  daily: boolean;
  timed: boolean;
  condition?: Mention["condition"];
  role?: Mention["role"];
  gcsf?: Gcsf;
  text: string;
};

// A sentence up to the end of the part ("、") that names a drug. A
// condition or a timing stated in a later part, such as an indication
// after the premedication, is about something else.
const upTo = (s: string, h: Hit) => {
  const cut = s.slice(h.end).search(/[、,]/);
  return cut < 0 ? s : s.slice(0, h.end + cut);
};
// The part of a sentence that names a drug, between the commas around it.
const partOf = (s: string, h: Hit) =>
  upTo(s, h).slice(
    Math.max(s.lastIndexOf("、", h.at), s.lastIndexOf(",", h.at)) + 1,
  );

// One sentence: which drugs it names, and the days it gives each of them.
function sentence(text: string, header: Mention["role"]): Read[] {
  const s = runText(text);
  const found = hits(s);
  if (!found.length) return [];
  const role =
    header ||
    (/制吐/.test(s)
      ? ("antiemetic" as const)
      : /前投薬/.test(s)
        ? ("premedication" as const)
        : undefined);
  const conditionOf = (h: Hit) => {
    const t = upTo(s, h);
    return OPTIONAL.test(t)
      ? ("optional" as const)
      : CONDITIONAL.test(t)
        ? ("conditional" as const)
        : undefined;
  };
  const timedOf = (h: Hit) => TIMED.test(upTo(s, h));
  const plain = (h: Hit) => !conditionOf(h) && !timedOf(h);
  const daily = /連日/.test(s);
  const runs = spans(s);
  const given = new Map<Hit, Span[]>();
  if (runs.length) {
    const keys = new Set(found.map((h) => h.key));
    if (keys.size === 1 || runs.length === 1)
      for (const h of found) given.set(h, runs);
    else {
      // Several drugs and several day lists: pair them within the parts of
      // the sentence ("オランザピン5mg(day1-5)、デカドロン8mg(day2-4)").
      // A part with days but no drug continues the drug before it.
      let last: Hit | undefined;
      let at = 0;
      for (const part of s.split(/(?<=[、,])/)) {
        const from = at,
          to = at + part.length;
        at = to;
        const hs = found.filter((h) => h.at >= from && h.at < to);
        const rs = runs.filter((r) => r.at >= from && r.at < to);
        if (hs.length) last = hs[hs.length - 1];
        for (const h of hs.length ? hs : last ? [last] : [])
          if (rs.length) given.set(h, [...(given.get(h) || []), ...rs]);
      }
    }
  }
  const gcsf: Gcsf | undefined = /ボディーポッド/.test(s)
    ? "device"
    : /併用/.test(s)
      ? "with"
      : /対象/.test(s)
        ? "eligible"
        : undefined;
  // The ring and the panel say a G-CSF is given, or the regimen eligible
  // for one, only where the remark says so plainly: not where the drug's
  // own part of the sentence negates it, nor where the mention is optional
  // or conditional, which is how it is then listed.
  const gcsfFor = (h: Hit) =>
    h.key === "ペグフィルグラスチム" &&
    !conditionOf(h) &&
    !NEGATED.test(partOf(s, h))
      ? gcsf
      : undefined;
  return found.map((h) => {
    const rs = plain(h) ? given.get(h) || [] : [];
    const onward = rs.find((r) => r.onward)?.onward;
    const g = gcsfFor(h);
    return {
      key: h.key,
      kind: h.kind,
      printed: h.printed,
      days: [...new Set(rs.flatMap((r) => r.days))].sort((a, b) => a - b),
      ...(onward ? { onward } : {}),
      daily: daily && plain(h),
      timed: timedOf(h),
      condition: conditionOf(h),
      role,
      ...(g ? { gcsf: g } : {}),
      text,
    };
  });
}

const rank: Record<Gcsf, number> = { device: 3, with: 2, eligible: 1 };

export function readRemarks(text: string | null | undefined): Mention[] {
  if (!text) return [];
  const by = new Map<string, Mention>();
  for (const item of items(text)) {
    // "制吐剤：…" or "前投薬：…" heads a list that may run over sentences;
    // otherwise a role is said only of the sentence that says it.
    const head =
      /^・?(?:内服|経口)?(制吐剤|前投薬)(?:あり)?(?:\([^)]*\))?:/.exec(item[0]);
    const role = head
      ? head[1] === "制吐剤"
        ? ("antiemetic" as const)
        : ("premedication" as const)
      : undefined;
    for (const s of item)
      for (const r of sentence(s, role)) {
        const m = by.get(r.key);
        if (!m) {
          by.set(r.key, {
            key: r.key,
            printed: r.printed,
            kind: r.kind,
            days: r.days,
            ...(r.onward ? { onward: r.onward } : {}),
            daily: r.daily,
            timed: r.timed,
            ...(r.condition ? { condition: r.condition } : {}),
            ...(r.role ? { role: r.role } : {}),
            ...(r.gcsf ? { gcsf: r.gcsf } : {}),
            text: [r.text],
          });
          continue;
        }
        m.days = [...new Set([...m.days, ...r.days])].sort((a, b) => a - b);
        if (r.onward && (!m.onward || r.onward < m.onward)) m.onward = r.onward;
        m.daily ||= r.daily;
        m.timed ||= r.timed;
        // Conditional only if every mention is.
        if (!r.condition) delete m.condition;
        m.role ??= r.role;
        if (r.gcsf && (!m.gcsf || rank[r.gcsf] > rank[m.gcsf])) m.gcsf = r.gcsf;
        if (!m.text.includes(r.text)) m.text.push(r.text);
      }
  }
  return [...by.values()];
}
