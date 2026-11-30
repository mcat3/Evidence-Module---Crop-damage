"use client";

import { Compass, FileText, Images, Layers, PanelLeftClose, PanelLeftOpen, Pickaxe, SquareDashedMousePointer, Sprout, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRef, type KeyboardEvent, type ReactNode } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export type Section = "explore" | "analyses" | "new" | "layers" | "report";

export const SECTIONS: { id: Section; label: string; Icon: LucideIcon }[] = [
  { id: "explore", label: "Explore", Icon: Compass },
  { id: "analyses", label: "Analyses", Icon: Images },
  { id: "new", label: "New", Icon: SquareDashedMousePointer },
  { id: "layers", label: "Layers", Icon: Layers },
  { id: "report", label: "Report", Icon: FileText },
];

const KEYS: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

function Tip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={6}>{label}</TooltipContent>
    </Tooltip>
  );
}

/** Icon strip: the sidebar sections, then links to the other pages. Arrow keys move between sections; Enter opens one. */
export default function Rail({ section, open, onSelect, onToggle }: {
  section: Section; open: boolean; onSelect: (section: Section) => void; onToggle: () => void;
}) {
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  const onKeyDown = (e: KeyboardEvent, index: number) => {
    const last = SECTIONS.length - 1;
    const next = e.key === "Home" ? 0 : e.key === "End" ? last
      : e.key in KEYS ? (index + KEYS[e.key] + SECTIONS.length) % SECTIONS.length : null;
    if (next === null) return;
    e.preventDefault();
    tabs.current[next]?.focus();
  };

  const toggleLabel = open ? "Hide sidebar" : "Show sidebar";
  return (
    <div className="rail">
      <Tip label="Solaris home"><Link href="/" className="rail-home" aria-label="Solaris home">S</Link></Tip>
      <div className="rail-tabs" role="tablist" aria-label="Mining tools" aria-orientation="vertical">
        {SECTIONS.map(({ id, label, Icon }, i) => (
          <Tip key={id} label={label}>
            <button ref={(el) => { tabs.current[i] = el; }} type="button" role="tab" id={`tab-${id}`} className="rail-item"
              aria-label={label} aria-controls={`section-${id}`} aria-selected={open && section === id}
              tabIndex={section === id ? 0 : -1} onClick={() => onSelect(id)} onKeyDown={(e) => onKeyDown(e, i)}>
              <Icon aria-hidden />
            </button>
          </Tip>
        ))}
      </div>
      <nav className="rail-apps" aria-label="Apps">
        <Tip label="Agri"><Link href="/agri" className="rail-item" aria-label="Agri"><Sprout aria-hidden /></Link></Tip>
        <Tip label="Mining">
          <Link href="/mining" className="rail-item" aria-label="Mining" aria-current="page"><Pickaxe aria-hidden /></Link>
        </Tip>
      </nav>
      <Tip label={toggleLabel}>
        <button type="button" className="rail-item" aria-label={toggleLabel} aria-expanded={open}
          aria-controls="mining-sidebar" onClick={onToggle}>
          {open ? <PanelLeftClose aria-hidden /> : <PanelLeftOpen aria-hidden />}
        </button>
      </Tip>
    </div>
  );
}
