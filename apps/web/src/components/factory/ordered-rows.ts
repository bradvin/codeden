import { useEffect, useRef, useState } from "react";

/**
 * Stable React keys for an editable list whose rows are plain values (label rules, criteria), so
 * an input keeps its focus while a row above it is removed or moved. The list changes only
 * through these helpers and a reset (a fresh draft has a different length or is reopened).
 */
export function useRowKeys(length: number) {
  const next = useRef(0);
  const fresh = () => `row-${next.current++}`;
  const [keys, setKeys] = useState<string[]>(() => Array.from({ length }, fresh));
  // A new draft (the dialog reopened, the saved tuning arrived): one key per row again.
  useEffect(() => {
    setKeys((k) =>
      k.length === length ? k : Array.from({ length }, (_, i) => k[i] ?? `row-${next.current++}`),
    );
  }, [length]);
  const padded = keys.length >= length ? keys : [...keys, ...Array(length - keys.length).fill("")];
  return {
    keys: padded.map((k, i) => k || `pending-${i}`),
    add: () => setKeys((k) => [...k, fresh()]),
    remove: (index: number) => setKeys((k) => k.filter((_, i) => i !== index)),
    move: (from: number, to: number) => setKeys((k) => moveItem(k, from, to)),
  };
}

/** The list with the item at `from` moved to `to` (both in range); the same list otherwise. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length)
    return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  return next;
}
