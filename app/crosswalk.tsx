"use client";
import { useEffect, useState } from "react";
import { Route } from "lucide-react";
import { kindLabel, t, type Lang } from "./i18n";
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
  lang,
  show,
}: {
  id: string;
  lang: Lang;
  show: (steps: string[]) => void;
}) {
  const [rows, set] = useState<Choice[]>([]),
    [drug, D] = useState(""),
    [kind, K] = useState(""),
    [filter, F] = useState(""),
    [error, E] = useState(false),
    [done, Done] = useState(false);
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
        if (live) E(true);
      })
      .finally(() => {
        if (live) Done(true);
      });
    return () => {
      live = false;
    };
  }, [id]);
  if (error) return <p className="muted">{t(lang, "codeLookupFail")}</p>;
  if (!done) return <p className="muted">{t(lang, "loading")}</p>;
  if (!rows.length) return <p className="muted">{t(lang, "noRoutes")}</p>;
  const names = new Map(
    rows.map((r) => [
      r.ingredient,
      lang === "ja" ? r.ingredient : r.english || r.ingredient,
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
        <Route size={16} /> {t(lang, "traceByIngredient")}
      </h4>
      <p className="caveat">{t(lang, "crossNote")}</p>
      <select
        aria-label="Trace ingredient"
        value={drug}
        onChange={(e) => {
          D(e.target.value);
          K("");
        }}
      >
        <option value="">{t(lang, "allIngredients")}</option>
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
            {kindLabel(lang, k)}
          </button>
        ))}
      </div>
      <input
        aria-label="Filter linked codes"
        placeholder={t(lang, "filterCodes")}
        value={filter}
        onChange={(e) => F(e.target.value)}
      />
      <small>
        {matches.length} {t(lang, "matchingRoutes")}
        {rows.length > 5000 ? " · 5,001" : ""}
      </small>
      <div className="choices">
        {matches.slice(0, 300).map((r) => (
          <button
            className="row"
            key={r.steps.join()}
            onClick={() => show(r.steps)}
          >
            <small>
              {names.get(r.ingredient)} · {kindLabel(lang, r.kind)}
            </small>
            <b>{r.code} ↗</b>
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
