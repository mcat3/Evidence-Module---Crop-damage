"use client";

import type { Geometry } from "geojson";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { DrawTool } from "@/components/map/useDrawing";
import {
  DEFAULT_FREQUENCY_DAYS, defaultFilters, exploreApi, extentPolygon, filterRequest, hasMoved, imageKey,
  type Area, type ExploreApi, type ExploreFilters, type ExploreImage, type ImageSort, type MapExtent, type SavedArea, type Satellite,
  type SearchRequest,
} from "@/lib/mining/explore";
import { notify } from "@/lib/notify";
import { useUnsavedWork } from "@/lib/unsaved";

export type ExploreTab = "all" | "selected";
export type ExploreDialog = { kind: "image"; image: ExploreImage } | { kind: "area" } | { kind: "save" } | null;

interface Outcome {
  search: SearchRequest;
  images: ExploreImage[];
  truncated: boolean;
  /** How many images were found before the frequency was applied. */
  checked: number;
  error: string | null;
}

/** Everything that saving keeps, apart from the name and area. Used to tell if a saved AOI has been changed. */
const contentsOf = (filters: ExploreFilters, images: ExploreImage[]) =>
  JSON.stringify([filterRequest(filters), images.map(imageKey).sort()]);

/** How many images are cropped at once when saving. */
const CROPS_AT_ONCE = 4;

/** Some images couldn't be cropped, so the AOI wasn't saved. */
export class CropError extends Error {
  constructor(public failed: { image: ExploreImage; reason: string }[], total: number) {
    super(`${failed.length} of ${total} ${total === 1 ? "image" : "images"} couldn't be cropped, so the AOI wasn't saved.`);
  }
}

/** What differs between the apps' Explore. Keep each one a constant, so effects don't restart. */
export interface ExploreApp {
  api: ExploreApi;
  /** The drawing tools offered, in order. */
  tools: Exclude<DrawTool, "off">[];
  /** What the save form says about what can be done with the saved area. Mining's is the default. */
  saveNote?: (area: Area) => string;
}

export const MINING_EXPLORE: ExploreApp = { api: exploreApi, tools: ["rectangle", "circle", "point", "polygon"] };

/** Waits for changes to stop, such as while the cloud slider is moving. */
const SEARCH_DELAY_MS = 500;

/**
 * Everything Explore remembers. It doesn't search until it's opened (`active`). `listing` is the AOIs page, which also needs
 * the saved areas and satellite names. Those come from our own API.
 */
export function useExplore(active: boolean, listing: boolean, onOpenAoi: (id: string) => void, app: ExploreApp = MINING_EXPLORE) {
  const { api } = app;
  /** For the Open AOI button on the "Saved" toast, which can be clicked long after this render. */
  const openAoi = useRef(onOpenAoi);
  useEffect(() => { openAoi.current = onOpenAoi; });
  const [satellites, setSatellites] = useState<Satellite[]>([]);
  const [savedAreas, setSavedAreas] = useState<SavedArea[]>([]);
  const [filters, setFilters] = useState<ExploreFilters>(defaultFilters);
  const [sort, setSort] = useState<ImageSort>("date");
  const [tab, setTab] = useState<ExploreTab>("all");
  const [dialog, setDialog] = useState<ExploreDialog>(null);

  const [area, setArea] = useState<Area | null>(null);
  /** The saved area being edited. Saving again updates it. */
  const [saved, setSaved] = useState<{ id: string; name: string; contents: string } | null>(null);
  const [selected, setSelected] = useState<ExploreImage[]>([]);
  /** The image shown on the map. */
  const [current, setCurrent] = useState<ExploreImage | null>(null);
  /** A new object moves the map to this place. */
  const [focus, setFocus] = useState<{ geometry: Geometry } | null>(null);
  /** Changes with the area, so slow replies about an earlier one are ignored. */
  const version = useRef(0);

  const [view, setView] = useState<MapExtent | null>(null);
  const [searchedView, setSearchedView] = useState<MapExtent | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const geometry = useMemo(() => area ?? (searchedView && extentPolygon(searchedView)), [area, searchedView]);
  const search = useMemo<SearchRequest | null>(() => (geometry ? { geometry, ...filterRequest(filters) } : null),
  // `attempt` makes a new request when the user tries again
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [geometry, filters, attempt]);
  const found = outcome && outcome.search === search ? outcome : null;
  const pending = active && !!search && !found;

  useEffect(() => {
    if (!pending || !search) return;
    const controller = new AbortController();
    const finish = (result: Omit<Outcome, "search">) => {
      if (!controller.signal.aborted) setOutcome({ search, ...result });
    };
    const timer = setTimeout(() => {
      api.search(search, controller.signal).then(
        (reply) => finish({ ...reply, error: null }),
        (e: Error) => finish({ images: [], truncated: false, checked: 0, error: e.message }),
      );
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [pending, search, api]);

  const needed = active || listing;
  useEffect(() => {
    if (!needed) return;
    api.satellites().then(setSatellites).catch(() => undefined);
    api.areas().then(setSavedAreas).catch(() => undefined);
  }, [needed, active, api]);

  const unsaved = !!area && saved?.contents !== contentsOf(filters, selected);
  useUnsavedWork("your unsaved AOI in Explore", unsaved);

  // With an AOI, the map only shows images cropped to it, so you see what would be saved.
  const croppable = area?.type === "Polygon";
  const [crop, setCrop] = useState<{ image: ExploreImage; area: Area; url: string | null } | null>(null);
  const cropReady = !!crop && crop.image === current && crop.area === area;
  const cropping = active && croppable && !!current && !cropReady;
  useEffect(() => {
    if (!cropping || !current || !area) return;
    const controller = new AbortController();
    api.previewCrop(current, area, controller.signal).then(
      (png) => { if (!controller.signal.aborted) setCrop({ image: current, area, url: URL.createObjectURL(png) }); },
      (e: Error) => {
        if (controller.signal.aborted) return;
        setCrop({ image: current, area, url: null });
        notify({ tone: "danger", text: e.message });
      },
    );
    return () => controller.abort();
  }, [cropping, current, area, api]);
  useEffect(() => () => { if (crop?.url) URL.revokeObjectURL(crop.url); }, [crop]);
  /** The image to draw. Never the full image when there is an AOI to crop it to. */
  const mapImage = useMemo<ExploreImage | null>(() => {
    if (!current || !croppable) return current;
    return cropReady && crop?.url ? { ...current, cropUrl: crop.url } : null;
  }, [current, croppable, cropReady, crop]);

  /** Replaces the area, clearing everything chosen for the previous one. */
  const replaceArea = (next: Area | null) => {
    version.current += 1;
    setArea(next);
    setSaved(null);
    setSelected([]);
    setCurrent(null);
    setTab("all");
    setDialog(null);
  };

  const createArea = (next: Area, move = false) => {
    replaceArea(next);
    if (move) setFocus({ geometry: next });
  };

  const discard = () => {
    replaceArea(null);
    setSearchedView(view);
  };

  /** Clears the current AOI so another can be created. If it isn't saved, it's kept, and this explains why and returns false. */
  const makeRoom = () => {
    if (!unsaved) discard();
    else notify({ tone: "warning", text: "This AOI isn't saved. Save or discard it before creating another." });
    return !unsaved;
  };

  const onView = useCallback((next: MapExtent) => {
    setView(next);
    setSearchedView((first) => first ?? next);
  }, []);

  const searchView = () => {
    setCurrent(null);
    setSearchedView(view);
  };

  const changeFilters = (change: Partial<ExploreFilters>) => {
    if (!area) setCurrent(null);
    setFilters({ ...filters, ...change });
  };

  const remove = (...images: ExploreImage[]) => {
    const removed = new Set(images.map(imageKey));
    const rest = selected.filter((other) => !removed.has(imageKey(other)));
    setSelected(rest);
    if (current && removed.has(imageKey(current))) setCurrent(rest.at(-1) ?? null);
  };

  /** With an area, adds or removes the image. Without one, shows it on the map, or hides it if already shown. */
  const choose = (image: ExploreImage) => {
    if (area) {
      if (selected.some((other) => imageKey(other) === imageKey(image))) return remove(image);
      setSelected([...selected, image]);
      setCurrent(image);
    } else if (current && imageKey(current) === imageKey(image)) {
      setCurrent(null);
    } else {
      setCurrent(image);
      if (image.geometry) setFocus({ geometry: image.geometry });
    }
  };

  /**
   * Crops every selected image to the AOI and stores it, then saves the AOI, and clears Explore for the next one. Points have nothing to crop to. Throws if
   * any of that fails, so the dialog can show why. Aborting `signal` stops it before the AOI is saved.
   */
  const save = async (name: string, signal: AbortSignal, onProgress: (done: number) => void) => {
    if (!area) return;
    const started = version.current;
    if (croppable) {
      const failed: CropError["failed"] = [];
      let next = 0;
      let done = 0;
      const work = async () => {
        while (next < selected.length && !signal.aborted) {
          const image = selected[next++];
          await api.storeCrop(image, area, signal)
            .catch((e: Error) => { failed.push({ image, reason: e.message }); });
          if (!signal.aborted) onProgress(++done);
        }
      };
      await Promise.all(Array.from({ length: CROPS_AT_ONCE }, work));
      if (signal.aborted) return;
      if (failed.length) throw new CropError(failed, selected.length);
    }
    const reply = await api.saveArea(saved?.id ?? null, {
      name, geometry: area, ...filterRequest(filters), images: selected.map(({ satellite, id }) => ({ satellite, id })),
    });
    setSavedAreas((all) => [reply, ...all.filter((other) => other.id !== reply.id)]);
    if (version.current !== started) return;
    // Starts again, ready for the next AOI (the user's request). The saved one is opened or edited from its own page.
    replaceArea(null);
    setFilters(defaultFilters());
    setSearchedView(view);
    notify({ tone: "success", text: `Saved “${reply.name}”.`, action: { label: "Open AOI", run: () => openAoi.current(reply.id) } });
  };

  const [opening, setOpening] = useState<string | null>(null);
  const open = async (target: SavedArea) => {
    version.current += 1;
    const started = version.current;
    setOpening(target.id);
    try {
      const { images, missing } = await api.images(target.images);
      if (version.current !== started) return;
      createArea(target.geometry, true);
      const savedFilters: ExploreFilters = {
        satellite: target.satellite, start: target.start_date, end: target.end_date, maxCloud: target.max_cloud,
        frequency: target.frequency, frequencyDays: target.frequency_days ?? DEFAULT_FREQUENCY_DAYS,
      };
      setFilters(savedFilters);
      setSaved({ id: target.id, name: target.name, contents: contentsOf(savedFilters, images) });
      setSelected(images);
      setCurrent(images.at(-1) ?? null);
      setTab("selected");
      if (missing.length) {
        notify({
          tone: "warning",
          text: `No longer in the catalogue: ${missing.join(", ")}. Saving again will remove ${missing.length === 1 ? "it" : "them"}.`,
        });
      }
    } catch (e) {
      if (version.current === started) notify({ tone: "danger", text: `“${target.name}” couldn't be opened. ${(e as Error).message}` });
    } finally {
      setOpening((id) => (id === target.id ? null : id));
    }
  };

  /** After a saved AOI is deleted. If Explore has it open, it stays there as a new AOI that isn't saved. */
  const forget = (id: string) => {
    setSavedAreas((all) => all.filter((other) => other.id !== id));
    setSaved((current) => (current?.id === id ? null : current));
  };

  /** After a saved AOI is renamed. If Explore has it open, saving again keeps the new name. */
  const renamed = (area: SavedArea) => {
    setSavedAreas((all) => all.map((other) => (other.id === area.id ? area : other)));
    setSaved((current) => (current?.id === area.id ? { ...current, name: area.name } : current));
  };

  return {
    app, api, satellites, savedAreas, forget, renamed, filters, changeFilters, sort, setSort, tab, setTab, dialog, setDialog,
    area, createArea, discard, makeRoom, unsaved, saved, save, open, opening, selected, choose, remove, current, setCurrent, mapImage, cropping, croppable,
    focus, setFocus,
    images: found?.images ?? [], truncated: found?.truncated ?? false, checked: found?.checked ?? 0, error: found?.error ?? null, pending,
    retry: () => setAttempt((n) => n + 1),
    onView, searchView, moved: !area && !!view && !!searchedView && hasMoved(searchedView, view),
  };
}

export type Explore = ReturnType<typeof useExplore>;
