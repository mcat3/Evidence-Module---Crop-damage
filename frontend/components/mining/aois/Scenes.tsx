"use client";

import { Info } from "@phosphor-icons/react";
import { useState } from "react";

import { showDay } from "@/lib/mining/aois";

export interface SceneItem {
  key: string;
  /** For example "Target". */
  role?: string;
  thumbnail: string | null;
  /** Shows all of the thumbnail, because it's cropped to the AOI's outline. */
  cropped?: boolean;
  date: string | null;
  satellite: string;
  size: string;
  cloud: number | null;
  onShow: () => void;
  onInfo: () => void;
}

/** Laid out like Visualization's cards (the user's request, 2026-12-02): picture, date, satellite, then size and cloud. */
function Scene({ scene, shown }: { scene: SceneItem; shown: boolean }) {
  const [failed, setFailed] = useState(false);
  const date = scene.date ? showDay(scene.date) : "—";
  const details = [scene.size, scene.cloud !== null && `${scene.cloud.toFixed(2)}% cloud cover`].filter(Boolean).join(" · ");
  return (
    <li className="scene-row index-row" data-shown={shown}>
      <button type="button" className="scene-open index-open" aria-pressed={shown} onClick={scene.onShow}
        aria-label={`Show ${scene.role ? `${scene.role.toLowerCase()} image, ` : ""}${date}`}>
        <span className="scene-thumb">
          {scene.thumbnail && !failed ? (
            // eslint-disable-next-line @next/next/no-img-element -- from the API or the image service
            <img src={scene.thumbnail} data-cropped={scene.cropped} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
          ) : <span className="image-failed">No preview</span>}
        </span>
        <span className="index-text">
          <strong>{date}{scene.role && ` · ${scene.role}`}</strong>
          <span>{scene.satellite}</span>
          <small>{details}</small>
        </span>
      </button>
      <button type="button" className="index-info tool-button" onClick={scene.onInfo} aria-label={`View more info, ${date}`}
        title="View more info">
        <Info aria-hidden />
      </button>
    </li>
  );
}

/** An AOI's images. The outlined one is on the map. */
export default function Scenes({ scenes, shownKey }: { scenes: SceneItem[]; shownKey: string | null }) {
  return (
    <ul className="scene-list index-list" aria-label="Images">
      {scenes.map((scene) => <Scene key={scene.key} scene={scene} shown={scene.key === shownKey} />)}
    </ul>
  );
}
