import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { satelliteName } from "@/lib/mining/aois";
import type { Scene } from "@/lib/mining/api";
import { CopyButton, Facts } from "../explore/ExploreDialogs";

/** Details of one of an analysis's images. */
export default function SceneDialog({ scene, onClose }: { scene: Scene | null | undefined; onClose: () => void }) {
  return (
    <Dialog open={!!scene} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent aria-describedby={undefined} className="sm:max-w-md [&_[data-slot=dialog-close]_svg]:size-(--icon-lg)!">
        <DialogTitle className="text-sm font-medium tracking-[-0.084px]">Image info</DialogTitle>
        {scene && (
          <Facts rows={[
            ["ID", <span key="id" className="flex items-start justify-between gap-2">{scene.scene_id}<CopyButton text={scene.scene_id} label="Copy image ID" /></span>],
            ["Date (UTC)", scene.acquired.replace("T", " ").slice(0, 19)],
            ["Requested date", scene.requested_date],
            ["Satellite", satelliteName(scene.scene_id) ?? scene.platform],
            ["Cloud cover over the AOI", `${scene.aoi_cloud_pct.toFixed(2)}%`],
            ["Tile", scene.mgrs_tile],
            ["Catalogue", scene.catalog],
          ]} />
        )}
      </DialogContent>
    </Dialog>
  );
}
