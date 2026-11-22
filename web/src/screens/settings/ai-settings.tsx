import type { ProviderInfo } from "@patchit/core/api/ai";
import type { ProviderId } from "@patchit/core/api/common";
import type { Settings } from "@patchit/core/api/settings";
import { AlertTriangle } from "lucide-react";
import { useId } from "react";
import { usePatchSettings } from "@/api/mutations-system";
import { useApiKeys, useDoctor, useProviders } from "@/api/queries";
import { Failure, HeaderSection, OutLink } from "@/components/bits";
import { Choice } from "@/components/choice";
import { LineSkeleton, QueryFailure } from "@/components/states";
import { Label } from "@/components/ui/label";
import { AiEndpoint } from "@/screens/settings/ai-endpoint";
import { AiSending } from "@/screens/settings/ai-sending";
import { KeyField } from "@/screens/settings/key-field";
import { modelsWait, type SettingsSave } from "@/screens/settings/logic";
import { ModelFields } from "@/screens/settings/model-fields";

function DataUse() {
  return (
    <div className="text-sm">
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

// The chosen provider's data terms, from the server's providers list (DESIGN.md §10.1)
function ProviderTerms({ info }: { info: ProviderInfo }) {
  return (
    <div className="border-l-2 pl-3 text-sm">
      <p className="break-words">{info.notice}</p>
      {info.termsUrl && (
        <p className="mt-1">
          <OutLink href={info.termsUrl}>{info.name}'s data terms</OutLink>
        </p>
      )}
    </div>
  );
}

// Settings, AI: nothing is picked until you pick it, so nothing can be sent (DESIGN.md §10.6)
export function AiSettings({ settings }: { settings: Settings }) {
  const id = useId();
  const providers = useProviders();
  const keys = useApiKeys().data;
  const keyStore = useDoctor().data?.keyStore ?? null;
  const patch = usePatchSettings();
  const { ai } = settings;
  const list = providers.data?.providers ?? [];
  const info = list.find((p) => p.id === ai.provider);
  const keyName = info?.keyName ?? null;
  const trains =
    (ai.provider === "gemini" && ai.geminiTier === "free") ||
    (ai.provider === "openai-compatible" && ai.customTrainsOnInput);
  const send: SettingsSave = (body, onSaved) => patch.mutate(body, { onSuccess: onSaved });
  const keyStatus = keys?.keys.find((k) => k.name === keyName);
  const wait = modelsWait(ai.provider, ai.baseUrl, info?.needsKey ?? true, keyStatus?.set ?? false);

  return (
    <HeaderSection
      id="ai"
      title="AI explanations"
      description="Optional. Uses your own key with the provider you choose."
    >
      <div className="flex flex-col gap-5">
        {providers.isError ? (
          <QueryFailure
            failure={providers.error.failure}
            what="the AI providers"
            onRetry={() => providers.refetch()}
          />
        ) : providers.isPending ? (
          <LineSkeleton what="the AI providers" />
        ) : (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-provider`}>Provider</Label>
            <Choice<ProviderId>
              id={`${id}-provider`}
              label="AI provider"
              value={ai.provider}
              placeholder="Choose a provider"
              options={list.map((p) => ({ value: p.id, label: p.name }))}
              onChange={(provider) => send({ ai: { provider } })}
            />
            {!ai.provider && (
              <p className="text-xs text-muted-foreground">
                Until you choose one, patchit sends nothing to any AI.
              </p>
            )}
          </div>
        )}

        {info && <ProviderTerms info={info} />}
        <AiEndpoint ai={ai} patch={send} />
        {trains && (
          <p className="flex gap-2 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
            This provider may train on what's sent, so patchit sends only package and advisory data:
            no paths, no code.
          </p>
        )}
        {keyName && (
          <KeyField
            key={keyName}
            name={keyName}
            provider={info?.name ?? keyName}
            status={keyStatus}
            keyStore={keyStore}
            optional={info?.needsKey === false}
          />
        )}
        {ai.provider && <ModelFields ai={ai} wait={wait} patch={send} />}
        <AiSending ai={ai} providers={list} patch={send} />
        {patch.error && <Failure failure={patch.error.failure} />}
        <DataUse />
      </div>
    </HeaderSection>
  );
}
