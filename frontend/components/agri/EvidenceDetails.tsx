"use client";

import { ArrowRight } from "@phosphor-icons/react";
import { useEffect, useId, useState, type ReactNode } from "react";

import { Rows } from "@/components/workspace/report";
import Tag from "@/components/workspace/Tag";
import { showDay } from "@/lib/dates";
import {
  isNotMeasured, type Acquisition, type Aoi, type Evidence, type NotMeasured, type PixelDamage, type WeatherDay,
} from "@/lib/agri/api";
import { agriExploreApi } from "@/lib/agri/explore";
import { DAMAGE_BINS, damageColor, fmt } from "@/lib/agri/format";
import { submittable } from "@/lib/agri/parcels";
import BasemapCrop from "./BasemapCrop";
import { NotMeasuredBadge } from "./NotMeasured";

/*
 * The parts of the evidence that the HTML dossier shows and the results sidebar used to show only through it: the
 * parcel and its land cover, the damage grid's numbers, the NOT MEASURED audit, the satellite images used, and the
 * weather and soil timeline. API text is always shown as text.
 */

const pct = (fraction: number, digits = 1) => `${fmt(fraction * 100, digits)}%`;
const words = (id: string) => id.replaceAll("_", " ");

// ---------------------------------------------------------------- parcel and land cover

export function ParcelDetails({ evidence, crop, aoi }: { evidence: Evidence; crop: string; aoi: Aoi }) {
  const centroid = evidence.request?.aoi_centroid;
  const grid = evidence.provenance?.pixel_groups;
  const landcover = evidence.landcover_check;
  const rows: [string, ReactNode][] = [];
  if (centroid) {
    const osm = `https://www.openstreetmap.org/?mlat=${centroid.lat}&mlon=${centroid.lon}#map=16/${centroid.lat}/${centroid.lon}`;
    rows.push(["Centroid", (
      <span key="c" className="grid gap-1">
        <span className="tabular-nums">{fmt(centroid.lat, 5)}° N, {fmt(centroid.lon, 5)}° E (WGS84)</span>
        <a className="link muted" href={osm} target="_blank" rel="noopener noreferrer">Open in OpenStreetMap ↗</a>
      </span>
    )]);
  }
  if (evidence.request?.aoi_area_ha != null) rows.push(["Area", `${fmt(evidence.request.aoi_area_ha, 3)} ha`]);
  if (grid?.aoi_pixels != null) {
    rows.push(["Analysis grid", <span key="g">{grid.aoi_pixels} px · {grid.pixel_size_m ?? 10} m{grid.analysis_crs && <> · <code>{grid.analysis_crs}</code></>}</span>]);
  }
  if (landcover) {
    rows.push(["Land cover", isNotMeasured(landcover) ? <NotMeasuredBadge key="lc" value={landcover} /> : (
      <span key="lc" className="grid gap-1">
        <span className="flex flex-wrap items-center gap-2">
          Cropland {pct(landcover.cropland_fraction)} (min {pct(landcover.min_cropland_fraction_required, 0)})
          <Tag tone={landcover.is_cropland_aoi ? "good" : "bad"}>{landcover.is_cropland_aoi ? "Cropland" : "Not cropland"}</Tag>
        </span>
        <span className="muted">
          {Object.entries(landcover.class_pixel_counts).map(([name, n]) => `${words(name)}: ${n} px`).join(" · ")}
        </span>
        <span className="muted">{landcover.source}</span>
      </span>
    )]);
  }
  rows.push(["Crop type", <span key="crop" className="grid gap-1">{crop}<span className="muted">Declared by the requester; land cover can&apos;t verify it.</span></span>]);
  return (
    <>
      <BasemapCrop aoi={aoi} width={308} height={190} padding={14} caption />
      <Rows rows={rows} />
    </>
  );
}

// ---------------------------------------------------------------- the damage grid's numbers

/** The dossier's damage map: one square per 10 m pixel, in the map's colours. Unmeasured pixels are hatched. */
function DamageMap({ damage }: { damage: PixelDamage }) {
  const hatch = useId().replaceAll(":", "");
  const [hover, setHover] = useState<string | null>(null);
  const rows = damage.grid.values_damage_pct;
  const height = rows.length;
  const width = Math.max(...rows.map((r) => r.length));
  if (!height || !width) return null;
  const cell = Math.max(4, Math.min(18, Math.floor(300 / Math.max(width, height))));
  const label = (value: number | string, r: number, c: number) => (typeof value === "number"
    ? `Row ${r + 1}, column ${c + 1}: ${value.toFixed(1)}% damage`
    : `Row ${r + 1}, column ${c + 1}: NOT MEASURED (${value.split(":")[1] ?? value})`);
  return (
    <figure className="damage-map">
      <figcaption className="muted" aria-live="polite">{hover ?? `${width} × ${height} pixels of ${damage.grid.pixel_size_m ?? 10} m. Point at a pixel for its value.`}</figcaption>
      <svg viewBox={`0 0 ${width * cell} ${height * cell}`} width={width * cell} role="img"
        aria-label="Per-pixel predicted damage; hatched pixels are NOT MEASURED" onPointerLeave={() => setHover(null)}>
        <defs>
          <pattern id={hatch} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="5" height="5" fill="var(--warning-soft)" />
            <line x1="0" y1="0" x2="0" y2="5" stroke="var(--warning-ink)" strokeWidth="2" />
          </pattern>
        </defs>
        {rows.flatMap((values, r) => values.map((value, c) => value !== "OUTSIDE_AOI" && (
          <rect key={`${r}-${c}`} x={c * cell + 0.5} y={r * cell + 0.5} width={cell - 1} height={cell - 1} rx={1.5}
            fill={typeof value === "number" ? damageColor(value) : `url(#${hatch})`}
            onPointerEnter={() => setHover(label(value, r, c))}>
            <title>{label(value, r, c)}</title>
          </rect>
        )))}
      </svg>
      <div className="damage-map-legend">
        {DAMAGE_BINS.map(([from, to, color]) => (
          <span key={from}><i style={{ background: color }} aria-hidden />{from}–{Math.min(to, 100)}%</span>
        ))}
        <span><i className="hatched" aria-hidden />NOT MEASURED</span>
      </div>
    </figure>
  );
}

export function DamageStats({ damage }: { damage: PixelDamage | NotMeasured }) {
  if (isNotMeasured(damage)) {
    return (
      <div className="grid gap-1">
        <NotMeasuredBadge value={damage} />
        {damage.detail && <p className="muted">{damage.detail}</p>}
      </div>
    );
  }
  const rows: [string, ReactNode][] = [];
  if (damage.pixels_predicted != null) rows.push(["Pixels predicted", `${damage.pixels_predicted} / ${damage.pixels_in_aoi ?? "—"}`]);
  if (damage.damage_pct_mean != null) rows.push(["Mean · median", `${fmt(damage.damage_pct_mean, 1)}% · ${fmt(damage.damage_pct_median ?? NaN, 1)}%`]);
  if (damage.damage_pct_p10 != null) rows.push(["p10 – p90", `${fmt(damage.damage_pct_p10, 1)} – ${fmt(damage.damage_pct_p90 ?? NaN, 1)}%`]);
  if (damage.share_pixels_ge_33pct != null) rows.push(["Pixels ≥ 33% damage", pct(damage.share_pixels_ge_33pct)]);
  for (const group of damage.not_measured_pixel_groups ?? []) {
    rows.push([`${words(group.group)[0].toUpperCase()}${words(group.group).slice(1)}`, group.status === "NOT_MEASURED"
      ? <span key={group.group} className="grid gap-1">{group.pixels} px <NotMeasuredBadge value={group} /></span>
      : `${group.pixels} px (none)`]);
  }
  return (
    <>
      <DamageMap damage={damage} />
      {rows.length ? <Rows rows={rows} /> : <p className="muted">The grid&apos;s summary isn&apos;t in this package.</p>}
    </>
  );
}

// ---------------------------------------------------------------- NOT MEASURED audit

export function Audit({ evidence }: { evidence: Evidence }) {
  const audit = evidence.not_measured_audit;
  const outside = evidence.out_of_calibration_range ?? [];
  const groups = evidence.missingness.by_group;
  return (
    <>
      {groups && (
        <p className="fineprint">
          Missing by group: {Object.entries(groups).map(([group, m]) => `${words(group)} ${m.not_measured}/${m.features}`).join(" · ")}.
        </p>
      )}
      {audit && (audit.length ? (
        <ul className="audit-list" aria-label="NOT MEASURED audit">
          {audit.map((row) => (
            <li key={row.feature}>
              <span className="flex flex-wrap items-center gap-2"><code>{row.feature}</code><Tag tone="missing">{row.reason}</Tag></span>
              <span className="muted">{words(row.group)}</span>
              {row.detail && <span className="muted">{row.detail}</span>}
            </li>
          ))}
        </ul>
      ) : <p className="muted">All 17 features were measured.</p>)}
      {outside.length > 0 && (
        <div className="report-summary" role="note">
          <p><Tag tone="warn">Extrapolation</Tag></p>
          <p>
            {outside.length} measured {outside.length === 1 ? "feature falls" : "features fall"} outside the calibration&apos;s
            1st–99th percentile: {outside.map((o) => `${o.feature} = ${fmt(o.value)} (range ${fmt(o.calibration_p01)} … ${fmt(o.calibration_p99)})`).join("; ")}.
          </p>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- satellite images

/**
 * The chosen image cropped to the parcel, as Explore stores it. Display only: the sealed package records the image's ID,
 * not this picture. It's cropped when first asked for, and reused after that.
 */
function ChosenCrop({ satellite, id, aoi }: { satellite: "sentinel-2" | "sentinel-1"; id: string; aoi: Aoi }) {
  const [state, setState] = useState<{ key: string; url: string | null } | null>(null);
  const key = `${satellite}/${id}`;
  useEffect(() => {
    const area = submittable(aoi);
    if (area.type !== "Polygon") return;
    const controller = new AbortController();
    agriExploreApi.storeCrop({ satellite, id }, area, controller.signal).then(
      ({ crop }) => setState({ key, url: agriExploreApi.cropUrl(crop) }),
      () => { if (!controller.signal.aborted) setState({ key, url: null }); },
    );
    return () => controller.abort();
  }, [satellite, id, aoi, key]);
  const shown = state?.key === key ? state : null;
  if (shown && !shown.url) return <span className="muted">Its crop couldn&apos;t be shown.</span>;
  return shown
    // eslint-disable-next-line @next/next/no-img-element -- a PNG from our own API, transparent outside the parcel
    ? <img className="chosen-crop" src={shown.url!} alt={`The chosen image, cropped to the parcel`} />
    : <span className="chosen-crop" aria-hidden />;
}

function Image({ role, image, satellite, aoi }: {
  role: string; image: Acquisition | undefined; satellite: "sentinel-2" | "sentinel-1"; aoi: Aoi | null;
}) {
  if (!image) return <div className="report-image"><span className="report-role">{role}</span><span>—</span></div>;
  const chosen = image.selection === "chosen";
  const chosenId = chosen ? (isNotMeasured(image) ? image.chosen_scene_id : image.scene_id) : null;
  return (
    <div className="report-image">
      <span className="report-role">{role}{image.requested_date && ` · ${chosen ? "date" : "asked"} ${showDay(image.requested_date)}`}</span>
      {image.selection && (
        <span className="pt-1">
          <Tag>{chosen ? "Chosen in Explore" : "Picked by the assessment"}</Tag>
        </span>
      )}
      {chosenId && aoi && <ChosenCrop satellite={satellite} id={chosenId} aoi={aoi} />}
      {isNotMeasured(image) ? (
        <>
          <span className="pt-1"><Tag tone="missing">NOT MEASURED</Tag></span>
          <code>{image.reason}</code>
          {chosenId && <code>{chosenId}</code>}
          {image.best_clear_fraction != null && <span>Best {pct(image.best_clear_fraction)} clear</span>}
          {image.detail && <span>{image.detail}</span>}
        </>
      ) : (
        <>
          <strong>{showDay(image.acquired)}</strong>
          <span>{image.offset_days > 0 ? "+" : ""}{image.offset_days} d · {pct(image.clear_fraction)} clear</span>
          {image.relative_orbit != null && <span>Orbit {image.relative_orbit} {image.orbit_state}</span>}
          {image.processing_baseline && <span>Processing {image.processing_baseline}</span>}
          {image.radiometry && (
            <span title={`Label: ${image.radiometry.catalogue_label}${image.radiometry.darkest_blue_p1 != null ? `; darkest blue ${image.radiometry.darkest_blue_p1}` : ""}`}>
              Offset {image.radiometry.offset} ({image.radiometry.decided_by}) · impossible {typeof image.radiometry.impossible_reflectance_pct === "number"
                ? `${image.radiometry.impossible_reflectance_pct}%` : "unchecked"} (limit {image.radiometry.impossible_reflectance_limit_pct}%)
            </span>
          )}
          <span>{image.source_api}</span>
          <code>{image.scene_id}</code>
        </>
      )}
    </div>
  );
}

/** `aoi` is the assessed outline, for crops of images chosen in Explore. */
export function Acquisitions({ evidence, aoi = null }: { evidence: Evidence; aoi?: Aoi | null }) {
  const sensors = [
    ["Sentinel-2 L2A (optical)", "sentinel-2", evidence.provenance?.sentinel2],
    ["Sentinel-1 RTC (radar)", "sentinel-1", evidence.provenance?.sentinel1],
  ] as const;
  const anyChosen = sensors.some(([, , epochs]) => epochs?.baseline?.selection === "chosen" || epochs?.target?.selection === "chosen");
  return (
    <>
      {sensors.map(([name, satellite, epochs]) => epochs && (
        <div key={name} className="report-summary" role="group" aria-label={name}>
          <p className="feature-group-head">{name}</p>
          <div className="report-images">
            <Image role="Baseline" image={epochs.baseline} satellite={satellite} aoi={aoi} />
            <ArrowRight className="report-arrow" aria-hidden />
            <Image role="Target" image={epochs.target} satellite={satellite} aoi={aoi} />
          </div>
        </div>
      ))}
      <p className="fineprint">
        Optical images need at least 60% of the parcel&apos;s pixels clear (Sentinel-2 SCL classes 4, 5 and 6). Radar
        isn&apos;t affected by cloud. From processing version 04.00, ESA adds 1000 to every Sentinel-2 value, which must
        be removed exactly once: an image is skipped if that can&apos;t be decided, or if over 20% of its clear land is
        impossibly at or below zero. Assessments from before 3 Dec 2026 don&apos;t record how it was decided.
      </p>
      {anyChosen && (
        <p className="fineprint">
          An image chosen in Explore is the only one read for its date. If it can&apos;t be used, such as when the parcel
          is cloudy in it, its features are NOT MEASURED and no other image is used instead. Its crop is shown from
          Explore&apos;s copy; the sealed package records the image&apos;s ID, not the picture.
        </p>
      )}
    </>
  );
}

// ---------------------------------------------------------------- weather and soil

type Measure = "precip_mm" | "tmax_c" | "sm_7_28_m3" | "vpd_kpa";
const CHARTS: { key: Measure; title: string; unit: string; kind: "bar" | "line"; digits: number; ref?: { value: number; label: string } }[] = [
  { key: "precip_mm", title: "Daily precipitation", unit: "mm", kind: "bar", digits: 1 },
  { key: "tmax_c", title: "Maximum temperature", unit: "°C", kind: "line", digits: 1, ref: { value: 35, label: "35 °C heat-stress threshold" } },
  { key: "sm_7_28_m3", title: "Root-zone soil moisture (7–28 cm)", unit: "m³/m³", kind: "line", digits: 3 },
  { key: "vpd_kpa", title: "Vapour pressure deficit", unit: "kPa", kind: "line", digits: 2 },
];
const W = 300;
const H = 92;
const PAD = { left: 30, right: 6, top: 8, bottom: 16 };

const valueOf = (day: WeatherDay, key: Measure) => (typeof day[key] === "number" ? day[key] as number : null);

/** The smallest of 1, 2 or 5 times a power of ten that is at least `value`. */
function niceStep(value: number) {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 5, 10].map((m) => m * power).find((v) => v >= value - 1e-12)!;
}

/**
 * The axis: bars start at zero, because their length is the value. Lines fit their own range in two tidy steps, so a
 * temperature between 22 and 33 °C isn't flattened against zero.
 */
function axisFor(values: number[], bars: boolean): [bottom: number, top: number] {
  const [min, max] = [Math.min(...values), Math.max(...values)];
  if (bars) return [0, niceStep(max)];
  const step = niceStep((max - min || Math.abs(max) || 1) / 2);
  const bottom = Math.floor(min / step) * step;
  let top = Math.ceil(max / step) * step;
  if (top === bottom) top = bottom + step;
  return [bottom, top];
}

const tickLabel = (v: number, span: number) => fmt(v, span < 0.1 ? 3 : span < 1 ? 2 : span < 10 ? 1 : 0);

/** One measure over the window: bars for rain, a line for the rest, one axis each. Hovering shows a day's value. */
function WeatherChart({ days, chart }: { days: WeatherDay[]; chart: (typeof CHARTS)[number] }) {
  const [hover, setHover] = useState<number | null>(null);
  const values = days.map((day) => valueOf(day, chart.key));
  const measured = values.filter((v): v is number => v !== null);
  if (!measured.length) {
    return (
      <figure className="weather-chart">
        <figcaption><strong>{chart.title}</strong></figcaption>
        <Tag tone="missing">NOT MEASURED</Tag>
      </figure>
    );
  }
  const [bottom, top] = axisFor([...measured, ...(chart.ref ? [chart.ref.value] : [])], chart.kind === "bar");
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const step = plotW / days.length;
  const x = (i: number) => PAD.left + step * (i + 0.5);
  const y = (v: number) => PAD.top + plotH * (1 - (v - bottom) / (top - bottom));
  const total = chart.kind === "bar" ? measured.reduce((a, b) => a + b, 0) : null;
  // Lines break where a day is missing, so a gap is never drawn as a guess.
  const segments: string[] = [];
  let current = "";
  values.forEach((v, i) => {
    if (v === null) {
      if (current) segments.push(current);
      current = "";
    } else current += `${current ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
  });
  if (current) segments.push(current);
  const barW = Math.max(1, step - 2);
  const shown = hover !== null ? days[hover] : null;
  const shownValue = hover !== null ? values[hover] : null;
  const ticks = [0, Math.floor(days.length / 2), days.length - 1];

  return (
    <figure className="weather-chart">
      <figcaption>
        <strong>{chart.title}</strong>
        <span className="muted" aria-live="polite">
          {shown ? `${showDay(shown.date)}: ${shownValue === null ? "NOT MEASURED" : `${fmt(shownValue, chart.digits)} ${chart.unit}`}`
            : total !== null ? `${fmt(total, 0)} ${chart.unit} in the window` : `${chart.unit} · max ${fmt(Math.max(...measured), chart.digits)}`}
        </span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${chart.title}, ${chart.unit}, ${showDay(days[0].date)} to ${showDay(days.at(-1)!.date)}`}
        onPointerLeave={() => setHover(null)}>
        <g className="weather-axis">
          {[bottom, (bottom + top) / 2, top].map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} strokeDasharray={t !== bottom ? "2 3" : undefined} />
              <text x={PAD.left - 4} y={y(t) + 3} textAnchor="end">{tickLabel(t, top - bottom)}</text>
            </g>
          ))}
          {ticks.map((i) => (
            <text key={i} x={x(i)} y={H - 3} textAnchor={i === 0 ? "start" : i === days.length - 1 ? "end" : "middle"}>
              {showDay(days[i].date).replace(/ \d{4}$/, "")}
            </text>
          ))}
        </g>
        {chart.ref && (
          <g className="weather-ref">
            <line x1={PAD.left} x2={W - PAD.right} y1={y(chart.ref.value)} y2={y(chart.ref.value)} strokeDasharray="5 4" />
            <text x={W - PAD.right - 2} y={y(chart.ref.value) - 3} textAnchor="end">{chart.ref.label}</text>
          </g>
        )}
        {chart.kind === "bar" ? values.map((v, i) => v !== null && v > 0 && (
          <rect key={i} className="weather-mark" x={x(i) - barW / 2} y={y(v)} width={barW} height={y(0) - y(v)} rx={Math.min(barW / 2, 2)} />
        )) : segments.map((d) => <path key={d} className="weather-line" d={d} />)}
        {values.map((v, i) => v === null && (
          <line key={`gap-${i}`} className="weather-gap" x1={x(i)} x2={x(i)} y1={PAD.top} y2={y(bottom)} />
        ))}
        {hover !== null && (
          <g className="weather-hover">
            <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={y(bottom)} />
            {shownValue !== null && chart.kind === "line" && <circle cx={x(hover)} cy={y(shownValue)} r={4} />}
          </g>
        )}
        {days.map((day, i) => (
          <rect key={day.date} className="weather-hit" x={PAD.left + step * i} y={0} width={step} height={H - PAD.bottom}
            onPointerEnter={() => setHover(i)} />
        ))}
      </svg>
    </figure>
  );
}

const cell = (v: number | NotMeasured, digits: number) => (typeof v === "number" ? fmt(v, digits) : <Tag tone="missing">NOT MEASURED</Tag>);

export function Weather({ evidence }: { evidence: Evidence }) {
  const weather = evidence.provenance?.weather;
  if (!weather) return <p className="muted">This package has no weather timeline.</p>;
  if (isNotMeasured(weather)) {
    return (
      <div className="grid gap-1">
        <NotMeasuredBadge value={weather} />
        {weather.detail && <p className="muted">{weather.detail}</p>}
      </div>
    );
  }
  const days = weather.daily_timeline;
  return (
    <>
      <p className="fineprint">
        {weather.source_api}, grid cell {fmt(weather.grid_lat, 4)}° N, {fmt(weather.grid_lon, 4)}° E
        {weather.elevation_m != null && `, ${fmt(weather.elevation_m, 0)} m`}. {days.length} days. Point at a chart for a day&apos;s value.
      </p>
      {days.length > 0 && CHARTS.map((chart) => <WeatherChart key={chart.key} days={days} chart={chart} />)}
      <details className="weather-table">
        <summary>Daily values ({days.length} days)</summary>
        <table className="metric-table" aria-label="Daily weather and soil values">
          <thead>
            <tr><th scope="col">Date</th><th scope="col">Rain mm</th><th scope="col">Tmax °C</th><th scope="col">Tmin °C</th><th scope="col">VPD kPa</th><th scope="col">Soil m³/m³</th></tr>
          </thead>
          <tbody>
            {days.map((day) => (
              <tr key={day.date}>
                <th scope="row">{day.date}</th>
                <td>{cell(day.precip_mm, 1)}</td><td>{cell(day.tmax_c, 1)}</td><td>{cell(day.tmin_c, 1)}</td>
                <td>{cell(day.vpd_kpa, 2)}</td><td>{cell(day.sm_7_28_m3, 3)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  );
}

// ---------------------------------------------------------------- how the estimate was made

export function PredictionNotes({ evidence }: { evidence: Evidence }) {
  const p = evidence.parcel_prediction;
  const notes = [
    p.imputation_method && `Missing features: ${p.imputation_method}${p.imputed_features?.length ? ` (${p.imputed_features.join(", ")})` : ""}.`,
    p.reference_yield_source && `Reference yield ${fmt(p.reference_yield_t_ha)} t/ha: ${p.reference_yield_source}.`,
    p.tree_ensemble_spread_pct?.note && `Tree spread: ${p.tree_ensemble_spread_pct.note}.`,
  ].filter(Boolean);
  return notes.length ? <p className="fineprint">{notes.join(" ")}</p> : null;
}
