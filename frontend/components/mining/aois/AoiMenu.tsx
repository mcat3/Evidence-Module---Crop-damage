

import { Compass, DotsThree, DotsThreeVertical, FolderOpen, Link as LinkIcon, PencilSimple, Trash } from "@phosphor-icons/react";
import { MENU_ITEM } from "@/components/common";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { AoiKind } from "@/lib/mining/aois";

export interface AoiActions {
  onOpen: (kind: AoiKind, id: string) => void;
  onCopyLink: (kind: AoiKind, id: string) => void;
  /** Only for AOIs saved in Explore. */
  onEdit: (id: string) => void;
  /** Only for AOIs saved in Explore. Asks for the new name. */
  onRename: (id: string, name: string) => void;
  /** Asks first. Not for the demo. */
  onDelete: (kind: AoiKind, id: string, name: string) => void;
}

/**
 * More actions for one AOI. Analyses can't be renamed, because their sealed evidence includes the name.
 * `inTable` adds Open, and uses the upright icon. The demo can't be deleted, because it comes back whenever it's opened.
 */
export default function AoiMenu({ kind, id, name, isDemo, inTable, actions }: {
  kind: AoiKind; id: string; name: string; isDemo?: boolean; inTable?: boolean; actions: AoiActions;
}) {
  const Icon = inTable ? DotsThreeVertical : DotsThree;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="tool-button" aria-label={`More for ${name}`}><Icon aria-hidden /></DropdownMenuTrigger>
      <DropdownMenuContent align={inTable ? "end" : "start"}>
        {inTable && (
          <DropdownMenuItem className={MENU_ITEM} onSelect={() => actions.onOpen(kind, id)}><FolderOpen aria-hidden /> Open</DropdownMenuItem>
        )}
        {kind === "saved" && (
          <>
            <DropdownMenuItem className={MENU_ITEM} onSelect={() => actions.onRename(id, name)}><PencilSimple aria-hidden /> Rename…</DropdownMenuItem>
            <DropdownMenuItem className={MENU_ITEM} onSelect={() => actions.onEdit(id)}><Compass aria-hidden /> Edit in Explore</DropdownMenuItem>
          </>
        )}
        <DropdownMenuItem className={MENU_ITEM} onSelect={() => actions.onCopyLink(kind, id)}><LinkIcon aria-hidden /> Copy link</DropdownMenuItem>
        {!isDemo && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" className={MENU_ITEM} onSelect={() => actions.onDelete(kind, id, name)}>
              <Trash aria-hidden /> Delete…
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
