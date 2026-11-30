import { Badge, type Tone } from "@/components/common";
import type { RiskFlag } from "@/lib/mining/api";

const SEVERITY: Record<string, { cls: string; icon: string; badge: Tone }> = {
  HIGH: { cls: "critical", icon: "▲", badge: "danger" },
  MEDIUM: { cls: "warning", icon: "!", badge: "warning" },
  LOW: { cls: "info", icon: "i", badge: "neutral" },
};

const TITLES: Record<string, string> = {
  PIT_EXPANSION: "Pit expansion",
  VEGETATION_LOSS_NEAR_WATER: "Vegetation loss near water",
  NEW_STOCKPILE_FORMATION: "New stockpile formation",
  VEGETATION_LOSS: "Vegetation loss",
};

export default function RiskAlerts({ flags }: { flags: RiskFlag[] }) {
  if (!flags.length) {
    return (
      <div className="risk-empty">
        <span className="status-icon good" aria-hidden>✓</span> No risk patterns crossed their thresholds.
      </div>
    );
  }
  return (
    <ul className="risk-list">
      {flags.map((f) => {
        const s = SEVERITY[f.severity] ?? SEVERITY.LOW;
        return (
          <li key={f.code} className={`risk ${s.cls}`}>
            <div className="risk-head">
              <Badge tone={s.badge} icon={s.icon}>{f.severity}</Badge>
              <span className="risk-title">{TITLES[f.code] ?? f.code}</span>
              <span className="risk-value mono">{f.unit === "count" ? f.value : `${f.value} ${f.unit}`}</span>
            </div>
            <p>{f.message}</p>
          </li>
        );
      })}
    </ul>
  );
}
