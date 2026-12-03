"use client";

import { useSyncExternalStore } from "react";

export type NoticeTone = "neutral" | "success" | "warning" | "danger";

export interface Notice {
  id: number;
  tone: NoticeTone;
  text: string;
  /** When it was sent, in milliseconds since 1970. */
  at: number;
  /** A button on the notification, such as "Open AOI". It isn't kept when the page is reloaded. */
  action?: { label: string; run: () => void };
  /** False until the notifications sheet has been opened since it was sent. */
  read: boolean;
  /** True while it's shown as a toast. */
  toast: boolean;
}

interface State { log: Notice[] }

const KEY = "psr-notifications";
const MAX_LOGGED = 50;
const EMPTY: State = { log: [] };

let state: State = EMPTY;
let loaded = false;
let nextId = 1;
const listeners = new Set<() => void>();

/** Reads the log kept from earlier visits. Toasts and actions don't survive a reload. */
function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "[]") as Omit<Notice, "toast" | "action">[];
    const log = saved.filter((n) => typeof n?.text === "string").map((n) => ({ ...n, toast: false }));
    nextId = Math.max(0, ...log.map((n) => n.id)) + 1;
    state = { log: [...log, ...state.log] };
  } catch {
    // a broken or blocked store just starts empty
  }
}

function set(log: Notice[]) {
  state = { log: log.slice(0, MAX_LOGGED) };
  try {
    localStorage.setItem(KEY, JSON.stringify(state.log.map(({ id, tone, text, at, read }) => ({ id, tone, text, at, read }))));
  } catch {
    // storage can be full or blocked; the log still works for this visit
  }
  listeners.forEach((listener) => listener());
}

/**
 * Shows a toast and adds it to the log. Returns its id. With `toast: false` it only goes in the log, and the bell's
 * count shows it's there (used for finished runs).
 */
export function notify(notice: string | { tone?: NoticeTone; text: string; action?: Notice["action"]; toast?: boolean }): number {
  load();
  const { tone = "neutral", text, action, toast = true } = typeof notice === "string" ? { text: notice } : notice;
  const id = nextId++;
  // The same message again replaces the earlier toast instead of stacking a copy.
  const rest = state.log.map((n) => (n.toast && n.text === text && n.tone === tone ? { ...n, toast: false } : n));
  set([{ id, tone, text, at: Date.now(), action, read: false, toast }, ...rest]);
  return id;
}

/** Closes the toast. It stays in the log. */
export function hideToast(id: number) {
  if (state.log.some((n) => n.id === id && n.toast)) set(state.log.map((n) => (n.id === id ? { ...n, toast: false } : n)));
}

/** Removes it from the log, and closes its toast. */
export function dismiss(id: number) {
  set(state.log.filter((n) => n.id !== id));
}

export function dismissAll() {
  set([]);
}

/** When the log is opened: everything counts as seen, and the toasts close since the log shows them. */
export function markAllRead() {
  if (state.log.some((n) => !n.read || n.toast)) set(state.log.map((n) => ({ ...n, read: true, toast: false })));
}

function subscribe(listener: () => void) {
  load();
  listeners.add(listener);
  if (state.log.length) listener(); // the saved log was read after the first render
  return () => { listeners.delete(listener); };
}

/** Newest first. Empty while the page is first drawn on the server. */
export function useNotices(): Notice[] {
  return useSyncExternalStore(subscribe, () => state, () => EMPTY).log;
}
