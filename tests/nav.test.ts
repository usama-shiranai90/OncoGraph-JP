import { expect, test } from "vitest";
import {
  adopt,
  crumbs,
  emptyStack,
  parseSnapshot,
  push,
  reachable,
  rename,
  seek,
  type Entry,
} from "../lib/nav";

const e = (k: string): Entry => ({
  k,
  root: "r" + k,
  ja: "記録" + k,
  en: "Record " + k,
});

test("pushing after going back drops the forward entries, as the browser does", () => {
  let s = push(push(push(emptyStack, e("a")), e("b")), e("c"));
  expect(s.at).toBe(2);
  s = seek(s, "a")!;
  expect(s.at).toBe(0);
  s = push(s, e("d"));
  expect(s.entries.map((x) => x.k)).toEqual(["a", "d"]);
  expect(seek(s, "c")).toBeNull();
  expect(reachable(s)).toEqual(new Set(["a", "d"]));
});

test("the stack keeps the most recent entries", () => {
  let s = emptyStack;
  for (let i = 0; i < 10; i++) s = push(s, e(String(i)), 4);
  expect(s.entries.map((x) => x.k)).toEqual(["6", "7", "8", "9"]);
  expect(s.at).toBe(3);
});

test("breadcrumbs centre on the current entry and know their distance", () => {
  let s = emptyStack;
  for (const k of "abcdefg") s = push(s, e(k));
  s = seek(s, "c")!;
  const list = crumbs(s, 5);
  expect(list.map((x) => x.k)).toEqual(["a", "b", "c", "d", "e"]);
  expect(list.map((x) => x.delta)).toEqual([-2, -1, 0, 1, 2]);
  s = seek(s, "g")!;
  expect(crumbs(s, 3).map((x) => [x.k, x.delta])).toEqual([
    ["e", -2],
    ["f", -1],
    ["g", 0],
  ]);
  expect(crumbs(emptyStack)).toEqual([]);
});

test("pages without a map count towards the distance but are not shown", () => {
  let s = push(push(emptyStack, e("a")), {
    ...e("src"),
    root: "",
    page: "sources",
  });
  s = push(push(s, e("b")), { k: "home", root: "", ja: "", en: "" });
  expect(crumbs(s).map((x) => [x.k, x.delta])).toEqual([
    ["a", -3],
    ["b", -1],
    ["home", 0],
  ]);
  // On a page without a map there is no trail to show.
  expect(crumbs(seek(s, "src")!)).toEqual([]);
});

test("the same view either side of another page shows once", () => {
  let s = push(push(emptyStack, e("a")), e("b"));
  s = push(s, { k: "src", root: "", ja: "", en: "", page: "sources" });
  s = push(s, { ...e("b"), k: "b2" });
  expect(crumbs(s).map((x) => [x.k, x.delta])).toEqual([
    ["a", -3],
    ["b2", 0],
  ]);
  // Back on the first of the two, it is the one shown.
  expect(crumbs(seek(s, "b")!).map((x) => [x.k, x.delta])).toEqual([
    ["a", -1],
    ["b", 0],
  ]);
  // A traced path from the same record is a different view.
  s = push(s, { ...e("b"), k: "b3", toJa: "終点", toEn: "End" });
  expect(crumbs(s).map((x) => x.k)).toEqual(["a", "b2", "b3"]);
});

test("an entry that lost its key keeps it when the stack had moved to it", () => {
  // Forward from a to b: b is current, and the last map page shown is b's.
  const s = seek(push(push(push(emptyStack, e("a")), e("b")), e("c")), "b")!;
  const last = { url: "/graph/rb", k: "b" };
  expect(adopt(s, "/graph/rb", last)).toBe("b");
  // So the step after it survives: nothing is pushed.
  expect(seek(s, adopt(s, "/graph/rb", last)!)!.entries).toHaveLength(3);
  // Another URL, another last key or a page without a map: a new entry.
  expect(adopt(s, "/graph/rx", last)).toBeNull();
  expect(adopt(s, "/graph/rb", { url: "/graph/rb", k: "a" })).toBeNull();
  expect(adopt(s, "/graph/rb", { url: null, k: null })).toBeNull();
  const page = push(s, { ...e("p"), page: "sources" });
  expect(adopt(page, "/graph/rb", { url: "/graph/rb", k: "p" })).toBeNull();
  expect(adopt(emptyStack, "/graph/rb", last)).toBeNull();
});

test("renaming an entry keeps its place", () => {
  const s = rename(push(push(emptyStack, e("a")), e("b")), "a", {
    en: "Breast cancer",
  });
  expect(s.entries[0].en).toBe("Breast cancer");
  expect(s.at).toBe(1);
});

test("malformed snapshots are ignored", () => {
  const good = {
    root: "x",
    src: { t: "n" },
    depth: 1,
    grown: [],
    selected: "x",
    tab: "summary",
    drawer: true,
    expanded: [],
    off: ["Product"],
    keep: [],
    filter: "",
    view: "lattice",
  };
  expect(parseSnapshot(JSON.stringify(good))).toEqual(good);
  expect(parseSnapshot(null)).toBeNull();
  expect(parseSnapshot("{")).toBeNull();
  expect(parseSnapshot(JSON.stringify({ ...good, view: "3d" }))).toBeNull();
  expect(parseSnapshot(JSON.stringify({ ...good, off: [1] }))).toBeNull();
});
