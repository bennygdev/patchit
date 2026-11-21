import { AppShell } from "@/components/app-shell";
import { useRoute } from "@/lib/use-route";
import { Repos } from "@/screens/repos/repos";
import { Findings } from "@/screens/results/findings";
import { ScanList } from "@/screens/results/scan-list";
import { ScanRun } from "@/screens/results/scan-run";
import { Settings } from "@/screens/settings/settings";
import { ConnectGithub } from "@/screens/sources/connect-github";
import { UploadAgain } from "@/screens/sources/upload-again";
import { Welcome } from "@/screens/sources/welcome";

export function App() {
  const route = useRoute();
  return (
    <AppShell route={route}>
      {route.name === "repos" && <Repos />}
      {route.name === "welcome" && <Welcome />}
      {route.name === "upload" && <UploadAgain key={route.repoId} repoId={route.repoId} />}
      {route.name === "github" && <ConnectGithub />}
      {route.name === "findings" && (
        <Findings repoId={route.repoId} fingerprint={route.fingerprint} />
      )}
      {route.name === "scans" && <ScanList />}
      {route.name === "scan" && <ScanRun key={route.scanId} scanId={route.scanId} />}
      {route.name === "settings" && <Settings />}
    </AppShell>
  );
}
