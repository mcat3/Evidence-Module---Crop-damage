import type { Icon } from "@phosphor-icons/react";
import type { ReactNode } from "react";

import Tag from "./Tag";

/** A flat section with a thin line above it. `aside` is a note or a badge on the right of its title. */
export function Section({ title, icon: SectionIcon, aside, children }: { title: string; icon?: Icon; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="report-section" aria-label={title}>
      <header>
        <h4>
          {SectionIcon && <span className="report-icon" aria-hidden><SectionIcon weight="regular" /></span>}
          {title}
        </h4>
        {aside && <span className="report-aside">{aside}</span>}
      </header>
      {children}
    </section>
  );
}

export type Check = "pass" | "fail" | null;

/** Names and values. Checks also say Pass or Fail in a badge, so colour isn't the only signal. */
export function Rows({ rows }: { rows: [name: string, value: ReactNode, check?: Check][] }) {
  return (
    <dl className="report-rows">
      {rows.map(([name, value, check]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>
            <span>{value}</span>
            {check && <Tag tone={check === "pass" ? "good" : "bad"}>{check === "pass" ? "Pass" : "Fail"}</Tag>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
