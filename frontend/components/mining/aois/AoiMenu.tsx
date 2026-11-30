import { Compass, EllipsisVertical, Ellipsis, FolderOpen, Link as LinkIcon } from "lucide-react";

import { MENU_ITEM } from "@/components/common";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { AoiKind } from "@/lib/mining/aois";

export interface AoiActions {
  onOpen: (kind: AoiKind, id: string) => void;
  onCopyLink: (kind: AoiKind, id: string) => void;
  /** Only for AOIs saved in Explore. */
  onEdit: (id: string) => void;
}

/**
 * More actions for one AOI. Analyses can't be renamed, because their sealed evidence includes the name.
 * `inTable` adds Open, and uses the upright icon.
 */
export default function AoiMenu({ kind, id, name, inTable, actions }: {
  kind: AoiKind; id: string; name: string; inTable?: boolean; actions: AoiActions;
}) {
  const Icon = inTable ? EllipsisVertical : Ellipsis;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="tool-button" aria-label={`More for ${name}`}><Icon aria-hidden /></DropdownMenuTrigger>
      <DropdownMenuContent align={inTable ? "end" : "start"}>
        {inTable && (
          <DropdownMenuItem className={MENU_ITEM} onSelect={() => actions.onOpen(kind, id)}><FolderOpen aria-hidden /> Open</DropdownMenuItem>
        )}
        {kind === "saved" && (
          <DropdownMenuItem className={MENU_ITEM} onSelect={() => actions.onEdit(id)}><Compass aria-hidden /> Edit in Explore</DropdownMenuItem>
        )}
        <DropdownMenuItem className={MENU_ITEM} onSelect={() => actions.onCopyLink(kind, id)}><LinkIcon aria-hidden /> Copy link</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
