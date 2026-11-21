import { useId } from "react";
import { useConnectPat } from "@/api/mutations-sources";
import { Failure, OutLink } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const NEW_TOKEN_URL = "https://github.com/settings/personal-access-tokens/new";

// The field is uncontrolled and cleared on submit, so the token never sits in React state
export function PatForm({ onConnected }: { onConnected: (warning: string | null) => void }) {
  const id = useId();
  const connect = useConnectPat();
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const field = form.elements.namedItem("token");
        let token = field instanceof HTMLInputElement ? field.value.trim() : "";
        form.reset();
        if (!token) return;
        const readOnce = () => {
          const value = token;
          token = "";
          return value;
        };
        connect.mutate(readOnce, { onSuccess: (r) => onConnected(r.warning ?? null) });
      }}
    >
      <Label htmlFor={id}>Fine-grained personal access token</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          name="token"
          type="password"
          required
          autoComplete="off"
          spellCheck={false}
          placeholder="github_pat_…"
        />
        <Button type="submit" variant="outline" disabled={connect.isPending}>
          Connect
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Give it Contents: read on the repositories you want scanned, and nothing else.{" "}
        <OutLink href={NEW_TOKEN_URL}>Create one on GitHub</OutLink>
      </p>
      <p className="text-xs text-muted-foreground">
        patchit checks it with GitHub once and stores it with your other keys. It never comes back
        to this page.
      </p>
      {connect.error && <Failure failure={connect.error.failure} />}
    </form>
  );
}
