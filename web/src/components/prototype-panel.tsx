import { useQueryClient } from "@tanstack/react-query";
import { FlaskConical } from "lucide-react";
import { useSyncExternalStore } from "react";
import {
  aiOptions,
  deviceOptions,
  getScenario,
  modeOptions,
  type Scenario,
  scanOptions,
  setScenario,
  subscribeScenario,
} from "@/api/fake/scenario";
import { Choice } from "@/components/choice";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

// Prototype only: switches for states a real run reaches by itself (GitHub, scanners, AI)
export function PrototypePanel() {
  const scenario = useSyncExternalStore(subscribeScenario, getScenario);
  const queryClient = useQueryClient();
  const change = (patch: Partial<Scenario>) => {
    setScenario(patch);
    void queryClient.invalidateQueries();
  };

  return (
    <Dialog>
      <DialogTrigger
        render={
          <Button variant="outline" size="sm" className="border-dashed text-muted-foreground" />
        }
      >
        <FlaskConical />
        Prototype
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Prototype switches</DialogTitle>
          <DialogDescription>
            Fake data, no server. These pick states a real run reaches on its own. They aren't part
            of patchit.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="proto-first-run">First run (no repositories yet)</Label>
            <Switch
              id="proto-first-run"
              checked={scenario.firstRun}
              onCheckedChange={(firstRun) => change({ firstRun })}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="proto-mode">Run mode</Label>
            <Choice
              id="proto-mode"
              label="Run mode"
              value={scenario.mode}
              options={modeOptions}
              onChange={(mode) => change({ mode })}
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="proto-github-app">A GitHub App is set up</Label>
            <Switch
              id="proto-github-app"
              checked={scenario.githubApp}
              onCheckedChange={(githubApp) => change({ githubApp })}
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="proto-git">git is installed (history scans)</Label>
            <Switch
              id="proto-git"
              checked={scenario.git}
              onCheckedChange={(git) => change({ git })}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="proto-device">GitHub sign-in</Label>
            <Choice
              id="proto-device"
              label="GitHub sign-in"
              value={scenario.device}
              options={deviceOptions}
              onChange={(device) => change({ device })}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="proto-scan">Next scan</Label>
            <Choice
              id="proto-scan"
              label="Next scan"
              value={scenario.scan}
              options={scanOptions}
              onChange={(scan) => change({ scan })}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="proto-ai">AI</Label>
            <Choice
              id="proto-ai"
              label="AI"
              value={scenario.ai}
              options={aiOptions}
              onChange={(ai) => change({ ai })}
            />
          </div>
          <Button variant="ghost" onClick={() => window.location.reload()}>
            Start over with fresh data
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
