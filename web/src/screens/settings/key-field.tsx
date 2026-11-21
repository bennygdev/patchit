import type { KeyStatus, SettableKeyName } from "@patchit/core/api/keys";
import { CheckCircle2, KeyRound } from "lucide-react";
import { useId, useState } from "react";
import { useDeleteKey, useSetKey } from "@/api/mutations-system";
import { Failure } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const envName: Record<SettableKeyName, string> = {
  anthropic: "PATCHIT_ANTHROPIC_API_KEY",
  openai: "PATCHIT_OPENAI_API_KEY",
  gemini: "PATCHIT_GEMINI_API_KEY",
  "openai-compatible": "PATCHIT_OPENAI_COMPATIBLE_API_KEY",
};

const sourceText = {
  keychain: "in this computer's keychain",
  memory: "in memory until patchit stops",
  env: "from an environment variable",
  secret_file: "from a Docker secret",
} as const;

// Keys are write-only (DESIGN.md §11.3): the field sends the value once, then forgets it
export function KeyField({
  name,
  status,
}: {
  name: SettableKeyName;
  status: KeyStatus | undefined;
}) {
  const id = useId();
  const [value, setValue] = useState("");
  const [replacing, setReplacing] = useState(false);
  const setKey = useSetKey();
  const deleteKey = useDeleteKey();
  const failure = (setKey.error ?? deleteKey.error)?.failure ?? null;
  const done = { onSuccess: () => setReplacing(false) };

  if (status?.set && !replacing) {
    const external = status.source === "env" || status.source === "secret_file";
    return (
      <div className="flex flex-col gap-2">
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <CheckCircle2 className="size-4 text-success" />
          Key is set{status.source ? `, ${sourceText[status.source]}` : ""}
          <span className="font-mono text-muted-foreground" aria-hidden>
            ••••••••
          </span>
        </p>
        {external ? (
          <p className="text-xs text-muted-foreground">
            Set by <code className="font-mono">{envName[name]}</code>. Change or remove it there.
          </p>
        ) : (
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setReplacing(true)}>
              Replace
            </Button>
            <Button variant="outline" size="sm" onClick={() => deleteKey.mutate(name, done)}>
              Delete
            </Button>
          </div>
        )}
        {failure && <Failure failure={failure} />}
      </div>
    );
  }

  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        const trimmed = value.trim();
        // The field is cleared at once, so the key isn't left in the page
        setValue("");
        if (trimmed) setKey.mutate({ name, value: trimmed }, done);
      }}
    >
      <Label htmlFor={id} className="flex items-center gap-1.5">
        <KeyRound className="size-4" />
        API key
      </Label>
      <div className="flex gap-2">
        <Input
          id={id}
          type="password"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoComplete="off"
          placeholder="Paste the key"
        />
        <Button type="submit" disabled={!value.trim() || setKey.isPending}>
          Set
        </Button>
        {replacing && (
          <Button type="button" variant="ghost" onClick={() => setReplacing(false)}>
            Cancel
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Kept in your keychain, never in patchit's files, and never shown again.
      </p>
      {failure && <Failure failure={failure} />}
    </form>
  );
}
