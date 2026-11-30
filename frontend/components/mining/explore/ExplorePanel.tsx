"use client";

import { Upload } from "lucide-react";
import { useCallback, useMemo, useRef } from "react";

import { Button, Note, Spinner } from "@/components/common";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { areaSize, exportJpg, imageKey, sortImages, type ExploreImage } from "@/lib/mining/explore";
import IconButton from "../IconButton";
import type { DrawTool } from "../map/MapView";
import AreaActions, { EXPLORE_TOOLS } from "./AreaActions";
import ImageRow, { type ImageAction } from "./ImageRow";
import type { Explore, ExploreTab } from "./useExplore";

/** Explore's sidebar: the area, saved areas, and the images found or selected. */
export default function ExplorePanel({ explore, tool, onTool, onUpload }: {
  explore: Explore; tool: DrawTool; onTool: (tool: DrawTool) => void; onUpload: () => void;
}) {
  const { area, saved, savedAreas, opening, images, truncated, pending, error, problem, notice, selected, current, sort } = explore;
  const tab = area ? explore.tab : "all";
  const shown = useMemo(() => sortImages(tab === "all" ? images : selected, sort), [tab, images, selected, sort]);
  const selectedKeys = useMemo(() => new Set(selected.map(imageKey)), [selected]);
  const currentKey = current && imageKey(current);

  const act = async (action: ImageAction, image: ExploreImage) => {
    if (action === "remove") return explore.remove(image);
    if (action === "info") return explore.setDialog({ kind: "image", image });
    if (action === "choose") return tab === "selected" ? explore.setCurrent(image) : explore.choose(image);
    if (action === "create-area") {
      if (image.geometry?.type === "Polygon") explore.createArea(image.geometry, true);
      return;
    }
    try {
      if (action === "export") await exportJpg(image);
      else {
        await navigator.clipboard.writeText(image.id);
        explore.setNotice({ tone: "success", text: "Image ID copied." });
      }
    } catch {
      explore.setNotice({
        tone: "danger",
        text: action === "export" ? "The JPG couldn't be exported. Try again in a moment." : "The browser didn't allow copying.",
      });
    }
  };
  const latest = useRef(act);
  latest.current = act;
  const onAction = useCallback((action: ImageAction, image: ExploreImage) => void latest.current(action, image), []);

  const hint = EXPLORE_TOOLS.find(({ id }) => id === tool)?.hint;
  const all = `All (${pending ? "…" : `${images.length}${truncated ? "+" : ""}`})`;

  return (
    <>
      {area ? (
        <div className="explore-area">
          <span>
            <strong>{saved?.name ?? "New AOI"}</strong>
            <span className="tabular-nums" data-testid="explore-area-size">{areaSize(area)}</span>
          </span>
          <div role="group" aria-label="AOI actions"><AreaActions explore={explore} /></div>
        </div>
      ) : (
        <div className="explore-area">
          <span><strong>Create an AOI</strong></span>
          <div role="group" aria-label="Create an AOI">
            {EXPLORE_TOOLS.map(({ id, label, Icon }) => (
              <IconButton key={id} label={label} aria-pressed={tool === id} className="aria-pressed:bg-primary-soft aria-pressed:text-primary-ink"
                onClick={() => onTool(tool === id ? "off" : id)}>
                <Icon aria-hidden />
              </IconButton>
            ))}
            <IconButton label="Upload" onClick={onUpload}><Upload aria-hidden /></IconButton>
          </div>
        </div>
      )}
      {hint && <p className="hint" role="status">{hint}</p>}

      {notice && (
        <Note tone={notice.tone} role={notice.tone === "danger" ? "alert" : "status"}
          action={<Button variant="ghost" size="sm" onClick={() => explore.setNotice(null)}>Dismiss</Button>}>
          {notice.text}
        </Note>
      )}

      {!area && savedAreas.length > 0 && (
        <details className="about">
          <summary>Saved areas ({savedAreas.length})</summary>
          <ul className="saved-areas">
            {savedAreas.map((target) => (
              <li key={target.id}>
                <button type="button" aria-busy={opening === target.id || undefined} onClick={() => void explore.open(target)}>
                  <strong>{target.name}</strong>
                  <span>
                    {opening === target.id ? <Spinner />
                      : `${target.images.length} ${target.images.length === 1 ? "image" : "images"}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {area && (
        <ToggleGroup type="single" variant="outline" size="sm" className="w-full" aria-label="Images to show" value={tab}
          onValueChange={(next) => { if (next) explore.setTab(next as ExploreTab); }}>
          <ToggleGroupItem value="all" className="flex-1 text-xs">{all}</ToggleGroupItem>
          <ToggleGroupItem value="selected" className="flex-1 text-xs">Selected ({selected.length})</ToggleGroupItem>
        </ToggleGroup>
      )}

      {tab === "all" && pending ? (
        <div className="image-list" role="status" aria-label="Searching for images">
          {[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="image-skeleton" />)}
        </div>
      ) : tab === "all" && error ? (
        <Note tone="danger" role="alert" action={<Button variant="outline" size="sm" onClick={explore.retry}>Try again</Button>}>
          {error}
        </Note>
      ) : (
        <>
          <p className="job-count" role="status">
            {tab === "selected" ? (selected.length === 0 && "No images selected. Choose some in All.")
              : problem ? "Fix the dates in Filters to see images."
                : truncated ? `Too many results to display. Showing the newest ${images.length}. ${area ? "Adjust your filters" : "Zoom in or adjust your filters"} to see the rest.`
                  : images.length === 0 ? "No images found. Try different dates, another satellite or more cloud."
                    : !area && `${images.length} ${images.length === 1 ? "image" : "images"} in this part of the map. Create an AOI to select images.`}
          </p>
          <ul className="image-list" aria-label={tab === "all" ? "Images" : "Selected images"}>
            {shown.map((image) => {
              const key = imageKey(image);
              const ticked = !!area && selectedKeys.has(key);
              return (
                <ImageRow key={key} image={image} ticked={ticked} removable={tab === "selected"} canCreateArea={!area}
                  marked={area && tab === "all" ? ticked : key === currentKey} onAction={onAction} />
              );
            })}
          </ul>
        </>
      )}
    </>
  );
}
