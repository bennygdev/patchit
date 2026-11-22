import type { Kind, SeverityLabel } from "@patchit/core/api/common";
import { ListFilter, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { activeFilterCount, type Filters, type Grouping, noFilters } from "@/lib/findings";

const kinds: { value: Kind; label: string }[] = [
  { value: "package", label: "Packages" },
  { value: "secret", label: "Secrets" },
  { value: "workflow", label: "Workflows" },
];
const severities: { value: SeverityLabel; label: string }[] = [
  { value: "critical", label: "Critical" },
  { value: "high", label: "High" },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
  { value: "none", label: "None" },
  { value: "unknown", label: "Unknown" },
];

const groupings: { value: Grouping; label: string }[] = [
  { value: "ranked", label: "Ranked list" },
  { value: "package", label: "By package" },
  { value: "unit", label: "By unit of fix" },
];

const toggle = <T,>(list: T[], value: T, on: boolean) =>
  on ? [...list, value] : list.filter((v) => v !== value);

export function FindingsToolbar({
  filters,
  onFilters,
  grouping,
  onGrouping,
  showNew,
  baselineText,
}: {
  filters: Filters;
  onFilters: (f: Filters) => void;
  grouping: Grouping;
  onGrouping: (g: Grouping) => void;
  showNew: boolean;
  baselineText: string | null;
}) {
  const active = activeFilterCount(filters);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="outline" />}>
          <ListFilter />
          Filter{active > 0 ? ` (${active})` : ""}
          {grouping !== "ranked" && ", grouped"}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-60">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Kind</DropdownMenuLabel>
            {kinds.map((k) => (
              <DropdownMenuCheckboxItem
                key={k.value}
                checked={filters.kinds.includes(k.value)}
                onCheckedChange={(on) =>
                  onFilters({ ...filters, kinds: toggle(filters.kinds, k.value, on) })
                }
              >
                {k.label}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>Severity</DropdownMenuLabel>
            {severities.map((s) => (
              <DropdownMenuCheckboxItem
                key={s.value}
                checked={filters.severities.includes(s.value)}
                onCheckedChange={(on) =>
                  onFilters({ ...filters, severities: toggle(filters.severities, s.value, on) })
                }
              >
                {s.label}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuCheckboxItem
              checked={filters.kevOnly}
              onCheckedChange={(kevOnly) => onFilters({ ...filters, kevOnly })}
            >
              In CISA KEV only
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem
              checked={filters.aiSuggested}
              onCheckedChange={(aiSuggested) => onFilters({ ...filters, aiSuggested })}
            >
              Provisionally ignored by AI
            </DropdownMenuCheckboxItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          {showNew && (
            <>
              <DropdownMenuGroup>
                <DropdownMenuLabel>New</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={filters.newOnly}
                  onValueChange={(newOnly: Filters["newOnly"]) =>
                    onFilters({ ...filters, newOnly })
                  }
                >
                  <DropdownMenuRadioItem value="none">Any</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="last">New since last scan</DropdownMenuRadioItem>
                  {baselineText && (
                    <DropdownMenuRadioItem value="baseline">{baselineText}</DropdownMenuRadioItem>
                  )}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuGroup>
            <DropdownMenuLabel>Group</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={grouping} onValueChange={onGrouping}>
              {groupings.map((g) => (
                <DropdownMenuRadioItem key={g.value} value={g.value}>
                  {g.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {active > 0 && (
        <Button variant="ghost" onClick={() => onFilters(noFilters)}>
          <X />
          Clear filters
        </Button>
      )}
    </div>
  );
}
