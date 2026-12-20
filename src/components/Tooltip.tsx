import { type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type Side = "top" | "bottom" | "right" | "left";

interface TooltipProps {
  label: string;
  children: ReactNode;
  side?: Side;
  className?: string;
}

/**
 * Palette-matched tooltip rendered in a portal so it is never clipped by
 * scroll/overflow containers or glass stacking contexts.
 */
export function Tooltip({
  label,
  children,
  side = "bottom",
  className = "inline-flex",
}: TooltipProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    if (!pos || !tipRef.current) return;
    const rect = tipRef.current.getBoundingClientRect();
    const pad = 8;
    let dx = 0;
    let dy = 0;
    if (rect.left < pad) dx = pad - rect.left;
    else if (rect.right > window.innerWidth - pad) dx = window.innerWidth - pad - rect.right;
    if (rect.top < pad) dy = pad - rect.top;
    else if (rect.bottom > window.innerHeight - pad) dy = window.innerHeight - pad - rect.bottom;
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
      setPos((prev) => (prev ? { x: prev.x + dx, y: prev.y + dy } : prev));
    }
  }, [pos]);

  const show = () => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    let x: number;
    let y: number;
    switch (side) {
      case "top":
        x = r.left + r.width / 2;
        y = r.top - 8;
        break;
      case "right":
        x = r.right + 8;
        y = r.top + r.height / 2;
        break;
      case "left":
        x = r.left - 8;
        y = r.top + r.height / 2;
        break;
      default:
        x = r.left + r.width / 2;
        y = r.bottom + 8;
    }
    setPos({ x, y });
  };

  const hide = () => setPos(null);

  const transform =
    side === "top"
      ? "translate(-50%, -100%)"
      : side === "bottom"
        ? "translate(-50%, 0)"
        : side === "right"
          ? "translate(0, -50%)"
          : "translate(-100%, -50%)";

  const arrowStyle: CSSProperties =
    side === "top"
      ? { bottom: -3, left: "50%", transform: "translateX(-50%)" }
      : side === "bottom"
        ? { top: -3, left: "50%", transform: "translateX(-50%)" }
        : side === "right"
          ? { left: -3, top: "50%", transform: "translateY(-50%)" }
          : { right: -3, top: "50%", transform: "translateY(-50%)" };

  return (
    <span
      ref={ref}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      className={className}
    >
      {children}
      {pos &&
        createPortal(
          <span
            ref={tipRef}
            role="tooltip"
            style={{ left: pos.x, top: pos.y, transform }}
            className="pointer-events-none fixed z-[10000] whitespace-nowrap rounded-lg bg-[var(--espresso)] text-[var(--accent-fg)] px-2 py-1 text-[10.5px] font-medium shadow-lg ring-1 ring-black/5"
          >
            <span
              aria-hidden="true"
              className="absolute h-1.5 w-1.5 rotate-45 rounded-[1px] bg-[var(--espresso)]"
              style={arrowStyle}
            />
            {label}
          </span>,
          document.body,
        )}
    </span>
  );
}
