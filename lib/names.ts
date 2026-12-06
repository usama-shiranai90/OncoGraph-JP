// English names for drugs the Kyushu PDFs print in Japanese only. The
// sources come first: the workbook's own translation of an ingredient, then
// an RxNorm name reached through a translation match. A name neither source
// gives comes from the app's own list (drug-names.ts), and says so, so a
// reader knows which names a pharmacist has still to check.
import { APP_NAMES_JA } from "./drug-names";

export type NameSource = "Workbook" | "RxNorm" | "app";
export type NameRow = { ja: string; en: string; source: NameSource };
export type English = { en: string; source: NameSource };

const canonical = (x: string) =>
  x.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
// One key per substance, the way the importer matches PDF names to the
// workbook (scripts/publish.ts): width, spacing, a recombinant or
// abbreviation bracket and a salt or hydrate suffix do not make a new drug.
export const nameKey = (ja: string) =>
  canonical(ja)
    .replace(/\((?:遺伝子組換え|5-fu|s-1)\)/gu, "")
    .replace(/^5-フルオロウラシル$/u, "フルオロウラシル")
    .replace(
      /(?:酒石酸塩|塩酸塩|水和物|カルシウム|ナトリウム|カリウム|酢酸塩|硫酸塩|メシル酸塩|リン酸塩|リン酸エステル)+$/u,
      "",
    );

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const APP_NAMES = Object.fromEntries(
  Object.entries(APP_NAMES_JA).map(([ja, en]) => [nameKey(ja), en]),
);

export function nameIndex(rows: NameRow[]) {
  const index = new Map<string, English>();
  // The workbook's translation wins over an RxNorm name for the same key.
  for (const source of ["Workbook", "RxNorm"] as const)
    for (const r of rows)
      if (r.source === source && r.en && !index.has(nameKey(r.ja)))
        index.set(nameKey(r.ja), {
          en: source === "RxNorm" ? cap(r.en) : r.en,
          source,
        });
  return index;
}

export function english(
  ja: string,
  index?: Map<string, English> | null,
): English | null {
  const k = nameKey(ja);
  const found = index?.get(k);
  if (found) return found;
  const app = APP_NAMES[k];
  return app ? { en: app, source: "app" } : null;
}
