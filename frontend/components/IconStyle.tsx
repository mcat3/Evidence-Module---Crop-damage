"use client";

import { IconContext, type IconProps } from "@phosphor-icons/react";
import type { ReactNode } from "react";

/**
 * Every icon is Phosphor's Light weight (the user's choice, 2026-12-02). They default to 24px, as Lucide's did, and CSS
 * sets their real sizes. `data-icon` lets tests and styles find them.
 */
const STYLE = { weight: "light", size: 24, "data-icon": "" } as IconProps;

export default function IconStyle({ children }: { children: ReactNode }) {
  return <IconContext.Provider value={STYLE}>{children}</IconContext.Provider>;
}
