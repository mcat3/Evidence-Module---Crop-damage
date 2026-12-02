"use client";

import { CalendarBlank, Check, Cloud, Copy, DotsThreeVertical, Export, Info, Planet, Selection, X } from "@phosphor-icons/react";
import { memo } from "react";

import { MENU_ITEM } from "@/components/common";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { imageDate, measure, type ExploreImage } from "@/lib/mining/explore";
import Fact from "@/components/workspace/Fact";
import ImageCard from "@/components/workspace/ImageCard";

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
  const label = `${image.platform}, ${imageDate(image)}`;
  return (
    <li className="image-row">
      <ImageCard picture={image.thumbnail} badge={ticked && <span className="image-tick"><Check weight="bold" aria-hidden /></span>}
        aria-pressed={marked} title={image.id} onClick={() => onAction("choose", image)}>
        <Fact Icon={CalendarBlank} label="Date">{imageDate(image)}</Fact>
        <Fact Icon={Planet} label="Satellite">{image.platform}</Fact>
        {image.cloud !== null && <Fact Icon={Cloud} label="Cloud coverage">{measure(image.cloud, "%")}</Fact>}
      </ImageCard>
      {removable && (
        <button type="button" className="image-remove" aria-label={`Remove ${label}`} title="Remove"
          onClick={() => onAction("remove", image)}>
          <X weight="bold" aria-hidden />
        </button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger className="image-menu" aria-label={`More for ${label}`}>
          <DotsThreeVertical aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem className={MENU_ITEM} onSelect={() => onAction("copy", image)}><Copy aria-hidden /> Copy image ID</DropdownMenuItem>
          <DropdownMenuItem className={MENU_ITEM} onSelect={() => onAction("export", image)}>
            <Export aria-hidden /> {cropped ? "Export cropped image" : "Export thumbnail as JPG"}
          </DropdownMenuItem>
          <DropdownMenuItem className={MENU_ITEM} disabled={!canCreateArea || image.geometry?.type !== "Polygon"}
            onSelect={() => onAction("create-area", image)}>
            <Selection aria-hidden /> Create AOI
          </DropdownMenuItem>
          <DropdownMenuItem className={MENU_ITEM} onSelect={() => onAction("info", image)}><Info aria-hidden /> View more information</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
});
