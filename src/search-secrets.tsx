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
import GroupForm from "./group-form";
import { FormatId, formatIds, formats, isFormatId, Pair } from "./lib/formats";
import { Field, Group, loadIndex, removeField, removeGroup, updateGroup } from "./lib/index-store";
import { deleteSecret, getSecret, SecretNotFoundError, setSecret } from "./lib/keychain";

const shortcuts = {
  paste: { modifiers: ["cmd"], key: "return" },
  copyAll: { modifiers: ["cmd", "shift"], key: "e" },
  newGroup: { modifiers: ["cmd"], key: "n" },
  editGroup: { modifiers: ["cmd"], key: "e" },
  togglePlain: { modifiers: ["cmd", "shift"], key: "p" },
  deleteItem: { modifiers: ["ctrl"], key: "x" },
  deleteGroup: { modifiers: ["ctrl", "shift"], key: "x" },
} satisfies Record<string, Keyboard.Shortcut>;

export default function SearchSecrets() {
  const { push } = useNavigation();
  const { data, isLoading, revalidate } = usePromise(loadIndex);
  const [format, setFormat] = useState<FormatId>("env");
  const groups = [...(data?.groups ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const formatTitle = formats[format].title;

  async function handleMissing(group: string, field: string) {
    await showToast({
      style: Toast.Style.Failure,
      title: "Value Not Found",
      primaryAction: {
        title: "Remove from List",
        onAction: async (toast) => {
          await removeField(group, field);
          await toast.hide();
          revalidate();
        },
      },
    });
  }

  async function withSecrets<T>(task: () => Promise<T>, failureTitle: string): Promise<T | undefined> {
    try {
      return await task();
    } catch (error) {
      if (error instanceof SecretNotFoundError) {
        await handleMissing(error.group, error.field);
      } else {
        await showFailureToast(error, { title: failureTitle });
      }
      return undefined;
    }
  }

  async function readGroup(group: Group): Promise<Pair[]> {
    const pairs: Pair[] = [];
    for (const field of group.fields) {
      pairs.push({ name: field.name, value: await getSecret(group.name, field.name) });
    }
    return pairs;
  }

  async function copyValue(group: Group, field: Field, paste = false) {
    const value = await withSecrets(() => getSecret(group.name, field.name), "Failed to Copy");
    if (value === undefined) {
      return;
    }
    await output(value, paste);
  }

  async function copyGroup(group: Group, paste = false) {
    const pairs = await withSecrets(() => readGroup(group), "Failed to Copy");
    if (pairs === undefined) {
      return;
    }
    await output(formats[format].render(pairs), paste);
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

  async function togglePlain(group: Group, field: Field) {
    const plain = field.plain !== true;
    await withSecrets(async () => {
      const value = await getSecret(group.name, field.name);
      await deleteSecret(group.name, field.name);
      await setSecret(group.name, field.name, value, plain);
      await updateGroup(group.name, (g) => ({
        ...g,
        fields: g.fields.map((f) =>
          f.name === field.name ? (plain ? { name: f.name, plain, value } : { name: f.name }) : f,
        ),
      }));
      revalidate();
    }, "Failed to Update");
  }

  async function deleteField(group: Group, field: Field) {
    if (
      !(await confirmAlert({
        title: "Delete Field?",
        primaryAction: { title: "Delete", style: Alert.ActionStyle.Destructive },
      }))
    ) {
      return;
    }
    try {
      await removeField(group.name, field.name);
      await deleteSecret(group.name, field.name);
      revalidate();
    } catch (error) {
      await showFailureToast(error, { title: "Failed to Delete" });
    }
  }

  async function deleteGroup(group: Group) {
    if (
      !(await confirmAlert({
        title: "Delete Group?",
        primaryAction: { title: "Delete", style: Alert.ActionStyle.Destructive },
      }))
    ) {
      return;
    }
    try {
      await removeGroup(group.name);
      for (const field of group.fields) {
        await deleteSecret(group.name, field.name);
      }
      revalidate();
    } catch (error) {
      await showFailureToast(error, { title: "Failed to Delete" });
    }
  }

  const newGroupAction = (
    <Action
      title="New Group"
      icon={Icon.Plus}
      shortcut={shortcuts.newGroup}
      onAction={() => push(<GroupForm onSaved={revalidate} />)}
    />
  );

  const editGroupAction = (group: Group) => (
    <Action
      title="Edit Group"
      icon={Icon.Pencil}
      shortcut={shortcuts.editGroup}
      onAction={() => push(<GroupForm group={group} onSaved={revalidate} />)}
    />
  );

  return (
    <List
      isLoading={isLoading}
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
      <List.EmptyView title="No Secrets" actions={<ActionPanel>{newGroupAction}</ActionPanel>} />
      {groups.map((group) => (
        <List.Section key={group.name} title={group.name}>
          <List.Item
            title={`Copy All as ${formatTitle}`}
            icon={Icon.CopyClipboard}
            keywords={[group.name]}
            actions={
              <ActionPanel>
                <ActionPanel.Section>
                  <Action
                    title={`Copy All as ${formatTitle}`}
                    icon={Icon.CopyClipboard}
                    onAction={() => copyGroup(group)}
                  />
                  <Action
                    title={`Paste All as ${formatTitle}`}
                    icon={Icon.Clipboard}
                    shortcut={shortcuts.paste}
                    onAction={() => copyGroup(group, true)}
                  />
                </ActionPanel.Section>
                <ActionPanel.Section>
                  {editGroupAction(group)}
                  {newGroupAction}
                </ActionPanel.Section>
                <ActionPanel.Section>
                  <Action
                    title="Delete Group"
                    icon={Icon.Trash}
                    style={Action.Style.Destructive}
                    shortcut={shortcuts.deleteItem}
                    onAction={() => deleteGroup(group)}
                  />
                </ActionPanel.Section>
              </ActionPanel>
            }
          />
          {group.fields.map((field) => (
            <List.Item
              key={`${group.name}/${field.name}`}
              title={field.name}
              icon={field.plain ? Icon.Eye : Icon.Key}
              keywords={[group.name]}
              accessories={field.plain && field.value ? [{ text: field.value }] : undefined}
              actions={
                <ActionPanel>
                  <ActionPanel.Section>
                    <Action title="Copy Value" icon={Icon.CopyClipboard} onAction={() => copyValue(group, field)} />
                    <Action
                      title="Paste Value"
                      icon={Icon.Clipboard}
                      shortcut={shortcuts.paste}
                      onAction={() => copyValue(group, field, true)}
                    />
                    <Action
                      title={`Copy All as ${formatTitle}`}
                      icon={Icon.CopyClipboard}
                      shortcut={shortcuts.copyAll}
                      onAction={() => copyGroup(group)}
                    />
                  </ActionPanel.Section>
                  <ActionPanel.Section>
                    {editGroupAction(group)}
                    {newGroupAction}
                    <Action
                      title={field.plain ? "Mark as Sensitive" : "Mark as Plain"}
                      icon={field.plain ? Icon.EyeDisabled : Icon.Eye}
                      shortcut={shortcuts.togglePlain}
                      onAction={() => togglePlain(group, field)}
                    />
                  </ActionPanel.Section>
                  <ActionPanel.Section>
                    <Action
                      title="Delete Field"
                      icon={Icon.Trash}
                      style={Action.Style.Destructive}
                      shortcut={shortcuts.deleteItem}
                      onAction={() => deleteField(group, field)}
                    />
                    <Action
                      title="Delete Group"
                      icon={Icon.Trash}
                      style={Action.Style.Destructive}
                      shortcut={shortcuts.deleteGroup}
                      onAction={() => deleteGroup(group)}
                    />
                  </ActionPanel.Section>
                </ActionPanel>
              }
            />
          ))}
        </List.Section>
      ))}
    </List>
  );
}
