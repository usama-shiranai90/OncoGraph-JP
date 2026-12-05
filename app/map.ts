type Point = {
  id: string;
  kind: string;
  ja: string;
  en: string;
  code: string;
  status: string;
};
type Line = { source: string; target: string };
export const palette: Record<string, string> = {
  Cancer: "#087f76",
  Disease: "#087f76",
  Regimen: "#2858bc",
  "Hospital regimen": "#365cb0",
  Ingredient: "#8245aa",
  "Listed substance": "#8245aa",
  Product: "#007986",
  "Brand example": "#85674a",
  "ICD-10": "#137967",
  ATC: "#a55c0c",
  Category: "#a55c0c",
  NHI: "#136983",
  YJ: "#136983",
  HOT7: "#136983",
  HOT9: "#136983",
  HOT13: "#136983",
  Claims: "#136983",
  RxCUI: "#a55c0c",
};
const rank: Record<string, number> = {
  "ICD-10": 0,
  Cancer: 0,
  Disease: 0,
  Regimen: 1,
  "Hospital regimen": 1,
  Ingredient: 2,
  "Listed substance": 2,
  Category: 3,
  ATC: 3,
  RxCUI: 3,
  NHI: 3,
  Product: 4,
};
export function positions(
  nodes: Point[],
  edges: Line[],
  root: string,
  path?: string[],
) {
  const result: Record<string, { x: number; y: number }> = {};
  if (path) {
    path.forEach((id, i) => {
      const row = Math.floor(i / 3);
      result[id] = { x: (row % 2 ? 2 - (i % 3) : i % 3) * 354, y: row * 175 };
    });
    return result;
  }
  const start = nodes.find((n) => n.id === root);
  const groups = new Map<number, Point[]>();
  for (const n of nodes) {
    const col =
      n.id === root
        ? 1
        : start?.kind === "Regimen"
          ? (rank[n.kind] ?? 3)
          : edges.some((e) => e.source === n.id && e.target === root)
            ? 0
            : 2;
    const list = groups.get(col) || [];
    list.push(n);
    groups.set(col, list);
  }
  Array.from(groups.keys())
    .sort((a, b) => a - b)
    .forEach((key, i) => {
      const list = groups.get(key)!;
      list.sort(
        (a, b) => a.kind.localeCompare(b.kind) || a.code.localeCompare(b.code),
      );
      list.forEach(
        (n, j) =>
          (result[n.id] = { x: i * 362, y: (j - (list.length - 1) / 2) * 198 }),
      );
    });
  return result;
}
const escape = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
export function card(n: Point, jp: boolean, root: boolean) {
  const color = palette[n.kind] || "#526982",
    name = (jp ? n.ja : n.en) || n.ja;
  const title =
    n.code && n.code !== name && n.kind !== "Product"
      ? n.code + " · " + name
      : name;
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.font = '600 16px "Segoe UI",sans-serif';
  const lines = [""];
  for (const ch of title) {
    const i = lines.length - 1;
    if (ctx.measureText(lines[i] + ch).width > 194) lines.push(ch);
    else lines[i] += ch;
  }
  const second =
    lines.length > 2 ? lines[1].slice(0, -1) + "…" : lines[1] || "";
  const ink = root ? "white" : "#152c43";
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="224" height="98"><rect x="1" y="1" width="222" height="96" rx="13" fill="' +
    (root ? color : "white") +
    '" stroke="' +
    color +
    '" stroke-width="2"/><circle cx="19" cy="21" r="5" fill="' +
    (root ? "white" : color) +
    '"/><g font-family="Segoe UI, sans-serif"><text x="31" y="25" font-weight="700" font-size="12" letter-spacing=".7" fill="' +
    (root ? "white" : color) +
    '">' +
    escape(n.kind.toUpperCase()) +
    '</text><text x="14" y="52" font-weight="600" font-size="16" fill="' +
    ink +
    '">' +
    escape(lines[0]) +
    '</text><text x="14" y="76" font-size="14" fill="' +
    ink +
    '">' +
    escape(second || (n.kind === "Product" ? "HOT9 " + n.code : n.status)) +
    "</text></g></svg>";
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}
