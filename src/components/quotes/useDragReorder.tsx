"use client";

import { useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";

/**
 * Drag-to-reorder for a vertical list: hold the handle, the rows reorder live
 * under the pointer, and the new order is committed on release. Works with
 * mouse and touch; the handle also takes ↑ ↓ from the keyboard.
 */
export function useDragReorder<T extends { key: string }>(rows: T[], onReorder: (keys: string[]) => void) {
  const [drag, setDrag] = useState<{ key: string; order: string[] } | null>(null);
  const rowRefs = useRef(new Map<string, HTMLElement>());

  const byKey = new Map(rows.map((r) => [r.key, r]));
  const shown = drag ? drag.order.map((k) => byKey.get(k)).filter((r): r is T => !!r) : rows;

  // Listen on window: React moves the dragged row in the DOM, which would drop pointer capture.
  function start(e: ReactPointerEvent<HTMLElement>, key: string) {
    if (rows.length < 2 || e.button !== 0) return;
    e.preventDefault();
    let order = rows.map((r) => r.key);
    const initial = order.join("|");
    setDrag({ key, order });
    const onMove = (ev: PointerEvent) => {
      const others = order.filter((k) => k !== key);
      let at = 0;
      for (const k of others) {
        const r = rowRefs.current.get(k)?.getBoundingClientRect();
        if (r && ev.clientY > r.top + r.height / 2) at += 1;
      }
      const next = [...others.slice(0, at), key, ...others.slice(at)];
      if (next.join("|") !== order.join("|")) {
        order = next;
        setDrag({ key, order });
      }
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (order.join("|") !== initial) onReorder(order);
      setDrag(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  function onKey(e: ReactKeyboardEvent, key: string) {
    const i = rows.findIndex((r) => r.key === key);
    const j = e.key === "ArrowUp" ? i - 1 : e.key === "ArrowDown" ? i + 1 : -1;
    if (i < 0 || j < 0 || j >= rows.length) return;
    e.preventDefault();
    const keys = rows.map((r) => r.key);
    [keys[i], keys[j]] = [keys[j], keys[i]];
    onReorder(keys);
  }

  return {
    /** Rows in the order to render (the live preview while dragging). */
    shown,
    draggingKey: drag?.key ?? null,
    rowRef: (key: string) => (el: HTMLElement | null) => {
      if (el) rowRefs.current.set(key, el);
      else rowRefs.current.delete(key);
    },
    handle: (key: string) => ({
      onPointerDown: (e: ReactPointerEvent<HTMLElement>) => start(e, key),
      onKeyDown: (e: ReactKeyboardEvent) => onKey(e, key),
      hidden: rows.length < 2,
      active: !!drag,
    }),
  };
}

export function DragHandle({
  onPointerDown,
  onKeyDown,
  hidden,
  active,
  className = "",
}: ReturnType<ReturnType<typeof useDragReorder>["handle"]> & { className?: string }) {
  return (
    <button
      type="button"
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      className={`touch-none select-none px-0.5 text-gray-300 hover:text-gray-500 ${hidden ? "invisible" : active ? "cursor-grabbing" : "cursor-grab"} ${className}`}
      aria-label="Arrastar para reordenar (ou setas ↑ ↓)"
      title="Arrastar para reordenar"
    >
      <svg width="10" height="16" viewBox="0 0 10 16" fill="currentColor" aria-hidden="true">
        <circle cx="2.5" cy="3" r="1.3" /><circle cx="7.5" cy="3" r="1.3" />
        <circle cx="2.5" cy="8" r="1.3" /><circle cx="7.5" cy="8" r="1.3" />
        <circle cx="2.5" cy="13" r="1.3" /><circle cx="7.5" cy="13" r="1.3" />
      </svg>
    </button>
  );
}

/** The hook as a component, for lists rendered inside a loop. */
export function Sortable<T extends { key: string }>({
  rows,
  onReorder,
  children,
}: {
  rows: T[];
  onReorder: (keys: string[]) => void;
  children: (dnd: ReturnType<typeof useDragReorder<T>>) => React.ReactNode;
}) {
  return <>{children(useDragReorder(rows, onReorder))}</>;
}
