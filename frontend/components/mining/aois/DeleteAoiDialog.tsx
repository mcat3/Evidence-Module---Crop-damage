"use client";

import { Trash } from "@phosphor-icons/react";
import { useState } from "react";

import { Button } from "@/components/common";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { AoiKind } from "@/lib/mining/aois";
import { useToast } from "@/lib/notify";

export interface DeleteTarget {
  kind: AoiKind;
  id: string;
  name: string;
}

const ABOUT: Record<AoiKind, string> = {
  analysis: "This deletes the analysis, its results, report and sealed evidence. Other analyses of the same area are kept.",
  saved: "This deletes the saved AOI and its list of images. Analyses of the same area are kept.",
};

/** Asks before deleting an AOI. It stays open until the server replies, so any problem is seen. */
export default function DeleteAoiDialog({ target, onClose, onDelete }: {
  /** Null when closed. */
  target: DeleteTarget | null;
  onClose: () => void;
  /** Rejects with the reason it couldn't be deleted. */
  onDelete: (target: DeleteTarget) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useToast(error); // the dialog stays open, so it can be tried again

  const close = () => {
    if (busy) return;
    setError(null);
    onClose();
  };
  const confirm = async () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      await onDelete(target);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!target} onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent showCloseButton={false} className="sm:max-w-sm">
        <DialogTitle className="text-sm font-medium tracking-[-0.084px]">Delete “{target?.name}”?</DialogTitle>
        {target && (
          <DialogDescription className="text-xs">{ABOUT[target.kind]} This can&apos;t be undone.</DialogDescription>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={close} disabled={busy}>Cancel</Button>
          <Button variant="destructive" icon={<Trash aria-hidden />} loading={busy} onClick={() => void confirm()}>Delete</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
