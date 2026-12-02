import { showHUD } from "@raycast/api";
import { showFailureToast } from "@raycast/utils";
import { GROUP_NAME_PATTERN, Index, Item, itemId, KEY_PATTERN, loadIndex, saveIndex } from "./lib/index-store";
import { getSecret, listItems, SecretNotFoundError } from "./lib/keychain";

export default async function RebuildIndex() {
  try {
    const found = (await listItems()).filter(
      (entry) => (entry.group === undefined || GROUP_NAME_PATTERN.test(entry.group)) && KEY_PATTERN.test(entry.key),
    );
    const previous = await loadIndex();
    const known = new Map(previous.items.map((item) => [itemId(item.group, item.key), item]));
    const order = new Map(previous.items.map((item, position) => [itemId(item.group, item.key), position]));
    found.sort(
      (a, b) =>
        (order.get(itemId(a.group, a.key)) ?? Infinity) - (order.get(itemId(b.group, b.key)) ?? Infinity) ||
        itemId(a.group, a.key).localeCompare(itemId(b.group, b.key)),
    );

    const items: Item[] = [];
    for (const entry of found) {
      const old = known.get(itemId(entry.group, entry.key));
      const base: Item = {
        group: entry.group,
        key: entry.key,
        updatedAt: old?.updatedAt ?? Date.now(),
        accessedAt: old?.accessedAt,
      };
      if (!entry.plain) {
        items.push(base);
        continue;
      }
      try {
        items.push({ ...base, plain: true, value: await getSecret(entry.group, entry.key) });
      } catch (error) {
        if (!(error instanceof SecretNotFoundError)) {
          throw error;
        }
      }
    }

    const index: Index = { version: 2, items, groups: previous.groups };
    await saveIndex(index);
    await showHUD(items.length === 1 ? "Found 1 item" : `Found ${items.length} items`);
  } catch (error) {
    await showFailureToast(error, { title: "Failed to Rebuild Index" });
  }
}
