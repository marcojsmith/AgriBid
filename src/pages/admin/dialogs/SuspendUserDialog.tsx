import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "convex/_generated/api";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { AdminProfile } from "@/hooks/admin/useUserManagement";
import { getErrorMessage } from "@/lib/utils";

import { MAX_SUSPENSION_REASON_LENGTH } from "../../../../convex/lib/suspension";

/** Props for {@link SuspendUserDialog}. */
export interface SuspendUserDialogProps {
  /** The account being suspended or restored; closed when null. */
  user: AdminProfile | null;
  /** Called when the dialog is dismissed or the change is saved. */
  onClose: () => void;
}

/**
 * Inner form, remounted per account so the reason starts empty.
 *
 * @param props - Component props.
 * @param props.user - The account.
 * @param props.onClose - Dismiss handler.
 * @returns The dialog body.
 */
function SuspensionForm({
  user,
  onClose,
}: {
  user: AdminProfile;
  onClose: () => void;
}) {
  const suspend = useMutation(api.admin.suspension.suspendUser);
  const restore = useMutation(api.admin.suspension.restoreUser);
  const [reason, setReason] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const restoring = user.suspendedAt !== undefined;
  const who = user.name?.trim() ? user.name : (user.email ?? "this user");

  const save = async (): Promise<void> => {
    setIsSaving(true);
    try {
      const change = restoring ? restore : suspend;
      await change({ userId: user.userId, reason });
      toast.success(restoring ? "Account restored" : "Account suspended");
      onClose();
    } catch (err) {
      console.error("Failed to change suspension:", err);
      toast.error(getErrorMessage(err, "Couldn't save. Try again."));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {restoring ? "Restore account" : "Suspend account"}
        </DialogTitle>
        <DialogDescription>
          {restoring
            ? `${who} will be able to bid and send lots again. Maximum bids that were switched off stay off.`
            : `${who} will not be able to bid or send lots. Existing bids, wins and payments stay as they are.`}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-2">
        <Label htmlFor="suspension-reason">Reason</Label>
        <Textarea
          id="suspension-reason"
          value={reason}
          maxLength={MAX_SUSPENSION_REASON_LENGTH}
          aria-describedby="suspension-reason-help"
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
        <p
          id="suspension-reason-help"
          className="text-xs text-muted-foreground"
        >
          Only admins see this.
        </p>
      </div>
      <DialogFooter className="gap-2">
        <Button
          variant="outline"
          className="min-h-11"
          onClick={onClose}
          disabled={isSaving}
        >
          Cancel
        </Button>
        <Button
          variant={restoring ? "default" : "destructive"}
          className="min-h-11"
          disabled={isSaving || reason.trim() === ""}
          onClick={() => {
            void save();
          }}
        >
          {restoring ? "Restore account" : "Suspend account"}
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * Admin dialog to suspend an account, or restore a suspended one. Both need a
 * reason, which is kept in the audit log.
 *
 * @param props - Component props.
 * @param props.user - The account; the dialog is closed when null.
 * @param props.onClose - Dismiss handler.
 * @returns The dialog element.
 */
export function SuspendUserDialog({ user, onClose }: SuspendUserDialogProps) {
  return (
    <Dialog
      open={user !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        {user && (
          <SuspensionForm key={user.userId} user={user} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}
