import { LocalStorage } from "@raycast/api";

export type Field = {
  name: string;
  plain?: boolean;
  value?: string;
};

export type Group = {
  name: string;
  note?: string;
  fields: Field[];
  updatedAt: number;
};

export type Index = {
  version: 1;
  groups: Group[];
};

const KEY = "index";

export const GROUP_NAME_PATTERN = /^[a-z0-9._-]+$/;
export const FIELD_NAME_PATTERN = /^[A-Za-z0-9_]+$/;

export async function loadIndex(): Promise<Index> {
  const raw = await LocalStorage.getItem<string>(KEY);
  if (!raw) {
    return { version: 1, groups: [] };
  }
  const parsed = JSON.parse(raw) as Index;
  return { version: 1, groups: Array.isArray(parsed.groups) ? parsed.groups : [] };
}

export async function saveIndex(index: Index): Promise<void> {
  await LocalStorage.setItem(KEY, JSON.stringify(index));
}

export async function upsertGroup(group: Group, previousName?: string): Promise<void> {
  const index = await loadIndex();
  const target = previousName ?? group.name;
  const position = index.groups.findIndex((g) => g.name === target);
  const next = { ...group, updatedAt: Date.now() };
  if (position === -1) {
    index.groups.push(next);
  } else {
    index.groups[position] = next;
  }
  await saveIndex(index);
}

export async function removeGroup(name: string): Promise<void> {
  const index = await loadIndex();
  index.groups = index.groups.filter((g) => g.name !== name);
  await saveIndex(index);
}

export async function updateGroup(name: string, update: (group: Group) => Group): Promise<void> {
  const index = await loadIndex();
  const position = index.groups.findIndex((g) => g.name === name);
  if (position === -1) {
    return;
  }
  index.groups[position] = { ...update(index.groups[position]), updatedAt: Date.now() };
  await saveIndex(index);
}

export async function removeField(group: string, field: string): Promise<void> {
  await updateGroup(group, (g) => ({ ...g, fields: g.fields.filter((f) => f.name !== field) }));
}
