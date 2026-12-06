// Browser history for the map. Each recentre, trace or product route is its
// own history entry, and the view as it was left is kept per entry in
// sessionStorage, so Back, Forward, a reload or a return from another page
// restores it. Every page of the app is a step in the stack, the pages
// without a map too, so a breadcrumb's distance is the browser's. The
// explorer supplies how to read its view (capture) and how to put one back
// (apply); everything about keys and storage lives here.
import { useEffect, useRef, useState } from "react";
import {
  adopt,
  emptyStack,
  newKey,
  PAGES,
  parseSnapshot,
  push,
  reachable,
  rename,
  seek,
  type Entry,
  type Snapshot,
  type Stack,
} from "../lib/nav";

const SNAP = "oncograph.snap.",
  STACK = "oncograph.nav",
  // The last map page this tab showed, and its entry's key.
  LAST = "oncograph.last",
  LASTK = "oncograph.lastk";

function get(key: string) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
function put(key: string, value: string) {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Storage full or blocked: the view is simply not kept.
  }
}
function readStack(): Stack {
  try {
    const v = JSON.parse(get(STACK) || "null");
    return Array.isArray(v?.entries) && typeof v.at === "number"
      ? v
      : emptyStack;
  } catch {
    return emptyStack;
  }
}
// Saves the stack and drops snapshots it can no longer reach.
function writeStack(s: Stack) {
  put(STACK, JSON.stringify(s));
  const keep = reachable(s);
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k?.startsWith(SNAP) && !keep.has(k.slice(SNAP.length)))
        sessionStorage.removeItem(k);
    }
  } catch {}
}
// The record a map URL is centred on: /graph/<id>, /cancers/<id>…
export const idFromUrl = () =>
  /^\/[a-z]+\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(
    location.pathname,
  )?.[1] || "";
// The last map page this tab showed, for the Map link on other pages.
export const lastMap = () => get(LAST) || "/graph";
const here = () => location.pathname + location.search;
const mark = (k: string) => {
  put(LAST, here());
  put(LASTK, k);
};
const onMap = () => !PAGES.includes(location.pathname.split("/")[1]);

export function useHistoryNav(o: {
  // A page without a map (sources, validation, overview), or "".
  page: string;
  // The view now, read synchronously, or null when there is none.
  capture: () => Snapshot | null;
  // Put a stored view back.
  apply: (s: Snapshot) => void;
  // Open a record with nothing stored for it.
  start: (id: string) => void;
  // Show the start picker: an entry with no record.
  home: () => void;
}) {
  const [stack, setStack] = useState<Stack>(emptyStack);
  const key = useRef(""),
    current = useRef<Stack>(emptyStack),
    latest = useRef(o);
  useEffect(() => {
    latest.current = o;
  });
  const set = (s: Stack) => {
    current.current = s;
    writeStack(s);
    setStack(s);
  };
  // Saves the view under the entry it belongs to.
  const remember = () => {
    const s = latest.current.capture();
    if (s && key.current) put(SNAP + key.current, JSON.stringify(s));
  };

  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => {
      if (!live) return;
      const page = latest.current.page,
        stored = readStack(),
        id = page ? "" : idFromUrl();
      let k: string | undefined = history.state?.og?.k;
      const fresh = !k,
        again = here() === get(LAST);
      if (!k) {
        // An entry this tab has not stamped yet (a typed URL or a link), or
        // one whose key Next.js dropped on the way back to it.
        k =
          adopt(stored, here(), { url: get(LAST), k: get(LASTK) }) || newKey();
        history.replaceState(
          { ...history.state, og: { k } },
          "",
          location.href,
        );
      }
      key.current = k;
      const at = seek(stored, k),
        last = get(LASTK);
      // A link back to the map page this tab showed last (the Map link on
      // another page) carries its names over, and its view below.
      const was =
        fresh && again && last
          ? stored.entries.find((e) => e.k === last && !e.page)
          : undefined;
      set(
        at ||
          push(stored, {
            k,
            root: id,
            ja: was?.ja || "",
            en: was?.en || "",
            ...(page ? { page } : {}),
          }),
      );
      if (page) return;
      if (id) mark(k);
      const s =
        parseSnapshot(get(SNAP + k)) ||
        (was && last ? parseSnapshot(get(SNAP + last)) : null);
      if (s) latest.current.apply(s);
      else if (id) latest.current.start(id);
    });
    const leave = () => remember();
    const onPop = (e: PopStateEvent) => {
      const k = e.state?.og?.k;
      if (!k || k === key.current) return;
      // The view being left, under its own key, before moving.
      remember();
      key.current = k;
      const at = seek(current.current, k);
      if (at) set(at);
      // Another page: the route change mounts it, and it finds its entry.
      if (latest.current.page || !onMap()) return;
      const id = idFromUrl();
      if (id) mark(k);
      const s = parseSnapshot(get(SNAP + k));
      if (s) latest.current.apply(s);
      else if (id) latest.current.start(id);
      else latest.current.home();
    };
    addEventListener("pagehide", leave);
    addEventListener("popstate", onPop);
    return () => {
      live = false;
      removeEventListener("pagehide", leave);
      removeEventListener("popstate", onPop);
      remember();
    };
    // Runs once per mount; the callbacks are read through `latest`.
  }, []);

  return {
    stack,
    // A new entry for a new view; the one being left is saved first.
    go(entry: Omit<Entry, "k">, url: string) {
      remember();
      const k = newKey();
      history.pushState({ og: { k } }, "", url);
      key.current = k;
      mark(k);
      set(push(current.current, { k, ...entry }));
    },
    // The current entry now shows this record, without a new entry (a
    // researcher's first record, or a changed depth).
    stamp(entry: Omit<Entry, "k">) {
      if (!key.current) return;
      const at = seek(current.current, key.current);
      set(
        at
          ? rename(at, key.current, entry)
          : push(current.current, { k: key.current, ...entry }),
      );
    },
    // Names for the current entry, once its record has loaded.
    label(names: Partial<Entry>) {
      if (!key.current || !seek(current.current, key.current)) return;
      set(rename(current.current, key.current, names));
    },
    // Rewrites the current entry's URL, such as ?view=lattice.
    replace(url: string) {
      history.replaceState(history.state, "", url);
      mark(key.current);
    },
    remember,
  };
}
