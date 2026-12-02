import { findItem, GROUP_NAME_PATTERN, Index, Item, itemId, KEY_PATTERN } from "./index-store";

export type Query =
  | { kind: "browse"; prefix: string }
  | { kind: "group"; group?: string; prefix: string }
  | { kind: "assign"; group?: string; key: string; value: string; error?: string };

export function parseQuery(text: string): Query {
  const eq = text.indexOf("=");
  if (eq !== -1) {
    const left = text.slice(0, eq).trim().toLowerCase();
    const value = text.slice(eq + 1).trim();
    const slash = left.indexOf("/");
    const group = slash === -1 ? undefined : left.slice(0, slash) || undefined;
    const key = slash === -1 ? left : left.slice(slash + 1);
    let error: string | undefined;
    if (group !== undefined && !GROUP_NAME_PATTERN.test(group)) {
      error = "Invalid group";
    } else if (!KEY_PATTERN.test(key)) {
      error = "Invalid key";
    }
    return { kind: "assign", group, key, value, error };
  }
  const q = text.trim().toLowerCase();
  const slash = q.indexOf("/");
  if (slash !== -1) {
    return { kind: "group", group: q.slice(0, slash) || undefined, prefix: q.slice(slash + 1) };
  }
  return { kind: "browse", prefix: q };
}

export type Row =
  { type: "group"; name: string; rank: number } | { type: "item"; item: Item; rank: number; title: string };

const itemRank = (item: Item) => item.accessedAt ?? item.updatedAt;

function groupRank(index: Index, name: string): number {
  return Math.max(
    index.groups[name]?.accessedAt ?? 0,
    ...index.items.filter((item) => item.group === name).map(itemRank),
  );
}

function groupNames(index: Index): string[] {
  return [...new Set(index.items.flatMap((item) => (item.group ? [item.group] : [])))];
}

const byRank = (a: Row, b: Row) => b.rank - a.rank;

export function buildRows(index: Index, query: Query): Row[] {
  const itemRow = (item: Item, title = itemId(item.group, item.key)): Row => ({
    type: "item",
    item,
    rank: itemRank(item),
    title,
  });
  const groupRow = (name: string): Row => ({ type: "group", name, rank: groupRank(index, name) });

  if (query.kind === "assign") {
    const existing = query.error ? undefined : findItem(index, query.group, query.key);
    return existing ? [itemRow(existing)] : [];
  }

  if (query.kind === "group") {
    const items = index.items
      .filter((item) => item.group === query.group && item.key.startsWith(query.prefix))
      .map((item) => itemRow(item, item.key))
      .sort(byRank);
    const showGroup = query.group !== undefined && query.prefix === "" && items.length > 0;
    return showGroup ? [groupRow(query.group as string), ...items] : items;
  }

  if (query.prefix === "") {
    return [
      ...groupNames(index).map(groupRow),
      ...index.items.filter((item) => !item.group).map((item) => itemRow(item)),
    ].sort(byRank);
  }

  return [
    ...groupNames(index)
      .filter((name) => name.startsWith(query.prefix))
      .map(groupRow),
    ...index.items.filter((item) => item.key.startsWith(query.prefix)).map((item) => itemRow(item)),
  ].sort(byRank);
}
