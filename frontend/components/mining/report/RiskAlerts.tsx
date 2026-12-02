import type { RiskFlag } from "@/lib/mining/api";
import Tag, { type TagTone } from "@/components/workspace/Tag";

const SEVERITY: Record<string, TagTone> = { HIGH: "bad", MEDIUM: "warn", LOW: "plain" };

const TITLES: Record<string, string> = {
  PIT_EXPANSION: "Pit expansion",
  VEGETATION_LOSS_NEAR_WATER: "Vegetation loss near water",
  NEW_STOCKPILE_FORMATION: "New stockpile formation",
  VEGETATION_LOSS: "Vegetation loss",
};

/** One list with a line between alerts. The severity is a word in a badge; only HIGH is red. */
export default function RiskAlerts({ flags }: { flags: RiskFlag[] }) {
  if (!flags.length) return <p className="risk-empty">No risk patterns crossed their thresholds.</p>;
  return (
    <ul className="risk-list">
      {flags.map((f) => {
        const tone = SEVERITY[f.severity] ?? "plain";
        return (
          <li key={f.code} className="risk" data-tone={tone}>
            <div className="risk-head">
              <Tag tone={tone}>{f.severity}</Tag>
              <span className="risk-title">{TITLES[f.code] ?? f.code}</span>
              <span className="risk-value">{f.unit === "count" ? f.value : `${f.value} ${f.unit}`}</span>
            </div>
            <p>{f.message}</p>
          </li>
        );
      })}
    </ul>
  );
}
