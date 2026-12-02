import Tag from "@/components/workspace/Tag";
import { isNotMeasured, type NotMeasured, type Value } from "@/lib/agri/api";
import { fmt } from "@/lib/agri/format";

/** A missing value: always the amber NOT MEASURED badge and its reason code, never a blank or a zero. */
export function NotMeasuredBadge({ value }: { value: NotMeasured }) {
  return (
    <span className="not-measured-value" title={value.detail || value.reason}>
      <Tag tone="missing">NOT MEASURED</Tag>
      <code>{value.reason}</code>
    </span>
  );
}

export function Unit({ children }: { children: React.ReactNode }) {
  return <span className="unit"> {children}</span>;
}

/** A number with its unit, or the NOT MEASURED badge with its reason. */
export function MeasuredValue({ value, unit, digits }: { value: Value; unit: string; digits: number }) {
  return isNotMeasured(value) ? <NotMeasuredBadge value={value} /> : <>{fmt(value.value, digits)}<Unit>{unit}</Unit></>;
}
