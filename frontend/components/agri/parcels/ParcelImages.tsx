"use client";

import { CalendarBlank, Cloud, MapPin, Planet } from "@phosphor-icons/react";
import { useEffect, useState } from "react";

import { Button, Select, Spinner } from "@/components/common";
import Fact from "@/components/workspace/Fact";
import ImageCard from "@/components/workspace/ImageCard";
import { agriExploreApi, getCropIndices, type CropIndex } from "@/lib/agri/explore";
import { imageDate, imageKey, measure, sortImages, type ExploreImage, type SavedArea } from "@/lib/mining/explore";

export type ParcelImagesState =
  | { state: "loading" }
  | { state: "ready"; images: ExploreImage[]; missing: string[] }
  | { state: "failed"; message: string };

/** A saved parcel's images, with their crops to its outline. Replies about another parcel, or an older save, are ignored. */
export function useParcelImages(saved: SavedArea | null) {
  const stamp = saved && `${saved.id}@${saved.updated_at}`;
  const [result, setResult] = useState<{ stamp: string; value: ParcelImagesState } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!saved || !stamp) return;
    let current = true;
    agriExploreApi.images(saved.images, saved.geometry).then(
      ({ images, missing }) => { if (current) setResult({ stamp, value: { state: "ready", images: sortImages(images, "date"), missing } }); },
      (e: Error) => { if (current) setResult({ stamp, value: { state: "failed", message: e.message } }); },
    );
    return () => { current = false; };
    // `saved` changes whenever `stamp` does
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp, attempt]);
  const value: ParcelImagesState | null = !saved ? null : result?.stamp === stamp ? result.value : { state: "loading" };
  return { value, retry: () => setAttempt((n) => n + 1) };
}

/** The crop-health indices, loaded once. Null until they've loaded, or if they couldn't be. */
export function useCropIndices(needed: boolean) {
  const [list, setList] = useState<{ version: string; indices: CropIndex[] } | null>(null);
  useEffect(() => {
    if (!needed || list) return;
    getCropIndices().then(setList).catch(() => undefined);
  }, [needed, list]);
  return list;
}

/** What the colours mean. Values beyond the ends get the end colours, like Mining's legend. */
export function CropLegend({ index }: { index: CropIndex }) {
  return (
    <div className="crop-legend" role="group" aria-label={`${index.name} scale`}>
      <span><strong className="font-medium text-foreground">{index.name}</strong> · {index.title}</span>
      <div className="index-scale" style={{ background: `linear-gradient(90deg, ${index.colours.join(", ")})` }} />
      <div className="index-ends">
        <span>{index.low} or less</span>
        {index.low === -index.high && <span>0</span>}
        <span>{index.high} or more</span>
      </div>
      <span>{index.about}{index.feature && ` The assessment uses it as ${index.feature}.`}</span>
      <code className="text-[10px]">{index.formula}</code>
    </div>
  );
}

const TRUE_COLOUR = "true-colour";

/**
 * The images saved with the parcel in Explore, cropped to it. Choosing one shows it on the map, in true colour or as a
 * crop-health index. Run assessment can read any of them instead of searching near its dates.
 */
export default function ParcelImages({ saved, images, shown, onShow, indices, index, onIndex, onRetry }: {
  saved: SavedArea;
  images: ParcelImagesState;
  /** The image on the map. */
  shown: ExploreImage | null;
  onShow: (image: ExploreImage | null) => void;
  indices: { version: string; indices: CropIndex[] } | null;
  /** The index drawn on the map, if any. */
  index: CropIndex | null;
  onIndex: (index: CropIndex | null) => void;
  onRetry: () => void;
}) {
  const shownKey = shown && imageKey(shown);
  const options = indices?.indices.filter((i) => i.satellite === shown?.satellite) ?? [];
  return (
    <section className="parcel-images" aria-label="Images saved in Explore">
      <p className="job-count">
        {saved.images.length} {saved.images.length === 1 ? "image" : "images"} saved in Explore, cropped to the parcel.
        Choose one to show it on the map. Run assessment can read them.
      </p>
      {images.state === "loading" && <p className="muted" role="status"><Spinner /> Loading images…</p>}
      {images.state === "failed" && (
        <div className="grid gap-2" role="alert">
          <p className="muted">The images couldn&apos;t be loaded. {images.message}</p>
          <Button variant="outline" size="sm" onClick={onRetry}>Try again</Button>
        </div>
      )}
      {images.state === "ready" && (
        <>
          {images.missing.length > 0 && (
            <p className="fineprint">No longer in the catalogue: {images.missing.join(", ")}.</p>
          )}
          {shown && (
            <div className="index-pick">
              <Select label="Show on the map" value={index?.id ?? TRUE_COLOUR}
                options={[[TRUE_COLOUR, shown.satellite === "sentinel-1" ? "Radar (VV, grey)" : "True colour"],
                  ...options.map((i) => [i.id, i.name] as const)]}
                disabled={!indices}
                onChange={(id) => onIndex(options.find((i) => i.id === id) ?? null)} />
              {index && <CropLegend index={index} />}
            </div>
          )}
          <ul className="image-list" aria-label="Saved images">
            {images.images.map((image) => {
              const onMap = imageKey(image) === shownKey;
              return (
                <li key={imageKey(image)} className="image-row" data-image={image.id}>
                  {/* Never the full image: only its crop to the parcel, which saving stores. */}
                  <ImageCard picture={image.cropUrl ?? null} placeholder="No crop" aria-pressed={onMap}
                    onClick={() => onShow(onMap ? null : image)}
                    badge={onMap && <span className="run-badge" title="On map"><MapPin weight="fill" aria-hidden /><span className="sr-only">On map</span></span>}
                    title={image.id}>
                    <Fact Icon={CalendarBlank} label="Date">{imageDate(image)}</Fact>
                    <Fact Icon={Planet} label="Satellite">{image.platform}</Fact>
                    {image.satellite === "sentinel-2" && <Fact Icon={Cloud} label="Tile cloud">{measure(image.cloud, "%", 0)} tile cloud</Fact>}
                  </ImageCard>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
