"use client";

import { Bell, CheckCircle, Info, Warning, WarningCircle, X, type Icon as PhosphorIcon } from "@phosphor-icons/react";
import { cn } from "cn";
import { formatDistanceToNowStrict } from "date-fns";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/common";
import IconButton from "@/components/workspace/IconButton";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { dismiss, dismissAll, hideToast, markAllRead, useNotices, type Notice, type NoticeTone } from "@/lib/notify";

/** How long a toast stays, unless the pointer or focus is on it, or it's sticky. Errors and warnings stay longer. */
const SHOW_MS = 5_000;
const SHOW_ERROR_MS = 10_000;
/** More than this and the oldest toasts close; they're still in the log. */
const MAX_TOASTS = 3;

const ICONS: Record<NoticeTone, { Icon: PhosphorIcon; className: string; label: string }> = {
  neutral: { Icon: Info, className: "text-muted-foreground", label: "Info" },
  success: { Icon: CheckCircle, className: "text-success", label: "Done" },
  warning: { Icon: Warning, className: "text-warning-ink", label: "Warning" },
  danger: { Icon: WarningCircle, className: "text-destructive", label: "Error" },
};

/** The tone's icon. Status icons are filled, so they're easy to see (see CLAUDE.md). */
function ToneIcon({ tone }: { tone: NoticeTone }) {
  const { Icon, className, label } = ICONS[tone];
  return <Icon weight="fill" className={cn("mt-px size-4 flex-none", className)} role="img" aria-label={label} />;
}

/** The text, then any detail and command. */
function Body({ notice }: { notice: Notice }) {
  return (
    <>
      <p>{notice.text}</p>
      {notice.detail && <p className="whitespace-pre-line text-muted-foreground">{notice.detail}</p>}
      {notice.code && (
        <code className="block rounded-sm bg-muted px-2 py-1.5 font-mono text-[11px]/[16px] select-all">{notice.code}</code>
      )}
    </>
  );
}

function Toast({ notice }: { notice: Notice }) {
  const [paused, setPaused] = useState(false);
  const { id, tone, sticky } = notice;
  useEffect(() => {
    if (paused || sticky) return;
    const timer = setTimeout(() => hideToast(id), tone === "danger" || tone === "warning" ? SHOW_ERROR_MS : SHOW_MS);
    return () => clearTimeout(timer);
  }, [paused, id, tone, sticky]);

  return (
    <li role={notice.tone === "danger" ? "alert" : "status"} data-tone={notice.tone}
      className="pointer-events-auto flex w-full items-start gap-2.5 rounded-md border bg-popover py-2.5 pr-2 pl-3 text-xs text-popover-foreground shadow-(--shadow-panel) animate-in fade-in-0 slide-in-from-bottom-2"
      onPointerEnter={() => setPaused(true)} onPointerLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
      <ToneIcon tone={notice.tone} />
      <div className="grid min-w-0 flex-1 gap-2 wrap-anywhere">
        <Body notice={notice} />
        {notice.action && (
          <Button variant="outline" size="sm" className="justify-self-start"
            onClick={() => { hideToast(notice.id); notice.action!.run(); }}>
            {notice.action.label}
          </Button>
        )}
      </div>
      <IconButton label="Close" side="left" className="-my-0.5" onClick={() => hideToast(notice.id)}>
        <X aria-hidden />
      </IconButton>
    </li>
  );
}

/**
 * Toasts, at the bottom centre of every page, clear of the map's buttons. Most are also kept in the notifications log.
 * They're above dialogs, and clicking one doesn't close the dialog (see `data-toaster` in components/ui).
 */
export function Toaster() {
  const toasts = useNotices().filter((n) => n.toast);
  useEffect(() => {
    toasts.slice(MAX_TOASTS).forEach((n) => hideToast(n.id));
  }, [toasts]);
  return (
    <section aria-label="Notifications" aria-live="polite" data-toaster
      className="pointer-events-none fixed bottom-4 left-1/2 z-60 w-90 max-w-[calc(100vw-32px)] -translate-x-1/2">
      <ol className="flex flex-col-reverse gap-2">
        {toasts.slice(0, MAX_TOASTS).map((n) => <Toast key={n.id} notice={n} />)}
      </ol>
    </section>
  );
}

/** One logged notification, in the sheet. */
function LogItem({ notice, now, onAction }: { notice: Notice; now: number; onAction: () => void }) {
  return (
    <li className="flex items-start gap-2.5 border-b py-3 pr-3 pl-4 text-xs last:border-b-0" data-tone={notice.tone}>
      <ToneIcon tone={notice.tone} />
      <div className="grid min-w-0 flex-1 gap-1 wrap-anywhere">
        <Body notice={notice} />
        <time className="text-[11px]/[14px] text-muted-foreground" dateTime={new Date(notice.at).toISOString()}
          title={new Date(notice.at).toLocaleString("en-GB")}>
          {now - notice.at < 45_000 ? "Just now" : `${formatDistanceToNowStrict(notice.at)} ago`}
        </time>
        {notice.action && (
          <Button variant="outline" size="sm" className="mt-1 justify-self-start" onClick={() => { onAction(); notice.action!.run(); }}>
            {notice.action.label}
          </Button>
        )}
      </div>
      <IconButton label="Dismiss" side="left" className="-my-0.5" onClick={() => dismiss(notice.id)}>
        <X aria-hidden />
      </IconButton>
    </li>
  );
}

/**
 * The bell in the icon strip, with a count of notifications not seen yet. It opens the log in a sheet from the right,
 * where each one can be dismissed. Opening it counts them all as seen and closes the toasts.
 */
export function NotificationsButton() {
  const log = useNotices().filter((n) => n.logged);
  const [open, setOpen] = useState(false);
  /** When the sheet was opened. Times are only worked out after a click (see CLAUDE.md). */
  const [now, setNow] = useState(0);
  const unread = log.filter((n) => !n.read).length;
  const button = useRef<HTMLButtonElement>(null);
  /** True when a notification's button closed the sheet: focus then stays where that button sent it. */
  const acted = useRef(false);

  useEffect(() => {
    if (open) markAllRead();
  }, [open, log]);

  const label = unread ? `Notifications, ${unread} new` : "Notifications";
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <button ref={button} type="button" className="rail-item relative" aria-label={label} aria-haspopup="dialog"
            aria-expanded={open} onClick={() => { setNow(Date.now()); setOpen(true); }}>
            <Bell aria-hidden />
            {unread > 0 && (
              <span aria-hidden data-testid="notification-count"
                className="absolute top-0.5 right-0.5 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-destructive px-0.75 text-[9px]/none font-medium text-white tabular-nums">
                {unread > 9 ? "9+" : unread}
              </span>
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={6}>Notifications</TooltipContent>
      </Tooltip>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" showCloseButton={false} className="w-full gap-0 border-l p-0 shadow-none sm:max-w-95"
          onCloseAutoFocus={(e) => { e.preventDefault(); if (!acted.current) button.current?.focus(); acted.current = false; }}>
          <header className="flex h-12 flex-none items-center gap-3 border-b pr-3 pl-4">
            <SheetTitle className="text-sm/5 font-medium tracking-[-0.084px]">Notifications</SheetTitle>
            <div className="ml-auto flex items-center gap-2">
              {log.length > 0 && <Button variant="ghost" size="sm" onClick={dismissAll}>Dismiss all</Button>}
              <IconButton label="Close notifications" onClick={() => setOpen(false)}>
                <X className="size-(--icon-lg)" aria-hidden />
              </IconButton>
            </div>
          </header>
          <SheetDescription className="sr-only">Messages from this browser, newest first.</SheetDescription>
          {log.length ? (
            <ol className="min-h-0 flex-1 overflow-y-auto">
              {log.map((n) => <LogItem key={n.id} notice={n} now={now} onAction={() => { acted.current = true; setOpen(false); }} />)}
            </ol>
          ) : (
            <p className="px-4 py-6 text-xs text-muted-foreground">No notifications.</p>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
