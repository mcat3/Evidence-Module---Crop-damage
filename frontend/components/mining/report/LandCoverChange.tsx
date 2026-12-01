import type { JobResult } from "@/lib/mining/api";
import { fixed, signed } from "@/lib/mining/format";

/** Each type's area on both dates. Bars go right for a gain and left for a loss, and every one has its number. */
export default function LandCoverChange({ change, legend }: {
  change: NonNullable<JobResult["change_detection"]>; legend: JobResult["class_legend"];
}) {
  const rows = Object.entries(change.per_class).sort((a, b) => a[1].class_id - b[1].class_id);
  const max = Math.max(...rows.map(([, c]) => Math.abs(c.change_ha)), 1);
  return (
    <ul className="cover-list change-list">
      {rows.map(([name, c]) => {
        const rgb = legend[String(c.class_id)]?.rgb ?? [128, 128, 128];
        const width = `${(Math.abs(c.change_ha) / max) * 50}%`;
        return (
          <li key={name}>
            <span><span className="swatch" style={{ background: `rgb(${rgb.join(",")})` }} aria-hidden />{name}</span>
            <span className="change-value">{signed(c.change_ha)} ha</span>
            <span className="cover-value">{fixed(c.baseline_ha)} → {fixed(c.target_ha)} ha</span>
            <span className="div-bar">
              <span className={`div-fill ${c.change_ha < 0 ? "neg" : "pos"}`} style={c.change_ha < 0 ? { right: "50%", width } : { left: "50%", width }} />
              <span className="div-zero" />
            </span>
          </li>
        );
      })}
    </ul>
  );
}
