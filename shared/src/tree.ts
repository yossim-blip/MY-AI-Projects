/** Location tree: paths and descendants. Tolerates missing parents and cycles (offline edits can create them). */
import type { LocationKind } from "./inventory";

export interface TreeLocation { id: string; name: string; kind: LocationKind; parentId: string | null }
export interface LocationTree {
  roots: string[];
  /** Child ids, sorted by name. */
  childrenOf(id: string): string[];
  /** Names from the root down to `id`; empty for an unknown id. */
  pathOf(id: string): string[];
  /** Parent after cycle and missing-parent repair; null for roots and unknown ids. */
  parentOf(id: string): string | null;
  descendantsOf(id: string): Set<string>;
  /** False when moving `id` under itself or one of its descendants. */
  canMove(id: string, newParentId: string | null): boolean;
  has(id: string): boolean;
}

const collator = new Intl.Collator(["he", "en"]);

/**
 * Builds the tree. A location with no known parent (or itself as parent) is a root.
 * Each cycle is broken by making its lowest id a root, so every location is reachable.
 */
export function buildTree(locations: readonly TreeLocation[]): LocationTree {
  const byId = new Map(locations.map((l) => [l.id, l]));
  const parent = new Map<string, string | null>();
  for (const l of locations) parent.set(l.id, l.parentId && l.parentId !== l.id && byId.has(l.parentId) ? l.parentId : null);

  const children = new Map<string, string[]>();
  const index = () => {
    children.clear();
    for (const [id, p] of parent) if (p) (children.get(p) ?? children.set(p, []).get(p)!).push(id);
  };
  const reach = (from: string[], seen: Set<string>) => {
    const stack = [...from];
    while (stack.length) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      stack.push(...(children.get(id) ?? []));
    }
  };
  index();
  const seen = new Set<string>();
  reach([...parent].filter(([, p]) => p === null).map(([id]) => id), seen);
  for (const id of [...parent.keys()].sort()) {
    if (seen.has(id)) continue;
    parent.set(id, null); // lowest unreachable id roots its cycle
    index();
    reach([id], seen);
  }

  const byName = (a: string, b: string) => collator.compare(byId.get(a)!.name, byId.get(b)!.name) || (a < b ? -1 : 1);
  for (const list of children.values()) list.sort(byName);
  const roots = [...parent].filter(([, p]) => p === null).map(([id]) => id).sort(byName);

  const descendantsOf = (id: string) => {
    const out = new Set<string>();
    const stack = [...(children.get(id) ?? [])];
    while (stack.length) {
      const c = stack.pop()!;
      if (out.has(c)) continue;
      out.add(c);
      stack.push(...(children.get(c) ?? []));
    }
    return out;
  };
  return {
    roots,
    childrenOf: (id) => children.get(id) ?? [],
    pathOf(id) {
      const names: string[] = [];
      for (let cur: string | null | undefined = id; cur && byId.has(cur); cur = parent.get(cur)) names.unshift(byId.get(cur)!.name);
      return names;
    },
    parentOf: (id) => parent.get(id) ?? null,
    descendantsOf,
    canMove: (id, newParentId) => newParentId === null || (newParentId !== id && !descendantsOf(id).has(newParentId)),
    has: (id) => byId.has(id),
  };
}
