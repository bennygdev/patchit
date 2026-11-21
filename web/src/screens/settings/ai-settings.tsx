import type { ProviderId } from "@patchit/core/api/common";
import type { Settings, SettingsPatch } from "@patchit/core/api/settings";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { useId, useState } from "react";
import type { ApiFailure } from "@/api/client";
import { dataOf, useApi } from "@/api/provider";
import { Failure, OutLink, Section } from "@/components/bits";
import { Choice } from "@/components/choice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { formatDate } from "@/lib/format";
import { KeyField } from "@/screens/settings/key-field";

function DataUse() {
  return (
    <div className="rounded-lg bg-muted/50 p-3 text-sm">
      <p className="font-medium">What AI explanations send</p>
      <ul className="mt-1 list-disc pl-5 text-muted-foreground">
        <li>Per unit of fix: finding IDs, severity, KEV and EPSS, package names and versions.</li>
        <li>Advisory text, and about 40 redacted lines around each secret or workflow finding.</li>
        <li>Never: secret values, whole files, your keys or your GitHub token.</li>
        <li>To the provider you pick only, after you've seen the exact text once.</li>
      </ul>
    </div>
  );
}

// Settings, AI: nothing is picked until you pick it, so nothing can be sent (DESIGN.md §10.6)
export function AiSettings({ settings }: { settings: Settings }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const id = useId();
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const providers = dataOf(
    useQuery({ queryKey: ["providers"], queryFn: () => api.listProviders() }).data,
  );
  const keys = dataOf(useQuery({ queryKey: ["keys"], queryFn: () => api.listKeys() }).data);
  const models = useQuery({
    queryKey: ["models", settings.ai.provider, keys],
    queryFn: () => api.listModels(),
    enabled: settings.ai.provider !== null,
  });
  const patch = useMutation({
    mutationFn: (body: SettingsPatch) => api.patchSettings(body),
    onSuccess: (result) => {
      if (!result.ok) return setFailure(result.failure);
      setFailure(null);
      void queryClient.invalidateQueries();
    },
  });
  const revoke = useMutation({
    mutationFn: () => api.revokeConsent(),
    onSuccess: () => void queryClient.invalidateQueries(),
  });

  const { ai } = settings;
  const info = providers?.providers.find((p) => p.id === ai.provider);
  const keyName = info?.keyName ?? null;
  const modelList = dataOf(models.data)?.models ?? [];
  const trains =
    (ai.provider === "gemini" && ai.geminiTier === "free") ||
    (ai.provider === "openai-compatible" && ai.customTrainsOnInput);

  return (
    <Section
      id="ai"
      title="AI explanations"
      description="Optional. Uses your own key with the provider you choose."
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-provider`}>Provider</Label>
          <Choice<ProviderId>
            id={`${id}-provider`}
            label="AI provider"
            value={ai.provider}
            placeholder="Choose a provider"
            options={(providers?.providers ?? []).map((p) => ({ value: p.id, label: p.name }))}
            onChange={(provider) => patch.mutate({ ai: { provider } })}
          />
        </div>

        {info && (
          <div className="rounded-lg border p-3 text-sm">
            <p>{info.notice}</p>
            {info.termsUrl && (
              <p className="mt-1">
                <OutLink href={info.termsUrl}>{info.name}'s data terms</OutLink>
              </p>
            )}
          </div>
        )}

        {ai.provider === "gemini" && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-tier`}>Your Gemini key's tier</Label>
            <Choice
              id={`${id}-tier`}
              label="Gemini tier"
              value={ai.geminiTier}
              options={[
                { value: "free", label: "Free tier: Google may train on what's sent" },
                { value: "paid", label: "Paid tier: no training" },
              ]}
              onChange={(geminiTier) => patch.mutate({ ai: { geminiTier } })}
            />
            <p className="text-xs text-muted-foreground">
              patchit can't tell from the key, so it assumes free.
            </p>
          </div>
        )}

        {(ai.provider === "ollama" || ai.provider === "openai-compatible") && (
          <form
            className="flex flex-col gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              const value = new FormData(e.currentTarget).get("baseUrl");
              if (typeof value === "string" && value.trim())
                patch.mutate({ ai: { baseUrl: value.trim() } });
            }}
          >
            <Label htmlFor={`${id}-url`}>Server URL</Label>
            <div className="flex gap-2">
              <Input
                id={`${id}-url`}
                name="baseUrl"
                defaultValue={ai.baseUrl ?? ""}
                className="font-mono"
                spellCheck={false}
              />
              <Button type="submit" variant="outline">
                Save
              </Button>
            </div>
            {ai.provider === "openai-compatible" && (
              <p className="text-xs text-muted-foreground">
                The key is tied to this URL: change the URL and you'll be asked for the key again.
              </p>
            )}
          </form>
        )}

        {ai.provider === "openai-compatible" && (
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor={`${id}-trains`}>This server may train on what's sent</Label>
            <Switch
              id={`${id}-trains`}
              checked={ai.customTrainsOnInput}
              onCheckedChange={(customTrainsOnInput) =>
                patch.mutate({ ai: { customTrainsOnInput } })
              }
            />
          </div>
        )}

        {trains && (
          <p className="flex gap-2 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
            This provider may train on what's sent, so patchit sends only package and advisory data:
            no paths, no code.
          </p>
        )}

        {keyName && <KeyField name={keyName} status={keys?.keys.find((k) => k.name === keyName)} />}

        {ai.provider && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-model`}>Model</Label>
            {modelList.length > 0 ? (
              <Choice
                id={`${id}-model`}
                label="Model"
                value={ai.model}
                placeholder="Choose a model"
                options={modelList.map((m) => ({ value: m.id, label: m.name }))}
                onChange={(model) => patch.mutate({ ai: { model } })}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                {models.data && !models.data.ok
                  ? models.data.failure.error.message
                  : "Loading models…"}
              </p>
            )}
          </div>
        )}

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
            onCheckedChange={(autoExplain) => patch.mutate({ ai: { autoExplain } })}
          />
        </div>

        <div className="flex flex-col gap-2">
          {ai.consents.length > 0 ? (
            <ul className="text-sm text-muted-foreground">
              {ai.consents.map((c) => (
                <li key={`${c.provider}-${c.baseUrl}-${c.trainsOnInput}`}>
                  You agreed to send to{" "}
                  {providers?.providers.find((p) => p.id === c.provider)?.name ?? c.provider} (
                  {c.baseUrl}) on {formatDate(c.grantedAt)}.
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
            disabled={ai.consents.length === 0}
            onClick={() => revoke.mutate()}
          >
            Ask again before sending
          </Button>
        </div>

        <DataUse />
        {failure && <Failure failure={failure} />}
      </div>
    </Section>
  );
}
