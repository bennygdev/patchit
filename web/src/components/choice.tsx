import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export type Option<T extends string> = { value: T; label: string };

// A select over string values, with a placeholder when nothing is chosen
export function Choice<T extends string>({
  id,
  label,
  value,
  options,
  onChange,
  placeholder,
  className,
}: {
  id?: string;
  label: string;
  value: T | null;
  options: Option<T>[];
  onChange: (value: T) => void;
  placeholder?: string;
  className?: string;
}) {
  const items = Object.fromEntries(options.map((o) => [o.value, o.label]));
  return (
    <Select
      items={items}
      value={value}
      onValueChange={(next) => {
        const found = options.find((o) => o.value === next);
        if (found) onChange(found.value);
      }}
    >
      <SelectTrigger id={id} aria-label={label} className={className ?? "w-full"}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
