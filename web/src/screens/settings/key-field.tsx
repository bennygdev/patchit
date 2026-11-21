import type { KeyStatus, SettableKeyName } from "@patchit/core/api/keys";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, KeyRound } from "lucide-react";
import { useId, useState } from "react";
import type { ApiFailure, Done } from "@/api/client";
import { useApi } from "@/api/provider";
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
  const api = useApi();
  const queryClient = useQueryClient();
  const id = useId();
  const [value, setValue] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const run = useMutation({
    mutationFn: (call: () => Promise<Done>) => call(),
    onSuccess: (result) => {
      setValue("");
      if (!result.ok) return setFailure(result.failure);
      setFailure(null);
      setReplacing(false);
      void queryClient.invalidateQueries();
    },
  });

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
            <Button
              variant="outline"
              size="sm"
              onClick={() => run.mutate(() => api.deleteKey(name))}
            >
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
        if (trimmed) run.mutate(() => api.setKey(name, trimmed));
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
        <Button type="submit" disabled={!value.trim() || run.isPending}>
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
