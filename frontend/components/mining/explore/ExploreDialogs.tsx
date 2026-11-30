"use client";

import { Check, Copy } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button, Input, Note } from "@/components/common";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { areaCenter, areaGeoJSON, areaSize, imageDate, measure, type Area, type ExploreImage } from "@/lib/mining/explore";
import type { Explore } from "./useExplore";

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <Button variant="ghost" size="sm" aria-label={state === "idle" ? label : undefined}
      icon={state === "copied" ? <Check aria-hidden /> : <Copy aria-hidden />}
      onClick={() => navigator.clipboard.writeText(text).then(() => setState("copied"), () => setState("failed"))}>
      {state === "copied" ? "Copied" : state === "failed" ? "Couldn't copy" : "Copy"}
    </Button>
  );
}

export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2.5 text-xs font-medium">
      {rows.map(([name, value]) => (
        <div key={name} className="contents">
          <dt className="text-muted-foreground">{name}</dt>
          <dd className="wrap-anywhere tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function ImageInfo({ image }: { image: ExploreImage }) {
  return (
    <Facts rows={[
      ["ID", <span key="id" className="flex items-start justify-between gap-2">{image.id}<CopyButton text={image.id} label="Copy image ID" /></span>],
      ["Date (UTC)", imageDate(image, true)],
      ["Satellite", image.platform],
      ["Cloud Coverage", measure(image.cloud, "%")],
      ["Bands", image.bands],
      ["Max GSD", `${image.gsd} m`],
      ["Azimuth angle (sun)", measure(image.sun_azimuth, "°")],
      ["Sun elevation", measure(image.sun_elevation, "°")],
      ["Collection", image.collection],
      ["Off-Nadir angle", measure(image.off_nadir, "°")],
    ]} />
  );
}

function AreaInfo({ area }: { area: Area }) {
  const [lon, lat] = areaCenter(area);
  const geojson = areaGeoJSON(area);
  return (
    <>
      <Facts rows={[
        ["Area", area.type === "Point" ? "—" : areaSize(area)],
        ["Center", `${lat.toFixed(5)}, ${lon.toFixed(5)}`],
        ["Type", area.type],
      ]} />
      <div className="grid gap-1.5">
        <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
          GeoJSON <CopyButton text={geojson} label="Copy GeoJSON" />
        </div>
        <pre className="max-h-60 overflow-auto rounded-md bg-muted p-3 text-[11px]/[1.15]" tabIndex={0}>{geojson}</pre>
      </div>
    </>
  );
}

function SaveForm({ explore }: { explore: Explore }) {
  const { saved, selected, save } = explore;
  const [name, setName] = useState(saved?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await save(name.trim());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Input label="Name" value={name} maxLength={200} required autoFocus onChange={(e) => setName(e.target.value)} />
      <p className="text-xs text-muted-foreground">
        Saves the AOI, filters and {selected.length} selected {selected.length === 1 ? "image" : "images"}. It doesn&apos;t
        download the images or start an analysis.
      </p>
      {error && <Note tone="danger" role="alert">{error}</Note>}
      <Button type="submit" loading={busy} disabled={!name.trim()}>{saved ? "Save changes" : "Save"}</Button>
    </form>
  );
}

export default function ExploreDialogs({ explore }: { explore: Explore }) {
  const { area, saved, dialog, setDialog } = explore;
  const title = dialog?.kind === "image" ? "Image info" : dialog?.kind === "area" ? "AOI Info" : saved ? "Save changes" : "Save AOI";
  return (
    <Dialog open={!!dialog} onOpenChange={(open) => { if (!open) setDialog(null); }}>
      <DialogContent aria-describedby={undefined} className="sm:max-w-md [&_[data-slot=dialog-close]_svg]:size-(--icon-lg)!">
        <DialogTitle className="text-sm font-medium tracking-[-0.084px]">{title}</DialogTitle>
        {dialog?.kind === "image" && <ImageInfo image={dialog.image} />}
        {dialog?.kind === "area" && area && <AreaInfo area={area} />}
        {dialog?.kind === "save" && <SaveForm explore={explore} />}
      </DialogContent>
    </Dialog>
  );
}
