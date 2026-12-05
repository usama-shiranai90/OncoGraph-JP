"use client";
import { useEffect, useState } from "react";
import { Route } from "lucide-react";
type Choice = {
  ingredient: string;
  english: string;
  kind: string;
  code: string;
  label: string;
  product: string;
  hot9: string;
  steps: string[];
};
export function Crosswalk({
  id,
  jp,
  show,
}: {
  id: string;
  jp: boolean;
  show: (steps: string[]) => void;
}) {
  const [rows, set] = useState<Choice[]>([]),
    [drug, D] = useState(""),
    [kind, K] = useState(""),
    [filter, F] = useState(""),
    [error, E] = useState("");
  useEffect(() => {
    let live = true;
    fetch("/api/graph/branches?id=" + id)
      .then(async (r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((v) => {
        if (live) set(v);
      })
      .catch(() => {
        if (live) E("Code lookup unavailable");
      });
    return () => {
      live = false;
    };
  }, [id]);
  if (error) return <p>{error}</p>;
  if (!rows.length)
    return <p>No linked product or ATC records loaded for this selection.</p>;
  const names = new Map(
    rows.map((r) => [
      r.ingredient,
      jp ? r.ingredient : r.english || r.ingredient,
    ]),
  );
  const subset = rows.filter((r) => !drug || r.ingredient === drug),
    types = Array.from(new Set(subset.map((r) => r.kind)));
  const matches = subset.filter(
    (r) =>
      (!kind || r.kind === kind) &&
      [r.code, r.label, r.product, r.hot9, r.english, r.ingredient]
        .join(" ")
        .normalize("NFKC")
        .toLowerCase()
        .includes(filter.normalize("NFKC").toLowerCase()),
  );
  return (
    <section className="cross">
      <h4>
        <Route size={16} /> Trace by ingredient
      </h4>
      <p>
        Known workbook routes filter oral and injectable listings. PDF and
        ingredient searches can span routes. Check formulation. Product use in
        the regimen is unknown.
      </p>
      <select
        aria-label="Trace ingredient"
        value={drug}
        onChange={(e) => {
          D(e.target.value);
          K("");
        }}
      >
        <option value="">All linked ingredients</option>
        {[...names].map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
      <div className="chips">
        {types.map((k) => (
          <button
            key={k}
            aria-pressed={kind === k}
            onClick={() => K(kind === k ? "" : k)}
          >
            {k}
          </button>
        ))}
      </div>
      <input
        aria-label="Filter linked codes"
        placeholder="Filter product or identifier"
        value={filter}
        onChange={(e) => F(e.target.value)}
      />
      <small>
        {matches.length} matching routes{" "}
        {rows.length > 5000 ? "· first 5,001 loaded" : ""}
      </small>
      <div className="choices">
        {matches.map((r) => (
          <button
            className="result"
            key={r.steps.join()}
            onClick={() => show(r.steps)}
          >
            <small>
              {names.get(r.ingredient)} · {r.kind}
            </small>
            {r.code} ↗
            <small>
              {r.product || r.label}
              {r.hot9 ? " · HOT9 " + r.hot9 : ""}
            </small>
          </button>
        ))}
      </div>
    </section>
  );
}
