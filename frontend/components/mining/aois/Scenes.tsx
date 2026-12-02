"use client";

import { BoundingBox, CalendarBlank, Cloud, Info, Planet } from "@phosphor-icons/react";

import { showDay } from "@/lib/mining/aois";
import Fact from "@/components/workspace/Fact";
import ImageCard from "@/components/workspace/ImageCard";

export interface SceneItem {
  key: string;
  /** For example "Target". */
  role?: string;
  thumbnail: string | null;
  date: string | null;
  satellite: string;
  size: string;
  cloud: number | null;
  onShow: () => void;
  onInfo: () => void;
}

/** On the same card as Explore's images (the user's request, 2026-12-03): picture, then date, satellite, cloud and size. */
function Scene({ scene, shown }: { scene: SceneItem; shown: boolean }) {
  const date = scene.date ? showDay(scene.date) : "—";
  return (
    <li className="image-row scene-row" data-shown={shown}>
      <ImageCard picture={scene.thumbnail} aria-pressed={shown} onClick={scene.onShow}
        aria-label={`Show ${scene.role ? `${scene.role.toLowerCase()} image, ` : ""}${date}`}>
        <Fact Icon={CalendarBlank} label="Date">{date}{scene.role && ` · ${scene.role}`}</Fact>
        <Fact Icon={Planet} label="Satellite">{scene.satellite}</Fact>
        {scene.cloud !== null && <Fact Icon={Cloud} label="Cloud cover">{scene.cloud.toFixed(2)}%</Fact>}
        <Fact Icon={BoundingBox} label="Area">{scene.size}</Fact>
      </ImageCard>
      <button type="button" className="image-menu" onClick={scene.onInfo} aria-label={`View more info, ${date}`} title="View more info">
        <Info aria-hidden />
      </button>
    </li>
  );
}

/** An AOI's images. The grey one is on the map. */
export default function Scenes({ scenes, shownKey }: { scenes: SceneItem[]; shownKey: string | null }) {
  return (
    <ul className="image-list" aria-label="Images">
      {scenes.map((scene) => <Scene key={scene.key} scene={scene} shown={scene.key === shownKey} />)}
    </ul>
  );
}
