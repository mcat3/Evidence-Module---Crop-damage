"use client";

import type { Geometry } from "geojson";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  DEFAULT_FREQUENCY_DAYS, defaultFilters, exploreApi, extentPolygon, filterRequest, hasMoved, imageKey,
  type Area, type ExploreFilters, type ExploreImage, type ImageSort, type MapExtent, type SavedArea, type Satellite,
  type SearchRequest,
} from "@/lib/mining/explore";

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

/** Waits for changes to stop, such as while the cloud slider is moving. */
const SEARCH_DELAY_MS = 500;

/**
 * Everything Explore remembers. It doesn't search until it's opened (`active`). `listing` is the AOIs page, which also needs
 * the saved areas and satellite names. Those come from our own API.
 */
export function useExplore(active: boolean, listing: boolean) {
  const [satellites, setSatellites] = useState<Satellite[]>([]);
  const [savedAreas, setSavedAreas] = useState<SavedArea[]>([]);
  const [filters, setFilters] = useState<ExploreFilters>(defaultFilters);
  const [sort, setSort] = useState<ImageSort>("date");
  const [tab, setTab] = useState<ExploreTab>("all");
  const [dialog, setDialog] = useState<ExploreDialog>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "warning" | "danger"; text: string } | null>(null);

  const [area, setArea] = useState<Area | null>(null);
  /** The saved area being edited. Saving again updates it. */
  const [saved, setSaved] = useState<{ id: string; name: string } | null>(null);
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
      exploreApi.search(search, controller.signal).then(
        (reply) => finish({ ...reply, error: null }),
        (e: Error) => finish({ images: [], truncated: false, checked: 0, error: e.message }),
      );
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [pending, search]);

  const needed = active || listing;
  useEffect(() => {
    if (!needed) return;
    exploreApi.satellites().then(setSatellites).catch(() => undefined);
    exploreApi.areas().then(setSavedAreas).catch(() => undefined);
  }, [needed, active]);

  /** Replaces the area, clearing everything chosen for the previous one. */
  const replaceArea = (next: Area | null) => {
    version.current += 1;
    setArea(next);
    setSaved(null);
    setSelected([]);
    setCurrent(null);
    setTab("all");
    setDialog(null);
    setNotice(null);
  };

  const createArea = (next: Area, move = false) => {
    replaceArea(next);
    if (move) setFocus({ geometry: next });
  };

  const discard = () => {
    replaceArea(null);
    setSearchedView(view);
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

  const remove = (image: ExploreImage) => {
    const rest = selected.filter((other) => imageKey(other) !== imageKey(image));
    setSelected(rest);
    if (current && imageKey(current) === imageKey(image)) setCurrent(rest.at(-1) ?? null);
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

  /** Throws if saving fails, so the dialog can show why. */
  const save = async (name: string) => {
    if (!area) return;
    const started = version.current;
    const reply = await exploreApi.saveArea(saved?.id ?? null, {
      name, geometry: area, ...filterRequest(filters), images: selected.map(({ satellite, id }) => ({ satellite, id })),
    });
    setSavedAreas((all) => [reply, ...all.filter((other) => other.id !== reply.id)]);
    if (version.current !== started) return;
    setSaved({ id: reply.id, name: reply.name });
    setDialog(null);
    setNotice({ tone: "success", text: `Saved “${reply.name}”.` });
  };

  const [opening, setOpening] = useState<string | null>(null);
  const open = async (target: SavedArea) => {
    version.current += 1;
    const started = version.current;
    setOpening(target.id);
    setNotice(null);
    try {
      const { images, missing } = await exploreApi.images(target.images);
      if (version.current !== started) return;
      createArea(target.geometry, true);
      setFilters({
        satellite: target.satellite, start: target.start_date, end: target.end_date, maxCloud: target.max_cloud,
        frequency: target.frequency, frequencyDays: target.frequency_days ?? DEFAULT_FREQUENCY_DAYS,
      });
      setSaved({ id: target.id, name: target.name });
      setSelected(images);
      setCurrent(images.at(-1) ?? null);
      setTab("selected");
      if (missing.length) {
        setNotice({
          tone: "warning",
          text: `No longer in the catalogue: ${missing.join(", ")}. Saving again will remove ${missing.length === 1 ? "it" : "them"}.`,
        });
      }
    } catch (e) {
      if (version.current === started) setNotice({ tone: "danger", text: `“${target.name}” couldn't be opened. ${(e as Error).message}` });
    } finally {
      setOpening((id) => (id === target.id ? null : id));
    }
  };

  return {
    satellites, savedAreas, filters, changeFilters, sort, setSort, tab, setTab, dialog, setDialog, notice, setNotice,
    area, createArea, discard, saved, save, open, opening, selected, choose, remove, current, setCurrent, focus, setFocus,
    images: found?.images ?? [], truncated: found?.truncated ?? false, checked: found?.checked ?? 0, error: found?.error ?? null, pending,
    retry: () => setAttempt((n) => n + 1),
    onView, searchView, moved: !area && !!view && !!searchedView && hasMoved(searchedView, view),
  };
}

export type Explore = ReturnType<typeof useExplore>;
