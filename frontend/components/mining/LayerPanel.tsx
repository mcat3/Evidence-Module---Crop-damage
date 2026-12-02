
import { X } from "@phosphor-icons/react";
import type { CSSProperties } from "react";

import { Button, Checkbox, Select, Slider } from "@/components/common";
import type { CompareMode } from "@/lib/mining/aois";
import type { JobResult } from "@/lib/mining/api";
import type { Basemap } from "@/lib/map/basemaps";
import { AREA_COLOR, MINERAL_COLORS, RASTER_LAYERS, VECTOR_LAYERS, type RasterLayer, type Role, type VectorLayer } from "@/lib/mining/layers";
import IconButton from "@/components/workspace/IconButton";

export const DEFAULT_VECTORS: VectorLayer[] = ["aoi", "new_stockpiles"];

interface Props {
  result: JobResult;
  basemap: Basemap;
  onBasemap: (b: Basemap) => void;
  raster: RasterLayer;
  onRaster: (r: RasterLayer) => void;
  /** The spectral index shown instead of `raster`, if any. Choosing imagery here removes it. */
  index: string | null;
  vectors: Set<VectorLayer>;
  onToggleVector: (v: VectorLayer) => void;
  opacity: number;
  onOpacity: (o: number) => void;
  /** False when there's only one date. */
  canCompare: boolean;
  mode: CompareMode;
  onMode: (mode: CompareMode) => void;
  singleRole: Role;
  onSingleRole: (r: Role) => void;
  onReset: () => void;
  onClose: () => void;
  /** Keeps it clear of the timeline. */
  style?: CSSProperties;
}

const MODES: [CompareMode, string][] = [["single", "Single date"], ["swipe", "Split-screen swipe"], ["timeline", "Timeline"]];

function Legends({ result, raster, vectors }: { result: JobResult; raster: RasterLayer; vectors: Set<VectorLayer> }) {
  const groups = [
    raster === "ndvi" && (
      <div key="ndvi" className="layer-legend">
        <span className="text-xs font-medium">NDVI</span>
        <div className="ndvi-ramp" />
        <div className="ramp-labels"><span>−0.2 bare / water</span><span>0.8 dense veg.</span></div>
      </div>
    ),
    (raster === "landcover" || vectors.has("landcover_polygons")) && (
      <div key="classes" className="layer-legend">
        <span className="text-xs font-medium">Land classification</span>
        {Object.entries(result.class_legend).map(([id, c]) => (
          <span key={id} className="legend-row"><span className="swatch" style={{ background: `rgb(${c.rgb.join(",")})` }} />{c.name}</span>
        ))}
      </div>
    ),
    vectors.has("mineral_tags") && (
      <div key="minerals" className="layer-legend">
        <span className="text-xs font-medium">Dominant mineral (SAM)</span>
        {Object.entries(MINERAL_COLORS).map(([name, color]) => (
          <span key={name} className="legend-row"><span className="swatch" style={{ background: color }} />{name}</span>
        ))}
      </div>
    ),
    (vectors.has("new_stockpiles") || vectors.has("low_confidence") || vectors.has("aoi")) && (
      <div key="lines" className="layer-legend">
        <span className="text-xs font-medium">Outlines</span>
        {/* Drawn as they are on the map, on a dark chip, because two of them are white. */}
        {vectors.has("new_stockpiles") && <span className="legend-row"><span className="line-key" data-line="stockpiles" />New stockpiles</span>}
        {vectors.has("low_confidence") && <span className="legend-row"><span className="line-key" data-line="low-confidence" />Low-confidence zones</span>}
        {vectors.has("aoi") && <span className="legend-row"><span className="line-key" data-line="aoi" style={{ "--line-color": AREA_COLOR } as CSSProperties} />AOI boundary</span>}
      </div>
    ),
  ].filter(Boolean);
  return groups.length ? <div className="grid gap-4">{groups}</div> : null;
}

/** Floating box beside the results, like Explore's filters. Everything about how the open analysis is drawn on the map. */
export default function LayerPanel(p: Props) {
  const has = (r: RasterLayer) => r === "none" || !!p.result.layers[r as Exclude<RasterLayer, "none">];
  const raster = p.index ? "index" : p.raster;
  const hint = p.index ? `${p.index} from Visualization. Choosing imagery here replaces it.`
    : RASTER_LAYERS.find(({ id }) => id === p.raster)?.hint ?? "Only the background map is shown.";
  return (
    <section id="layer-settings" className="filters" aria-label="Layers" style={p.style}>
      <header>
        <h2>Layers</h2>
        <IconButton label="Close layers" onClick={p.onClose}><X className="size-(--icon-lg)" aria-hidden /></IconButton>
      </header>
      <div className="filters-body">
        <Select<Basemap> label="Basemap" className="font-medium" value={p.basemap} onChange={p.onBasemap}
          options={[["streets", "Streets (OpenFreeMap)"], ["satellite", "Satellite (Esri)"]]} />

        {p.canCompare && (
          <div className="grid gap-3">
            <Select<CompareMode> label="Comparison" className="font-medium" value={p.mode} onChange={p.onMode} options={MODES} />
            {p.mode === "single" && (
              <Select<Role> label="Date shown" value={p.singleRole} onChange={p.onSingleRole}
                options={[["target", "Target"], ["baseline", "Baseline"]]} />
            )}
          </div>
        )}

        <div className="grid gap-2">
          <Select<string> label="Imagery" className="font-medium" value={raster} aria-describedby="imagery-about"
            onChange={(next) => { if (next !== "index") p.onRaster(next as RasterLayer); }}
            options={[
              ...(p.index ? [["index", `${p.index} (Visualization)`] as const] : []),
              ...RASTER_LAYERS.filter(({ id }) => has(id)).map(({ id, label }) => [id, label] as const),
              ["none", "None (basemap only)"],
            ]} />
          <p id="imagery-about" className="text-[11px] text-muted-foreground" aria-live="polite">{hint}</p>
        </div>

        <div className="grid gap-3">
          <div className="flex justify-between text-xs font-medium">
            <span>Opacity</span>
            <span className="text-[10px]/[12px] tabular-nums">{Math.round(p.opacity * 100)}%</span>
          </div>
          <Slider aria-label="Opacity" min={0} max={1} step={0.05} value={[p.opacity]}
            onValueChange={([next]) => p.onOpacity(next)} disabled={p.raster === "none" && !p.index} />
        </div>

        <fieldset className="grid gap-3">
          <legend className="mb-3 text-xs font-medium">Overlays</legend>
          {VECTOR_LAYERS.map((l) => (
            <div key={l.id} className="grid gap-1">
              <Checkbox checked={p.vectors.has(l.id)} onChange={() => p.onToggleVector(l.id)}>{l.label}</Checkbox>
              {l.hint && <p className="pl-6 text-[11px] text-muted-foreground">{l.hint}</p>}
            </div>
          ))}
        </fieldset>

        <Legends result={p.result} raster={p.index ? "none" : p.raster} vectors={p.vectors} />

        <Button variant="outline" size="sm" onClick={p.onReset}>Reset layers</Button>
      </div>
    </section>
  );
}
