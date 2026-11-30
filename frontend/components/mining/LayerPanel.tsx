import { Slider } from "@/components/common";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { CompareMode } from "@/lib/mining/aois";
import type { JobResult } from "@/lib/mining/api";
import type { Basemap } from "@/lib/map/basemaps";
import { MINERAL_COLORS, RASTER_LAYERS, VECTOR_LAYERS, type RasterLayer, type Role, type VectorLayer } from "@/lib/mining/layers";

interface Props {
  result: JobResult | null;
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
}

function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; label: string;
}) {
  return (
    <ToggleGroup type="single" variant="outline" size="sm" aria-label={label} value={value} className="w-full shadow-none"
      onValueChange={(next) => { if (next) onChange(next as T); }}>
      {options.map((o) => (
        <ToggleGroupItem key={o.id} value={o.id}
          className="flex-1 text-xs shadow-none data-[state=on]:bg-primary-soft data-[state=on]:text-primary-ink">
          {o.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function Legend({ result, raster, vectors }: { result: JobResult; raster: RasterLayer; vectors: Set<VectorLayer> }) {
  const showClasses = raster === "landcover" || vectors.has("landcover_polygons");
  const showMinerals = vectors.has("mineral_tags");
  return (
    <>
      {raster === "ndvi" && (
        <div className="legend">
          <div className="group-title">NDVI</div>
          <div className="ndvi-ramp" />
          <div className="ramp-labels"><span>−0.2 bare / water</span><span>0.8 dense veg.</span></div>
        </div>
      )}
      {showClasses && (
        <div className="legend">
          <div className="group-title">Land classification</div>
          {Object.entries(result.class_legend).map(([id, c]) => (
            <div key={id} className="legend-row">
              <span className="swatch" style={{ background: `rgb(${c.rgb.join(",")})` }} />
              {c.name}
            </div>
          ))}
        </div>
      )}
      {showMinerals && (
        <div className="legend">
          <div className="group-title">Dominant mineral (SAM)</div>
          {Object.entries(MINERAL_COLORS).map(([name, color]) => (
            <div key={name} className="legend-row">
              <span className="swatch" style={{ background: color }} />
              {name}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export default function LayerPanel(p: Props) {
  const has = (r: RasterLayer) => r === "none" || !!p.result?.layers[r as Exclude<RasterLayer, "none">];

  return (
    <div className="layers">
      <div className="lp-section">
        <div className="group-title">Basemap</div>
        <Segmented label="Basemap" value={p.basemap} onChange={p.onBasemap}
          options={[{ id: "satellite", label: "Satellite (Esri)" }, { id: "streets", label: "Streets (OpenFreeMap)" }]} />
      </div>

      {p.canCompare && <div className="lp-section">
        <div className="group-title">Comparison</div>
        <Segmented label="Comparison mode" value={p.mode} onChange={p.onMode}
          options={[{ id: "swipe", label: "Split-screen swipe" }, { id: "single", label: "Single date" }, { id: "timeline", label: "Timeline" }]} />
        {p.mode === "single" && (
          <Segmented label="Date shown" value={p.singleRole} onChange={p.onSingleRole}
            options={[{ id: "baseline", label: "Baseline" }, { id: "target", label: "Target" }]} />
        )}
      </div>}

      <div className="lp-section">
        <div className="group-title">Imagery <span className="lp-note">{p.index ? `showing ${p.index} instead` : "one at a time"}</span></div>
        {RASTER_LAYERS.map((l) => (
          <label key={l.id} className={`toggle-row ${has(l.id) ? "" : "disabled"}`}>
            <Switch checked={!p.index && p.raster === l.id} disabled={!has(l.id)}
              onCheckedChange={(on) => p.onRaster(on ? l.id : "none")} />
            <span className="toggle-text">
              <span>{l.label}</span>
              <small>{l.hint}</small>
            </span>
          </label>
        ))}
        <div className="opacity-row">
          <span>Opacity</span>
          <Slider aria-label="Opacity" min={0} max={1} step={0.05} value={[p.opacity]}
            onValueChange={([next]) => p.onOpacity(next)} disabled={p.raster === "none" && !p.index} />
          <span className="mono">{Math.round(p.opacity * 100)}%</span>
        </div>
      </div>

      <div className="lp-section">
        <div className="group-title">Vector overlays</div>
        {VECTOR_LAYERS.map((l) => (
          <label key={l.id} className="toggle-row">
            <Switch checked={p.vectors.has(l.id)} onCheckedChange={() => p.onToggleVector(l.id)} />
            <span className="toggle-text">
              <span>{l.label}</span>
              {l.hint && <small>{l.hint}</small>}
            </span>
          </label>
        ))}
      </div>

      {p.result && <Legend result={p.result} raster={p.index ? "none" : p.raster} vectors={p.vectors} />}
    </div>
  );
}
