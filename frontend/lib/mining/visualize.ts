import { request } from "./api";

/** A spectral index, such as NDVI. */
export interface SpectralIndex {
  id: string;
  name: string;
  title: string;
  about: string;
  formula: string;
  bands: string[];
  /** Values beyond these get the colour at that end of the scale. */
  low: number;
  high: number;
  /** From low to high, evenly spaced. */
  colours: string[];
}

export interface IndexList {
  /** Changes when an index or its scale does. It's part of image addresses, so an old image never appears beside a new scale. */
  version: string;
  /** How many pictures are in each row of the previews. */
  preview_columns: number;
  indices: SpectralIndex[];
}

export const getIndices = () => request<IndexList>("/visualize/indices");

/** The Sentinel-2 image to draw. `stamp` changes if its AOI's outline might have. */
export interface IndexSource {
  path: string;
  stamp: string;
}

export const areaSource = (areaId: string, imageId: string, updated: string): IndexSource =>
  ({ path: `areas/${areaId}/${encodeURIComponent(imageId)}`, stamp: updated });

export const jobSource = (jobId: string, role: string): IndexSource => ({ path: `jobs/${jobId}/${role}`, stamp: "" });

/** `name` is an index's ID, or "previews" for a small picture of each one. */
export const indexUrl = ({ path, stamp }: IndexSource, name: string, version: string) =>
  `/api/mining/visualize/${path}/${name}?v=${encodeURIComponent(`${version}-${stamp}`)}`;

export function searchIndices(indices: SpectralIndex[], search: string): SpectralIndex[] {
  const text = search.trim().toLowerCase();
  return indices.filter(({ name, title, about }) => `${name} ${title} ${about}`.toLowerCase().includes(text));
}
