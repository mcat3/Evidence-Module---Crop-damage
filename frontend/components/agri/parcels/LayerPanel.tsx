import { X } from "@phosphor-icons/react";

import { Button, Checkbox, Select } from "@/components/common";
import IconButton from "@/components/workspace/IconButton";
import type { Basemap } from "@/lib/map/basemaps";
import { OVERLAYS, type Overlay } from "../AgriMap";

/** A floating card like Mining's Layers, with every map setting for an open parcel. */
export default function LayerPanel({ basemap, onBasemap, hidden, onToggle, onReset, onClose }: {
  basemap: Basemap; onBasemap: (basemap: Basemap) => void;
  hidden: Set<Overlay>; onToggle: (overlay: Overlay) => void;
  onReset: () => void; onClose: () => void;
}) {
  return (
    <section id="layer-settings" className="filters" aria-label="Layers">
      <header>
        <h2>Layers</h2>
        <IconButton label="Close layers" onClick={onClose}><X className="size-(--icon-lg)" aria-hidden /></IconButton>
      </header>
      <div className="filters-body">
        <Select<Basemap> label="Basemap" className="font-medium" value={basemap} onChange={onBasemap}
          options={[["satellite", "Satellite (Esri)"], ["streets", "Streets (OpenFreeMap)"]]} />
        <fieldset className="grid gap-3">
          <legend className="mb-3 text-xs font-medium">Overlays</legend>
          {(Object.keys(OVERLAYS) as Overlay[]).map((id) => (
            <Checkbox key={id} checked={!hidden.has(id)} onChange={() => onToggle(id)}>{OVERLAYS[id]}</Checkbox>
          ))}
          <p className="text-[11px] text-muted-foreground">
            Pixel damage has its key on the map. The duplicate-test AOI only shows after a duplicate test.
          </p>
        </fieldset>
        <Button variant="outline" size="sm" onClick={onReset}>Reset layers</Button>
      </div>
    </section>
  );
}
