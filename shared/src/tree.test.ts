import { expect, test } from "vitest";
import { buildTree, type TreeLocation } from "./tree";

const loc = (id: string, parentId: string | null, name = id): TreeLocation => ({ id, name, kind: "room", parentId });

test("paths, children and descendants", () => {
  const t = buildTree([loc("a", null, "House"), loc("b", "a", "Garage"), loc("c", "b", "Shelf")]);
  expect(t.roots).toEqual(["a"]);
  expect(t.childrenOf("a")).toEqual(["b"]);
  expect(t.pathOf("c")).toEqual(["House", "Garage", "Shelf"]);
  expect([...t.descendantsOf("a")].sort()).toEqual(["b", "c"]);
  expect(t.has("c")).toBe(true);
  expect(t.has("zzz")).toBe(false);
  expect(t.pathOf("zzz")).toEqual([]);
});

test("a <-> b cycle terminates and both ids are reachable from roots", () => {
  const t = buildTree([loc("a", "b"), loc("b", "a")]);
  expect(t.roots).toEqual(["a"]); // lowest id breaks the cycle
  expect(t.pathOf("b")).toEqual(["a", "b"]);
  expect([...t.descendantsOf("a")]).toEqual(["b"]);
  const seen = new Set<string>();
  const walk = (id: string) => { seen.add(id); t.childrenOf(id).forEach(walk); };
  t.roots.forEach(walk);
  expect(seen).toEqual(new Set(["a", "b"]));
});

test("a location that is its own parent becomes a root", () => {
  const t = buildTree([loc("a", "a")]);
  expect(t.roots).toEqual(["a"]);
  expect(t.pathOf("a")).toEqual(["a"]);
});

test("parent missing -> location becomes a root", () => {
  const t = buildTree([loc("a", "gone")]);
  expect(t.roots).toEqual(["a"]);
});

test("canMove rejects self and descendants, allows root", () => {
  const t = buildTree([loc("x", null), loc("y", "x"), loc("z", null)]);
  expect(t.canMove("x", "x")).toBe(false);
  expect(t.canMove("x", "y")).toBe(false);
  expect(t.canMove("x", null)).toBe(true);
  expect(t.canMove("y", "z")).toBe(true);
});

test("siblings sort by name", () => {
  const t = buildTree([loc("1", null, "ב"), loc("2", null, "א"), loc("3", null, "Zed")]);
  expect(t.roots.map((id) => t.pathOf(id)[0])).toEqual(["א", "ב", "Zed"]);
});

test("parentOf follows the repaired tree", () => {
  const t = buildTree([loc("a", "b"), loc("b", "a"), loc("c", "b"), loc("d", "gone")]);
  expect(t.parentOf("a")).toBeNull();
  expect(t.parentOf("b")).toBe("a");
  expect(t.parentOf("c")).toBe("b");
  expect(t.parentOf("d")).toBeNull();
  expect(t.parentOf("zzz")).toBeNull();
});
