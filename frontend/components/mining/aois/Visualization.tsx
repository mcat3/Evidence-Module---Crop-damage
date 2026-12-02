"use client";

import { Info, MagnifyingGlass } from "@phosphor-icons/react";
import { useState } from "react";

import { Button, Note, Spinner } from "@/components/common";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { indexUrl, searchIndices, type IndexList, type IndexSource, type SpectralIndex } from "@/lib/mining/visualize";

/** Every index's preview is in one image, so this shows its part of it, as a square cropped to fit its frame. */
function Preview({ url, number, list }: { url: string; number: number; list: IndexList }) {
  const columns = list.preview_columns;
  const rows = Math.ceil(list.indices.length / columns);
  const place = (at: number, count: number) => `${count > 1 ? (at / (count - 1)) * 100 : 0}%`;
  return (
    <span className="index-frame">
      <span className="index-preview" style={{
        backgroundImage: `url("${url}")`, backgroundSize: `${columns * 100}% ${rows * 100}%`,
        backgroundPosition: `${place(number % columns, columns)} ${place(Math.floor(number / columns), rows)}`,
      }} />
    </span>
  );
}

function IndexRow({ index, number, list, previews, shown, onChoose }: {
  index: SpectralIndex; number: number; list: IndexList; previews: string; shown: boolean; onChoose: () => void;
}) {
  return (
    <li className="index-row" data-shown={shown}>
      <button type="button" className="index-open" aria-pressed={shown} onClick={onChoose} aria-label={`${index.name}, ${index.title}`}>
        <Preview url={previews} number={number} list={list} />
        <span className="index-text">
          <strong>{index.name}</strong>
          <span>{index.title}</span>
          <small>{index.about}</small>
        </span>
      </button>
      <Popover>
        <PopoverTrigger className="index-info tool-button" aria-label={`About ${index.name}`} title={`About ${index.name}`}>
          <Info aria-hidden />
        </PopoverTrigger>
        <PopoverContent align="end" className="grid w-80 gap-2 p-4 text-xs" aria-label={`About ${index.name}`}>
          <strong className="font-medium">{index.title}</strong>
          <p className="text-muted-foreground">{index.about}</p>
          <p className="font-mono text-[11px]/[16px] break-words">{index.formula}</p>
          <p className="text-muted-foreground">
            Sentinel-2 bands: {index.bands.join(", ")}. Colours run from {index.low} to {index.high} on every date.
          </p>
        </PopoverContent>
      </Popover>
    </li>
  );
}

/** Chooses an index to show on the map. Choosing it again goes back to the usual image. */
export default function Visualization({ list, error, onRetry, source, unavailable, active, shown, onChoose }: {
  list: IndexList | null; error: string | null; onRetry: () => void;
  /** The image used for the previews. */
  source: IndexSource | null;
  /** Why the image on the map can't show an index. */
  unavailable: string | null;
  /** False while the panel is hidden, so previews are only calculated when they can be seen. */
  active: boolean;
  shown: SpectralIndex | null; onChoose: (index: SpectralIndex | null) => void;
}) {
  const [search, setSearch] = useState("");
  if (unavailable || !source) return <p className="muted">{unavailable}</p>;
  if (error) {
    return (
      <Note tone="danger" role="alert" action={<Button variant="outline" size="sm" onClick={onRetry}>Try again</Button>}>{error}</Note>
    );
  }
  if (!list) return <p className="muted index-busy" role="status"><Spinner /> Loading indices…</p>;

  const found = searchIndices(list.indices, search);
  return (
    <>
      <label className="index-search">
        <MagnifyingGlass aria-hidden />
        <input type="search" aria-label="Search indices" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </label>
      <p className="muted">
        {search.trim() ? `${found.length} of ${list.indices.length}` : list.indices.length} indices, calculated from Sentinel-2 bands.
        Cloud and shadow aren&apos;t removed, and can look like real changes.
      </p>
      {active && (
        <ul className="index-list" aria-label="Indices">
          {found.map((index) => (
            <IndexRow key={index.id} index={index} number={list.indices.indexOf(index)} list={list}
              previews={indexUrl(source, "previews", list.version)} shown={shown?.id === index.id}
              onChoose={() => onChoose(shown?.id === index.id ? null : index)} />
          ))}
        </ul>
      )}
      {!found.length && <p className="muted">No indices match your search.</p>}
    </>
  );
}
