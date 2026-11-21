import type { ProviderInfo } from "@patchit/core/api/ai";
import type { Settings, SettingsPatch } from "@patchit/core/api/settings";
import { MAX_UNITS_PER_SCAN } from "@patchit/core/api/settings";
import { useId, useState } from "react";
import { useRevokeConsent } from "@/api/mutations-results";
import { ErrorText, Failure } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { formatDate } from "@/lib/format";
import { parseCap } from "@/screens/settings/logic";

type Patch = (body: SettingsPatch) => void;

function CapField({ value, patch }: { value: number; patch: Patch }) {
  const id = useId();
  const [bad, setBad] = useState(false);
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        const text = new FormData(e.currentTarget).get("cap");
        const cap = typeof text === "string" ? parseCap(text) : null;
        setBad(cap === null);
        if (cap !== null) patch({ ai: { maxUnitsPerScan: cap } });
      }}
    >
      <Label htmlFor={id}>Most units of fix explained per scan</Label>
      <div className="flex gap-2">
        <Input
          key={value}
          id={id}
          name="cap"
          inputMode="numeric"
          defaultValue={String(value)}
          className="w-28"
          autoComplete="off"
        />
        <Button type="submit" variant="outline">
          Save
        </Button>
      </div>
      {bad && (
        <ErrorText
          message={`Type a whole number from 0 to ${MAX_UNITS_PER_SCAN.toLocaleString("en-GB")}.`}
        />
      )}
    </form>
  );
}

// DESIGN.md §10.6, §10.7: the automatic pass, its cap, and withdrawing the OKs given so far
export function AiSending({
  ai,
  providers,
  patch,
}: {
  ai: Settings["ai"];
  providers: ProviderInfo[];
  patch: Patch;
}) {
  const id = useId();
  const revoke = useRevokeConsent();
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div>
          <Label htmlFor={`${id}-auto`}>Explain automatically</Label>
          <p className="text-xs text-muted-foreground">
            After each scan, explain up to {ai.maxUnitsPerScan} units of fix, highest rank first.
          </p>
        </div>
        <Switch
          id={`${id}-auto`}
          checked={ai.autoExplain}
          onCheckedChange={(autoExplain) => patch({ ai: { autoExplain } })}
        />
      </div>
      <CapField value={ai.maxUnitsPerScan} patch={patch} />

      <div className="flex flex-col gap-2">
        {ai.consents.length > 0 ? (
          <ul className="text-sm break-words text-muted-foreground">
            {ai.consents.map((c) => (
              <li key={`${c.provider}-${c.baseUrl}-${c.trainsOnInput}`}>
                You agreed to send to{" "}
                {providers.find((p) => p.id === c.provider)?.name ?? c.provider} ({c.baseUrl}) on{" "}
                {formatDate(c.grantedAt)}.
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            patchit will show you what it sends before the first time.
          </p>
        )}
        <Button
          variant="outline"
          className="self-start"
          disabled={ai.consents.length === 0 || revoke.isPending}
          onClick={() => revoke.mutate()}
        >
          Ask again before sending
        </Button>
        {revoke.error && <Failure failure={revoke.error.failure} />}
      </div>
    </>
  );
}
