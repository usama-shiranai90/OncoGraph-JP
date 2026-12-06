// Which drugs two regimens share. A workbook regimen lists its ingredients
// ("Contains" links); a Kyushu record names its drugs in its dosing lines.
// Both reduce to one substance key (names.ts), so any two regimens, from
// either source, compare drug by drug instead of every drug reading as
// different.
import { nameKey } from "./names";

export type Drug = { ja: string; en?: string; id?: string };
export type DrugState = "shared" | "pinnedOnly" | "currentOnly";
export type DrugRow = { key: string; a?: Drug; b?: Drug; state: DrugState };

export function compareDrugs(a: Drug[], b: Drug[]): DrugRow[] {
  const by = (list: Drug[]) => {
    const m = new Map<string, Drug>();
    for (const d of list) if (!m.has(nameKey(d.ja))) m.set(nameKey(d.ja), d);
    return m;
  };
  const ma = by(a),
    mb = by(b);
  return [...new Set([...ma.keys(), ...mb.keys()])].map((key) => {
    const x = ma.get(key),
      y = mb.get(key);
    return {
      key,
      ...(x ? { a: x } : {}),
      ...(y ? { b: y } : {}),
      state: x && y ? "shared" : x ? "pinnedOnly" : "currentOnly",
    };
  });
}
