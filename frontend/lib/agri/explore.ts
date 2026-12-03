import type { ExploreApp } from "@/components/mining/explore/useExplore";
import { requestAt } from "@/lib/mining/api";
import { createExploreApi, type Area, type SavedArea } from "@/lib/mining/explore";
import { polygonAreaKm2 } from "@/lib/mining/format";
import type { SpectralIndex } from "@/lib/mining/visualize";

/**
 * Explore in Agriculture (the user's request, 2026-12-03): Mining's Explore against Agriculture's own API
 * (`backend/api/explore.py`), which offers only Sentinel-2 and Sentinel-1, the satellites the assessment reads.
 * Saved parcels' images can then be chosen in Run assessment, which reads exactly those.
 */
export const agriExploreApi = createExploreApi("/api/agri");

/** The same limits as assessments (`backend/services/dedup.py`). */
export const MIN_HA = 0.05;
export const MAX_HA = 500;

export const AGRI_EXPLORE: ExploreApp = {
  api: agriExploreApi,
  // A parcel needs an outline, so there's no Point tool.
  tools: ["rectangle", "circle", "polygon"],
  saveNote: (area: Area) => {
    const start = "It doesn't start an assessment. To start one, open the saved parcel and choose Run assessment, where you choose which of these images it reads.";
    if (area.type !== "Polygon") return "A point can't be saved as a parcel. Draw an outline instead.";
    const ha = polygonAreaKm2(area) * 100;
    if (ha < MIN_HA || ha > MAX_HA) return `A parcel must be ${MIN_HA}–${MAX_HA} ha to be assessed, so this one can't be saved.`;
    return start;
  },
};

/** A crop-health index. `feature` names the assessment feature it matches, if any. */
export interface CropIndex extends SpectralIndex {
  satellite: "sentinel-2" | "sentinel-1";
  feature: string | null;
}

export const getCropIndices = () => requestAt<{ version: string; indices: CropIndex[] }>("/api/agri", "/explore/indices");

/** An index drawn over a saved parcel, for one of its images. Calculated when asked for; nothing is stored. */
export const cropIndexUrl = (area: SavedArea, image: { satellite: string; id: string }, index: string, version: string) =>
  `/api/agri/explore/areas/${area.id}/images/${image.satellite}/${encodeURIComponent(image.id)}/${index}?v=${version}&u=${encodeURIComponent(area.updated_at)}`;

/** Images chosen for an assessment, as the API expects them. */
export interface ChosenScenes {
  "sentinel-2"?: { baseline?: string; target?: string };
  "sentinel-1"?: { baseline?: string; target?: string };
}
