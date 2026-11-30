"use client";

import { useEffect, useSyncExternalStore } from "react";

/** Work that refreshing would clear, such as "your AOI in Explore". Each part of the site adds its own. */
const work = new Map<string, string>();
const listeners = new Set<() => void>();
const NONE: string[] = [];
let list = NONE;

function update(change: () => void) {
  change();
  list = work.size ? [...work.values()] : NONE;
  listeners.forEach((listener) => listener());
}

/** While `unsaved` is true, warns that refreshing would clear `description`. */
export function useUnsavedWork(description: string, unsaved: boolean) {
  useEffect(() => {
    if (!unsaved) return;
    update(() => work.set(description, description));
    return () => update(() => work.delete(description));
  }, [description, unsaved]);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const useUnsavedList = () => useSyncExternalStore(subscribe, () => list, () => NONE);
