import { ArrowsLeftRight, Compass, Copy, DotsThree, DotsThreeVertical, FolderOpen, Link as LinkIcon, PencilSimple } from "@phosphor-icons/react";

import { MENU_ITEM } from "@/components/common";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Parcel } from "@/lib/agri/parcels";

export type DuplicateMode = "shift15" | "exact";

export interface ParcelActions {
  onOpen: (parcel: Parcel) => void;
  onCopyLink: (parcel: Parcel) => void;
  /** Opens Draw AOI with a copy of the outline. The parcel itself never changes. */
  onEditCopy: (parcel: Parcel) => void;
  /** Submits the newest assessment's request again. Only in the open parcel's menu. */
  onDuplicate: (mode: DuplicateMode) => void;
  /** Opens a parcel saved in Explore there, to change its images. */
  onExplore: (parcel: Parcel) => void;
}

/**
 * More actions for one parcel. `inTable` adds Open and uses the upright icon. The duplicate tests are only in the open
 * parcel's menu, because they need a finished assessment on the map.
 */
export default function ParcelMenu({ parcel, inTable, canDuplicate, actions }: {
  parcel: Parcel; inTable?: boolean; canDuplicate?: boolean; actions: ParcelActions;
}) {
  const Icon = inTable ? DotsThreeVertical : DotsThree;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="tool-button" aria-label={`More for ${parcel.name}`}><Icon aria-hidden /></DropdownMenuTrigger>
      <DropdownMenuContent align={inTable ? "end" : "start"}>
        {inTable && (
          <DropdownMenuItem className={MENU_ITEM} onSelect={() => actions.onOpen(parcel)}><FolderOpen aria-hidden /> Open</DropdownMenuItem>
        )}
        {!inTable && (
          <>
            <DropdownMenuItem className={MENU_ITEM} disabled={!canDuplicate} onSelect={() => actions.onDuplicate("shift15")}>
              <ArrowsLeftRight aria-hidden /> Test duplicate: shifted 15 m east
            </DropdownMenuItem>
            <DropdownMenuItem className={MENU_ITEM} disabled={!canDuplicate} onSelect={() => actions.onDuplicate("exact")}>
              <Copy aria-hidden /> Test duplicate: exact resubmit
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        {parcel.saved && (
          <DropdownMenuItem className={MENU_ITEM} onSelect={() => actions.onExplore(parcel)}>
            <Compass aria-hidden /> Change images in Explore
          </DropdownMenuItem>
        )}
        {parcel.aoi && (
          <DropdownMenuItem className={MENU_ITEM} onSelect={() => actions.onEditCopy(parcel)}>
            <PencilSimple aria-hidden /> Edit outline as new parcel
          </DropdownMenuItem>
        )}
        <DropdownMenuItem className={MENU_ITEM} onSelect={() => actions.onCopyLink(parcel)}><LinkIcon aria-hidden /> Copy link</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
