import { cn } from "cn";
import type { ComponentProps } from "react";
import { Switch } from "@/components/ui/switch";

// Phones get a 44 px tall hit area, with the room kept clear by a margin; desktop is unchanged
export function Toggle({ className, ...props }: ComponentProps<typeof Switch>) {
  return (
    <Switch className={cn("max-md:my-[13px] max-md:after:-inset-y-[13px]", className)} {...props} />
  );
}
