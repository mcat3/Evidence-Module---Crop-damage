import { fixed } from "@/lib/mining/format";

/** How much of something each type covers. Every bar has its name and numbers, so colour is never the only signal. */
export default function ShareBars({ rows }: { rows: { name: string; area: number; share: number; color: string }[] }) {
  return (
    <ul className="cover-list">
      {rows.map(({ name, area, share, color }) => (
        <li key={name}>
          <span>{name}</span>
          <span className="cover-value">{fixed(area)} ha · {fixed(share)}%</span>
          <span className="cover-bar"><span style={{ width: `${share}%`, background: color }} /></span>
        </li>
      ))}
    </ul>
  );
}
