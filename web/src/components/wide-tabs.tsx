import { cn } from "cn";
import type { ComponentProps } from "react";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";

// shadcn's tabs as a wide segmented control: 128 px a tab on wide screens, equal shares on phones
export function WideTabsList({ className, ...props }: ComponentProps<typeof TabsList>) {
  return (
    <TabsList
      className={cn(
        "h-auto w-full gap-0.5 rounded-[9px] p-[3px] group-data-horizontal/tabs:h-auto md:w-fit",
        className,
      )}
      {...props}
    />
  );
}

export function WideTab({ className, ...props }: ComponentProps<typeof TabsTrigger>) {
  return (
    <TabsTrigger
      className={cn(
        "h-auto min-w-0 flex-1 rounded-[7px] px-2 py-[7px] font-normal text-foreground/70 md:min-w-32 md:flex-none md:px-[18px]",
        "data-active:font-medium data-active:shadow-none data-active:ring-1 data-active:ring-border",
        "dark:data-active:border-transparent dark:data-active:bg-background",
        className,
      )}
      {...props}
    />
  );
}
