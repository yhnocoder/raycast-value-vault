import { Action, ActionPanel, Alert, confirmAlert, Form, showToast, Toast, useNavigation } from "@raycast/api";
import { showFailureToast } from "@raycast/utils";
import { useMemo, useState } from "react";
import { ImportError, Pair, parseImport } from "./lib/formats";
import { findItem, GROUP_NAME_PATTERN, itemId, loadIndex, renameGroup, upsertItems } from "./lib/index-store";
import { deleteSecret, getSecret, SecretNotFoundError, setSecret } from "./lib/keychain";

function tryParse(content: string): { pairs: Pair[]; error?: string } {
  try {
    return { pairs: parseImport(content) };
  } catch (error) {
    if (error instanceof ImportError) {
      return { pairs: [], error: error.message };
    }
    throw error;
  }
}

type AddFormProps = {
  group?: string;
  content?: string;
  onSaved: () => void;
};

export function AddForm({ group: initialGroup, content: initialContent, onSaved }: AddFormProps) {
  const { pop } = useNavigation();
  const [group, setGroup] = useState(initialGroup ?? "");
  const [groupError, setGroupError] = useState<string>();
  const [content, setContent] = useState(initialContent ?? "");
  const [contentError, setContentError] = useState<string>();
  const parsed = useMemo(() => tryParse(content), [content]);

  async function handleSubmit() {
    const name = group.trim().toLowerCase() || undefined;
    if (name !== undefined && !GROUP_NAME_PATTERN.test(name)) {
      setGroupError("Invalid group");
      return;
    }
    if (parsed.error) {
      setContentError(parsed.error);
      return;
    }
    if (parsed.pairs.length === 0) {
      setContentError("Required");
      return;
    }

    const index = await loadIndex();
    const existing = new Map(parsed.pairs.map((p) => [p.name, findItem(index, name, p.name)]));
    const overwritten = parsed.pairs.filter((p) => existing.get(p.name)).map((p) => itemId(name, p.name));
    if (
      overwritten.length > 0 &&
      !(await confirmAlert({
        title: "Overwrite?",
        message: overwritten.join("\n"),
        primaryAction: { title: "Overwrite", style: Alert.ActionStyle.Destructive },
      }))
    ) {
      return;
    }

    const toast = await showToast({ style: Toast.Style.Animated, title: "Saving" });
    try {
      const items = [];
      for (const pair of parsed.pairs) {
        const plain = existing.get(pair.name)?.plain === true;
        await setSecret(name, pair.name, pair.value, plain);
        items.push({ group: name, key: pair.name, plain, value: pair.value });
      }
      await upsertItems(items);
      toast.style = Toast.Style.Success;
      toast.title = "Saved";
      onSaved();
      pop();
    } catch (error) {
      await showFailureToast(error, { title: "Failed to Save" });
    }
  }

  return (
    <Form
      navigationTitle="Add"
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Save" onSubmit={handleSubmit} />
        </ActionPanel>
      }
    >
      <Form.TextField
        id="group"
        title="Group"
        value={group}
        error={groupError}
        onChange={(v) => {
          setGroup(v);
          setGroupError(undefined);
        }}
      />
      <Form.TextArea
        id="content"
        title="Content"
        value={content}
        error={contentError ?? parsed.error}
        enableMarkdown={false}
        onChange={(v) => {
          setContent(v);
          setContentError(undefined);
        }}
      />
      {parsed.pairs.length > 0 && <Form.Description title="Keys" text={parsed.pairs.map((p) => p.name).join("\n")} />}
    </Form>
  );
}

type RenameGroupFormProps = {
  group: string;
  onSaved: () => void;
};

export function RenameGroupForm({ group, onSaved }: RenameGroupFormProps) {
  const { pop } = useNavigation();
  const [name, setName] = useState(group);
  const [nameError, setNameError] = useState<string>();

  async function handleSubmit() {
    const next = name.trim().toLowerCase();
    if (!GROUP_NAME_PATTERN.test(next)) {
      setNameError("Invalid group");
      return;
    }
    if (next === group) {
      pop();
      return;
    }
    const index = await loadIndex();
    if (index.items.some((item) => item.group === next)) {
      setNameError("Group already exists");
      return;
    }

    const toast = await showToast({ style: Toast.Style.Animated, title: "Renaming" });
    try {
      const items = index.items.filter((item) => item.group === group);
      for (const item of items) {
        try {
          await setSecret(next, item.key, await getSecret(group, item.key), item.plain === true);
        } catch (error) {
          if (!(error instanceof SecretNotFoundError)) {
            throw error;
          }
        }
      }
      await renameGroup(group, next);
      for (const item of items) {
        await deleteSecret(group, item.key);
      }
      toast.style = Toast.Style.Success;
      toast.title = "Renamed";
      onSaved();
      pop();
    } catch (error) {
      await showFailureToast(error, { title: "Failed to Rename" });
    }
  }

  return (
    <Form
      navigationTitle="Rename Group"
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Rename" onSubmit={handleSubmit} />
        </ActionPanel>
      }
    >
      <Form.TextField
        id="name"
        title="Name"
        value={name}
        error={nameError}
        onChange={(v) => {
          setName(v);
          setNameError(undefined);
        }}
      />
    </Form>
  );
}
