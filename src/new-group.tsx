import { closeMainWindow, popToRoot } from "@raycast/api";
import GroupForm from "./group-form";

export default function NewGroup() {
  return (
    <GroupForm
      onSaved={async () => {
        await closeMainWindow();
        await popToRoot();
      }}
    />
  );
}
