"use client";

import { type Icon as PhosphorIcon, Plant, Shovel, SidebarSimple } from "@phosphor-icons/react";
import Link from "next/link";
import { useRef, type KeyboardEvent, type ReactNode } from "react";

import { NotificationsButton } from "@/components/Notifications";
import SputnikLogo from "@/components/SputnikLogo";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export interface RailSection<T extends string> { id: T; label: string; Icon: PhosphorIcon }
export type App = "agri" | "mining";

const APPS: { id: App; label: string; href: string; Icon: PhosphorIcon }[] = [
  { id: "agri", label: "Agriculture", href: "/agriculture", Icon: Plant },
  { id: "mining", label: "Mining", href: "/mining", Icon: Shovel },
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

/**
 * Icon strip, shared by both apps: the app's sections, then links to the apps, notifications, then the sidebar toggle.
 * Arrow keys move between sections; Enter opens one. Each section's tab controls `section-<id>`.
 */
export default function Rail<T extends string>({ app, label, sections, current, selected, open, sidebarId, onSelect, onToggle }: {
  app: App;
  /** The tab list's name, such as "Mining tools". */
  label: string;
  sections: RailSection<T>[];
  /** The section that keyboard focus goes to. */
  current: T;
  /** The section shown as selected, or null when none is. */
  selected: T | null;
  open: boolean;
  /** The sidebar that the toggle shows and hides. */
  sidebarId: string;
  onSelect: (section: T) => void;
  /** Null where there is no sidebar to hide. */
  onToggle: (() => void) | null;
}) {
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  const onKeyDown = (e: KeyboardEvent, index: number) => {
    const last = sections.length - 1;
    const next = e.key === "Home" ? 0 : e.key === "End" ? last
      : e.key in KEYS ? (index + KEYS[e.key] + sections.length) % sections.length : null;
    if (next === null) return;
    e.preventDefault();
    tabs.current[next]?.focus();
  };

  const toggleLabel = open ? "Hide sidebar" : "Show sidebar";
  return (
    <div className="rail">
      <Tip label="PSR Labs home"><Link href="/" className="rail-home" aria-label="PSR Labs home"><SputnikLogo /></Link></Tip>
      <span className="rail-sep" aria-hidden />
      <div className="rail-tabs" role="tablist" aria-label={label} aria-orientation="vertical">
        {sections.map(({ id, label: name, Icon }, i) => (
          <Tip key={id} label={name}>
            <button ref={(el) => { tabs.current[i] = el; }} type="button" role="tab" id={`tab-${id}`} className="rail-item"
              aria-label={name} aria-controls={`section-${id}`} aria-selected={selected === id}
              tabIndex={current === id ? 0 : -1} onClick={() => onSelect(id)} onKeyDown={(e) => onKeyDown(e, i)}>
              <Icon aria-hidden />
            </button>
          </Tip>
        ))}
      </div>
      <nav className="rail-apps" aria-label="Apps">
        {APPS.map(({ id, label: name, href, Icon }) => (
          <Tip key={id} label={name}>
            <Link href={href} className="rail-item" aria-label={name} aria-current={id === app ? "page" : undefined}>
              <Icon aria-hidden />
            </Link>
          </Tip>
        ))}
      </nav>
      <NotificationsButton />
      {onToggle && <Tip label={toggleLabel}>
        <button type="button" className="rail-item" aria-label={toggleLabel} aria-expanded={open}
          aria-controls={sidebarId} onClick={onToggle}>
          <SidebarSimple aria-hidden />
        </button>
      </Tip>}
    </div>
  );
}
