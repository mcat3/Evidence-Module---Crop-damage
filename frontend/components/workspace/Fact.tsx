
import { type Icon as PhosphorIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";

/** A detail with an icon. Screen readers hear `label` instead of the icon. */
export default function Fact({ Icon, label, children }: { Icon: PhosphorIcon; label: string; children: ReactNode }) {
  return (
    <span className="job-fact">
      <Icon aria-hidden />
      <span className="sr-only">{label}: </span>
      <span>{children}</span>
    </span>
  );
}
