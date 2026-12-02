import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import { cn } from "cn";

export type TagTone = "good" | "warn" | "bad" | "info" | "plain";

/**
 * shadcn's Badge, which the results use for every badge (the user's choice, 2026-12-02). Words, never ticks or crosses.
 * Black and white, like a printed sheet: red is the only colour, for what is bad (the user's choice, 2026-12-02).
 */
const LOOK: Record<TagTone, { variant: "secondary" | "destructive" | "outline"; className?: string }> = {
  good: { variant: "outline" },
  warn: { variant: "secondary" },
  bad: { variant: "destructive" },
  info: { variant: "secondary" },
  plain: { variant: "outline", className: "text-muted-foreground" },
};

export const GRADE_TONE: Record<string, TagTone> = { HIGH: "good", MEDIUM: "warn", LOW: "bad" };

export default function Tag({ tone = "plain", className, children }: { tone?: TagTone; className?: string; children: ReactNode }) {
  const { variant, className: look } = LOOK[tone];
  return <Badge variant={variant} className={cn("px-2 text-[11px] leading-4", look, className)}>{children}</Badge>;
}
