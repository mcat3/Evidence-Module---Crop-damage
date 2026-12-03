"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

export type NoticeTone = "neutral" | "success" | "warning" | "danger";

export interface Notice {
  id: number;
  tone: NoticeTone;
  text: string;
  /** More about it, below the text. Line breaks are kept. */
  detail?: string;
  /** A command to type, shown in a monospace font. */
  code?: string;
  /** When it was sent, in milliseconds since 1970. */
  at: number;
  /** A button on the notification, such as "Open AOI". It isn't kept when the page is reloaded. */
  action?: { label: string; run: () => void };
  /** False until the notifications sheet has been opened since it was sent. */
  read: boolean;
  /** True while it's shown as a toast. */
  toast: boolean;
  /** True if the toast stays until it's closed, rather than going after a few seconds. */
  sticky?: boolean;
  /** False for a toast that isn't kept in the notifications log, such as a panel that couldn't load. It goes when it closes. */
  logged: boolean;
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
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "[]") as Omit<Notice, "toast" | "action" | "logged" | "sticky">[];
    const log = saved.filter((n) => typeof n?.text === "string").map((n) => ({ ...n, toast: false, logged: true }));
    nextId = Math.max(0, ...log.map((n) => n.id)) + 1;
    state = { log: [...log, ...state.log] };
  } catch {
    // a broken or blocked store just starts empty
  }
}

function set(log: Notice[]) {
  // Toasts that aren't logged go as soon as they close, and don't count towards the log's limit.
  let kept = 0;
  state = { log: log.filter((n) => (n.logged ? ++kept <= MAX_LOGGED : n.toast)) };
  try {
    const logged = state.log.filter((n) => n.logged);
    localStorage.setItem(KEY, JSON.stringify(logged.map(({ id, tone, text, detail, code, at, read }) => ({ id, tone, text, detail, code, at, read }))));
  } catch {
    // storage can be full or blocked; the log still works for this visit
  }
  listeners.forEach((listener) => listener());
}

/**
 * Shows a toast and adds it to the log. Returns its id. With `toast: false` it only goes in the log, and the bell's
 * count shows it's there (used for finished runs). With `log: false` it's only a toast.
 */
export interface NoticeInput {
  tone?: NoticeTone; text: string; detail?: string; code?: string; action?: Notice["action"];
  toast?: boolean; log?: boolean; sticky?: boolean;
}

export function notify(notice: string | NoticeInput): number {
  load();
  const { tone = "neutral", text, detail, code, action, toast = true, log = true, sticky } =
    typeof notice === "string" ? { text: notice } as NoticeInput : notice;
  const id = nextId++;
  // The same message again replaces the earlier toast instead of stacking a copy.
  const rest = state.log.map((n) => (n.toast && n.text === text && n.tone === tone ? { ...n, toast: false } : n));
  set([{ id, tone, text, detail, code, at: Date.now(), action, read: !log, toast, sticky, logged: log }, ...rest]);
  return id;
}

/**
 * A toast that isn't logged, shown while `text` is set: when something on the page couldn't load, or an app is offline.
 * It closes when `text` clears or the component goes. Errors by default. `action` is usually "Try again".
 */
export function useToast(text: string | null | undefined | false, { tone = "danger", detail, code, sticky, action }:
  Pick<NoticeInput, "tone" | "detail" | "code" | "sticky" | "action"> = {}) {
  // The toast's button calls the latest `action`, so a new function each render doesn't show the toast again.
  const latest = useRef(action);
  useEffect(() => { latest.current = action; });
  const label = action?.label;
  useEffect(() => {
    if (!text) return;
    const id = notify({
      tone, text, detail, code, sticky, log: false, action: label ? { label, run: () => latest.current?.run() } : undefined,
    });
    return () => hideToast(id);
  }, [text, tone, detail, code, sticky, label]);
}

/** Closes the toast. It stays in the log. */
export function hideToast(id: number) {
  if (state.log.some((n) => n.id === id && n.toast)) set(state.log.map((n) => (n.id === id ? { ...n, toast: false } : n)));
}

/** Removes it from the log, and closes its toast. */
export function dismiss(id: number) {
  set(state.log.filter((n) => n.id !== id));
}

/** Empties the log. Toasts that aren't logged stay. */
export function dismissAll() {
  set(state.log.filter((n) => !n.logged));
}

/** When the log is opened: everything counts as seen, and the toasts close since the log shows them. */
export function markAllRead() {
  if (state.log.some((n) => n.logged && (!n.read || n.toast))) set(state.log.map((n) => (n.logged ? { ...n, read: true, toast: false } : n)));
}

function subscribe(listener: () => void) {
  load();
  listeners.add(listener);
  if (state.log.length) listener(); // the saved log was read after the first render
  return () => { listeners.delete(listener); };
}

/** Newest first, with the toasts that aren't logged. Empty while the page is first drawn on the server. */
export function useNotices(): Notice[] {
  return useSyncExternalStore(subscribe, () => state, () => EMPTY).log;
}
