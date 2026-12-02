"use client";

import { CalendarBlank, Cloud, Info, Planet, Selection } from "@phosphor-icons/react";
import { useState } from "react";

import { showDay } from "@/lib/mining/aois";
import Fact from "../Fact";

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

function Scene({ scene, shown }: { scene: SceneItem; shown: boolean }) {
  const [failed, setFailed] = useState(false);
  const date = scene.date ? showDay(scene.date) : "—";
  return (
    <li className="scene-row" data-shown={shown}>
      <button type="button" className="scene-open" aria-pressed={shown} onClick={scene.onShow}
        aria-label={`Show ${scene.role ? `${scene.role.toLowerCase()} image, ` : ""}${date}`}>
        <span className="scene-thumb">
          {scene.thumbnail && !failed ? (
            // eslint-disable-next-line @next/next/no-img-element -- from the API or the image service
            <img src={scene.thumbnail} data-cropped={scene.cropped} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
          ) : <span className="image-failed">No preview</span>}
        </span>
      </button>
      <div className="scene-facts">
        <Fact Icon={CalendarBlank} label="Date">{date}{scene.role && ` · ${scene.role}`}</Fact>
        <Fact Icon={Planet} label="Satellite">{scene.satellite}</Fact>
        <Fact Icon={Selection} label="Area">{scene.size}</Fact>
        {scene.cloud !== null && <Fact Icon={Cloud} label="Cloud cover">{scene.cloud.toFixed(2)}%</Fact>}
        <button type="button" className="scene-info job-fact" onClick={scene.onInfo} aria-label={`View more info, ${date}`}>
          <Info aria-hidden /> View more info
        </button>
      </div>
    </li>
  );
}

/** An AOI's images. The outlined one is on the map. */
export default function Scenes({ scenes, shownKey }: { scenes: SceneItem[]; shownKey: string | null }) {
  return (
    <ul className="scene-list" aria-label="Images">
      {scenes.map((scene) => <Scene key={scene.key} scene={scene} shown={scene.key === shownKey} />)}
    </ul>
  );
}
