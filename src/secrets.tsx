import {
  Action,
  ActionPanel,
  Alert,
  Clipboard,
  closeMainWindow,
  confirmAlert,
  Icon,
  Keyboard,
  List,
  showHUD,
  showToast,
  Toast,
  useNavigation,
} from "@raycast/api";
import { showFailureToast, usePromise } from "@raycast/utils";
import { useState } from "react";
import { AddForm, RenameGroupForm } from "./forms";
import { FormatId, formatIds, formats, isFormatId, Pair } from "./lib/formats";
import {
  findItem,
  Item,
  itemId,
  loadIndex,
  removeGroup,
  removeItem,
  touchGroup,
  touchItem,
  upsertItems,
} from "./lib/index-store";
import { deleteSecret, getSecret, SecretNotFoundError, setSecret } from "./lib/keychain";
import { buildRows, parseQuery, Query } from "./lib/query";

const shortcuts = {
  paste: { modifiers: ["cmd"], key: "return" },
  copyGroup: { modifiers: ["cmd", "shift"], key: "e" },
  edit: { modifiers: ["cmd"], key: "e" },
  showItems: { modifiers: ["cmd"], key: "o" },
  rename: { modifiers: ["cmd"], key: "r" },
  add: { modifiers: ["cmd"], key: "n" },
  togglePlain: { modifiers: ["cmd", "shift"], key: "p" },
  delete: { modifiers: ["ctrl"], key: "x" },
} satisfies Record<string, Keyboard.Shortcut>;

export default function Secrets() {
  const { push } = useNavigation();
  const { data, isLoading, revalidate } = usePromise(loadIndex);
  const [searchText, setSearchText] = useState("");
  const [format, setFormat] = useState<FormatId>("env");
  const formatTitle = formats[format].title;
  const index = data ?? { version: 2 as const, items: [], groups: {} };
  const query = parseQuery(searchText);
  const rows = buildRows(index, query);

  async function handleMissing(group: string | undefined, key: string) {
    await showToast({
      style: Toast.Style.Failure,
      title: "Value Not Found",
      primaryAction: {
        title: "Remove from List",
        onAction: async (toast) => {
          await removeItem(group, key);
          await toast.hide();
          revalidate();
        },
      },
    });
  }

  async function guarded<T>(task: () => Promise<T>, failureTitle: string): Promise<T | undefined> {
    try {
      return await task();
    } catch (error) {
      if (error instanceof SecretNotFoundError) {
        await handleMissing(error.group, error.key);
      } else {
        await showFailureToast(error, { title: failureTitle });
      }
      return undefined;
    }
  }

  async function output(text: string, paste: boolean) {
    if (paste) {
      await closeMainWindow();
      await Clipboard.paste(text);
      return;
    }
    await Clipboard.copy(text, { concealed: true });
    await showHUD("Copied");
  }

  async function copyItem(item: Item, paste = false) {
    const value = await guarded(() => getSecret(item.group, item.key), "Failed to Copy");
    if (value === undefined) {
      return;
    }
    await touchItem(item.group, item.key);
    await output(value, paste);
  }

  async function copyGroup(name: string, paste = false) {
    const pairs = await guarded(async () => {
      const result: Pair[] = [];
      for (const item of index.items.filter((i) => i.group === name)) {
        result.push({ name: item.key, value: await getSecret(name, item.key) });
      }
      return result;
    }, "Failed to Copy");
    if (pairs === undefined) {
      return;
    }
    await touchGroup(name);
    await output(formats[format].render(pairs), paste);
  }

  async function assign(group: string | undefined, key: string, value: string) {
    try {
      const current = await loadIndex();
      const plain = findItem(current, group, key)?.plain === true;
      await setSecret(group, key, value, plain);
      await upsertItems([{ group, key, plain, value }]);
      setSearchText("");
      revalidate();
      await showToast({ style: Toast.Style.Success, title: "Saved" });
    } catch (error) {
      await showFailureToast(error, { title: "Failed to Save" });
    }
  }

  async function togglePlain(item: Item) {
    const plain = item.plain !== true;
    await guarded(async () => {
      const value = await getSecret(item.group, item.key);
      await deleteSecret(item.group, item.key);
      await setSecret(item.group, item.key, value, plain);
      await upsertItems([{ group: item.group, key: item.key, plain, value }]);
      revalidate();
    }, "Failed to Update");
  }

  async function deleteItem(item: Item) {
    if (
      !(await confirmAlert({
        title: `Delete ${itemId(item.group, item.key)}?`,
        primaryAction: { title: "Delete", style: Alert.ActionStyle.Destructive },
      }))
    ) {
      return;
    }
    try {
      await removeItem(item.group, item.key);
      await deleteSecret(item.group, item.key);
      revalidate();
    } catch (error) {
      await showFailureToast(error, { title: "Failed to Delete" });
    }
  }

  async function deleteGroup(name: string) {
    if (
      !(await confirmAlert({
        title: `Delete ${name}/?`,
        primaryAction: { title: "Delete", style: Alert.ActionStyle.Destructive },
      }))
    ) {
      return;
    }
    try {
      const items = index.items.filter((item) => item.group === name);
      await removeGroup(name);
      for (const item of items) {
        await deleteSecret(name, item.key);
      }
      revalidate();
    } catch (error) {
      await showFailureToast(error, { title: "Failed to Delete" });
    }
  }

  function openAddForm(group?: string, content?: string) {
    push(<AddForm group={group} content={content} onSaved={revalidate} />);
  }

  function addFormPrefill(): { group?: string; content?: string } {
    if (query.kind === "group") {
      return { group: query.group, content: query.prefix ? `${query.prefix}=` : undefined };
    }
    if (query.kind === "browse" && query.prefix) {
      return { content: `${query.prefix}=` };
    }
    return {};
  }

  const addAction = (group?: string) => (
    <Action title="Add" icon={Icon.Plus} shortcut={shortcuts.add} onAction={() => openAddForm(group)} />
  );

  function renderGroup(name: string) {
    return (
      <List.Item
        key={`group:${name}`}
        id={`group:${name}`}
        title={`${name}/`}
        icon={Icon.Folder}
        actions={
          <ActionPanel>
            <ActionPanel.Section>
              <Action title={`Copy All as ${formatTitle}`} icon={Icon.CopyClipboard} onAction={() => copyGroup(name)} />
              <Action
                title={`Paste All as ${formatTitle}`}
                icon={Icon.Clipboard}
                shortcut={shortcuts.paste}
                onAction={() => copyGroup(name, true)}
              />
              <Action
                title="Show Items"
                icon={Icon.List}
                shortcut={shortcuts.showItems}
                onAction={() => setSearchText(`${name}/`)}
              />
            </ActionPanel.Section>
            <ActionPanel.Section>
              {addAction(name)}
              <Action
                title="Rename Group"
                icon={Icon.Pencil}
                shortcut={shortcuts.rename}
                onAction={() => push(<RenameGroupForm group={name} onSaved={revalidate} />)}
              />
            </ActionPanel.Section>
            <ActionPanel.Section>
              <Action
                title="Delete Group"
                icon={Icon.Trash}
                style={Action.Style.Destructive}
                shortcut={shortcuts.delete}
                onAction={() => deleteGroup(name)}
              />
            </ActionPanel.Section>
          </ActionPanel>
        }
      />
    );
  }

  function renderItem(item: Item, title: string) {
    const id = itemId(item.group, item.key);
    const group = item.group;
    return (
      <List.Item
        key={`item:${id}`}
        id={`item:${id}`}
        title={title}
        icon={item.plain ? Icon.Eye : Icon.Key}
        accessories={item.plain && item.value ? [{ text: item.value }] : undefined}
        actions={
          <ActionPanel>
            <ActionPanel.Section>
              <Action title="Copy Value" icon={Icon.CopyClipboard} onAction={() => copyItem(item)} />
              <Action
                title="Paste Value"
                icon={Icon.Clipboard}
                shortcut={shortcuts.paste}
                onAction={() => copyItem(item, true)}
              />
              {group && (
                <Action
                  title={`Copy ${group}/ as ${formatTitle}`}
                  icon={Icon.CopyClipboard}
                  shortcut={shortcuts.copyGroup}
                  onAction={() => copyGroup(group)}
                />
              )}
            </ActionPanel.Section>
            <ActionPanel.Section>
              <Action
                title="Edit Value"
                icon={Icon.Pencil}
                shortcut={shortcuts.edit}
                onAction={() => setSearchText(`${id}=`)}
              />
              <Action
                title={item.plain ? "Mark as Sensitive" : "Mark as Plain"}
                icon={item.plain ? Icon.EyeDisabled : Icon.Eye}
                shortcut={shortcuts.togglePlain}
                onAction={() => togglePlain(item)}
              />
              {addAction(group)}
            </ActionPanel.Section>
            <ActionPanel.Section>
              <Action
                title="Delete"
                icon={Icon.Trash}
                style={Action.Style.Destructive}
                shortcut={shortcuts.delete}
                onAction={() => deleteItem(item)}
              />
            </ActionPanel.Section>
          </ActionPanel>
        }
      />
    );
  }

  function renderAssign(q: Extract<Query, { kind: "assign" }>) {
    const id = itemId(q.group, q.key || "…");
    const exists = !q.error && findItem(index, q.group, q.key) !== undefined;
    return (
      <List.Item
        key="assign"
        id="assign"
        title={q.error ?? `${exists ? "Update" : "Add"} ${id}`}
        icon={q.error ? Icon.Warning : Icon.Plus}
        actions={
          q.error ? undefined : (
            <ActionPanel>
              <Action
                title={exists ? "Update" : "Add"}
                icon={Icon.Plus}
                onAction={() => assign(q.group, q.key, q.value)}
              />
            </ActionPanel>
          )
        }
      />
    );
  }

  function renderAdd() {
    const prefill = addFormPrefill();
    return (
      <List.Item
        key="add"
        id="add"
        title="Add"
        icon={Icon.Plus}
        actions={
          <ActionPanel>
            <Action title="Add" icon={Icon.Plus} onAction={() => openAddForm(prefill.group, prefill.content)} />
          </ActionPanel>
        }
      />
    );
  }

  return (
    <List
      isLoading={isLoading}
      filtering={false}
      searchText={searchText}
      onSearchTextChange={setSearchText}
      selectedItemId={query.kind === "assign" ? "assign" : undefined}
      searchBarAccessory={
        <List.Dropdown
          tooltip="Format"
          storeValue
          onChange={(value) => {
            if (isFormatId(value)) {
              setFormat(value);
            }
          }}
        >
          {formatIds.map((id) => (
            <List.Dropdown.Item key={id} title={formats[id].title} value={id} />
          ))}
        </List.Dropdown>
      }
    >
      {query.kind === "assign" && renderAssign(query)}
      {rows.map((row) => (row.type === "group" ? renderGroup(row.name) : renderItem(row.item, row.title)))}
      {query.kind !== "assign" && !isLoading && renderAdd()}
    </List>
  );
}
