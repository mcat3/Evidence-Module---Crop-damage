"use client";

import { Calendar, Check, Cloud, Copy, EllipsisVertical, ImageDown, Info, Satellite, SquareDashed, X } from "lucide-react";
import { memo, useState } from "react";

import { MENU_ITEM } from "@/components/common";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { imageDate, measure, type ExploreImage } from "@/lib/mining/explore";
import Fact from "../Fact";

export type ImageAction = "choose" | "remove" | "copy" | "export" | "create-area" | "info";

/** Memoised because there can be hundreds. `onAction` must stay the same between renders. */
export default memo(function ImageRow({ image, marked, ticked, removable, canCreateArea, cropped, onAction }: {
  image: ExploreImage;
  /** Outlined: selected, or shown on the map. */
  marked: boolean;
  ticked: boolean;
  removable: boolean;
  canCreateArea: boolean;
  /** Exporting saves the crop to the AOI. */
  cropped: boolean;
  onAction: (action: ImageAction, image: ExploreImage) => void;
}) {
  const [failed, setFailed] = useState(false);
  const label = `${image.platform}, ${imageDate(image)}`;
  return (
    <li className="image-row">
      <button type="button" className="image-item" aria-pressed={marked} title={image.id} onClick={() => onAction("choose", image)}>
        <span className="job-thumb">
          {!failed && (
            // eslint-disable-next-line @next/next/no-img-element -- drawn on request by the image service
            <img src={image.thumbnail} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
          )}
          {failed && <span className="image-failed">No preview</span>}
          {ticked && <span className="image-tick"><Check aria-hidden /></span>}
        </span>
        <span className="job-text">
          <Fact Icon={Calendar} label="Date">{imageDate(image)}</Fact>
          <Fact Icon={Satellite} label="Satellite">{image.platform}</Fact>
          {image.cloud !== null && <Fact Icon={Cloud} label="Cloud coverage">{measure(image.cloud, "%")}</Fact>}
        </span>
      </button>
      {removable && (
        <button type="button" className="image-remove" aria-label={`Remove ${label}`} title="Remove"
          onClick={() => onAction("remove", image)}>
          <X aria-hidden />
        </button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger className="image-menu" aria-label={`More for ${label}`}>
          <EllipsisVertical aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem className={MENU_ITEM} onSelect={() => onAction("copy", image)}><Copy aria-hidden /> Copy image ID</DropdownMenuItem>
          <DropdownMenuItem className={MENU_ITEM} onSelect={() => onAction("export", image)}>
            <ImageDown aria-hidden /> {cropped ? "Export cropped image" : "Export thumbnail as JPG"}
          </DropdownMenuItem>
          <DropdownMenuItem className={MENU_ITEM} disabled={!canCreateArea || image.geometry?.type !== "Polygon"}
            onSelect={() => onAction("create-area", image)}>
            <SquareDashed aria-hidden /> Create AOI
          </DropdownMenuItem>
          <DropdownMenuItem className={MENU_ITEM} onSelect={() => onAction("info", image)}><Info aria-hidden /> View more information</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
});
