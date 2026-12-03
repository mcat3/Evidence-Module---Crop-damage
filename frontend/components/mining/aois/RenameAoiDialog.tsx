"use client";

import { useState } from "react";

import { Button, Input } from "@/components/common";
import { useToast } from "@/lib/notify";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

export interface RenameTarget {
  id: string;
  name: string;
}

/**
 * Renames an AOI saved in Explore. Analyses can't be renamed, because their sealed evidence includes the name.
 * It stays open until the server replies, so any problem is seen.
 */
export default function RenameAoiDialog({ target, onClose, onRename }: {
  /** Null when closed. */
  target: RenameTarget | null;
  onClose: () => void;
  /** Rejects with the reason it couldn't be renamed. */
  onRename: (target: RenameTarget, name: string) => Promise<void>;
}) {
  return (
    <Dialog open={!!target} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent showCloseButton={false} className="sm:max-w-sm">
        <DialogTitle className="text-sm font-medium tracking-[-0.084px]">Rename AOI</DialogTitle>
        <DialogDescription className="sr-only">Give “{target?.name}” a new name.</DialogDescription>
        {/* Keyed, so it starts from the current name each time it opens. */}
        {target && <RenameForm key={target.id} target={target} onClose={onClose} onRename={onRename} />}
      </DialogContent>
    </Dialog>
  );
}

function RenameForm({ target, onClose, onRename }: {
  target: RenameTarget; onClose: () => void; onRename: (target: RenameTarget, name: string) => Promise<void>;
}) {
  const [name, setName] = useState(target.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = name.trim();
  useToast(error); // the dialog stays open, so it can be tried again

  const submit = async () => {
    if (busy || !trimmed) return;
    if (trimmed === target.name) return onClose();
    setBusy(true);
    setError(null);
    try {
      await onRename(target, trimmed);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Input label="Name" value={name} maxLength={200} required autoFocus disabled={busy}
        onFocus={(e) => e.currentTarget.select()} onChange={(e) => setName(e.target.value)} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" loading={busy} disabled={!trimmed}>Rename</Button>
      </div>
    </form>
  );
}
