import { Check, ChevronDown, Search, Star } from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

export interface ComboboxOption {
  value: string;
  label: string;
  description?: string;
  badge?: string;
  starred?: boolean;
  onToggleStar?: () => void;
  starLabel?: string;
  disabled?: boolean;
  icon?: ReactNode;
  iconClass?: string;
}

interface ComboboxProps {
  value: string;
  options: ComboboxOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  placeholder?: string;
  icon?: ReactNode;
  className?: string;
  disabled?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
}

export function Combobox({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder = "Select...",
  icon,
  className = "",
  disabled = false,
  searchable = true,
  searchPlaceholder = "Search...",
}: ComboboxProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [style, setStyle] = useState<CSSProperties>({});
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const selected = options.find((o) => o.value === value);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    const tokens = q.split(/\s+/);
    return options.filter((o) => {
      const hay = `${o.label} ${o.value} ${o.description ?? ""}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || popRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  useEffect(() => {
    if (open) setActiveIndex(0);
  }, [open, query]);

  const openDropdown = () => {
    if (disabled) return;
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = Math.min(Math.max(rect.width, 280), window.innerWidth - 16);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const spaceAbove = rect.top;
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceAbove > 220 || spaceAbove > spaceBelow;
    const maxHeight = Math.max(160, Math.min(360, (openUp ? spaceAbove : spaceBelow) - 16));
    setStyle(
      openUp
        ? {
            position: "fixed",
            left,
            bottom: window.innerHeight - rect.top + 6,
            width,
            maxHeight,
          }
        : { position: "fixed", left, top: rect.bottom + 6, width, maxHeight },
    );
    setQuery("");
    setOpen(true);
    window.setTimeout(() => searchRef.current?.focus(), 0);
  };

  const selectValue = (next: string) => {
    onChange(next);
    setOpen(false);
  };

  const onListKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, Math.max(filtered.length - 1, 0)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const option = filtered[activeIndex];
      if (option && !option.disabled) selectValue(option.value);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openDropdown())}
        className={`inline-flex items-center gap-1.5 min-w-0 max-w-full h-7 rounded-xl border border-[var(--border-ring)] bg-[var(--bg-surface-strong)] px-2.5 text-[11px] text-[var(--text-primary)] outline-none transition-colors hover:border-[var(--mocha)] focus:border-[var(--mocha)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${className}`}
      >
        {icon && <span className="text-[var(--text-secondary)] shrink-0">{icon}</span>}
        <span className={`truncate ${selected ? "" : "text-[var(--text-muted)]"}`}>
          {selected?.label ?? placeholder}
        </span>
        <ChevronDown className="w-3 h-3 shrink-0 text-[var(--text-secondary)]" />
      </button>

      {open &&
        createPortal(
          <div
            ref={popRef}
            style={style}
            className="popover-surface z-[9000] flex flex-col overflow-hidden rounded-xl"
          >
            {searchable && (
              <div className="flex items-center gap-1.5 px-2.5 py-2 border-b border-[var(--border-ring)] shrink-0">
                <Search className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={onListKeyDown}
                  placeholder={searchPlaceholder}
                  className="flex-1 min-w-0 bg-transparent text-[11.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
                />
              </div>
            )}
            <div className="overflow-y-auto p-1">
              {filtered.length === 0 ? (
                <div className="px-2 py-3 text-[11px] text-[var(--text-secondary)]">No results</div>
              ) : (
                filtered.map((option, idx) => (
                  <div
                    key={option.value}
                    className={`flex items-center gap-0.5 rounded-lg ${
                      idx === activeIndex ? "bg-[var(--bg-hover)]" : ""
                    }`}
                  >
                    <button
                      type="button"
                      disabled={option.disabled}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => selectValue(option.value)}
                      className="flex-1 min-w-0 flex items-start gap-2 px-2 py-1.5 rounded-lg text-left disabled:opacity-40"
                    >
                      {option.icon && (
                        <span className={`combo-ico ${option.iconClass ?? ""}`}>{option.icon}</span>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-[11.5px] text-[var(--text-primary)] truncate">
                          {option.label}
                        </div>
                        {option.description && (
                          <div className="text-[10px] text-[var(--text-secondary)] truncate">
                            {option.description}
                          </div>
                        )}
                      </div>
                      {option.badge && (
                        <span className="ml-auto shrink-0 text-[10px] leading-5 text-[var(--accent)]">
                          {option.badge}
                        </span>
                      )}
                      {option.value === value && (
                        <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0 mt-0.5" />
                      )}
                    </button>
                    {option.onToggleStar && (
                      <button
                        type="button"
                        aria-label={option.starLabel ?? "Pin"}
                        title={option.starLabel ?? "Pin"}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          option.onToggleStar?.();
                        }}
                        className="shrink-0 p-1.5 rounded-lg hover:bg-[var(--bg-hover)]"
                      >
                        <Star
                          className={`w-3.5 h-3.5 ${
                            option.starred
                              ? "fill-[var(--accent)] text-[var(--accent)]"
                              : "text-[var(--text-muted)]"
                          }`}
                        />
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
