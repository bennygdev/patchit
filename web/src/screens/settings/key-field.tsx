import type { Doctor } from "@patchit/core/api/doctor";
import type { KeyStatus, SettableKeyName } from "@patchit/core/api/keys";
import { CheckCircle2, KeyRound } from "lucide-react";
import { useId, useState } from "react";
import type { ApiFailure } from "@/api/client";
import { useDeleteKey, useSetKey } from "@/api/mutations-system";
import { Failure } from "@/components/bits";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

// DESIGN.md §11.1: where a key set outside patchit lives
const envName: Record<SettableKeyName, string> = {
  anthropic: "PATCHIT_ANTHROPIC_API_KEY",
  openai: "PATCHIT_OPENAI_API_KEY",
  gemini: "PATCHIT_GEMINI_API_KEY",
  "openai-compatible": "PATCHIT_OPENAI_COMPATIBLE_API_KEY",
};
const secretFile = (name: SettableKeyName) => `/run/secrets/${envName[name].toLowerCase()}`;

const sourceText = {
  keychain: "in this computer's keychain",
  memory: "in memory until patchit stops",
  env: "from an environment variable",
  secret_file: "from a Docker secret",
} as const;

function keptIn(keyStore: Doctor["keyStore"] | null, name: SettableKeyName): string {
  if (keyStore?.backend === "env_and_memory") {
    return `Kept in memory only, so it's lost when patchit stops. To keep it, set ${envName[name]} or a Docker secret. Never shown again.`;
  }
  return "Kept in your keychain, never in patchit's files, and never shown again.";
}

function DeleteBody({
  name,
  provider,
  onDone,
}: {
  name: SettableKeyName;
  provider: string;
  onDone: () => void;
}) {
  const deleteKey = useDeleteKey();
  return (
    <>
      <DialogHeader>
        <DialogTitle className="pr-8">Delete the {provider} key?</DialogTitle>
        <DialogDescription>You'd need to paste it again.</DialogDescription>
      </DialogHeader>
      {deleteKey.error && <Failure failure={deleteKey.error.failure} />}
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          Keep it
        </Button>
        <Button
          variant="destructive"
          disabled={deleteKey.isPending}
          onClick={() => deleteKey.mutate(name, { onSuccess: onDone })}
        >
          Delete the key
        </Button>
      </DialogFooter>
    </>
  );
}

// Deleting a key can't be undone here, so it asks first; the body mounts only while open
function DeleteKey({
  name,
  provider,
  open,
  onOpenChange,
}: {
  name: SettableKeyName;
  provider: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {open && <DeleteBody name={name} provider={provider} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function KeySet({
  name,
  provider,
  status,
  onReplace,
}: {
  name: SettableKeyName;
  provider: string;
  status: KeyStatus;
  onReplace: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const external = status.source === "env" || status.source === "secret_file" || !status.writable;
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
        <p className="text-xs break-words text-muted-foreground">
          Managed outside patchit: set by{" "}
          <code className="font-mono">
            {status.source === "secret_file" ? secretFile(name) : envName[name]}
          </code>
          . Change or remove it there.
        </p>
      ) : (
        <div className="flex gap-2">
          <Button variant="outline" onClick={onReplace}>
            Replace
          </Button>
          <Button variant="outline" onClick={() => setConfirm(true)}>
            Delete
          </Button>
        </div>
      )}
      <DeleteKey name={name} provider={provider} open={confirm} onOpenChange={setConfirm} />
    </div>
  );
}

// Keys are write-only (DESIGN.md §11.3): the field sends the value once, then forgets it
export function KeyField({
  name,
  provider,
  status,
  keyStore,
  optional = false,
}: {
  name: SettableKeyName;
  provider: string;
  status: KeyStatus | undefined;
  keyStore: Doctor["keyStore"] | null;
  optional?: boolean;
}) {
  const id = useId();
  const [filled, setFilled] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const setKey = useSetKey();

  if (status?.set && !replacing) {
    return (
      <KeySet
        name={name}
        provider={provider}
        status={status}
        onReplace={() => setReplacing(true)}
      />
    );
  }

  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        // The field is uncontrolled and cleared at once, so the key never sits in React state
        const form = e.currentTarget;
        const field = form.elements.namedItem("key");
        let value = field instanceof HTMLInputElement ? field.value.trim() : "";
        form.reset();
        setFilled(false);
        if (!value) return;
        const readOnce = () => {
          const read = value;
          value = "";
          return read;
        };
        setKey.mutate(
          { name, readOnce },
          {
            onSuccess: () => {
              setFailure(null);
              setReplacing(false);
            },
            onError: (error) => setFailure(error.failure),
            onSettled: () => setKey.reset(),
          },
        );
      }}
    >
      <Label htmlFor={id} className="flex items-center gap-1.5">
        <KeyRound className="size-4" />
        {optional ? "API key (optional)" : "API key"}
      </Label>
      <div className="flex gap-2">
        <Input
          id={id}
          name="key"
          type="password"
          onChange={(e) => setFilled(e.currentTarget.value.trim() !== "")}
          autoComplete="off"
          spellCheck={false}
          placeholder="Paste the key"
        />
        <Button type="submit" disabled={!filled || setKey.isPending}>
          Set
        </Button>
        {replacing && (
          <Button type="button" variant="ghost" onClick={() => setReplacing(false)}>
            Cancel
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{keptIn(keyStore, name)}</p>
      {keyStore && !keyStore.available && keyStore.message && (
        <p className="text-xs text-destructive">{keyStore.message}</p>
      )}
      {failure && <Failure failure={failure} />}
    </form>
  );
}
