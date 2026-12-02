import { Action, ActionPanel, Alert, confirmAlert, Form, showToast, Toast, useNavigation } from "@raycast/api";
import { showFailureToast } from "@raycast/utils";
import { useMemo, useState } from "react";
import { ImportError, Pair, parseImport } from "./lib/formats";
import { deleteSecret, getSecret, SecretNotFoundError, setSecret } from "./lib/keychain";
import { Field, Group, GROUP_NAME_PATTERN, loadIndex, upsertGroup } from "./lib/index-store";

type Props = {
  group?: Group;
  onSaved: () => void;
};

type Values = {
  name: string;
  content: string;
  note: string;
};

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

async function createGroup(name: string, note: string, pairs: Pair[]) {
  for (const pair of pairs) {
    await setSecret(name, pair.name, pair.value);
  }
  await upsertGroup({
    name,
    note: note || undefined,
    fields: pairs.map((p) => ({ name: p.name })),
    updatedAt: Date.now(),
  });
}

async function editGroup(previous: Group, name: string, note: string, pairs: Pair[]) {
  const renamed = previous.name !== name;
  const incoming = new Map(pairs.map((p) => [p.name, p.value]));
  const fields: Field[] = [];

  for (const field of previous.fields) {
    const plain = field.plain === true;
    let value = incoming.get(field.name);
    if (value === undefined && renamed) {
      try {
        value = await getSecret(previous.name, field.name);
      } catch (error) {
        if (error instanceof SecretNotFoundError) {
          continue;
        }
        throw error;
      }
    }
    if (value !== undefined) {
      await setSecret(name, field.name, value, plain);
    }
    fields.push(plain ? { name: field.name, plain, value: value ?? field.value } : { name: field.name });
  }

  const existing = new Set(previous.fields.map((f) => f.name));
  for (const pair of pairs) {
    if (!existing.has(pair.name)) {
      await setSecret(name, pair.name, pair.value);
      fields.push({ name: pair.name });
    }
  }

  await upsertGroup({ name, note: note || undefined, fields, updatedAt: Date.now() }, previous.name);

  if (renamed) {
    for (const field of previous.fields) {
      await deleteSecret(previous.name, field.name);
    }
  }
}

export default function GroupForm({ group, onSaved }: Props) {
  const { pop } = useNavigation();
  const [name, setName] = useState(group?.name ?? "");
  const [nameError, setNameError] = useState<string>();
  const [content, setContent] = useState("");
  const [contentError, setContentError] = useState<string>();
  const parsed = useMemo(() => tryParse(content), [content]);

  async function handleSubmit(values: Values) {
    const trimmedName = values.name.trim();
    if (!GROUP_NAME_PATTERN.test(trimmedName)) {
      setNameError("Invalid name");
      return;
    }
    const index = await loadIndex();
    if (trimmedName !== group?.name && index.groups.some((g) => g.name === trimmedName)) {
      setNameError("Name already exists");
      return;
    }
    if (parsed.error) {
      setContentError(parsed.error);
      return;
    }
    if (!group && parsed.pairs.length === 0) {
      setContentError("Required");
      return;
    }

    const current = group ? index.groups.find((g) => g.name === group.name) : undefined;
    if (group && !current) {
      await showFailureToast(new Error("Group not found"), { title: "Failed to Save" });
      return;
    }

    if (current) {
      const existing = new Set(current.fields.map((f) => f.name));
      const overwritten = parsed.pairs.filter((p) => existing.has(p.name)).map((p) => p.name);
      if (
        overwritten.length > 0 &&
        !(await confirmAlert({
          title: "Overwrite Fields?",
          message: overwritten.join("\n"),
          primaryAction: { title: "Overwrite", style: Alert.ActionStyle.Destructive },
        }))
      ) {
        return;
      }
    }

    const toast = await showToast({ style: Toast.Style.Animated, title: "Saving" });
    try {
      const note = values.note.trim();
      if (current) {
        await editGroup(current, trimmedName, note, parsed.pairs);
      } else {
        await createGroup(trimmedName, note, parsed.pairs);
      }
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
      navigationTitle={group ? "Edit Group" : "New Group"}
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Save" onSubmit={handleSubmit} />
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
      {parsed.pairs.length > 0 && <Form.Description title="Fields" text={parsed.pairs.map((p) => p.name).join("\n")} />}
      <Form.TextField id="note" title="Note" defaultValue={group?.note ?? ""} />
    </Form>
  );
}
