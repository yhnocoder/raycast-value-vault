import { LocalStorage } from "@raycast/api";

export type Item = {
  group?: string;
  key: string;
  plain?: boolean;
  value?: string;
  updatedAt: number;
  accessedAt?: number;
};

export type GroupMeta = {
  accessedAt?: number;
};

export type Index = {
  version: 2;
  items: Item[];
  groups: Record<string, GroupMeta>;
};

type LegacyIndex = {
  version: 1;
  groups: { name: string; fields: { name: string; plain?: boolean; value?: string }[]; updatedAt: number }[];
};

const KEY = "index";

export const GROUP_NAME_PATTERN = /^[a-z0-9._-]+$/;
export const KEY_PATTERN = /^[A-Za-z0-9_]+$/;

export const itemId = (group: string | undefined, key: string) => (group ? `${group}/${key}` : key);

const emptyIndex = (): Index => ({ version: 2, items: [], groups: {} });

function migrate(legacy: LegacyIndex): Index {
  const index = emptyIndex();
  for (const group of legacy.groups ?? []) {
    for (const field of group.fields ?? []) {
      index.items.push({
        group: group.name,
        key: field.name,
        plain: field.plain,
        value: field.value,
        updatedAt: group.updatedAt ?? Date.now(),
      });
    }
  }
  return index;
}

export async function loadIndex(): Promise<Index> {
  const raw = await LocalStorage.getItem<string>(KEY);
  if (!raw) {
    return emptyIndex();
  }
  const parsed = JSON.parse(raw) as Index | LegacyIndex;
  if (parsed.version === 1) {
    const migrated = migrate(parsed);
    await saveIndex(migrated);
    return migrated;
  }
  return {
    version: 2,
    items: Array.isArray(parsed.items) ? parsed.items : [],
    groups: parsed.groups && typeof parsed.groups === "object" ? parsed.groups : {},
  };
}

export async function saveIndex(index: Index): Promise<void> {
  for (const name of Object.keys(index.groups)) {
    if (!index.items.some((item) => item.group === name)) {
      delete index.groups[name];
    }
  }
  await LocalStorage.setItem(KEY, JSON.stringify(index));
}

async function mutate(change: (index: Index) => void): Promise<void> {
  const index = await loadIndex();
  change(index);
  await saveIndex(index);
}

const matches = (item: Item, group: string | undefined, key: string) =>
  (item.group ?? undefined) === (group ?? undefined) && item.key === key;

export function findItem(index: Index, group: string | undefined, key: string): Item | undefined {
  return index.items.find((item) => matches(item, group, key));
}

export async function upsertItems(items: Omit<Item, "updatedAt" | "accessedAt">[]): Promise<void> {
  await mutate((index) => {
    for (const next of items) {
      const existing = findItem(index, next.group, next.key);
      const item: Item = {
        group: next.group,
        key: next.key,
        ...(next.plain ? { plain: true, value: next.value } : {}),
        updatedAt: Date.now(),
        accessedAt: existing?.accessedAt,
      };
      if (existing) {
        index.items[index.items.indexOf(existing)] = item;
      } else {
        index.items.push(item);
      }
    }
  });
}

export async function removeItem(group: string | undefined, key: string): Promise<void> {
  await mutate((index) => {
    index.items = index.items.filter((item) => !matches(item, group, key));
  });
}

export async function removeGroup(name: string): Promise<void> {
  await mutate((index) => {
    index.items = index.items.filter((item) => item.group !== name);
    delete index.groups[name];
  });
}

export async function renameGroup(from: string, to: string): Promise<void> {
  await mutate((index) => {
    for (const item of index.items) {
      if (item.group === from) {
        item.group = to;
      }
    }
    if (index.groups[from]) {
      index.groups[to] = index.groups[from];
      delete index.groups[from];
    }
  });
}

export async function touchItem(group: string | undefined, key: string): Promise<void> {
  await mutate((index) => {
    const item = findItem(index, group, key);
    if (item) {
      item.accessedAt = Date.now();
    }
  });
}

export async function touchGroup(name: string): Promise<void> {
  await mutate((index) => {
    index.groups[name] = { ...index.groups[name], accessedAt: Date.now() };
  });
}
