"use client";

import { Printer, X } from "@phosphor-icons/react";
import { useCallback, useState, type ReactNode } from "react";

import { Button } from "@/components/common";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import IconButton from "./IconButton";

/** The height an A4 page has for content: 297 mm less the print margins (14 mm + 16 mm, `@page results` in workspace.css). */
const PAGE_PX = ((297 - 30) / 25.4) * 96;

/**
 * Prints the sheet in the preview, and nothing else, on A4 pages, so the browser's "Save as PDF" makes an A4 file.
 * The print styles are at the end of workspace.css, under `html[data-print="results"]`. The page's title names the file.
 */
function printSheet(fileTitle: string, onDone: () => void) {
  const root = document.documentElement;
  const title = document.title;
  const done = () => {
    delete root.dataset.print;
    document.title = title;
    window.removeEventListener("afterprint", done);
    onDone();
  };
  root.dataset.print = "results";
  document.title = fileTitle;
  window.addEventListener("afterprint", done);
  window.print();
}

/**
 * Export A4 (the user's requests, 2026-12-02): a preview, in a sheet that opens from the right, of the page exactly as
 * it prints, then the print dialog. Used by both apps.
 * The sheet is what's printed, so the two can't differ. Page breaks are the browser's, so the page count is an estimate.
 */
export default function ExportSheet({ scope, stamp, reference, title, subtitle, at, onClose, children }: {
  /** The app's root class (`mining-app` or `agri-app`), so the report keeps its styles in the sheet. */
  scope: "mining-app" | "agri-app";
  /** What the page is, such as "Mining results". */
  stamp: string;
  /** What the export is of, such as "Analysis <id>". */
  reference: string;
  title: string;
  subtitle: string;
  /** When the user chose Export. Pages are built ahead of time, so the date is only shown after a click. */
  at: Date;
  onClose: () => void;
  /** The report. */
  children: ReactNode;
}) {
  const [pages, setPages] = useState<number | null>(null);
  // A callback ref, because the dialog mounts its content after the first render. The sheet's own 14 mm top and
  // bottom are left out, like the page margins.
  const sheet = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const pad = (28 / 25.4) * 96;
    const watch = new ResizeObserver(() => setPages(Math.max(1, Math.ceil((el.scrollHeight - pad) / PAGE_PX))));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose(); }}>
      {/* Laid out like the app's sidebars (the user's request, 2026-12-02): a 48 px header with its actions, thin lines. */}
      <SheetContent side="right" showCloseButton={false}
        className="w-full gap-0 border-l p-0 shadow-none sm:max-w-[calc(210mm+48px)]">
        <header className="flex h-12 flex-none items-center gap-3 border-b pr-3 pl-4">
          <SheetTitle className="text-sm/5 font-medium tracking-[-0.084px]">Export preview</SheetTitle>
          <div className="ml-auto flex items-center gap-2">
            <Button variant="secondary" size="sm" icon={<Printer aria-hidden />}
              onClick={() => printSheet(`${title} results, ${subtitle}`, onClose)}>
              Print / Save PDF
            </Button>
            <IconButton label="Close preview" onClick={onClose}><X className="size-(--icon-lg)" aria-hidden /></IconButton>
          </div>
        </header>
        <SheetDescription className="flex-none border-b px-4 py-2 text-[11px]/[14px] text-muted-foreground">
          A4 portrait{pages && ` · about ${pages} page${pages === 1 ? "" : "s"}`} · Choose “Save as PDF” in the print dialog to get a file.
        </SheetDescription>
        <div className="min-h-0 flex-1 overflow-auto bg-muted p-6" tabIndex={0} aria-label="A4 page">
          <div ref={sheet} className={`${scope} a4-sheet`}>
            <p className="print-stamp">
              <span>PSR Labs · {stamp}</span>
              <span>Exported {at.toISOString().slice(0, 16).replace("T", " ")} UTC · {reference}</span>
            </p>
            <div className="results-head">
              <div>
                <h3>{title}</h3>
                <p className="muted">{subtitle}</p>
              </div>
            </div>
            {children}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
