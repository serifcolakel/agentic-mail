import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Shared stacking-order manager for floating windows and modals. Every open
 * layer gets a monotonically increasing z-index, and interacting with any
 * layer raises it above the rest so modals never get stuck behind each other.
 */
let zCounter = 40;

function nextZ() {
  // Reserve two slots per layer so a layer's backdrop (z) and panel (z + 1)
  // never collide with the next layer.
  zCounter += 2;
  return zCounter;
}
const subscribers = new Map<string, Set<() => void>>();

function notify(id: string) {
  const listeners = subscribers.get(id);
  if (!listeners) return;
  for (const fn of listeners) fn();
}

export function useModalLayer(id: string, active: boolean) {
  const zRef = useRef(0);
  const wasActive = useRef(false);
  const [, forceRender] = useState(0);

  // Allocate a fresh z-index synchronously on each closed -> open transition
  // so the newly opened layer paints above everything already open.
  if (active && !wasActive.current) {
    zRef.current = nextZ();
  }
  wasActive.current = active;

  useEffect(() => {
    if (!active) return;
    let set = subscribers.get(id);
    if (!set) {
      set = new Set();
      subscribers.set(id, set);
    }
    const listener = () => forceRender((n) => n + 1);
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) subscribers.delete(id);
    };
  }, [id, active]);

  const raise = useCallback(() => {
    zRef.current = nextZ();
    notify(id);
    forceRender((n) => n + 1);
  }, [id]);

  return { zIndex: active ? zRef.current : 0, raise };
}
