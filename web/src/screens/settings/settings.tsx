import { useSettings } from "@/api/queries";
import { PageHeader } from "@/components/bits";
import { PageSkeleton, QueryFailure } from "@/components/states";
import { AiSettings } from "@/screens/settings/ai-settings";
import { GithubSettings } from "@/screens/settings/github-settings";
import { Health } from "@/screens/settings/health";
import { ReposSchedule } from "@/screens/settings/repos-schedule";

// Screen 6: AI, scanner health and data, saved repositories and schedule, GitHub
export function Settings() {
  const settings = useSettings();
  if (settings.isPending) return <PageSkeleton what="settings" rows={4} />;
  if (settings.isError) {
    return (
      <>
        <PageHeader title="Settings" />
        <QueryFailure
          failure={settings.error.failure}
          what="settings"
          onRetry={() => settings.refetch()}
        />
      </>
    );
  }
  const value = settings.data;
  return (
    <>
      <PageHeader
        title="Settings"
        description="Everything stays on this computer. patchit has no telemetry: nothing is sent to the project."
      />
      <div className="flex flex-col gap-12">
        <AiSettings settings={value} />
        <Health settings={value} />
        <ReposSchedule settings={value} />
        <GithubSettings settings={value} />
      </div>
    </>
  );
}
