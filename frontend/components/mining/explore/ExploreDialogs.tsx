"use client";

import { Check, Copy } from "@phosphor-icons/react";
import { useRef, useState, type ReactNode } from "react";

import { Button, Input } from "@/components/common";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { MAX_KM2 } from "@/lib/mining/analysis";
import { polygonAreaKm2 } from "@/lib/mining/format";
import { useToast } from "@/lib/notify";
import { areaCenter, areaGeoJSON, areaSize, imageDate, measure, type Area, type ExploreImage } from "@/lib/mining/explore";
import { CropError, type Explore } from "./useExplore";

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

function SaveForm({ explore, onBusy }: { explore: Explore; onBusy: (busy: boolean) => void }) {
  const { area, saved, selected, save, croppable } = explore;
  const [name, setName] = useState(saved?.name ?? "");
  /** How many images have been cropped. Null when not saving. */
  const [done, setDone] = useState<number | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const controller = useRef<AbortController | null>(null);
  const busy = done !== null;
  const count = selected.length;
  const images = count === 1 ? "image" : "images";

  const submit = async () => {
    if (busy) return;
    const current = new AbortController();
    controller.current = current;
    setDone(0);
    setError(null);
    onBusy(true);
    try {
      await save(name.trim(), current.signal, setDone);
    } catch (e) {
      setError(e as Error);
    } finally {
      setDone(null);
      onBusy(false);
    }
  };

  const failed = error instanceof CropError ? error.failed : [];
  // The problem is a toast. The dialog stays open, with a button to remove the images that couldn't be cropped.
  useToast(error?.message, {
    detail: failed.length ? [
      ...failed.slice(0, 5).map(({ image, reason }) => `${imageDate(image)}: ${reason}`),
      ...(failed.length > 5 ? [`And ${failed.length - 5} more.`] : []),
    ].join("\n") : undefined,
  });
  return (
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Input label="Name" value={name} maxLength={200} required autoFocus disabled={busy} onChange={(e) => setName(e.target.value)} />
      <p className="text-xs text-muted-foreground">
        {croppable
          ? `Crops ${count} selected ${images} to your AOI, then saves the cropped ${images}, the AOI and its filters.`
          : `Saves the AOI, its filters and which ${count} ${images} you selected. A point has no outline to crop to, so the ${images} won't be stored.`}
        {" "}{area && explore.app.saveNote ? explore.app.saveNote(area) : (
          <>
            It doesn&apos;t start an analysis.
            {" "}{area?.type !== "Polygon" ? "A point can't be analysed."
              : polygonAreaKm2(area) > MAX_KM2 ? `This AOI is too large to analyse: the limit is ${MAX_KM2} km².`
                : "To start one, open the saved AOI and choose Run analysis."}
          </>
        )}
      </p>
      {failed.length > 0 && (
        <Button variant="outline" onClick={() => {
          explore.remove(...failed.map(({ image }) => image));
          setError(null);
        }}>
          Remove the {failed.length === 1 ? "image" : `${failed.length} images`} that couldn&apos;t be cropped
        </Button>
      )}
      {busy && croppable && (
        <p className="text-xs" role="status">
          {done < count ? `Cropping ${Math.min(done + 1, count)} of ${count}…` : "Saving the AOI…"}
        </p>
      )}
      <div className="grid grid-flow-col auto-cols-fr gap-2">
        {busy && croppable && done < count && (
          <Button variant="outline" onClick={() => controller.current?.abort()}>Cancel</Button>
        )}
        <Button type="submit" loading={busy} disabled={!name.trim() || count === 0}>{saved ? "Save changes" : "Save"}</Button>
      </div>
    </form>
  );
}

export default function ExploreDialogs({ explore }: { explore: Explore }) {
  const { area, saved, dialog, setDialog } = explore;
  /** While saving, the dialog stays open, so its progress and any problems are seen. */
  const [busy, setBusy] = useState(false);
  const title = dialog?.kind === "image" ? "Image info" : dialog?.kind === "area" ? "AOI Info" : saved ? "Save changes" : "Save AOI";
  return (
    <Dialog open={!!dialog} onOpenChange={(open) => { if (!open && !busy) setDialog(null); }}>
      <DialogContent aria-describedby={undefined} className="sm:max-w-md [&_[data-slot=dialog-close]_svg]:size-(--icon-lg)!">
        <DialogTitle className="text-sm font-medium tracking-[-0.084px]">{title}</DialogTitle>
        {dialog?.kind === "image" && <ImageInfo image={dialog.image} />}
        {dialog?.kind === "area" && area && <AreaInfo area={area} />}
        {dialog?.kind === "save" && <SaveForm explore={explore} onBusy={setBusy} />}
      </DialogContent>
    </Dialog>
  );
}
