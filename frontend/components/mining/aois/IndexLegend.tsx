

import { X } from "@phosphor-icons/react";
import { Spinner } from "@/components/common";
import { useToast } from "@/lib/notify";
import type { SpectralIndex } from "@/lib/mining/visualize";
import IconButton from "@/components/workspace/IconButton";
import type { ImageStatus } from "./useIndices";

/** What the colours on the map mean. It stays visible when the panel is closed. */
export default function IndexLegend({ index, status, onClear }: {
  index: SpectralIndex;
  /** Null if the image on the map can't show an index, so it's still in its usual colours. */
  status: ImageStatus | null;
  onClear: () => void;
}) {
  const middle = index.low === -index.high;
  useToast(status?.state === "failed" && status.message);
  return (
    <section className="index-legend" aria-label="Index on the map">
      <header>
        <h3>{index.name}</h3>
        <IconButton label={`Remove ${index.name}`} onClick={onClear}><X aria-hidden /></IconButton>
      </header>
      <p>{index.title}</p>
      {status?.state === "ready" && (
        <>
          <div className="index-scale" style={{ background: `linear-gradient(90deg, ${index.colours.join(", ")})` }} />
          <div className="index-ends">
            <span>{index.low} or less</span>
            {middle && <span>0</span>}
            <span>{index.high} or more</span>
          </div>
        </>
      )}
      <div role="status">
        {status?.state === "loading" && <span className="index-busy"><Spinner /> Calculating {index.name}…</span>}
        {!status && "This image isn't from Sentinel-2, so it's in its usual colours."}
        {status?.state === "failed" && <span className="muted">It couldn&apos;t be shown on the map.</span>}
      </div>
    </section>
  );
}
