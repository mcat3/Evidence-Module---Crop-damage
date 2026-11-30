import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** A detail with an icon. Screen readers hear `label` instead of the icon. */
export default function Fact({ Icon, label, children }: { Icon: LucideIcon; label: string; children: ReactNode }) {
  return (
    <span className="job-fact">
      <Icon aria-hidden />
      <span className="sr-only">{label}: </span>
      <span>{children}</span>
    </span>
  );
}
