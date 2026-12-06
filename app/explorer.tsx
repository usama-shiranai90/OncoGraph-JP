"use client";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import cytoscape from "cytoscape";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Download,
  FlaskConical,
  GitBranch,
  Languages,
  List,
  Maximize,
  Minus,
  Network,
  Pill,
  Plus,
  Route,
  Search,
  ShieldCheck,
  Stethoscope,
  X as Close,
  Crosshair,
  Pin,
  CircleDot,
  Workflow,
  PanelRightOpen,
  PanelRightClose,
  ChevronRight,
  History,
} from "lucide-react";
import { Button } from "./button";
import { Crosswalk } from "./crosswalk";
import {
  RingPeek,
  ScheduleCard,
  ScheduleDiff,
  DrugName,
  type Names,
} from "./fingerprint";
import { LatticePanel, LatticeView } from "./lattice";
import { glyphUri, scheduleOf, type Found } from "./ring";
import { idFromUrl, lastMap, useHistoryNav } from "./history";
import { latticeOf } from "../lib/lattice";
import { nameIndex, type NameRow } from "../lib/names";
import { compareDrugs, type Drug } from "../lib/compare";
import { crumbs, PAGES, type Entry, type Snapshot, type Src } from "../lib/nav";
import {
  build,
  colorOf,
  label as nodeLabel,
  name,
  supported,
  uncertain,
} from "./map";
import {
  kindLabel,
  rawLabel,
  relLabel,
  statusLabel,
  t,
  type Lang,
} from "./i18n";
import { roleIds, roles, type Role } from "./roles";

type Item = {
  id: string;
  kind: string;
  ja: string;
  en: string;
  code: string;
  status: string;
  source: string;
  target: string;
  raw?: Record<string, string>;
  sheet: string;
  line: number;
  filename: string;
  url: string;
  sha256: string;
  message: string;
  history?: {
    reviewer: string;
    decision: string;
    note: string;
    url: string;
    created: string;
  }[];
  imported: string;
  active: boolean;
  report: Record<string, number>;
};
type Graph = {
  curated?: boolean;
  path?: string[];
  nodes: Item[];
  edges: Item[];
  truncated: boolean;
  // Kyushu records that workbook regimens in the graph take their schedule
  // from, sent beside the graph so they are never drawn or exported.
  linked?: { nodes: Item[]; edges: Item[] };
};
const mergeById = (a: Item[], b: Item[]) =>
  Array.from(new Map([...a, ...b].map((x) => [x.id, x])).values());
// The graph with its linked records, for reading schedules and cancers.
const netOf = (g: Graph) =>
  g.linked
    ? {
        nodes: [...g.nodes, ...g.linked.nodes],
        edges: [...g.edges, ...g.linked.edges],
      }
    : g;
const mergeGraphs = (a: Graph, b: Graph): Graph => ({
  nodes: mergeById(a.nodes, b.nodes),
  edges: mergeById(a.edges, b.edges),
  truncated: a.truncated || b.truncated,
  linked: {
    nodes: mergeById(a.linked?.nodes || [], b.linked?.nodes || []),
    edges: mergeById(a.linked?.edges || [], b.linked?.edges || []),
  },
});
type Stats = {
  counts: { kind: string; count: number }[];
  report: Record<string, number>;
};
const sectionKind: Record<string, string> = {
  cancers: "Cancer",
  regimens: "All regimens",
  drugs: "All substances",
};
const roleIcon = {
  doctor: Stethoscope,
  pharmacist: Pill,
  researcher: FlaskConical,
};
const CAP = 9;
const text = (x: Item, lang: Lang) => nodeLabel(x, lang, 99, 1);

async function read(url: string, options?: RequestInit) {
  const r = await fetch("/api/" + url, options);
  const v = await r.json();
  if (!r.ok) throw Error(v.error);
  return v;
}
// Graph responses are cached per URL, so going back or reopening a record
// is instant. Progress reports the bytes received so far.
const cache = new Map<string, Graph>();
async function readGraph(
  url: string,
  progress: (bytes: number) => void,
): Promise<Graph> {
  const hit = cache.get(url);
  if (hit) return hit;
  const r = await fetch("/api/" + url);
  if (!r.ok || !r.body) throw Error((await r.json()).error);
  const reader = r.body.getReader(),
    parts: BlobPart[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value as BlobPart);
    n += value.length;
    progress(n);
  }
  const v: Graph = JSON.parse(await new Blob(parts).text());
  if (cache.size >= 40) cache.delete(cache.keys().next().value!);
  cache.set(url, v);
  return v;
}
type Load = {
  step: "fetch" | "draw";
  what: string;
  bytes: number;
  nodes?: number;
  edges?: number;
  kinds?: [string, number][];
};
// Data is in; the map clears this once its first frame is drawn.
const drawn =
  (g: Graph) =>
  (l: Load | null): Load => ({
    step: "draw",
    what: l?.what || "",
    bytes: l?.bytes || 0,
    nodes: g.nodes.length,
    edges: g.edges.length,
    kinds: tally(g),
  });
const tally = (g: Graph) => {
  const m = new Map<string, number>();
  for (const n of g.nodes) m.set(n.kind, (m.get(n.kind) || 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]);
};
function download(file: string, data: string) {
  const a = document.createElement("a");
  a.download = file;
  a.href = data;
  a.click();
}
// Role and language live in localStorage (and ?role=), read through an
// external store so server markup stays the Japanese doctor default.
const prefs = new EventTarget();
const subscribe = (cb: () => void) => {
  prefs.addEventListener("change", cb);
  window.addEventListener("storage", cb);
  return () => {
    prefs.removeEventListener("change", cb);
    window.removeEventListener("storage", cb);
  };
};
function storedRole(): Role {
  const p = new URLSearchParams(location.search).get("role") as Role | null;
  const saved = localStorage.getItem("oncograph.role") as Role | null;
  return p && roles[p] ? p : saved && roles[saved] ? saved : "doctor";
}
const storedLang = (): Lang =>
  localStorage.getItem("oncograph.lang") === "en" ? "en" : "ja";
function save(key: string, value: string | null) {
  if (value === null) localStorage.removeItem("oncograph." + key);
  else localStorage.setItem("oncograph." + key, value);
  if (key === "role" && location.search.includes("role=")) {
    const u = new URL(location.href);
    u.searchParams.delete("role");
    // Keep the entry's state: it holds the key its stored view is under.
    history.replaceState(history.state, "", u);
  }
  prefs.dispatchEvent(new Event("change"));
}
const storedRings = () => localStorage.getItem("oncograph.rings") !== "0";
// Drawer width in pixels, or 0 for the default.
const storedWidth = () => Number(localStorage.getItem("oncograph.drawer")) || 0;
// The lattice is part of the URL (?view=lattice), so a reload, Back or a
// shared link keeps it.
const urlEvents = new EventTarget();
const subscribeUrl = (cb: () => void) => {
  urlEvents.addEventListener("change", cb);
  window.addEventListener("popstate", cb);
  return () => {
    urlEvents.removeEventListener("change", cb);
    window.removeEventListener("popstate", cb);
  };
};
const urlLattice = () =>
  new URLSearchParams(location.search).get("view") === "lattice";
// The pinned regimen lasts for the tab, across pages and reloads.
const PIN = "oncograph.pin";
function pinStore(id: string | null) {
  try {
    if (id) sessionStorage.setItem(PIN, id);
    else sessionStorage.removeItem(PIN);
  } catch {}
}
const isUrl = (v: string) => /^https?:\/\/\S+$/.test(v);

function Evidence({ x, lang, full }: { x: Item; lang: Lang; full: boolean }) {
  const pdf = x.sheet?.includes("PDF");
  return (
    <div className="evidence">
      <h4>{t(lang, "sourceEvidence")}</h4>
      <p>
        {x.filename}
        <br />
        <small>
          {x.sheet} · {pdf ? t(lang, "page") : t(lang, "record")} {x.line}
        </small>
      </p>
      {x.url && (
        <a
          className="extlink"
          href={pdf ? x.url + "#page=" + x.line : x.url}
          target="_blank"
          rel="noreferrer"
        >
          {t(lang, "sourcePub")}
        </a>
      )}
      <dl>
        {Object.entries(x.raw || {})
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k}>
              <dt>{rawLabel(lang, k)}</dt>
              <dd>
                {isUrl(v) ? (
                  <a href={v} target="_blank" rel="noreferrer">
                    {t(lang, "openRef")}
                  </a>
                ) : (
                  v
                )}
              </dd>
            </div>
          ))}
      </dl>
      {full && <small className="hash">SHA-256 {x.sha256}</small>}
    </div>
  );
}

function Review({
  x,
  lang,
  refresh,
}: {
  x: Item;
  lang: Lang;
  refresh: () => void;
}) {
  return (
    <details>
      <summary>
        {statusLabel(lang, x.history?.[0]?.decision || "Pending")} · {x.message}
      </summary>
      <Evidence x={x} lang={lang} full />
      {x.history?.map((r) => (
        <p key={r.created}>
          {r.created} · {r.reviewer} · {statusLabel(lang, r.decision)} ·{" "}
          {r.note} <a href={r.url || undefined}>{r.url}</a>
        </p>
      ))}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const { token, ...v } = Object.fromEntries(
            new FormData(e.currentTarget),
          );
          try {
            await read("reviews/" + x.id, {
              method: "PATCH",
              headers: { Authorization: "Bearer " + token },
              body: JSON.stringify(v),
            });
            refresh();
          } catch (err) {
            alert(String(err));
          }
        }}
      >
        <input required name="reviewer" placeholder={t(lang, "reviewer")} />
        <select name="decision">
          {["Pending", "Accepted", "Rejected"].map((d) => (
            <option key={d} value={d}>
              {statusLabel(lang, d)}
            </option>
          ))}
        </select>
        <input required name="note" placeholder={t(lang, "assessment")} />
        <input name="url" placeholder={t(lang, "refUrl")} />
        <input
          type="password"
          name="token"
          required
          placeholder={t(lang, "adminToken")}
        />
        <Button className="primary">{t(lang, "recordReview")}</Button>
      </form>
    </details>
  );
}

function Badge({ kind, lang }: { kind: string; lang: Lang }) {
  return (
    <span className="badge" style={{ "--c": colorOf(kind) } as never}>
      {kindLabel(lang, kind)}
    </span>
  );
}
function Status({ s, lang }: { s: string; lang: Lang }) {
  return (
    <span
      className={
        "status " + (supported(s) ? "ok" : uncertain(s) ? "warn" : "plain")
      }
    >
      {statusLabel(lang, s)}
    </span>
  );
}

// Shows what is being retrieved: the record, bytes received, then what
// came back (records by type and links) while the map is laid out.
function Loader({
  load,
  lang,
  over,
}: {
  load: Load;
  lang: Lang;
  over: boolean;
}) {
  const ja = lang === "ja";
  const fetch = load.step === "fetch";
  const kb = (load.bytes / 1024).toFixed(load.bytes < 102400 ? 1 : 0);
  return (
    <div
      className={"loader" + (over ? " over" : "")}
      role="status"
      aria-live="polite"
    >
      <div className="loadcard">
        <div className="spin" />
        <div>
          <b>
            {load.what
              ? ja
                ? "「" +
                  load.what +
                  "」のつながりを" +
                  (fetch ? "取得中…" : "描画中…")
                : (fetch ? "Retrieving links for " : "Drawing links for ") +
                  load.what +
                  "…"
              : fetch
                ? ja
                  ? "データを取得中…"
                  : "Retrieving data…"
                : ja
                  ? "マップを描画中…"
                  : "Drawing the map…"}
          </b>
          <ol>
            <li className={fetch && !load.bytes ? "now" : "done"}>
              {ja
                ? "データベースを検索：関連するがん種・レジメン・薬剤・コードと出典の根拠"
                : "Querying the database: related cancers, regimens, drugs, codes and source evidence"}
            </li>
            <li className={fetch ? (load.bytes ? "now" : "") : "done"}>
              {ja ? "受信" : "Receiving"}
              {load.bytes ? " · " + kb + " KB" : ""}
            </li>
            <li className={fetch ? "" : "now"}>
              {ja ? "配置・描画" : "Laying out"}
              {load.nodes != null &&
                (ja
                  ? ` · ${load.nodes}件の記録・${load.edges}件のリンク`
                  : ` · ${load.nodes} records, ${load.edges} links`)}
            </li>
          </ol>
          {load.kinds && (
            <div className="loadkinds">
              {load.kinds.map(([k, n]) => (
                <span key={k}>
                  <i style={{ background: colorOf(k) }} />
                  {kindLabel(lang, k)} {n}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function Explorer({
  section = "graph",
  initial = "",
}: {
  section?: string;
  initial?: string;
}) {
  const lang = useSyncExternalStore(subscribe, storedLang, () => "ja" as Lang),
    role = useSyncExternalStore(subscribe, storedRole, () => "doctor" as Role),
    ready = useSyncExternalStore(
      subscribe,
      () => true,
      () => false,
    ),
    rings = useSyncExternalStore(subscribe, storedRings, () => true),
    width = useSyncExternalStore(subscribe, storedWidth, () => 0),
    latticeOn = useSyncExternalStore(subscribeUrl, urlLattice, () => false),
    mapHref = useSyncExternalStore(subscribe, lastMap, () => "/graph");
  const [q, Q] = useState(""),
    [kind, K] = useState(""),
    [status, S] = useState(""),
    [offset, O] = useState(0),
    [items, I] = useState<Item[]>([]),
    [loaded, Loaded] = useState(false),
    [stats, T] = useState<Stats>(),
    [root, R] = useState(initial),
    [selected, A] = useState(initial),
    [graph, G] = useState<Graph>(),
    [depth, D] = useState(1),
    [table, V] = useState(false),
    [error, E] = useState(""),
    [tick, H] = useState(0),
    [pin, P] = useState<Graph>(),
    // The cancer graph the lattice is drawn from when a regimen is in view.
    [latticeSource, LatticeSource] = useState<{ id: string; graph: Graph }>(),
    [targetMode, Target] = useState(false),
    [strict, Strict] = useState(false),
    // What the map shows for its root: neighbourhood, path or product route.
    [src, Src] = useState<Src>({ t: "n" }),
    [names, Names] = useState<Names>(),
    // A regimen's ring shown large while the pointer is over it on the map.
    [peek, Peek] = useState<{ id: string; x: number; y: number } | null>(null),
    [busy, Busy] = useState(false),
    [expanded, setExpanded] = useState<Set<string>>(new Set()),
    [off, Off] = useState<Set<string>>(new Set()),
    [drawer, Drawer] = useState(!!initial),
    [tab, Tab] = useState("summary"),
    [open, Open] = useState(false),
    [filter, F] = useState(""),
    [starts, Starts] = useState<Item[]>([]),
    [keep, Keep] = useState<Set<string>>(new Set()),
    [around, Around] = useState<string[]>([]),
    [load, setLoad] = useState<Load | null>(() =>
      initial ? { step: "fetch", what: "", bytes: 0 } : null,
    );
  const pinIds = (ids: string[]) =>
    Keep((s) => (ids.every((i) => s.has(i)) ? s : new Set([...s, ...ids])));
  const cfg = roles[role];
  const request = useRef(0),
    canvas = useRef<HTMLDivElement>(null),
    cy = useRef<cytoscape.Core | null>(null),
    box = useRef<HTMLDivElement>(null),
    side = useRef<HTMLDivElement>(null),
    shell = useRef<HTMLElement>(null),
    rootNow = useRef(root),
    // Neighbourhoods added with "Add neighbours", the map's pan and zoom,
    // and the view to put back once a stored view's graph is drawn.
    grown = useRef<string[]>([]),
    lastView = useRef<Snapshot["viewport"]>(undefined),
    restoreView = useRef<Snapshot["viewport"]>(undefined),
    restoreScroll = useRef<number | undefined>(undefined),
    // A stored view still being put back: what to keep if it is left
    // before it is drawn, rather than the half-loaded view.
    pending = useRef<Snapshot | null>(null);
  const special = PAGES.includes(section);
  const tr = (k: Parameters<typeof t>[1]) => t(lang, k);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  function pickRole(r: Role) {
    save("role", r);
    Off(new Set());
    setExpanded(new Set());
    K("");
    S("");
    O(0);
  }
  function pickLang() {
    save("lang", lang === "ja" ? "en" : "ja");
  }

  useEffect(() => {
    read("overview")
      .then(T)
      .catch((e) => E(e.message));
    // English drug names the sources give; the PDFs print Japanese only.
    read("names")
      .then((rows: NameRow[]) => Names(nameIndex(rows)))
      .catch(() => {});
  }, []);
  useEffect(() => {
    rootNow.current = root;
  });
  // The pinned regimen comes back after a reload or another page.
  useEffect(() => {
    if (special) return;
    let id: string | null = null;
    try {
      id = sessionStorage.getItem(PIN);
    } catch {}
    if (!id) return;
    let live = true;
    readGraph("graph/neighborhood?id=" + id + "&depth=1", () => {})
      .then((g) => {
        const x = g.nodes.find((n) => n.id === id);
        if (live && x)
          P({ ...g, nodes: [x, ...g.nodes.filter((n) => n.id !== id)] });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [special]);
  const listKind = kind || (q ? "" : sectionKind[section] || cfg.start);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      read(
        (["sources", "validation", "codes"].includes(section)
          ? section
          : "search") +
          "?" +
          new URLSearchParams({
            q,
            kind: special ? "" : listKind,
            status,
            offset: String(offset),
          }),
      )
        .then((v) => {
          if (live) {
            I((prev) => (offset && !special ? [...prev, ...v] : v));
            Loaded(true);
          }
        })
        .catch((e) => {
          if (live) E(e.message);
        });
    }, 180);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, listKind, status, offset, section, tick, special]);
  // The one way a graph is loaded: a record's neighbourhood with any
  // neighbourhoods added to it, a traced path, or a product route.
  async function show(o: {
    root: string;
    src: Src;
    depth: number;
    grown?: string[];
    what: string;
  }) {
    const v = ++request.current;
    setLoad({ step: "fetch", what: o.what, bytes: 0 });
    const url =
      o.src.t === "path"
        ? "graph/path?id=" +
          o.root +
          "&to=" +
          o.src.to +
          "&strict=" +
          Number(o.src.strict)
        : o.src.t === "chain"
          ? "graph/chain?id=" + o.root + "&links=" + o.src.links.join(",")
          : "graph/neighborhood?id=" + o.root + "&depth=" + o.depth;
    const extra = o.src.t === "n" ? o.grown || [] : [];
    try {
      let g = await readGraph(url, (b) => {
        if (v === request.current) setLoad((l) => l && { ...l, bytes: b });
      });
      for (const id of extra)
        g = mergeGraphs(
          g,
          await readGraph("graph/neighborhood?id=" + id, () => {}),
        );
      if (v !== request.current) return;
      grown.current = extra;
      // A fresh object so a cached result still redraws the map.
      G({ ...g });
      E("");
      setLoad(drawn(g));
      const r = g.nodes.find((n) => n.id === o.root),
        to = o.src.t === "path" ? o.src.to : "";
      const t = to && g.nodes.find((n) => n.id === to);
      if (r)
        nav.label({
          ja: r.ja,
          en: r.en || r.ja,
          ...(t ? { toJa: t.ja, toEn: t.en || t.ja } : {}),
          ...(o.src.t === "chain" ? { mode: "chain" as const } : {}),
        });
      requestAnimationFrame(() => {
        if (restoreScroll.current !== undefined && side.current)
          side.current.scrollTop = restoreScroll.current;
        restoreScroll.current = undefined;
        pending.current = null;
      });
    } catch (e) {
      if (v === request.current) {
        E(String(e).replace(/^Error: /, ""));
        setLoad(null);
      }
    }
  }

  const node = (id: string) => graph?.nodes.find((n) => n.id === id);
  const group = selected.startsWith("grp:") ? selected.slice(4) : "";
  const visible = (k: string) =>
    !off.has(k) && (!cfg.kinds || cfg.kinds.includes(k));

  const nameOf = (id: string) => {
    const x =
      node(id) ||
      items.find((n) => n.id === id) ||
      starts.find((n) => n.id === id);
    return x ? name(x, lang) : "";
  };
  const fetching = (what: string) => setLoad({ step: "fetch", what, bytes: 0 });
  // Adds a record's neighbours to the map, or traces a path to it. A path
  // is fetched before it becomes a history entry, so a failed trace leaves
  // the view as it was.
  async function connect(id: string, expand = false) {
    const version = ++request.current;
    Busy(true);
    E("");
    fetching(
      expand
        ? nameOf(id)
        : (lang === "ja" ? "経路：" : "Route: ") +
            nameOf(root) +
            " → " +
            nameOf(id),
    );
    try {
      const next: Graph = await readGraph(
        expand
          ? "graph/neighborhood?id=" + id
          : "graph/path?id=" + root + "&to=" + id + "&strict=" + Number(strict),
        (b) => {
          if (version === request.current)
            setLoad((l) => l && { ...l, bytes: b });
        },
      );
      if (version !== request.current) return;
      if (!expand || !graph) {
        Busy(false);
        go(root, { t: "path", to: id, strict });
        return;
      }
      const merged = mergeGraphs(graph, next);
      if (merged.nodes.length > 180)
        throw Error(
          lang === "ja"
            ? "表示が混み合うため、この項目を中心に表示し直してください。"
            : "Recenter on this record to keep the map readable.",
        );
      if (src.t === "n") grown.current = [...grown.current, id];
      G(merged);
      setLoad(drawn(merged));
      // Make the new neighbours visible at once.
      pinIds(next.nodes.map((n) => n.id));
      Around(next.nodes.map((n) => n.id));
      A(id);
      Drawer(true);
      Target(false);
      V(false);
    } catch (e) {
      if (version === request.current) {
        E(String(e).replace(/^Error: /, ""));
        setLoad(null);
      }
    } finally {
      if (version === request.current) Busy(false);
    }
  }
  async function chain(steps: string[]) {
    const v = ++request.current;
    Busy(true);
    E("");
    fetching(lang === "ja" ? "製品・コードの経路" : "Product and code route");
    try {
      const result: Graph = await readGraph(
        "graph/chain?id=" + root + "&links=" + steps.join(","),
        () => {},
      );
      if (request.current !== v) return;
      Busy(false);
      go(root, { t: "chain", links: steps }, result.path!.at(-1)!);
    } catch (e) {
      if (request.current === v) {
        E(String(e));
        setLoad(null);
      }
    } finally {
      if (request.current === v) Busy(false);
    }
  }
  // Reloads the root's neighbourhood in the current history entry, such as
  // after a change of depth.
  function reset(d = depth) {
    pending.current = null;
    Busy(false);
    A(root);
    Target(false);
    E("");
    Src({ t: "n" });
    show({ root, src: { t: "n" }, depth: d, what: nameOf(root) });
  }
  // A new view in a new history entry: a recentre, a traced path or a
  // product route. The view being left is saved first, so Back restores it.
  function go(id: string, next: Src = { t: "n" }, select?: string) {
    const r =
      node(id) ||
      items.find((n) => n.id === id) ||
      starts.find((n) => n.id === id);
    nav.go(
      { root: id, ja: r?.ja || "", en: r?.en || r?.ja || "" },
      "/" + (special ? "graph" : section) + "/" + id + location.search,
    );
    pending.current = null;
    restoreView.current = undefined;
    restoreScroll.current = 0;
    Busy(false);
    Open(false);
    Drawer(true);
    Tab("summary");
    Target(false);
    Peek(null);
    E("");
    if (id !== root) G(undefined);
    if (next.t !== "n") V(false);
    setExpanded(new Set());
    Keep(new Set());
    Around([]);
    F("");
    R(id);
    A(select || (next.t === "path" ? next.to : id));
    Src(next);
    show({
      root: id,
      src: next,
      depth,
      what:
        next.t === "path"
          ? (lang === "ja" ? "経路：" : "Route: ") +
            nameOf(id) +
            " → " +
            nameOf(next.to)
          : next.t === "chain"
            ? lang === "ja"
              ? "製品・コードの経路"
              : "Product and code route"
            : nameOf(id),
    });
  }
  // Leaving a traced path or product route returns to the view it was
  // started from: Back, when that is the step before; else the record's map.
  function exitTrace() {
    const prev = nav.stack.entries[nav.stack.at - 1];
    if (prev && prev.root === root && !prev.mode && !prev.toJa && !prev.page)
      history.back();
    else go(root);
  }
  function focus(id: string) {
    if (id === root && src.t === "n") {
      A(id);
      Drawer(true);
      Open(false);
      return;
    }
    go(id);
  }
  // Opens a record in the current history entry, with nothing stored.
  function start(id: string, what = nameOf(id)) {
    pending.current = null;
    restoreView.current = undefined;
    restoreScroll.current = undefined;
    if (id !== root) G(undefined);
    R(id);
    A(id);
    Src({ t: "n" });
    Drawer(true);
    Tab("summary");
    show({ root: id, src: { t: "n" }, depth, what });
  }
  // Puts a stored view back: what was loaded, selected, opened and where
  // the map and drawer were scrolled.
  function apply(s: Snapshot) {
    pending.current = s;
    restoreView.current = s.viewport;
    restoreScroll.current = s.scroll;
    if (s.root !== root) G(undefined);
    Busy(false);
    Open(false);
    Target(false);
    Around([]);
    Peek(null);
    E("");
    R(s.root);
    D(s.depth);
    Src(s.src);
    A(s.selected);
    Tab(s.tab);
    Drawer(s.drawer);
    F(s.filter);
    setExpanded(new Set(s.expanded));
    Off(new Set(s.off));
    Keep(new Set(s.keep));
    V(s.view === "list");
    show({
      root: s.root,
      src: s.src,
      depth: s.depth,
      grown: s.grown,
      what: nameOf(s.root),
    });
  }
  // Back to an entry with no record: the start picker.
  function home() {
    request.current++;
    pending.current = null;
    restoreView.current = undefined;
    restoreScroll.current = undefined;
    grown.current = [];
    setLoad(null);
    Busy(false);
    Open(false);
    Target(false);
    Peek(null);
    E("");
    V(false);
    G(undefined);
    R("");
    A("");
    Src({ t: "n" });
    Drawer(false);
    Tab("summary");
    F("");
    setExpanded(new Set());
    Keep(new Set());
    Around([]);
  }
  // The view now, for history: read when it is being left.
  function capture(): Snapshot | null {
    if (!root || special) return null;
    if (pending.current) return pending.current;
    const c = cy.current;
    const viewport =
      c && graph
        ? {
            root,
            nodes: graph.nodes.length,
            zoom: c.zoom(),
            x: c.pan().x,
            y: c.pan().y,
          }
        : lastView.current?.root === root
          ? lastView.current
          : undefined;
    return {
      root,
      src,
      depth,
      grown: grown.current,
      selected,
      tab,
      drawer,
      expanded: [...expanded],
      off: [...off],
      keep: [...keep],
      filter,
      view: table ? "list" : latticeOn ? "lattice" : "map",
      ...(viewport ? { viewport } : {}),
      ...(side.current ? { scroll: side.current.scrollTop } : {}),
    };
  }
  const nav = useHistoryNav({
    page: special ? section : "",
    capture,
    apply,
    start,
    home,
  });
  // Start picker: the role's entry list (cancers, drugs or regimens).
  useEffect(() => {
    if (special || root || !ready) return;
    const k = sectionKind[section] || cfg.start;
    read(
      (section === "codes" ? "codes" : "search") +
        "?" +
        new URLSearchParams({
          kind: section === "codes" ? "" : k,
          limit: "100",
        }),
    )
      .then((v: Item[]) => {
        Starts(v);
        // Researchers land straight on a record, as before.
        if (cfg.research && v[0] && !rootNow.current) {
          start(v[0].id, v[0].ja);
          nav.stamp({ root: v[0].id, ja: v[0].ja, en: v[0].en || v[0].ja });
        }
      })
      .catch((e) => E(e.message));
    // start and nav are read when the list arrives, not as triggers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [special, root, ready, section, cfg]);
  // Keeps the current step in view when the trail is wider than its bar,
  // fading the edge it is scrolled past.
  const crumbBar = useRef<HTMLElement>(null);
  const fadeCrumbs = (el: HTMLElement) =>
    el.classList.toggle("scrolled", el.scrollLeft > 2);
  useEffect(() => {
    const el = crumbBar.current,
      now = el?.querySelector<HTMLElement>(".now");
    if (!el || !now) return;
    el.scrollLeft = Math.max(
      0,
      now.offsetLeft + now.offsetWidth - el.clientWidth + 6,
    );
    fadeCrumbs(el);
  }, [nav.stack, lang]);
  function choose(id: string) {
    // Select a record already in the map; reveal its group if collapsed.
    const n = node(id);
    if (n) pinIds([id]);
    if (n && !visible(n.kind))
      Off((s) => {
        const c = new Set(s);
        c.delete(n.kind);
        return c;
      });
    A(id);
    Drawer(true);
  }

  // Regimens in view whose dosing can be drawn as a ring. A workbook
  // regimen borrows it from its linked Kyushu record, in view or not.
  const schedules = useMemo(() => {
    const m = new Map<string, Found>();
    if (!graph) return m;
    const net = netOf(graph);
    for (const n of graph.nodes) {
      const f = scheduleOf(n, net);
      if (f) m.set(n.id, f);
    }
    return m;
  }, [graph]);
  const built = useMemo(
    () =>
      graph
        ? build(graph.nodes, graph.edges, root, {
            lang,
            visible,
            expanded,
            cap: (k) => (!cfg.focus || cfg.focus.includes(k) ? CAP : 4),
            keep,
            path: graph.path,
            glyph: rings
              ? (n) => {
                  const f = schedules.get(n.id);
                  return f && glyphUri(f);
                }
              : undefined,
          })
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [graph, root, lang, expanded, off, role, keep, rings, schedules],
  );

  // The regimen lattice arranges one cancer's Kyushu records, so it needs
  // that cancer: the record in view if it is one, else a cancer the record
  // is published under. A record can be published under several; the one
  // the reader came from wins, then one the workbook lists a regimen under.
  const cameFrom = nav.stack.entries[nav.stack.at - 1]?.root;
  const cancerId = useMemo(() => {
    const r = graph?.nodes.find((n) => n.id === root);
    if (!graph || !r || graph.path) return undefined;
    if (r.kind === "Cancer") return r.id;
    const net = netOf(graph);
    const record =
      r.kind === "Hospital regimen"
        ? r.id
        : r.kind === "Regimen"
          ? schedules.get(r.id)?.from.id
          : undefined;
    if (!record && r.kind !== "Regimen") return undefined;
    // The source of "Published under" is always a cancer.
    const options = net.edges
      .filter((e) => e.kind === "Published under" && e.target === record)
      .map((e) => e.source);
    const listed = graph.edges
      .filter(
        (e) =>
          e.kind === "Listed under" &&
          e.target === r.id &&
          graph.nodes.some((n) => n.id === e.source && n.kind === "Cancer"),
      )
      .map((e) => e.source);
    return (
      [latticeSource?.id, cameFrom, ...listed].find(
        (c) => c && options.includes(c),
      ) ||
      options[0] ||
      listed[0]
    );
  }, [graph, root, schedules, latticeSource?.id, cameFrom]);
  // A cancer in view at depth 1 already holds every record; otherwise the
  // cancer's own first-level graph is read (and cached like any other).
  const ownLattice = cancerId === root && depth === 1;
  useEffect(() => {
    if (!latticeOn || !cancerId || ownLattice || latticeSource?.id === cancerId)
      return;
    let live = true;
    readGraph("graph/neighborhood?id=" + cancerId + "&depth=1", () => {})
      .then((v) => {
        if (live) LatticeSource({ id: cancerId, graph: v });
      })
      .catch((e) => {
        if (live) {
          E(e.message);
          setLoad(null);
        }
      });
    return () => {
      live = false;
    };
  }, [latticeOn, cancerId, ownLattice, latticeSource?.id]);
  const latticeData = useMemo(() => {
    if (!latticeOn || !cancerId) return undefined;
    const g = ownLattice
      ? graph
      : latticeSource?.id === cancerId
        ? latticeSource.graph
        : undefined;
    if (!g) return undefined;
    const byId = new Map(g.nodes.map((n) => [n.id, n])),
      records = new Map<string, Found>(),
      seen = new Set<string>();
    let skipped = 0;
    for (const e of g.edges) {
      const n = byId.get(e.target);
      if (
        e.kind !== "Published under" ||
        e.source !== cancerId ||
        n?.kind !== "Hospital regimen" ||
        seen.has(n.id)
      )
        continue;
      seen.add(n.id);
      const f = scheduleOf(n);
      if (f) records.set(n.id, f);
      else skipped++;
    }
    return {
      lattice: latticeOf(
        [...records].map(([id, f]) => ({ id, schedule: f.schedule })),
      ),
      records,
      skipped,
      truncated: g.truncated,
      cancer: byId.get(cancerId),
    };
  }, [latticeOn, cancerId, ownLattice, graph, latticeSource]);
  const showLattice = latticeOn && !table && !!cancerId;
  // The record in view and the combination it belongs to. A workbook
  // regimen stands at the place of the Kyushu record it borrows a ring from.
  const latticeRecord = schedules.get(root)?.from.id;
  const latticeFocus = latticeRecord
    ? latticeData?.lattice.setOf.get(latticeRecord)
    : undefined;
  const rootKind = graph?.nodes.find((n) => n.id === root)?.kind;
  const latticeNotes = latticeData && {
    truncated: latticeData.truncated,
    skipped: latticeData.skipped,
    missing:
      latticeFocus ||
      (rootKind !== "Regimen" && rootKind !== "Hospital regimen")
        ? undefined
        : rootKind === "Regimen"
          ? ("regimen" as const)
          : ("record" as const),
    borrowed:
      rootKind === "Regimen" && latticeFocus
        ? schedules.get(root)?.from.ja
        : undefined,
  };
  // The map clears the loader once drawn; the lattice does it here.
  useEffect(() => {
    if (!showLattice || !latticeData || load?.step !== "draw") return;
    const done = setTimeout(() => setLoad(null), 60);
    return () => clearTimeout(done);
  }, [showLattice, latticeData, load]);
  // A combination picked in the lattice: "lat:" + its set key.
  const latSet =
    showLattice && selected.startsWith("lat:") ? selected.slice(4) : "";
  const current =
    node(selected) ||
    graph?.edges.find((e) => e.id === selected) ||
    (group || latSet ? undefined : node(root));
  // The lattice is a URL parameter of the current entry.
  function lattice(on: boolean) {
    const u = new URL(location.href);
    if (on) u.searchParams.set("view", "lattice");
    else u.searchParams.delete("view");
    nav.replace(u.pathname + u.search + u.hash);
    urlEvents.dispatchEvent(new Event("change"));
    if (on) V(false);
    if (selected.startsWith("lat:")) A(root);
  }

  useEffect(() => {
    if (!canvas.current || !built || table || showLattice) return;
    const c = cytoscape({
      container: canvas.current,
      elements: built.elements,
      layout: { name: "preset", padding: 40 },
      minZoom: 0.08,
      maxZoom: 2.5,
      boxSelectionEnabled: false,
      style: [
        {
          selector: "node.item",
          style: {
            shape: "round-rectangle",
            width: 196,
            height: 50,
            "background-color": "#ffffff",
            "border-width": 1.5,
            "border-color": "data(color)",
            label: "data(label)",
            "font-family":
              '"Hiragino Sans","Yu Gothic UI","Meiryo","Noto Sans JP","Segoe UI",sans-serif',
            "font-size": 13,
            "line-height": 1.25,
            color: "#1d181a",
            "text-valign": "center",
            "text-halign": "center",
            "text-wrap": "wrap",
            "text-max-width": "184px",
            "text-overflow-wrap": "anywhere",
            "underlay-color": "data(color)",
            "underlay-opacity": 0,
            "underlay-padding": 0,
            "transition-property": "opacity",
            "transition-duration": 150,
          },
        },
        {
          selector: "node.item.weak",
          style: { "border-style": "dashed" },
        },
        {
          // The schedule ring sits at the card's left edge.
          selector: "node.item.glyph",
          style: {
            "background-image": "data(glyph)",
            "background-fit": "none",
            "background-width": "40px",
            "background-height": "40px",
            "background-position-x": "5px",
            "background-position-y": "50%",
            "text-margin-x": 21,
            "text-max-width": "136px",
            "font-size": 12,
          } as never,
        },
        {
          selector: "node.root",
          style: {
            width: 250,
            height: 84,
            "background-color": "data(color)",
            "border-width": 0,
            color: "#ffffff",
            "font-size": 17,
            "font-weight": "bold",
            "text-max-width": "230px",
          } as never,
        },
        {
          selector: "node.group",
          style: {
            shape: "round-rectangle",
            "background-color": "data(color)",
            "background-opacity": 0.06,
            "border-width": 1.5,
            "border-color": "data(color)",
            "border-opacity": 0.35,
            label: "data(label)",
            "font-size": 15,
            "font-weight": "bold",
            color: "data(color)",
            "text-valign": "top",
            "text-halign": "center",
            "text-margin-y": -6,
            padding: "16px",
            "font-family":
              '"Hiragino Sans","Yu Gothic UI","Meiryo","Noto Sans JP","Segoe UI",sans-serif',
          } as never,
        },
        {
          selector: "node.more",
          style: {
            shape: "round-rectangle",
            width: 196,
            height: 50,
            "background-color": "#f5f0f2",
            "border-width": 1.5,
            "border-style": "dashed",
            "border-color": "data(color)",
            label: "data(label)",
            color: "data(color)",
            "font-size": 13,
            "font-weight": "bold",
            "text-valign": "center",
            "text-halign": "center",
          },
        },
        {
          selector: "edge",
          style: {
            "curve-style": "bezier",
            "target-arrow-shape": "triangle",
            "arrow-scale": 0.9,
            "font-size": 12,
            "text-background-color": "#ffffff",
            "text-background-opacity": 0.95,
            "text-background-padding": "3px",
            "text-background-shape": "roundrectangle",
            color: "#4a4045",
            "font-family":
              '"Hiragino Sans","Yu Gothic UI","Meiryo","Noto Sans JP","Segoe UI",sans-serif',
          },
        },
        {
          selector: "edge.bundle",
          style: {
            width: "mapData(n, 1, 80, 2, 9)",
            "line-color": "#b79aa8",
            "target-arrow-color": "#b79aa8",
            opacity: 0.85,
            label: "data(label)",
          },
        },
        {
          selector: "edge.bundle.secondary",
          style: {
            width: 1.6,
            opacity: 0.6,
            "curve-style": "unbundled-bezier",
            "control-point-distances": [-90],
            "control-point-weights": [0.5],
            "line-color": "#c3aab6",
            "target-arrow-color": "#c3aab6",
            "font-size": 11,
          } as never,
        },
        {
          selector: "edge.mixed",
          style: {
            "line-style": "dashed",
            "line-dash-pattern": [10, 3],
          } as never,
        },
        {
          selector: "edge.uncertain",
          style: {
            "line-style": "dashed",
            "line-color": "#c98a3a",
            "target-arrow-color": "#c98a3a",
            color: "#87531d",
          },
        },
        {
          selector: "edge.detail",
          style: {
            display: "none",
            width: 1.6,
            "line-color": "#6b4a5a",
            "target-arrow-color": "#6b4a5a",
          },
        },
        {
          selector: "edge.detail.uncertain",
          style: { "line-color": "#c98a3a", "target-arrow-color": "#c98a3a" },
        },
        {
          selector: "edge.detail.on",
          style: { display: "element", label: "data(label)", "z-index": 20 },
        },
        {
          selector: "edge.path",
          style: {
            width: 2.4,
            "line-color": "#7a5568",
            "target-arrow-color": "#7a5568",
            label: "data(label)",
          },
        },
        { selector: ".faded", style: { opacity: 0.14 } },
        { selector: "node.group.faded", style: { opacity: 0.35 } },
        { selector: "edge.bundle.faded", style: { opacity: 0.08 } },
        {
          selector: "node.item.hl",
          style: { "underlay-opacity": 0.16, "underlay-padding": 6 } as never,
        },
        {
          selector: "node:selected",
          style: { "border-width": 4, "border-color": "#880340" },
        },
        {
          selector: "node.root:selected",
          style: { "border-color": "#880340", "border-width": 3 },
        },
      ],
    });
    cy.current = c;
    const trace = !!graph?.path;
    const spot = (ele?: cytoscape.SingularElementArgument) => {
      c.batch(() => {
        c.elements().removeClass("faded hl");
        c.edges(".detail").removeClass("on");
        if (!ele || !ele.isNode() || !ele.hasClass("item")) return;
        // The root's links are already summarised by the bundles, and a
        // trace shows every link already.
        if (ele.id() === root || trace) return;
        const mine = ele.connectedEdges(".detail");
        mine.addClass("on");
        const near = mine.connectedNodes().union(ele);
        near.addClass("hl");
        c.nodes(".item").difference(near).addClass("faded");
        c.edges(".bundle").addClass("faded");
      });
    };
    c.on("tap", "node.item", (e) => {
      A(e.target.id());
      Drawer(true);
      Tab("summary");
    });
    c.on("tap", "node.group", (e) => {
      A(e.target.id());
      F("");
      Drawer(true);
    });
    c.on("tap", "node.more", (e) => {
      const k = e.target.id().slice(5);
      setExpanded((s) => new Set([...s, k]));
      A("grp:" + k);
      F("");
      Drawer(true);
    });
    c.on("tap", "edge", (e) => {
      if (e.target.hasClass("bundle")) return;
      A(e.target.id());
      Drawer(true);
    });
    c.on("dbltap", "node.item", (e) => {
      if (e.target.id() !== root) connect(e.target.id(), true);
    });
    // A regimen's ring, large, beside the card under the pointer: the map
    // glyph is too small to read its day marks.
    const peekAt = (n: cytoscape.NodeSingular) => {
      if (!rings || !schedules.has(n.id())) return Peek(null);
      const bb = n.renderedBoundingBox(),
        W = 240,
        H = 292;
      Peek({
        id: n.id(),
        x: Math.max(8, Math.min(c.width() - W - 8, bb.x1 + bb.w / 2 - W / 2)),
        y:
          bb.y1 - H - 10 >= 8
            ? bb.y1 - H - 10
            : Math.max(8, Math.min(c.height() - H - 8, bb.y2 + 10)),
      });
    };
    c.on("mouseover", "node.item", (e) => {
      spot(e.target);
      peekAt(e.target);
    });
    c.on("mouseout", "node.item", () => {
      const s = c.$("node.item:selected");
      spot(s.nonempty() ? s[0] : undefined);
      Peek(null);
    });
    c.on("tap", (e) => {
      if (e.target === c) spot();
      Peek(null);
    });
    // Pan and zoom, kept for history.
    const keepView = () =>
      (lastView.current = {
        root,
        nodes: graph?.nodes.length ?? 0,
        zoom: c.zoom(),
        x: c.pan().x,
        y: c.pan().y,
      });
    c.on("viewport", () => {
      Peek(null);
      keepView();
    });
    // Fit the whole map, but never below a readable zoom. When it cannot
    // fit, start at the left edge on the root's row so the flow reads on.
    const MIN = 0.62;
    const fit = () => {
      c.resize();
      c.fit(undefined, 40);
      if (c.zoom() > 1.15) {
        c.zoom(1.15);
        c.center();
      }
      if (c.zoom() < MIN) {
        const r = c.getElementById(root),
          bb = c.elements().boundingBox();
        c.zoom(MIN);
        const cx =
          bb.w * MIN < c.width() - 80 || r.empty()
            ? (bb.x1 + bb.x2) / 2
            : r.position("x");
        const cy0 =
          bb.h * MIN < c.height() - 80 || r.empty()
            ? (bb.y1 + bb.y2) / 2
            : r.position("y");
        c.pan({
          x: c.width() / 2 - cx * MIN,
          y: c.height() / 2 - cy0 * MIN,
        });
      }
    };
    let touched = false;
    const touch = () => (touched = true);
    const el = canvas.current;
    el.addEventListener("wheel", touch, { passive: true });
    el.addEventListener("pointerdown", touch);
    const sel = c.getElementById(selected);
    if (sel.nonempty()) {
      sel.select();
      spot(sel);
    }
    // When a group was just opened, bring it into view.
    const g = group
      ? c.getElementById("grp:" + group)
      : around.length
        ? c.nodes(".item").filter((n) => around.includes(n.id()))
        : c.collection();
    const view = () => {
      if (g.nonempty()) {
        c.resize();
        c.fit(group ? g.union(c.getElementById(root)) : g, 50);
        if (c.zoom() > 1.15) {
          c.zoom(1.15);
          c.center(g);
        }
        if (c.zoom() < MIN) {
          // Too big to fit legibly: show it from its top row.
          const bb = g.boundingBox();
          c.zoom(MIN);
          c.pan({
            x:
              bb.w * MIN < c.width() - 60
                ? c.width() / 2 - ((bb.x1 + bb.x2) / 2) * MIN
                : 30 - bb.x1 * MIN,
            y: 30 - bb.y1 * MIN,
          });
        }
      } else fit();
    };
    // A stored view puts back its pan and zoom, on the graph it was taken on.
    const saved = restoreView.current;
    if (
      saved &&
      saved.root === root &&
      saved.nodes === (graph?.nodes.length ?? -1)
    ) {
      restoreView.current = undefined;
      c.viewport({ zoom: saved.zoom, pan: { x: saved.x, y: saved.y } });
      touched = true;
    } else view();
    keepView();
    // Re-fit once layout has settled, then drop the loader. A timer, not
    // only a frame, so a background tab never keeps the loader up.
    const frame = requestAnimationFrame(() => {
      if (!touched) view();
      keepView();
    });
    const done = setTimeout(() => setLoad(null), 60);
    const ob = new ResizeObserver(() => {
      if (!el.clientWidth || !el.clientHeight) return;
      if (touched) c.resize();
      else view();
    });
    ob.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(done);
      ob.disconnect();
      el.removeEventListener("wheel", touch);
      el.removeEventListener("pointerdown", touch);
      c.destroy();
      cy.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [built, table, showLattice]);
  // Keep the map selection in step with the drawer.
  useEffect(() => {
    const c = cy.current;
    if (!c) return;
    c.$(":selected").unselect();
    const s = c.getElementById(selected);
    if (s.nonempty()) {
      s.select();
      s.emit("mouseout");
    }
  }, [selected]);
  // Close the search popover when clicking elsewhere.
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) Open(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  const edges = graph?.edges || [];
  function csv() {
    const quote = (v: string) =>
      '"' + (/^[=+@-]/.test(v) ? "'" : "") + v.replaceAll('"', '""') + '"';
    const rows = [
      ["From", "Relationship", "To", "Status", "Workbook", "Sheet", "Row"],
      ...edges.map((e) => [
        text(node(e.source)!, lang),
        e.kind,
        text(node(e.target)!, lang),
        e.status,
        e.filename,
        e.sheet,
        String(e.line),
      ]),
    ];
    download(
      "relationships.csv",
      "data:text/csv;charset=utf-8," +
        encodeURIComponent(
          "﻿" + rows.map((r) => r.map(quote).join(",")).join("\n"),
        ),
    );
  }
  const components = (g: Graph, id: string) =>
    g.edges
      .filter((e) => e.source === id && e.kind === "Contains")
      .map((e) => g.nodes.find((n) => n.id === e.target)!)
      .filter(Boolean);
  const pinned = pin?.nodes[0];
  const comparable = (k?: string) =>
    k === "Regimen" || k === "Hospital regimen";
  const pinnedSchedule = pin && pinned ? scheduleOf(pinned, netOf(pin)) : null;
  const match = (n: Item) =>
    !filter ||
    [n.ja, n.en, n.code]
      .join(" ")
      .normalize("NFKC")
      .toLowerCase()
      .includes(filter.normalize("NFKC").toLowerCase());

  const pager = (
    <div className="pager">
      <Button disabled={!offset} onClick={() => O(offset - 40)}>
        {tr("prev")}
      </Button>
      {offset + 1}–{offset + items.length}
      <Button disabled={items.length < 40} onClick={() => O(offset + 40)}>
        {tr("next")}
      </Button>
    </div>
  );

  const header = (
    <header>
      <Link className="brand" href="/">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className="logo"
          src="/ku-logo.webp"
          alt="Kyushu University"
          width={44}
          height={44}
        />
        <span>
          OncoGraph <b>KU</b>
          <small>{tr("appTagline")}</small>
        </span>
      </Link>
      <div className="roles" role="group" aria-label={tr("roleLabel")}>
        {roleIds.map((r) => {
          const Icon = roleIcon[r];
          return (
            <button
              key={r}
              aria-pressed={role === r}
              title={roles[r].hint[lang === "ja" ? 0 : 1]}
              onClick={() => pickRole(r)}
            >
              <Icon />
              {roles[r].label[lang === "ja" ? 0 : 1]}
            </button>
          );
        })}
      </div>
      <nav>
        <Link
          className={!special ? "active" : ""}
          href={special ? mapHref : "/graph"}
        >
          {tr("map")}
        </Link>
        {(cfg.research || special) &&
          (["validation", "sources", "overview"] as const).map((s) => (
            <Link
              key={s}
              className={s === section ? "active" : ""}
              href={"/" + s}
            >
              {tr(s)}
            </Link>
          ))}
      </nav>
      <button className="lang" onClick={pickLang} title="言語 / Language">
        <Languages />
        {lang === "ja" ? "English" : "日本語"}
      </button>
    </header>
  );

  if (special)
    return (
      <>
        {header}
        <div className="notice">
          <ShieldCheck size={15} /> {tr("notice")}
        </div>
        {error && <p role="alert">{error}</p>}
        <article>
          <h1>{tr(section as "overview")}</h1>
          {section === "overview" ? (
            <>
              <h3>{tr("activeSnapshot")}</h3>
              <div className="stats">
                {Object.entries(stats?.report || {})
                  .filter(([k]) => k !== "base")
                  .map(([k, v]) => (
                    <div key={k}>
                      <b>{v}</b>
                      <small>{k}</small>
                    </div>
                  ))}
              </div>
              <div className="stats">
                {stats?.counts.map((c) => (
                  <div key={c.kind}>
                    <b>{c.count}</b>
                    <small>{kindLabel(lang, c.kind)}</small>
                  </div>
                ))}
              </div>
              <Link href="/sources">{tr("importHistory")}</Link>
            </>
          ) : section === "sources" ? (
            <>
              {items.map((x) => (
                <section key={x.id + x.imported}>
                  <h3>{x.filename}</h3>
                  {x.active ? tr("active") : tr("historical")} · {x.imported}
                  <p>{tr("localOnly")}</p>
                  <a href={x.url}>{x.url}</a>
                  <p className="hash">SHA-256 {x.sha256}</p>
                </section>
              ))}
              {pager}
            </>
          ) : (
            <>
              <label className="search">
                <Search size={17} />
                <input
                  aria-label={tr("search")}
                  placeholder={tr("searchPh")}
                  value={q}
                  onChange={(e) => {
                    Q(e.target.value);
                    O(0);
                  }}
                />
              </label>
              {items.map((x) => (
                <Review
                  key={x.id}
                  x={x}
                  lang={lang}
                  refresh={() => H(tick + 1)}
                />
              ))}
              {pager}
            </>
          )}
        </article>
      </>
    );
  const facts = current?.raw
    ? cfg.facts
        .filter(
          (k) =>
            current.raw![k] &&
            !(
              k === "Extracted text · check original layout" &&
              current.kind !== "Hospital regimen"
            ) &&
            !["Cancer", "Disease", "ICD-10"].includes(current.kind),
        )
        .map((k) => [rawLabel(lang, k), current.raw![k]] as const)
    : [];
  const neighbours =
    current && !current.target
      ? edges
          .filter((e) => [e.source, e.target].includes(current.id))
          .map((e) => ({
            e,
            n: node(e.source === current.id ? e.target : e.source)!,
          }))
          .filter((x) => x.n)
      : [];
  const byRel = new Map<string, typeof neighbours>();
  for (const x of neighbours.filter((x) => match(x.n)))
    byRel.set(x.e.kind, [...(byRel.get(x.e.kind) || []), x]);
  const crosswalkable =
    cfg.crosswalk &&
    current &&
    !graph?.path &&
    current.id === root &&
    ["Regimen", "Hospital regimen", "Ingredient", "Listed substance"].includes(
      current.kind,
    );
  const groupInfo = built?.groups.find((g) => g.kind === group);
  const allKinds = Array.from(new Set(graph?.nodes.map((n) => n.kind) || []))
    .filter(
      (k) =>
        k !== node(root)?.kind ||
        graph!.nodes.filter((n) => n.kind === k).length > 1,
    )
    .sort((a, b) => a.localeCompare(b));
  // Recent views as breadcrumbs, each a step through browser history.
  const trail = crumbs(nav.stack, 5);
  const crumbName = (c: Entry) => {
    if (!c.root) return lang === "ja" ? "スタート" : "Start";
    const base = (lang === "ja" ? c.ja : c.en) || "…";
    if (c.mode === "chain")
      return base + " → " + (lang === "ja" ? "製品・コード" : "products");
    return c.toJa ? base + " → " + (lang === "ja" ? c.toJa : c.toEn) : base;
  };
  // Where the drawer is: the record in view, then what is selected in it.
  const rootNode = node(root);
  const here = latSet
    ? lang === "ja"
      ? "薬剤の組み合わせ"
      : "Drug combination"
    : group
      ? kindLabel(lang, group)
      : current && current.id !== root
        ? current.target
          ? relLabel(lang, current.kind)
          : text(current, lang)
        : "";
  const centerBtn = (id: string, label: string) => (
    <button
      className="ghost go"
      title={tr("center")}
      aria-label={tr("center") + ": " + label}
      onClick={() => focus(id)}
    >
      <Crosshair />
    </button>
  );
  // Drawer width: dragged, nudged with the arrow keys, or widened at once.
  const clampWidth = (w: number) =>
    Math.round(Math.max(340, Math.min(w, window.innerWidth - 420, 1100)));
  // Wide: as wide as the widen button makes it, which a small window caps.
  const wide = width > 0 && width >= Math.min(640, window.innerWidth - 420);
  function drag(e: React.PointerEvent<HTMLDivElement>) {
    const main = shell.current,
      grip = e.currentTarget;
    if (!main) return;
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    const right = main.getBoundingClientRect().right - 12;
    let w = 0;
    const move = (ev: PointerEvent) => {
      w = clampWidth(right - ev.clientX);
      main.style.setProperty("--drawer", w + "px");
    };
    const up = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", up);
      if (w) save("drawer", String(w));
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", up);
  }
  function nudge(e: React.KeyboardEvent<HTMLDivElement>) {
    const now =
        e.currentTarget.parentElement?.getBoundingClientRect().width || 420,
      step = e.shiftKey ? 96 : 32;
    if (e.key === "ArrowLeft") save("drawer", String(clampWidth(now + step)));
    else if (e.key === "ArrowRight")
      save("drawer", String(clampWidth(now - step)));
    else if (e.key === "Home") save("drawer", null);
    else return;
    e.preventDefault();
  }
  // Drugs on each side of a comparison: a workbook regimen's ingredients,
  // or the drugs a Kyushu record's dosing names.
  const drugsOf = (g: Graph, x: Item): Drug[] => {
    const listed =
      x.kind === "Regimen"
        ? components(g, x.id).map((n) => ({ ja: n.ja, en: n.en, id: n.id }))
        : [];
    return listed.length
      ? listed
      : (scheduleOf(x, netOf(g))?.schedule.components || []).map((c) => ({
          ja: c.drug,
        }));
  };
  const drugRows =
    pin && pinned && graph && rootNode && comparable(rootNode.kind)
      ? compareDrugs(drugsOf(pin, pinned), drugsOf(graph, rootNode))
      : [];
  const drugLabel = (d: Drug) =>
    lang === "en" && d.en ? (
      d.en
    ) : (
      <DrugName ja={d.ja} lang={lang} names={names} />
    );

  return (
    <>
      {header}
      <main
        ref={shell}
        className={drawer && (current || group || latSet) ? "" : "solo"}
        style={
          width
            ? ({ "--drawer": width + "px" } as React.CSSProperties)
            : undefined
        }
      >
        <section className="stage">
          <div className="topbar">
            <div className="lead">
              <div className="finder" ref={box}>
                <label className={"search" + (targetMode ? " tracing" : "")}>
                  <Search size={18} />
                  <input
                    aria-label={tr("search")}
                    placeholder={targetMode ? tr("tracePh") : tr("searchPh")}
                    value={q}
                    onFocus={() => Open(true)}
                    onChange={(e) => {
                      Q(e.target.value);
                      O(0);
                      Open(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") Open(false);
                      if (e.key === "Enter" && items[0]) {
                        if (targetMode) connect(items[0].id);
                        else focus(items[0].id);
                      }
                    }}
                  />
                  {q && (
                    <button
                      className="ghost"
                      aria-label={tr("close")}
                      onClick={() => Q("")}
                    >
                      <Close />
                    </button>
                  )}
                </label>
                {(open || targetMode) && (
                  <aside className="results">
                    {targetMode && (
                      <div className="hint">
                        <Route size={15} /> {tr("traceHint")}
                        <b>{node(root) && name(node(root)!, lang)}</b>
                        <label>
                          <input
                            type="checkbox"
                            checked={strict}
                            onChange={(e) => Strict(e.target.checked)}
                          />{" "}
                          {tr("strictOnly")}
                        </label>
                        <Button onClick={() => Target(false)}>
                          {tr("cancel")}
                        </Button>
                      </div>
                    )}
                    {cfg.research && (
                      <div className="filters">
                        <select
                          aria-label="Entity type"
                          value={kind}
                          onChange={(e) => {
                            K(e.target.value);
                            O(0);
                          }}
                        >
                          <option value="">{tr("allKinds")}</option>
                          <option value="All substances">
                            {lang === "ja" ? "すべての成分" : "All substances"}
                          </option>
                          <option value="All regimens">
                            {lang === "ja"
                              ? "すべてのレジメン"
                              : "All regimens"}
                          </option>
                          {stats?.counts.map((x) => (
                            <option key={x.kind} value={x.kind}>
                              {kindLabel(lang, x.kind)} · {x.count}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="Status"
                          value={status}
                          onChange={(e) => {
                            S(e.target.value);
                            O(0);
                          }}
                        >
                          <option value="">{tr("allStatus")}</option>
                          {[
                            "Source-supported",
                            "PDF extraction",
                            "Listed",
                            "Candidate",
                            "Published",
                            "Workbook",
                            "Unverified",
                          ].map((s) => (
                            <option key={s} value={s}>
                              {statusLabel(lang, s)}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    <div className="scrolllist">
                      {items.map((x) => (
                        <button
                          className={"row " + (x.id === root ? "chosen" : "")}
                          key={x.id}
                          onClick={() =>
                            targetMode ? connect(x.id) : focus(x.id)
                          }
                        >
                          <small>
                            <i style={{ background: colorOf(x.kind) }} />
                            {kindLabel(lang, x.kind)} ·{" "}
                            {statusLabel(lang, x.status)}
                          </small>
                          {text(x, lang)}
                          {lang === "ja" && x.en && x.en !== x.ja && (
                            <small className="en">{x.en}</small>
                          )}
                        </button>
                      ))}
                      {!items.length && (
                        <p className="muted">
                          {loaded ? tr("noResults") : tr("loading")}
                        </p>
                      )}
                      {items.length >= offset + 40 && (
                        <Button
                          className="morebtn"
                          onClick={() => O(offset + 40)}
                        >
                          {tr("more")}
                        </Button>
                      )}
                    </div>
                  </aside>
                )}
              </div>
              <div className="under">
                {trail.length > 1 && (
                  <nav
                    className="crumbs"
                    ref={crumbBar}
                    onScroll={(e) => fadeCrumbs(e.currentTarget)}
                    aria-label={lang === "ja" ? "最近の表示" : "Recent views"}
                  >
                    <History size={14} aria-hidden="true" />
                    {trail.map((c) => (
                      <button
                        key={c.k}
                        className={c.delta === 0 ? "now" : ""}
                        aria-current={c.delta === 0 ? "page" : undefined}
                        title={crumbName(c)}
                        onClick={() => c.delta && history.go(c.delta)}
                      >
                        {crumbName(c)}
                      </button>
                    ))}
                  </nav>
                )}
                {graph?.path && (
                  <div className="pathbar">
                    <Route size={16} />
                    <b>
                      {graph.edges.length} {tr("pathLinks")}
                    </b>
                    · {graph.curated ? tr("curated") : tr("shortest")} ·{" "}
                    {graph.edges.filter((e) => !supported(e.status)).length}
                    {tr("pending")}
                    <Button onClick={exitTrace}>{tr("exitTrace")}</Button>
                  </div>
                )}
                {error && (
                  <p role="alert" className="toast">
                    {error}
                    <button
                      className="ghost"
                      onClick={() => E("")}
                      aria-label={tr("close")}
                    >
                      <Close />
                    </button>
                  </p>
                )}
              </div>
            </div>
            <div className="actions">
              <span className="histbtns">
                <Button
                  title={tr("back")}
                  aria-label={tr("back")}
                  disabled={nav.stack.at <= 0}
                  onClick={() => history.back()}
                >
                  <ArrowLeft />
                </Button>
                <Button
                  title={tr("forward")}
                  aria-label={tr("forward")}
                  disabled={
                    nav.stack.at < 0 ||
                    nav.stack.at >= nav.stack.entries.length - 1
                  }
                  onClick={() => history.forward()}
                >
                  <ArrowRight />
                </Button>
              </span>
              {cfg.research && (
                <select
                  aria-label={tr("depth")}
                  value={depth}
                  onChange={(e) => {
                    D(+e.target.value);
                    reset(+e.target.value);
                  }}
                >
                  {[1, 2, 3, 4].map((n) => (
                    <option key={n} value={n}>
                      {tr("depth")} {n}
                    </option>
                  ))}
                </select>
              )}
              {cancerId && (
                <Button
                  aria-pressed={showLattice}
                  title={
                    lang === "ja"
                      ? "このがん種のレジメンを薬剤の組み合わせごとにまとめ、薬剤数の順に並べます"
                      : "Group this cancer's regimens by drug combination, arranged by number of drugs"
                  }
                  onClick={() => lattice(!showLattice)}
                >
                  <Workflow />
                  {lang === "ja" ? "組み合わせ図" : "Lattice"}
                </Button>
              )}
              {!table && !showLattice && schedules.size > 0 && (
                <Button
                  aria-pressed={rings}
                  title={
                    lang === "ja"
                      ? "レジメンに投与スケジュール図を表示（ポインタを合わせると拡大）"
                      : "Show schedule rings on regimens (point at one to enlarge it)"
                  }
                  onClick={() => save("rings", rings ? "0" : null)}
                >
                  <CircleDot />
                  {lang === "ja" ? "スケジュール図" : "Rings"}
                </Button>
              )}
              <Button
                onClick={() => {
                  V(!table);
                  lattice(false);
                }}
                aria-label={table ? tr("graph") : tr("list")}
                disabled={!graph}
              >
                {table ? <Network /> : <List />}
                {table ? tr("graph") : tr("list")}
              </Button>
            </div>
          </div>

          <div className="canvas">
            {load && root && <Loader load={load} lang={lang} over={!!graph} />}
            {!root && !cfg.research ? (
              <div className="start">
                <h2>{tr("startTitle")}</h2>
                <p>
                  {tr(
                    section === "drugs"
                      ? "startPharm"
                      : section === "cancers"
                        ? "startDoctor"
                        : section === "regimens"
                          ? "startResearch"
                          : cfg.startTitle,
                  )}{" "}
                  <span className="muted">· {tr("orSearch")}</span>
                </p>
                <div className="tiles">
                  {!starts.length &&
                    Array.from({ length: 12 }, (_, i) => (
                      <div key={i} className="tile-skel" />
                    ))}
                  {starts.map((x) => (
                    <button key={x.id} onClick={() => focus(x.id)}>
                      <i style={{ background: colorOf(x.kind) }} />
                      <span>
                        {name(x, lang)}
                        {lang === "ja" && x.en && <small>{x.en}</small>}
                        {x.code && x.code !== x.ja && <small>{x.code}</small>}
                        {uncertain(x.status) && (
                          <small className="warntext">
                            {statusLabel(lang, x.status)}
                          </small>
                        )}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : table ? (
              <div key="table" className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th>{tr("from")}</th>
                      <th>{tr("relation")}</th>
                      <th>{tr("to")}</th>
                      <th>{tr("status")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {edges.map((e) => (
                      <tr
                        key={e.id}
                        className={e.id === selected ? "chosen" : ""}
                      >
                        <td colSpan={4}>
                          <button className="trow" onClick={() => choose(e.id)}>
                            <span>
                              {node(e.source) && text(node(e.source)!, lang)}
                            </span>
                            <span>→ {relLabel(lang, e.kind)} →</span>
                            <span>
                              {node(e.target) && text(node(e.target)!, lang)}
                            </span>
                            <Status s={e.status} lang={lang} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : showLattice ? (
              latticeData && latticeNotes ? (
                <LatticeView
                  key={"lat:" + cancerId}
                  id={cancerId!}
                  lattice={latticeData.lattice}
                  records={latticeData.records}
                  title={
                    latticeData.cancer ? name(latticeData.cancer, lang) : ""
                  }
                  focusSet={latticeFocus}
                  focusRecord={latticeRecord}
                  selected={latSet || undefined}
                  notes={latticeNotes}
                  lang={lang}
                  names={names}
                  onSelect={(k) => {
                    A("lat:" + k);
                    Drawer(true);
                  }}
                />
              ) : (
                <div key="lat-wait" className="lattice" />
              )
            ) : (
              <div key="canvas" className="surface" ref={canvas} />
            )}
            {peek &&
              rings &&
              !table &&
              !showLattice &&
              schedules.get(peek.id) &&
              node(peek.id) && (
                <RingPeek
                  found={schedules.get(peek.id)!}
                  name={text(node(peek.id)!, lang)}
                  lang={lang}
                  names={names}
                  x={peek.x}
                  y={peek.y}
                />
              )}
            {graph && !table && !showLattice && (
              <>
                <div className="zoom">
                  <Button
                    title={tr("zoomIn")}
                    aria-label={tr("zoomIn")}
                    onClick={() =>
                      cy.current?.zoom({
                        level: cy.current.zoom() * 1.25,
                        renderedPosition: {
                          x: cy.current.width() / 2,
                          y: cy.current.height() / 2,
                        },
                      })
                    }
                  >
                    <Plus />
                  </Button>
                  <Button
                    title={tr("zoomOut")}
                    aria-label={tr("zoomOut")}
                    onClick={() =>
                      cy.current?.zoom({
                        level: cy.current.zoom() / 1.25,
                        renderedPosition: {
                          x: cy.current.width() / 2,
                          y: cy.current.height() / 2,
                        },
                      })
                    }
                  >
                    <Minus />
                  </Button>
                  <Button
                    title={tr("fit")}
                    aria-label={tr("fit")}
                    onClick={() =>
                      cy.current?.animate(
                        {
                          fit: { eles: cy.current.elements(), padding: 40 },
                        } as never,
                        { duration: 250 },
                      )
                    }
                  >
                    <Maximize />
                  </Button>
                </div>
              </>
            )}
            <div className="foot">
              {graph && !table && !showLattice && !graph.path && (
                <div className="legend">
                  {allKinds.map((k) => {
                    const allowed = !cfg.kinds || cfg.kinds.includes(k);
                    const n = graph.nodes.filter(
                      (x) => x.kind === k && x.id !== root,
                    ).length;
                    if (!n) return null;
                    return (
                      <button
                        key={k}
                        aria-pressed={visible(k)}
                        title={
                          allowed
                            ? ""
                            : roles[role].label[lang === "ja" ? 0 : 1]
                        }
                        className={allowed ? "" : "outside"}
                        onClick={() =>
                          allowed
                            ? Off((s) => {
                                const c = new Set(s);
                                if (c.has(k)) c.delete(k);
                                else c.add(k);
                                return c;
                              })
                            : pickRole("researcher")
                        }
                      >
                        <i style={{ background: colorOf(k) }} />
                        {kindLabel(lang, k)} <b>{n}</b>
                      </button>
                    );
                  })}
                  <span className="lines">
                    <span className="solid" /> {tr("supported")}
                    <span className="dashed" /> {tr("checkMapping")}
                  </span>
                </div>
              )}
              <ShieldCheck size={13} /> {tr("notice")}
              {(showLattice ? latticeData?.truncated : graph?.truncated) && (
                <b className="warnpill">{tr("truncated")}</b>
              )}
              {graph && !graph.path && (
                <span className="tip">
                  {showLattice
                    ? lang === "ja"
                      ? "カードに触れると系統、クリックで記録の一覧"
                      : "Hover a card to trace its family; click to list its records"
                    : tr("tipDbl")}
                </span>
              )}
              {cfg.research && graph && (
                <span className="exports">
                  <Download size={13} />
                  <a
                    href={
                      "data:application/json;charset=utf-8," +
                      encodeURIComponent(
                        JSON.stringify({ ...graph, linked: undefined }),
                      )
                    }
                    download="neighborhood.json"
                  >
                    JSON
                  </a>
                  <button className="ghost" onClick={csv}>
                    CSV
                  </button>
                  <button
                    className="ghost"
                    disabled={table || showLattice}
                    onClick={() =>
                      cy.current &&
                      download(
                        "graph.png",
                        cy.current.png({ full: true, bg: "white", scale: 2 }),
                      )
                    }
                  >
                    PNG
                  </button>
                </span>
              )}
            </div>
          </div>
        </section>

        {drawer && (current || group || latSet) && (
          <aside className="drawer">
            <div
              className="grip"
              role="separator"
              aria-orientation="vertical"
              aria-label={lang === "ja" ? "パネルの幅" : "Panel width"}
              aria-valuemin={340}
              aria-valuemax={1100}
              aria-valuenow={width || undefined}
              tabIndex={0}
              title={
                lang === "ja"
                  ? "ドラッグで幅を変更（ダブルクリックで元の幅）"
                  : "Drag to resize (double-click to reset)"
              }
              onPointerDown={drag}
              onKeyDown={nudge}
              onDoubleClick={() => save("drawer", null)}
            />
            <div className="drawer-bar">
              <nav
                className="minitrail"
                aria-label={lang === "ja" ? "表示中の位置" : "Where you are"}
              >
                {rootNode &&
                  (here ? (
                    <>
                      <button className="ghost" onClick={() => A(root)}>
                        {text(rootNode, lang)}
                      </button>
                      <ChevronRight size={14} aria-hidden="true" />
                      <b>{here}</b>
                    </>
                  ) : (
                    <b>{text(rootNode, lang)}</b>
                  ))}
              </nav>
              <button
                className="ghost"
                aria-pressed={wide}
                title={
                  wide
                    ? lang === "ja"
                      ? "パネルを元の幅に戻す"
                      : "Default panel width"
                    : lang === "ja"
                      ? "パネルを広げる"
                      : "Widen the panel"
                }
                aria-label={
                  wide
                    ? lang === "ja"
                      ? "パネルを元の幅に戻す"
                      : "Default panel width"
                    : lang === "ja"
                      ? "パネルを広げる"
                      : "Widen the panel"
                }
                onClick={() =>
                  save(
                    "drawer",
                    wide
                      ? null
                      : String(
                          clampWidth(Math.max(720, window.innerWidth * 0.48)),
                        ),
                  )
                }
              >
                {wide ? <PanelRightClose /> : <PanelRightOpen />}
              </button>
              <button
                className="ghost"
                aria-label={tr("close")}
                title={tr("close")}
                onClick={() => Drawer(false)}
              >
                <Close />
              </button>
            </div>
            <div className="drawer-body" ref={side}>
              {latSet && latticeData ? (
                <LatticePanel
                  key={latSet}
                  lattice={latticeData.lattice}
                  records={latticeData.records}
                  set={latSet}
                  focusRecord={latticeRecord}
                  lang={lang}
                  names={names}
                  onSelect={(k) => A("lat:" + k)}
                  onOpen={(id) => focus(id)}
                />
              ) : group && groupInfo ? (
                <>
                  <Badge kind={group} lang={lang} />
                  <h2>
                    {kindLabel(lang, group)}{" "}
                    <span className="muted">
                      {groupInfo.total}
                      {tr("members")}
                    </span>
                  </h2>
                  {(groupInfo.shown < groupInfo.total ||
                    expanded.has(group)) && (
                    <Button
                      onClick={() =>
                        setExpanded((s) => {
                          const c = new Set(s);
                          if (c.has(group)) c.delete(group);
                          else c.add(group);
                          return c;
                        })
                      }
                    >
                      {expanded.has(group) ? tr("collapse") : tr("showAll")}
                    </Button>
                  )}
                  <input
                    className="filter"
                    placeholder={tr("filterList")}
                    value={filter}
                    onChange={(e) => F(e.target.value)}
                  />
                  <div className="list">
                    {groupInfo.ids
                      .map((id) => node(id)!)
                      .filter((n) => n && match(n))
                      .map((n) => (
                        <div className="rowwrap" key={n.id}>
                          <button
                            className="row"
                            onClick={() => choose(n.id)}
                            onDoubleClick={() => focus(n.id)}
                          >
                            <small>{statusLabel(lang, n.status)}</small>
                            {text(n, lang)}
                          </button>
                          {centerBtn(n.id, text(n, lang))}
                        </div>
                      ))}
                  </div>
                </>
              ) : current ? (
                <>
                  <div className="chiprow">
                    {current.target ? (
                      <span
                        className="badge"
                        style={{ "--c": "#6b4a5a" } as never}
                      >
                        {tr("relation")}
                      </span>
                    ) : (
                      <Badge kind={current.kind} lang={lang} />
                    )}
                    <Status s={current.status} lang={lang} />
                  </div>
                  <h2>
                    {current.target
                      ? relLabel(lang, current.kind)
                      : name(current, lang)}
                  </h2>
                  {!current.target && (
                    <p className="alt">
                      {lang === "ja"
                        ? current.en
                        : current.ja !== current.en
                          ? current.ja
                          : ""}
                      {current.code && current.code !== current.ja && (
                        <code>{current.code}</code>
                      )}
                    </p>
                  )}
                  {!current.target && (
                    <div className="actions">
                      {current.id !== root && (
                        <Button
                          className="primary"
                          onClick={() => focus(current.id)}
                        >
                          <Crosshair />
                          {tr("center")}
                        </Button>
                      )}
                      <Button
                        disabled={busy}
                        onClick={() => connect(current.id, true)}
                      >
                        <GitBranch />
                        {tr("addNeighbors")}
                      </Button>
                      {role !== "doctor" ? (
                        <Button
                          disabled={!root || busy}
                          onClick={() => {
                            Target(true);
                            K("");
                            S("");
                            Q("");
                            O(0);
                            Open(true);
                          }}
                        >
                          <Route />
                          {tr("trace")}
                        </Button>
                      ) : null}
                      {graph &&
                        root === current.id &&
                        comparable(current.kind) && (
                          <Button
                            onClick={() => {
                              P({
                                ...graph,
                                nodes: [
                                  current,
                                  ...graph.nodes.filter((n) => n.id !== root),
                                ],
                              });
                              pinStore(current.id);
                            }}
                          >
                            <Pin />
                            {tr("pin")}
                          </Button>
                        )}
                    </div>
                  )}
                  {current.target && (
                    <div className="steps">
                      <button
                        className="row"
                        onClick={() => choose(current.source)}
                      >
                        <small>{tr("from")}</small>
                        {node(current.source) &&
                          text(node(current.source)!, lang)}
                      </button>
                      <p>↓ {relLabel(lang, current.kind)}</p>
                      <button
                        className="row"
                        onClick={() => choose(current.target)}
                      >
                        <small>{tr("to")}</small>
                        {node(current.target) &&
                          text(node(current.target)!, lang)}
                      </button>
                    </div>
                  )}
                  <div className="tabs" role="tablist">
                    {(
                      [
                        ["summary", tr("summary")],
                        ...(!current.target
                          ? [
                              [
                                "links",
                                tr("connections") + " " + neighbours.length,
                              ],
                            ]
                          : []),
                        ...(crosswalkable ? [["codes", tr("products")]] : []),
                        ["evidence", tr("evidence")],
                      ] as [string, string][]
                    ).map(([k, v]) => (
                      <button
                        key={k}
                        role="tab"
                        aria-selected={tab === k}
                        onClick={() => {
                          Tab(k);
                          F("");
                        }}
                      >
                        {v}
                      </button>
                    ))}
                  </div>
                  {tab === "summary" ||
                  (tab === "links" && current.target) ||
                  (tab === "codes" && !crosswalkable) ? (
                    <div className="pane">
                      {current.kind === "Product" && (
                        <p className="caveat">{tr("productNote")}</p>
                      )}
                      {current.kind === "Hospital regimen" && (
                        <p className="caveat">{tr("pdfNote")}</p>
                      )}
                      {current.status === "Candidate" && (
                        <p className="caveat">{tr("candidateNote")}</p>
                      )}
                      {current.kind === "Regimen" && (
                        <p className="muted">
                          {tr("workbookId")} · {current.code}
                        </p>
                      )}
                      {!current.target && schedules.get(current.id) && (
                        <ScheduleCard
                          found={schedules.get(current.id)!}
                          lang={lang}
                          names={names}
                        />
                      )}
                      {facts.length > 0 && (
                        <>
                          <h4>{tr("facts")}</h4>
                          <dl className="facts">
                            {facts.map(([k, v]) => (
                              <div key={k}>
                                <dt>{k}</dt>
                                <dd>{v}</dd>
                              </div>
                            ))}
                          </dl>
                        </>
                      )}
                      {graph?.path && (
                        <div className="steps">
                          <h4>
                            {lang === "ja"
                              ? "根拠をたどる"
                              : "Follow the evidence"}
                          </h4>
                          <p className="caveat">{tr("pathCaveat")}</p>
                          {graph.edges.map((e, i) => (
                            <button
                              className="row"
                              key={e.id}
                              onClick={() => choose(e.id)}
                            >
                              <small>
                                {i + 1} · {statusLabel(lang, e.status)}
                              </small>
                              {node(e.source) && text(node(e.source)!, lang)} →{" "}
                              {relLabel(lang, e.kind)} →{" "}
                              {node(e.target) && text(node(e.target)!, lang)}
                            </button>
                          ))}
                        </div>
                      )}
                      {pin &&
                        pinned &&
                        graph &&
                        comparable(node(root)?.kind) && (
                          <section className="compare">
                            {pinnedSchedule && schedules.get(root) && (
                              <ScheduleDiff
                                a={pinnedSchedule}
                                b={schedules.get(root)!}
                                aName={text(pinned, lang)}
                                bName={text(node(root)!, lang)}
                                lang={lang}
                                names={names}
                              />
                            )}
                            <h4>
                              {tr("comparedWith")}
                              {text(pinned, lang)}
                            </h4>
                            {/* Drugs by substance, whichever source each
                              regimen comes from: a workbook regimen's
                              ingredients or a Kyushu record's dosing. */}
                            {drugRows.map((r) => (
                              <p
                                key={r.key}
                                className={
                                  r.state === "shared"
                                    ? "both"
                                    : r.state === "pinnedOnly"
                                      ? "left"
                                      : "right"
                                }
                              >
                                {drugLabel((r.a || r.b)!)}
                                <span>{tr(r.state)}</span>
                              </p>
                            ))}
                            <Button
                              onClick={() => {
                                P(undefined);
                                pinStore(null);
                              }}
                            >
                              {tr("clearCompare")}
                            </Button>
                          </section>
                        )}
                      {!current.target && neighbours.length > 0 && (
                        <>
                          <h4>{tr("connections")}</h4>
                          <div className="relsum">
                            {[
                              ...new Map(
                                neighbours.map((x) => [x.e.kind, 0]),
                              ).keys(),
                            ].map((k) => (
                              <button
                                key={k}
                                onClick={() => {
                                  Tab("links");
                                  F("");
                                }}
                              >
                                {relLabel(lang, k)}{" "}
                                <b>
                                  {
                                    neighbours.filter((x) => x.e.kind === k)
                                      .length
                                  }
                                </b>
                              </button>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  ) : tab === "links" ? (
                    <div className="pane">
                      <input
                        className="filter"
                        placeholder={tr("filterList")}
                        value={filter}
                        onChange={(e) => F(e.target.value)}
                      />
                      {[...byRel].map(([k, list]) => (
                        <div key={k}>
                          <h4>
                            {relLabel(lang, k)}{" "}
                            <span className="muted">{list.length}</span>
                          </h4>
                          {list.map(({ e, n }) => (
                            <div className="rowwrap" key={e.id}>
                              <button
                                className="row"
                                onClick={() => choose(n.id)}
                                onDoubleClick={() => focus(n.id)}
                              >
                                <small>
                                  <i style={{ background: colorOf(n.kind) }} />
                                  {kindLabel(lang, n.kind)} ·{" "}
                                  {statusLabel(lang, e.status)}
                                </small>
                                {text(n, lang)}
                              </button>
                              {centerBtn(n.id, text(n, lang))}
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  ) : tab === "codes" && crosswalkable ? (
                    <div className="pane">
                      <Crosswalk
                        key={root}
                        id={root}
                        lang={lang}
                        show={chain}
                      />
                    </div>
                  ) : (
                    <div className="pane">
                      <Evidence x={current} lang={lang} full={cfg.research} />
                    </div>
                  )}
                </>
              ) : null}
              {!current && !group && <BookOpen />}
            </div>
          </aside>
        )}
      </main>
    </>
  );
}
