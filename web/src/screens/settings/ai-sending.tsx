import type { ProviderInfo } from "@patchit/core/api/ai";
import type { Settings } from "@patchit/core/api/settings";
import { MAX_UNITS_PER_SCAN } from "@patchit/core/api/settings";
import { useEffect, useId, useState } from "react";
import { useRevokeConsent } from "@/api/mutations-results";
import { ErrorText, Failure } from "@/components/bits";
import { Toggle } from "@/components/toggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDate } from "@/lib/format";
import { capEdit, type SettingsSave } from "@/screens/settings/logic";
import { SavedNote, useSaved } from "@/screens/settings/saved";

function CapField({
  value,
  disabled,
  patch,
}: {
  value: number;
  disabled: boolean;
  patch: SettingsSave;
}) {
  const id = useId();
  const [text, setText] = useState(String(value));
  const [bad, setBad] = useState(false);
  const { saved, flash } = useSaved();
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const edit = capEdit(text, value);
    setBad(edit.kind === "bad");
    if (edit.kind === "save") patch({ ai: { maxUnitsPerScan: edit.cap } }, flash);
  };
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>Most units of fix explained per scan</Label>
      <div className="flex items-center gap-3">
        <Input
          id={id}
          value={text}
          inputMode="numeric"
          className="w-28"
          autoComplete="off"
          disabled={disabled}
          aria-invalid={bad}
          onChange={(e) => setText(e.currentTarget.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            // Enter leaves the field, and leaving it saves; Escape puts the saved number back
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              setText(String(value));
              setBad(false);
            }
          }}
        />
        <SavedNote saved={saved} />
      </div>
      {bad && (
        <ErrorText
          message={`Type a whole number from 0 to ${MAX_UNITS_PER_SCAN.toLocaleString("en-GB")}.`}
        />
      )}
    </div>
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
  patch: SettingsSave;
}) {
  const id = useId();
  const revoke = useRevokeConsent();
  const chosen = ai.provider !== null;
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div>
          <Label htmlFor={`${id}-auto`}>Explain automatically</Label>
          <p className="text-xs text-muted-foreground">
            {chosen
              ? `After each scan, explain up to ${ai.maxUnitsPerScan} units of fix, highest rank first.`
              : "Off until you choose a provider."}
          </p>
        </div>
        <Toggle
          id={`${id}-auto`}
          checked={chosen && ai.autoExplain}
          disabled={!chosen}
          onCheckedChange={(autoExplain) => patch({ ai: { autoExplain } })}
        />
      </div>
      <CapField value={ai.maxUnitsPerScan} disabled={!chosen} patch={patch} />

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
