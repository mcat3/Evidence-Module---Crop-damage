import type { Icon } from "@phosphor-icons/react";
import { ArrowRight, ChartBar, ClipboardText, Diamond, Fingerprint, ImagesSquare, MapTrifold, Swap, WarningDiamond } from "@phosphor-icons/react";
import type { ReactNode } from "react";

import { satelliteName, showDay } from "@/lib/mining/aois";
import type { Job, JobResult, Scene } from "@/lib/mining/api";
import { fixed } from "@/lib/mining/format";
import { mineralColor } from "@/lib/mining/layers";
import IntegrityPanel from "./IntegrityPanel";
import KpiGrid from "./KpiGrid";
import LandCoverChange from "./LandCoverChange";
import RiskAlerts from "./RiskAlerts";
import ShareBars from "./ShareBars";
import Tag, { GRADE_TONE, type TagTone } from "./Tag";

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

type Check = "pass" | "fail" | null;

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

function Image({ role, scene }: { role: string; scene: Scene }) {
  return (
    <div className="report-image">
      <span className="report-role">{role}</span>
      <strong>{showDay(scene.acquired)}</strong>
      <span>{satelliteName(scene.scene_id) ?? scene.platform}</span>
      <span>{fixed(scene.aoi_cloud_pct)}% cloud</span>
      <code>{scene.scene_id}</code>
    </div>
  );
}

/** A line for each date, so a date is never split from its number. Dates with no value are left out. */
function Dates({ baseline, target }: { baseline?: string; target?: string }) {
  return (
    <>
      {baseline !== undefined && <span className="block">Baseline {baseline}</span>}
      {target !== undefined && <span className="block">Target {target}</span>}
    </>
  );
}

function perDate(result: JobResult, value: (date: JobResult["validation"]["per_date"][string]) => string) {
  const { baseline, target } = result.validation.per_date;
  return <Dates baseline={baseline && value(baseline)} target={target && value(target)} />;
}

function reflectanceRow({ reflectance }: JobResult["validation"]["qa_checks"]): [string, ReactNode, Check] {
  const name = reflectance ? `Impossible values on clear land (limit ${fixed(reflectance.limit_pct, 0)}%)` : "Impossible values on clear land";
  if (!reflectance) return [name, "Not checked by this older analysis", null];
  const value = (found: number | null | undefined) => (
    found === undefined ? undefined : found === null ? "not measured" : `${fixed(found, 2)}%`);
  const { baseline, target } = reflectance.impossible_land_pct;
  return [name, <Dates key="dates" baseline={value(baseline)} target={value(target)} />, reflectance.pass === null ? null : reflectance.pass ? "pass" : "fail"];
}

/** The worst severity decides the colour of the count. */
function flagTone(flags: JobResult["risk_flags"]): TagTone {
  if (flags.some(({ severity }) => severity === "HIGH")) return "bad";
  return flags.length ? "warn" : "good";
}

/** Everything about a finished analysis. Anything that wasn't checked or measured says so, and is never shown as 0 or safe. */
export default function JobReport({ job, result }: { job: Job; result: JobResult }) {
  const { baseline, target } = result.scenes;
  const { change_detection: change, hyperspectral: minerals, validation, model, kpis } = result;
  const { coregistration, comparable_area_pct: comparable } = validation.qa_checks;
  const cover = result.land_cover_area_ha.target;
  const total = Object.values(cover).reduce((sum, area) => sum + area, 0);
  return (
    <div className="report">
      <div className="report-tags">
        <Tag tone={job.is_demo ? "info" : "good"}>{job.is_demo ? "Pre-computed demo" : "Live analysis"}</Tag>
        <Tag>Sentinel-2 L2A · 10 m</Tag>
      </div>

      <Section title="Images" icon={ImagesSquare}>
        <div className="report-summary">
          <div className="report-images">
            {baseline ? <Image role="Baseline" scene={baseline} /> : <p className="muted report-no-image">No baseline</p>}
            <ArrowRight className="report-arrow" aria-hidden />
            <Image role="Target" scene={target} />
          </div>
          <dl className="report-facts">
            <div><dt>Area</dt><dd>{job.aoi_area_ha === null ? "—" : `${fixed(job.aoi_area_ha / 100, 2)} km²`}</dd></div>
            <div><dt>Run time</dt><dd>{`${fixed(result.pipeline_runtime_s, 0)} s`}</dd></div>
          </dl>
        </div>
      </Section>

      <Section title="Key metrics" icon={ChartBar}
        aside={<Tag tone={GRADE_TONE[kpis.evidence_reliability_grade] ?? "bad"}>{kpis.evidence_reliability_grade} reliability</Tag>}>
        <KpiGrid result={result} />
      </Section>

      <Section title="Risk alerts" icon={WarningDiamond}
        aside={change ? <Tag tone={flagTone(result.risk_flags)}>{result.risk_flags.length} flagged</Tag> : "Not checked"}>
        {change ? <RiskAlerts flags={result.risk_flags} />
          : <p className="muted">Risks weren&apos;t checked, because this analysis has no baseline date.</p>}
      </Section>

      <Section title="Evidence & integrity" icon={Fingerprint} aside="SHA-256">
        <IntegrityPanel key={job.id} job={job} />
      </Section>

      <Section title="Land cover" icon={MapTrifold} aside={showDay(target.acquired)}>
        <ShareBars rows={Object.values(result.class_legend).map(({ name, rgb }) => ({
          name, area: cover[name] ?? 0, share: total ? ((cover[name] ?? 0) / total) * 100 : 0, color: `rgb(${rgb.join(",")})`,
        }))} />
      </Section>

      <Section title="Land-cover change" icon={Swap} aside={change ? `${fixed(change.comparable_area_ha, 0)} ha compared` : "Not measured"}>
        {change ? <LandCoverChange change={change} legend={result.class_legend} />
          : <p className="muted">Change wasn&apos;t measured, because this analysis has no baseline date.</p>}
      </Section>

      <Section title="Mineral breakdown" icon={Diamond} aside="SAM · 4 references">
        <ShareBars rows={Object.entries(minerals.composition).sort((a, b) => b[1].pct_of_tagged - a[1].pct_of_tagged)
          .map(([name, { area_ha, pct_of_tagged }]) => ({ name, area: area_ha, share: pct_of_tagged, color: mineralColor(name) }))} />
        <p className="fineprint">
          {minerals.pixels_analysed.toLocaleString()} mining-class pixels analysed. {fixed(minerals.tagged_pct)}% matched a
          reference spectrum, and the shares above are of those. <strong>The hyperspectral data is simulated</strong> (EnMAP-like,
          211 bands) from real Sentinel-2 pixels, so this isn&apos;t a measurement.
        </p>
      </Section>

      <Section title="Validation audit" icon={ClipboardText}
        aside={<Tag tone={GRADE_TONE[validation.grade] ?? "bad"}>{validation.grade} reliability</Tag>}>
        <Rows rows={[
          ["Grade reasons", validation.reasons.join("; ")],
          ["Co-registration (FFT phase correlation)", ...(coregistration
            ? [`${fixed(coregistration.shift_px, 3)} px (${fixed(coregistration.shift_m, 2)} m)`, coregistration.pass ? "pass" : "fail"] as const
            : ["Not checked: no baseline"] as const)],
          reflectanceRow(validation.qa_checks),
          ["Area compared", comparable === undefined ? "Not measured: no baseline" : `${fixed(comparable)}%`],
          ["Cloud-free AOI", perDate(result, (date) => `${fixed(date.cloud_free_aoi_pct)}%`)],
          ["Mean confidence", perDate(result, (date) => `${fixed(date.mean_confidence * 100)}%`)],
          ["Median confidence", perDate(result, (date) => `${fixed(date.median_confidence * 100)}%`)],
          ["Low-confidence pixels (< 70%)", perDate(result, (date) => `${fixed(date.low_confidence_pct)}%`)],
          ["Classifier", model.model],
          ["Training", model.training_strategy],
          ["Agreement with held-out pseudo-labels", `${fixed(model.pseudo_label_holdout_agreement * 100)}%`],
        ]} />
        <p className="fineprint">
          Hold-out agreement measures consistency with the rule-based training labels, not accuracy against ground truth.
          Score against surveyed polygons with <code>scripts/mining/score_ground_truth.py</code>.
        </p>
      </Section>
    </div>
  );
}
