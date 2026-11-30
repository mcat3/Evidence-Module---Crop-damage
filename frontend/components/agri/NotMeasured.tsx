import { Badge } from "@/components/common";
import { isNotMeasured, type NotMeasured, type Value } from "@/lib/agri/api";
import { fmt } from "@/lib/agri/format";

export function NotMeasuredBadge({ value }: { value: NotMeasured }) {
  return (
    <span className="not-measured-value" title={value.detail || value.reason}>
      <Badge strong tone="warning" icon="⚠">NOT MEASURED</Badge>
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
