import { ChevronDown } from "lucide-react";
import type { SelectHTMLAttributes } from "react";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "children"> {
  options: SelectOption[];
  placeholder?: string;
  compact?: boolean;
}

export function Select({
  options,
  placeholder,
  className = "",
  compact = false,
  ...props
}: SelectProps) {
  return (
    <div className="relative inline-flex items-center min-w-0 max-w-full">
      <select
        {...props}
        className={`appearance-none cursor-pointer w-full min-w-0 truncate rounded-xl border border-[var(--border-ring)] bg-[var(--bg-surface-strong)] text-[var(--text-primary)] outline-none transition-colors hover:border-[var(--mocha)] focus:border-[var(--mocha)] disabled:opacity-50 disabled:cursor-not-allowed ${
          compact ? "pl-2.5 pr-7 py-1 text-[11px]" : "pl-3 pr-8 py-1.5 text-xs"
        } ${className}`}
      >
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((opt) => (
          <option key={opt.value} value={opt.value} disabled={opt.disabled}>
            {opt.label}
          </option>
        ))}
      </select>
      <ChevronDown
        className={`pointer-events-none absolute right-2 text-[var(--text-secondary)] ${
          compact ? "w-3 h-3" : "w-3.5 h-3.5"
        }`}
      />
    </div>
  );
}
