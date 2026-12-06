// Turns the dosing lines extracted from one Kyushu University Hospital regimen
// block into a schedule that can be drawn. Reference only: every component
// keeps its source line, and anything the text does not state plainly is
// flagged instead of guessed. The source asks readers not to build regimens
// from its list, so nothing here is a prescription.
import { readRemarks, type Mention } from "./remarks";

export type Route = "iv" | "infusion" | "oral" | "sc" | "unknown";
export type Emetic = "high" | "moderate" | "low" | "minimal";
export type Note = "repaired" | "trailing" | "noRoute";
export type Component = {
  drug: string;
  // Normalised name, used to match the same drug across two regimens.
  key: string;
  dose: string;
  route: Route;
  routeText: string;
  days: number[];
  // Length of a continuous infusion, when the text gives one.
  hours?: number;
  line: string;
  note?: Note;
  // Text after the day list that was not interpreted.
  rest?: string;
};
export type Warning =
  | { kind: "beyond"; drug: string; day: number; cycle: number }
  | { kind: "unparsed"; line: string }
  | { kind: "noCycle" }
  // The remarks give a regimen drug the dosing lines do not list.
  | { kind: "remarkOnly"; drug: string };
// A drug the remarks name. Kept apart from the dosing components, so it
// never changes a drug combination, a comparison row or the ring's span.
export type Extra = Mention & {
  // The dosing track the drug already has, if it is also dosed.
  track: number | null;
  // Days the remark adds to what the dosing lines draw, within the span.
  add: number[];
  // Days it states after the span, which are not drawn.
  past: number[];
};
export type Schedule = {
  cycle: number | null;
  // Days drawn around the ring: the cycle, or longer if a dose falls after it.
  span: number;
  emetic: Emetic | null;
  components: Component[];
  warnings: Warning[];
  // Free text such as supportive drugs or the number of courses, shown in
  // full beside the ring so nothing in it is lost.
  remarks: string | null;
  extras: Extra[];
};

// Where each drug the remarks name goes: onto its own dosing track when it
// is dosed too, else onto a track of its own, and only on stated days.
export function extrasOf(
  mentions: Mention[],
  components: Component[],
  span: number,
): Extra[] {
  return mentions.map((m) => {
    const same = components
      .map((c, i) => [c, i] as const)
      .filter(([c]) => c.key.startsWith(m.key));
    const have = new Set(same.flatMap(([c]) => c.days));
    const stated = m.daily
      ? Array.from({ length: span }, (_, i) => i + 1)
      : [
          ...m.days,
          ...(m.onward
            ? Array.from(
                { length: Math.max(0, span - m.onward + 1) },
                (_, i) => m.onward! + i,
              )
            : []),
        ];
    const days = [...new Set(stated)].sort((a, b) => a - b);
    return {
      ...m,
      track: same.length ? same[0][1] : null,
      add: days.filter((d) => d <= span && !have.has(d)),
      past: days.filter((d) => d > span),
    };
  });
}

export const RAW = {
  interval: "投与間隔（日） / Interval (days)",
  emetic: "催吐リスク / Emetic risk",
  dosing: "投与内容（抽出・原本確認） / Dosing (extracted, check original)",
  remarks: "備考（抽出） / Remarks (extracted)",
} as const;

const emeticLevel: Record<string, Emetic> = {
  高度: "high",
  中等度: "moderate",
  軽度: "low",
  最小度: "minimal",
};

export function routeOf(text: string): Route {
  if (/持続/.test(text)) return "infusion";
  if (/経口|内服/.test(text)) return "oral";
  if (/皮下/.test(text)) return "sc";
  if (/静注|点滴|静脈/.test(text)) return "iv";
  return "unknown";
}

// Same drug across regimens: width, spacing and a hydrate suffix only.
// Formulation words such as (アルブミン懸濁型) stay, so nab-paclitaxel and
// paclitaxel never merge.
export const drugKey = (name: string) =>
  name
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .replace(/水和物$/, "");

const doseKey = (dose: string) =>
  dose.normalize("NFKC").replace(/\s+/g, "").toLowerCase();

// "day1-14,22-35" → [1…14, 22…35]. Returns null when there is no day list.
export function expandDays(expr: string) {
  const text = expr.normalize("NFKC").trim();
  const m = /^day\s*(\d[\d\s,、・~-]*)/i.exec(text);
  if (!m) return null;
  const days = new Set<number>();
  for (const part of m[1].split(/[,、・]/)) {
    const r = /^\s*(\d+)\s*(?:[~-]\s*(\d+))?\s*$/.exec(part);
    if (!r) continue;
    const a = +r[1],
      b = r[2] ? +r[2] : a;
    if (a < 1 || b < a || b - a > 180) continue;
    for (let d = a; d <= b; d++) days.add(d);
  }
  if (!days.size) return null;
  return {
    days: [...days].sort((x, y) => x - y),
    rest: text.slice(m[0].length).trim(),
  };
}

export function parseLine(line: string): Component | null {
  const parts = line.split(" · ").map((p) => p.trim());
  let drug: string,
    dose: string,
    routeText: string,
    dayText: string,
    note: Note | undefined;
  if (parts.length >= 4) {
    [drug, dose, routeText] = parts;
    dayText = parts.slice(3).join(" · ");
  } else {
    // The extractor keeps lines without a route as plain text.
    const m = /^(.+?)\s+(\S*\d\S*)\s+(day.*)$/i.exec(line.trim());
    if (!m) return null;
    [, drug, dose, dayText] = m;
    routeText = "";
    note = "noRoute";
  }
  const d = expandDays(dayText);
  if (!d || !drug) return null;
  let rest = d.rest,
    hours: number | undefined;
  // A continuous infusion line wrapped in the PDF: "持続静注(46" + "day1時間)".
  const wrapped = /^持続静注\((\d+)$/.exec(routeText);
  if (wrapped && /^時間\)/.test(rest)) {
    hours = +wrapped[1];
    routeText = "持続静注(" + hours + "時間)";
    rest = rest.slice(3).trim();
    note = "repaired";
  } else {
    const h = /(\d+)\s*時間/.exec(routeText);
    if (h && /持続/.test(routeText)) hours = +h[1];
  }
  if (rest && !note) note = "trailing";
  return {
    drug,
    key: drugKey(drug),
    dose,
    route: routeOf(routeText),
    routeText,
    days: d.days,
    ...(hours ? { hours } : {}),
    line,
    ...(note ? { note } : {}),
    ...(rest ? { rest } : {}),
  };
}

// Last calendar day a component touches, counting infusion hours.
export const lastDay = (c: Component) =>
  Math.max(...c.days) + (c.hours ? Math.ceil(c.hours / 24) - 1 : 0);

export function parseSchedule(
  raw: Record<string, string> | undefined,
): Schedule | null {
  if (!raw?.[RAW.dosing]) return null;
  const dosing = raw[RAW.dosing];
  const n = parseInt(raw[RAW.interval] || "", 10);
  const cycle = n > 0 ? n : null;
  const components: Component[] = [],
    warnings: Warning[] = [];
  for (const line of dosing.split("\n").map((l) => l.trim())) {
    if (!line) continue;
    const c = parseLine(line);
    if (c) components.push(c);
    else warnings.push({ kind: "unparsed", line });
  }
  if (!cycle) warnings.push({ kind: "noCycle" });
  for (const c of components)
    if (cycle && lastDay(c) > cycle)
      warnings.push({
        kind: "beyond",
        drug: c.drug,
        day: lastDay(c),
        cycle,
      });
  const longest = Math.max(0, ...components.map(lastDay));
  const span = Math.max(cycle || 0, longest, cycle ? 0 : 7);
  const remarks = raw[RAW.remarks]?.trim() || null;
  const extras = extrasOf(readRemarks(remarks), components, span);
  for (const x of extras)
    if (x.kind === "regimen" && x.track === null && !x.condition)
      warnings.push({ kind: "remarkOnly", drug: x.printed });
  return {
    cycle,
    span,
    emetic: emeticLevel[raw[RAW.emetic] || ""] || null,
    components,
    warnings,
    remarks,
    extras,
  };
}

export type Change = "dose" | "days" | "route";
export type Row = {
  key: string;
  drug: string;
  status: "same" | "changed" | "added" | "removed";
  changes: Change[];
  a: Component[];
  b: Component[];
};
// A drug the remarks name, compared across the two schedules.
export type ExtraRow = {
  key: string;
  printed: string;
  status: Row["status"];
  a?: Extra;
  b?: Extra;
};
export type Diff = {
  cycle: [number | null, number | null];
  emetic: [Emetic | null, Emetic | null];
  remarks: [string | null, string | null];
  rows: Row[];
  extras: ExtraRow[];
};

// What a remark says about a drug, without its wording or the label
// (制吐剤, 前投薬) it was filed under.
const extraSig = (x: Extra) =>
  JSON.stringify([
    x.days,
    x.onward ?? null,
    x.daily,
    x.timed,
    x.condition ?? null,
    x.gcsf ?? null,
  ]);
export function diffExtras(a: Extra[], b: Extra[]): ExtraRow[] {
  const ma = new Map(a.map((x) => [x.key, x])),
    mb = new Map(b.map((x) => [x.key, x]));
  return [...new Set([...ma.keys(), ...mb.keys()])].map((key) => {
    const x = ma.get(key),
      y = mb.get(key);
    return {
      key,
      printed: (y || x)!.printed,
      status: !x
        ? "added"
        : !y
          ? "removed"
          : extraSig(x) === extraSig(y)
            ? "same"
            : "changed",
      ...(x ? { a: x } : {}),
      ...(y ? { b: y } : {}),
    };
  });
}

const sig = (list: Component[], f: (c: Component) => string) =>
  [...new Set(list.map(f))].sort().join("|");

// What changes from schedule a (pinned) to schedule b (current), per drug.
export function diffSchedules(a: Schedule, b: Schedule): Diff {
  const group = (s: Schedule) => {
    const m = new Map<string, Component[]>();
    for (const c of s.components) m.set(c.key, [...(m.get(c.key) || []), c]);
    return m;
  };
  const ga = group(a),
    gb = group(b);
  const keys = [...new Set([...ga.keys(), ...gb.keys()])];
  const rows = keys.map((key): Row => {
    const x = ga.get(key) || [],
      y = gb.get(key) || [];
    const drug = (x[0] || y[0]).drug;
    if (!x.length)
      return { key, drug, status: "added", changes: [], a: x, b: y };
    if (!y.length)
      return { key, drug, status: "removed", changes: [], a: x, b: y };
    const changes: Change[] = [];
    if (sig(x, (c) => doseKey(c.dose)) !== sig(y, (c) => doseKey(c.dose)))
      changes.push("dose");
    const days = (c: Component) => c.days.join(",") + "/" + (c.hours || "");
    if (sig(x, days) !== sig(y, days)) changes.push("days");
    if (sig(x, (c) => c.route) !== sig(y, (c) => c.route))
      changes.push("route");
    return {
      key,
      drug,
      status: changes.length ? "changed" : "same",
      changes,
      a: x,
      b: y,
    };
  });
  return {
    cycle: [a.cycle, b.cycle],
    emetic: [a.emetic, b.emetic],
    remarks: [a.remarks, b.remarks],
    rows,
    extras: diffExtras(a.extras, b.extras),
  };
}
