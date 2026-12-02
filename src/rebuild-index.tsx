import { showHUD } from "@raycast/api";
import { showFailureToast } from "@raycast/utils";
import { getSecret, KeychainItem, listItems, SecretNotFoundError } from "./lib/keychain";
import { Field, FIELD_NAME_PATTERN, Group, GROUP_NAME_PATTERN, loadIndex, saveIndex } from "./lib/index-store";

async function buildField(group: string, item: KeychainItem): Promise<Field | undefined> {
  if (!item.plain) {
    return { name: item.field };
  }
  try {
    return { name: item.field, plain: true, value: await getSecret(group, item.field) };
  } catch (error) {
    if (error instanceof SecretNotFoundError) {
      return undefined;
    }
    throw error;
  }
}

export default async function RebuildIndex() {
  try {
    const items = (await listItems()).filter(
      (item) => GROUP_NAME_PATTERN.test(item.group) && FIELD_NAME_PATTERN.test(item.field),
    );
    const found = new Map<string, KeychainItem[]>();
    for (const item of items) {
      found.set(item.group, [...(found.get(item.group) ?? []), item]);
    }

    const index = await loadIndex();
    const existing = new Map(index.groups.map((g) => [g.name, g]));
    const names = [
      ...index.groups.map((g) => g.name).filter((name) => found.has(name)),
      ...[...found.keys()].filter((name) => !existing.has(name)).sort(),
    ];

    const groups: Group[] = [];
    for (const name of names) {
      const groupItems = found.get(name) ?? [];
      const order = existing.get(name)?.fields.map((f) => f.name) ?? [];
      const rank = (field: string) => {
        const position = order.indexOf(field);
        return position === -1 ? order.length : position;
      };
      const sorted = [...groupItems].sort((a, b) => rank(a.field) - rank(b.field) || a.field.localeCompare(b.field));
      const fields: Field[] = [];
      for (const item of sorted) {
        const field = await buildField(name, item);
        if (field) {
          fields.push(field);
        }
      }
      if (fields.length > 0) {
        groups.push({ name, note: existing.get(name)?.note, fields, updatedAt: Date.now() });
      }
    }

    await saveIndex({ version: 1, groups });
    await showHUD(groups.length === 1 ? "Found 1 group" : `Found ${groups.length} groups`);
  } catch (error) {
    await showFailureToast(error, { title: "Failed to Rebuild Index" });
  }
}
