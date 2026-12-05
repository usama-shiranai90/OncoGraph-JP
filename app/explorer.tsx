"use client";
import { useEffect, useRef, useState } from "react";
import { card, positions, palette as colors } from "./map";
import { Route, ArrowLeft, GitBranch, ShieldCheck, Expand } from "lucide-react";
import { Crosswalk } from "./crosswalk";
import Link from "next/link";
import cytoscape from "cytoscape";
import {
  Network,
  Search,
  Maximize,
  Plus,
  Minus,
  Download,
  BookOpen,
} from "lucide-react";
import { Button } from "./button";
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
};
type Stats = {
  counts: { kind: string; count: number }[];
  report: Record<string, number>;
};
const sections = [
  "graph",
  "cancers",
  "regimens",
  "drugs",
  "codes",
  "validation",
  "sources",
  "overview",
];
const groups: Record<string, string> = {
  cancers: "Cancer",
  regimens: "All regimens",
  drugs: "All substances",
};
const label = (x: Item, jp: boolean) =>
  (x.code && x.code !== x.ja ? x.code + " · " : "") +
  ((jp ? x.ja : x.en) || x.ja || x.kind);
async function read(url: string, options?: RequestInit) {
  const r = await fetch("/api/" + url, options);
  const v = await r.json();
  if (!r.ok) throw Error(v.error);
  return v;
}
function download(name: string, data: string) {
  const a = document.createElement("a");
  a.download = name;
  a.href = data;
  a.click();
}
function Evidence({ x }: { x: Item }) {
  return (
    <>
      <h4>Source evidence</h4>
      <p>
        {x.filename}
        <br />
        {x.sheet} · {x.sheet?.includes("PDF") ? "page" : "record"} {x.line}
      </p>
      {x.url && (
        <a
          href={x.sheet?.includes("PDF") ? x.url + "#page=" + x.line : x.url}
          target="_blank"
          rel="noreferrer"
        >
          Source publication ↗
        </a>
      )}
      <dl>
        {Object.entries(x.raw || {})
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>
                {/^https?:\/\/\S+$/.test(v) ? (
                  <a href={v} target="_blank" rel="noreferrer">
                    Open reference ↗
                  </a>
                ) : (
                  v
                )}
              </dd>
            </div>
          ))}
      </dl>
      <small>SHA-256 {x.sha256}</small>
    </>
  );
}
function Review({ x, refresh }: { x: Item; refresh: () => void }) {
  return (
    <details>
      <summary>
        {x.history?.[0]?.decision || "Pending"} · {x.message}
      </summary>
      <Evidence x={x} />
      {x.history?.map((r) => (
        <p key={r.created}>
          {r.created} · {r.reviewer} · {r.decision} · {r.note}{" "}
          <a href={r.url || undefined}>{r.url}</a>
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
        <input required name="reviewer" placeholder="Reviewer" />
        <select name="decision">
          <option>Pending</option>
          <option>Accepted</option>
          <option>Rejected</option>
        </select>
        <input required name="note" placeholder="Evidence assessment" />
        <input name="url" placeholder="HTTPS reference" />
        <input
          type="password"
          name="token"
          required
          placeholder="Admin token"
        />
        <Button>Record review</Button>
      </form>
    </details>
  );
}
export default function Explorer({
  section = "graph",
  initial = "",
}: {
  section?: string;
  initial?: string;
}) {
  const [q, Q] = useState(""),
    [kind, K] = useState(groups[section] || ""),
    [status, S] = useState(""),
    [offset, O] = useState(0),
    [items, I] = useState<Item[]>([]),
    [stats, T] = useState<Stats>(),
    [root, R] = useState(initial),
    [selected, A] = useState(initial),
    [graph, G] = useState<Graph>(),
    [depth, D] = useState(1),
    [layout, L] = useState("Clinical map"),
    [jp, J] = useState(false),
    [table, V] = useState(false),
    [error, E] = useState(""),
    [tick, H] = useState(0),
    [pin, P] = useState<Graph>(),
    [relation, F] = useState(""),
    [targetMode, Target] = useState(false),
    [strict, Strict] = useState(false),
    [trail, Trail] = useState<string[]>([]),
    [reload, Reload] = useState(0),
    [wide, Wide] = useState(false),
    [busy, Busy] = useState(false);
  const request = useRef(0);
  const canvas = useRef<HTMLDivElement>(null),
    cy = useRef<cytoscape.Core | null>(null);
  const special = ["sources", "validation", "overview"].includes(section);
  useEffect(() => {
    read("overview")
      .then(T)
      .catch((e) => E(e.message));
  }, []);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      read(
        (["sources", "validation", "codes"].includes(section)
          ? section
          : "search") +
          "?" +
          new URLSearchParams({ q, kind, status, offset: String(offset) }),
      )
        .then((v) => {
          if (live) I(v);
        })
        .catch((e) => {
          if (live) E(e.message);
        });
    }, 180);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, kind, status, offset, section, tick]);
  useEffect(() => {
    if (!special && !initial)
      read(
        (["drugs", "codes", "cancers"].includes(section)
          ? section
          : "regimens") + "?limit=1",
      )
        .then((v) => {
          if (v[0]) {
            R((prev) => prev || v[0].id);
            A((prev) => prev || v[0].id);
          }
        })
        .catch((e) => E(e.message));
  }, [special, initial, section]);
  useEffect(() => {
    if (!root) return;
    let live = true;
    request.current++;
    read("graph/neighborhood?id=" + root + "&depth=" + depth)
      .then((v) => {
        if (live) {
          G(v);
          E("");
        }
      })
      .catch((e) => {
        if (live) E(e.message);
      });
    return () => {
      live = false;
    };
  }, [root, depth, reload]);
  const node = (id: string) => graph?.nodes.find((n) => n.id === id),
    current =
      node(selected) ||
      graph?.edges.find((e) => e.id === selected) ||
      node(root);
  async function connect(id: string, expand = false) {
    const version = ++request.current;
    Busy(true);
    E("");
    try {
      const next: Graph = await read(
        expand
          ? "graph/neighborhood?id=" + id
          : "graph/path?id=" + root + "&to=" + id + "&strict=" + Number(strict),
      );
      if (version !== request.current) return;
      if (expand && graph) {
        const merge = (a: Item[], b: Item[]) =>
          Array.from(new Map([...a, ...b].map((x) => [x.id, x])).values());
        const nodes = merge(graph.nodes, next.nodes);
        if (nodes.length > 180)
          throw Error("Recenter on this record to keep the map readable.");
        G({
          nodes,
          edges: merge(graph.edges, next.edges),
          truncated: graph.truncated || next.truncated,
        });
      } else G(next);
      A(id);
      Target(false);
      F("");
      L("Clinical map");
      V(false);
    } catch (e) {
      if (version === request.current) E(String(e));
    } finally {
      if (version === request.current) Busy(false);
    }
  }
  async function chain(steps: string[]) {
    const v = ++request.current;
    Busy(true);
    E("");
    try {
      const result: Graph = await read(
        "graph/chain?id=" + root + "&links=" + steps.join(","),
      );
      if (request.current !== v) return;
      G(result);
      A(result.path!.at(-1)!);
      F("");
      L("Clinical map");
      V(false);
      Target(false);
    } catch (e) {
      if (request.current === v) E(String(e));
    } finally {
      if (request.current === v) Busy(false);
    }
  }
  function reset() {
    Busy(false);
    Reload((v) => v + 1);
    A(root);
    F("");
    Target(false);
    E("");
  }
  function focus(id: string, back = false) {
    Busy(false);
    if (id !== root && !back) Trail((t) => [...t, root].filter(Boolean));
    if (id === root) reset();
    Target(false);
    if (id !== root) G(undefined);
    R(id);
    A(id);
    F("");
    window.history.replaceState(null, "", "/" + section + "/" + id);
  }
  useEffect(() => {
    if (!canvas.current || !graph || table) return;
    const edges = graph.edges.filter((e) => !relation || e.kind === relation),
      nodes = graph.nodes.filter(
        (n) =>
          !relation ||
          n.id === root ||
          edges.some((e) => [e.source, e.target].includes(n.id)),
      );
    const pos = positions(nodes, edges, root, graph.path);
    const c = cytoscape({
      container: canvas.current,
      elements: [
        ...nodes.map((n) => ({
          position: pos[n.id],
          data: {
            id: n.id,
            card: card(n, jp, n.id === root),
            color: colors[n.kind],
          },
        })),
        ...edges.map((e) => ({
          data: {
            id: e.id,
            source: e.source,
            target: e.target,
            label:
              (
                {
                  "Ingredient name match": "Name match",
                  "Same page and name": "Page + name",
                  "Workbook reference": "Reference",
                  "RxNorm name match": "Name match",
                  "PDF name match": "Name match",
                } as Record<string, string>
              )[e.kind] || e.kind,
          },
          classes: e.status === "Source-supported" ? "" : "uncertain",
        })),
      ],
      style: [
        {
          selector: "node",
          style: {
            "background-opacity": 0,
            "background-image": "data(card)",
            "background-fit": "contain",
            shape: "round-rectangle",
            width: 224,
            height: 98,
            "overlay-padding": 4,
          },
        },
        {
          selector: "edge",
          style: {
            width: 1.6,
            "curve-style": "bezier",
            "line-color": "#97aabd",
            "target-arrow-color": "#97aabd",
            "target-arrow-shape": "triangle",
            label: "data(label)",
            "font-size": 14,
            "text-background-color": "white",
            "text-background-opacity": 1,
            "text-background-padding": "3px",
            color: "#485b70",
          },
        },
        {
          selector: ".uncertain",
          style: {
            "line-style": "dashed",
            "line-color": "#bd8436",
            "target-arrow-color": "#bd8436",
            color: "#87531d",
          },
        },
        {
          selector: ":selected",
          style: {
            "border-width": 4,
            "border-color": "#132f49",
            "line-color": "#162f49",
            "font-weight": "bold",
          },
        },
      ],
      layout:
        layout === "Clinical map"
          ? { name: "preset", padding: 26 }
          : layout === "Force"
            ? { name: "cose", animate: false, idealEdgeLength: () => 155 }
            : layout === "Circle"
              ? { name: "circle", spacingFactor: 2 }
              : {
                  name: "breadthfirst",
                  roots: [root],
                  circle: layout === "Radial",
                  spacingFactor: 1.2,
                  directed: layout === "Hierarchy",
                },
      wheelSensitivity: 0.25,
    });
    cy.current = c;
    c.on("tap", "node,edge", (e) => A(e.target.id()));
    c.getElementById(root).select();
    c.on("mouseover", "node,edge", (e) => {
      c.elements()
        .difference(
          e.target
            .closedNeighborhood()
            .union(e.target.connectedNodes())
            .union(e.target),
        )
        .style("opacity", 0.28);
    });
    c.on("mouseout", "node,edge", () => {
      c.elements().removeStyle("opacity");
    });
    const ob = new ResizeObserver(() => {
      c.resize();
      c.fit(undefined, 28);
    });
    ob.observe(canvas.current);
    return () => {
      ob.disconnect();
      c.destroy();
      cy.current = null;
    };
  }, [graph, layout, jp, root, table, relation]);
  const pager = (
    <div className="tools">
      <Button disabled={!offset} onClick={() => O(offset - 40)}>
        Previous
      </Button>
      {offset + 1}–{offset + items.length}
      <Button disabled={items.length < 40} onClick={() => O(offset + 40)}>
        Next
      </Button>
    </div>
  );
  const search = (
    <label className="search">
      <Search size={17} />
      <input
        aria-label="Search"
        placeholder="Drug, regimen or code…"
        value={q}
        onChange={(e) => {
          Q(e.target.value);
          O(0);
        }}
      />
    </label>
  );
  const edges =
    graph?.edges.filter((e) => !relation || e.kind === relation) || [];
  function csv() {
    const quote = (v: string) =>
      '"' + (/^[=+@-]/.test(v) ? "'" : "") + v.replaceAll('"', '""') + '"';
    const rows = [
      ["From", "Relationship", "To", "Status", "Workbook", "Sheet", "Row"],
      ...edges.map((e) => [
        label(node(e.source)!, jp),
        e.kind,
        label(node(e.target)!, jp),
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
          "\ufeff" + rows.map((r) => r.map(quote).join(",")).join("\n"),
        ),
    );
  }
  const components = (g: Graph, id: string) =>
    g.edges
      .filter((e) => e.source === id && e.kind === "Contains")
      .map((e) => g.nodes.find((n) => n.id === e.target)!);
  const pinned = pin?.nodes.find((n) => n.id === pin.nodes[0]?.id);
  return (
    <>
      <header>
        <strong>
          <Network /> OncoGraph <b>JP</b>
        </strong>
        <nav>
          {sections.map((s) => (
            <a key={s} className={s === section ? "active" : ""} href={"/" + s}>
              {s}
            </a>
          ))}
        </nav>
        <Button onClick={() => J(!jp)}>{jp ? "English" : "日本語"}</Button>
      </header>
      <div className="notice">
        <ShieldCheck size={15} /> Research reference · A connection does not
        establish an indication, prescription or interchangeable formulation.
      </div>
      {error && <p role="alert">{error}</p>}
      {special ? (
        <article>
          <h1>{section}</h1>
          {section === "overview" ? (
            <>
              <h3>Active reference snapshot</h3>
              {Object.entries(stats?.report || {})
                .filter(([k]) => k !== "base")
                .map(([k, v]) => (
                  <p key={k}>
                    {k} <b>{v}</b>
                  </p>
                ))}
              <Link href="/sources">View import history ↗</Link>
            </>
          ) : section === "sources" ? (
            <>
              {items.map((x) => (
                <section key={x.id + x.imported}>
                  <h3>{x.filename}</h3>
                  {x.active ? "Active" : "Historical"} · {x.imported}
                  <p>
                    Local reference only. Redistribution rights unconfirmed.
                  </p>
                  <a href={x.url}>{x.url}</a>
                  <p>SHA-256 {x.sha256}</p>
                </section>
              ))}
              {pager}
            </>
          ) : (
            <>
              {search}
              {items.map((x) => (
                <Review key={x.id} x={x} refresh={() => H(tick + 1)} />
              ))}
              {pager}
            </>
          )}
        </article>
      ) : (
        <main className={wide ? "wide" : ""}>
          <aside>
            <div className="eyebrow">REFERENCE LIBRARY</div>
            <h2>{targetMode ? "Choose destination" : "Find a record"}</h2>
            {targetMode && (
              <div className="hint">
                Select a search result to trace a route from{" "}
                <b>{node(root)?.ja}</b>.
                <label>
                  <input
                    type="checkbox"
                    checked={strict}
                    onChange={(e) => Strict(e.target.checked)}
                  />{" "}
                  Source-supported links only
                </label>
                <Button onClick={() => Target(false)}>Cancel</Button>
              </div>
            )}
            {search}
            <select
              aria-label="Entity type"
              value={kind}
              onChange={(e) => {
                K(e.target.value);
                O(0);
              }}
            >
              <option value="">All entity types</option>
              <option value="All substances">All substances</option>
              <option value="All regimens">All regimens</option>
              {stats?.counts.map((x) => (
                <option key={x.kind} value={x.kind}>
                  {x.kind} · {x.count}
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
              <option value="">All record states</option>
              {[
                "Source-supported",
                "PDF extraction",
                "Listed",
                "Candidate",
                "Published",
                "Workbook",
                "Unverified",
              ].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <div className="chips">
              {[
                "ICD-10",
                "ATC",
                "YJ",
                "HOT9",
                "NHI",
                "Product",
                "Hospital regimen",
              ].map((k) => (
                <button
                  key={k}
                  aria-pressed={kind === k}
                  onClick={() => {
                    K(kind === k ? "" : k);
                    S("");
                    O(0);
                  }}
                >
                  {k}
                </button>
              ))}
            </div>
            <h4>Matching records</h4>
            {items.map((x) => (
              <button
                className={"result " + (x.id === root ? "chosen" : "")}
                key={x.id}
                onClick={() => (targetMode ? connect(x.id) : focus(x.id))}
              >
                <small>
                  <i style={{ background: colors[x.kind] }} />
                  {x.kind} · {x.status}
                </small>
                {label(x, jp)}
              </button>
            ))}
            {!items.length && (
              <p>
                {stats ? "No matching records" : "Loading reference library…"}
              </p>
            )}
            {pager}
          </aside>
          <section className="workspace">
            <div className="maphead">
              <div>
                <div className="eyebrow">
                  {graph?.path ? "CONNECTION TRACE" : "RELATIONSHIP EXPLORER"}
                </div>
                <h2>{node(root) ? label(node(root)!, jp) : "Clinical map"}</h2>
              </div>
              <div className="actions">
                <Button
                  title="Previous focus"
                  disabled={!trail.length}
                  onClick={() => {
                    focus(trail[trail.length - 1], true);
                    Trail(trail.slice(0, -1));
                  }}
                >
                  <ArrowLeft />
                </Button>
                <Button
                  className="primary"
                  disabled={!root || busy}
                  onClick={() => {
                    Wide(false);
                    Target(true);
                    K("");
                    S("");
                    Q("");
                    O(0);
                  }}
                >
                  <Route />
                  Trace a connection
                </Button>
                <Button title="Toggle wider map" onClick={() => Wide(!wide)}>
                  <Expand />
                </Button>
              </div>
            </div>
            {graph?.path && (
              <div className="pathbar">
                <b>{graph.edges.length} links</b> ·{" "}
                {graph.curated
                  ? "Ingredient and code links"
                  : "Shortest undirected route"}{" "}
                ·{" "}
                {
                  graph.edges.filter((e) => e.status !== "Source-supported")
                    .length
                }{" "}
                pending review <Button onClick={reset}>Exit trace</Button>
              </div>
            )}
            <div className="tools">
              <Button onClick={() => V(!table)}>
                {table ? "Graph" : "Table"}
              </Button>
              <select
                aria-label="Layout"
                value={layout}
                onChange={(e) => L(e.target.value)}
              >
                {[
                  "Clinical map",
                  "Radial",
                  "Hierarchy",
                  "Breadth first",
                  "Circle",
                  "Force",
                ].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <select
                aria-label="Depth"
                value={depth}
                onChange={(e) => {
                  D(+e.target.value);
                  reset();
                }}
              >
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n} hop{n > 1 ? "s" : ""}
                  </option>
                ))}
              </select>
              <select
                aria-label="Relationship"
                value={relation}
                onChange={(e) => F(e.target.value)}
              >
                <option value="">All links</option>
                {Array.from(new Set(graph?.edges.map((e) => e.kind))).map(
                  (k) => (
                    <option key={k}>{k}</option>
                  ),
                )}
              </select>
              <Button onClick={reset}>Reset map</Button>
            </div>
            <div className="canvas">
              {table ? (
                <div key="table" className="scroll">
                  {edges.map((e) => (
                    <button
                      className="result"
                      key={e.id}
                      onClick={() => A(e.id)}
                    >
                      {label(node(e.source)!, jp)} → {e.kind} →{" "}
                      {label(node(e.target)!, jp)}
                      <small>{e.status}</small>
                    </button>
                  ))}
                </div>
              ) : (
                <div key="canvas" className="surface" ref={canvas} />
              )}
              <div className="zoom">
                <Button
                  title="Zoom in"
                  onClick={() => cy.current?.zoom(cy.current.zoom() * 1.2)}
                >
                  <Plus />
                </Button>
                <Button
                  title="Zoom out"
                  onClick={() => cy.current?.zoom(cy.current.zoom() / 1.2)}
                >
                  <Minus />
                </Button>
                <Button
                  title="Fit"
                  onClick={() => cy.current?.fit(undefined, 28)}
                >
                  <Maximize />
                </Button>
              </div>
            </div>
            <div className="tools legend">
              <span>━━ Source-supported</span>
              <span className="amber">┄┄ Check mapping</span>
              {Object.entries(colors)
                .filter(([k]) => graph?.nodes.some((n) => n.kind === k))
                .map(([k, v]) => (
                  <span key={k}>
                    <i style={{ background: v }} />
                    {k}
                  </span>
                ))}
            </div>
            <div className="tools">
              {graph?.nodes.length || 0} records · {edges.length} links{" "}
              {graph?.truncated && "· Limited neighborhood"}
              <Download size={15} />
              <a
                href={
                  "data:application/json;charset=utf-8," +
                  encodeURIComponent(JSON.stringify(graph))
                }
                download="neighborhood.json"
              >
                JSON
              </a>
              <Button onClick={csv}>CSV</Button>
              <Button
                disabled={table}
                onClick={() =>
                  cy.current &&
                  download(
                    "graph.png",
                    cy.current.png({ full: true, bg: "white", scale: 2 }),
                  )
                }
              >
                PNG
              </Button>
            </div>
          </section>
          <aside>
            {current && (
              <>
                <h4>
                  <BookOpen size={15} /> Evidence & connections
                </h4>
                <small>
                  {current.kind} · {current.status}
                </small>
                <h2>{label(current, jp)}</h2>
                {!current.target && (
                  <div className="actions">
                    <Button
                      disabled={busy}
                      onClick={() => connect(current.id, true)}
                    >
                      <GitBranch />
                      Add neighbors
                    </Button>
                    {current.id !== root && (
                      <Button onClick={() => focus(current.id)}>
                        Recenter
                      </Button>
                    )}
                  </div>
                )}
                {current.kind === "Product" && (
                  <p>
                    MEDIS product group by HOT9. Select a HOT13 link for package
                    evidence.
                  </p>
                )}
                {current.kind === "Hospital regimen" && (
                  <p>
                    Automated PDF extraction. Check the original page for
                    layout, clinical context and version before interpreting any
                    field.
                  </p>
                )}
                {graph?.path && (
                  <div className="steps">
                    <h4>Follow the evidence</h4>
                    <p>
                      This path does not verify product use, route or
                      formulation. Check the component and package sources.
                    </p>
                    {graph.edges.map((e, i) => (
                      <button
                        className="result"
                        key={e.id}
                        onClick={() => A(e.id)}
                      >
                        <small>
                          {i + 1} · {e.status}
                        </small>
                        {label(node(e.source)!, jp)} → {e.kind} →{" "}
                        {label(node(e.target)!, jp)}
                      </button>
                    ))}
                  </div>
                )}
                <p>{jp ? current.en : current.ja}</p>
                {current.kind === "Regimen" && (
                  <p>Workbook ID · {current.code} · Internal reference</p>
                )}
                {current.status === "Candidate" && (
                  <p>Unverified research candidate. Hospital use unknown.</p>
                )}
                {current.target ? (
                  <div className="steps">
                    <button onClick={() => focus(current.source)}>
                      {label(node(current.source)!, jp)}
                    </button>
                    <p>
                      ↓ {current.kind} · {current.status}
                    </p>
                    <button onClick={() => focus(current.target)}>
                      {label(node(current.target)!, jp)}
                    </button>
                  </div>
                ) : null}
                {graph && root === current.id && current.kind === "Regimen" && (
                  <Button
                    onClick={() =>
                      P({
                        ...graph,
                        nodes: [
                          current,
                          ...graph.nodes.filter((n) => n.id !== root),
                        ],
                      })
                    }
                  >
                    Pin for comparison
                  </Button>
                )}
                {pin && pinned && graph && node(root)?.kind === "Regimen" && (
                  <section>
                    <h4>Compared with {label(pinned, jp)}</h4>
                    {Array.from(
                      new Map(
                        [
                          ...components(pin, pinned.id),
                          ...components(graph, root),
                        ].map((n) => [n.id, n]),
                      ).values(),
                    ).map((n) => (
                      <p key={n.id}>
                        {label(n, jp)} ·{" "}
                        {components(pin, pinned.id).some((x) => x.id === n.id)
                          ? components(graph, root).some((x) => x.id === n.id)
                            ? "Shared"
                            : "Pinned only"
                          : "Current only"}
                      </p>
                    ))}
                    <Button onClick={() => P(undefined)}>
                      Clear comparison
                    </Button>
                  </section>
                )}
                {!graph?.path &&
                  current.id === root &&
                  [
                    "Regimen",
                    "Hospital regimen",
                    "Ingredient",
                    "Listed substance",
                  ].includes(current.kind) && (
                    <Crosswalk key={root} id={root} jp={jp} show={chain} />
                  )}
                {!current.target && (
                  <>
                    <h4>Connections on this map</h4>
                    {edges
                      .filter((e) => [e.source, e.target].includes(current.id))
                      .map((e) => {
                        const n = node(
                          e.source === current.id ? e.target : e.source,
                        )!;
                        return (
                          <button
                            key={e.id}
                            className="result"
                            onClick={() => A(e.id)}
                          >
                            <small>
                              {e.kind} · {e.status}
                            </small>
                            {label(n, jp)} ↗
                          </button>
                        );
                      })}
                  </>
                )}
                <Evidence x={current} />
              </>
            )}
          </aside>
        </main>
      )}
    </>
  );
}
