import type { ReactNode } from "react";
import { Plus, Share } from "lucide-react";

import { BottomSheet } from "@/components/ds/BottomSheet";
import { NumberedSteps } from "@/components/ds/NumberedSteps";
import { Button } from "@/components/ui/button";

interface AddToHomeScreenSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The sheet's title; defaults to the sale reminder wording. */
  title?: string;
  /** What to do once the app is open; defaults to the sale reminder wording. */
  thenDo?: ReactNode;
}

/**
 * The "Get reminders on iPhone" guide: iOS Safari only allows web push for a
 * site on the Home Screen, so a visitor in a plain Safari tab who asks for a
 * reminder or an alert sees three steps (Share, Add to Home Screen, then open
 * the app and ask again) before any notification prompt.
 *
 * @param props - Component props
 * @param props.open - Whether the sheet is open
 * @param props.onOpenChange - Called when the sheet asks to open or close
 * @param props.title - The sheet's title
 * @param props.thenDo - The end of the last step
 * @returns The sheet
 */
export function AddToHomeScreenSheet({
  open,
  onOpenChange,
  title = "Get reminders on iPhone",
  thenDo = (
    <>
      tap <b>Remind me</b> again
    </>
  ),
}: AddToHomeScreenSheetProps) {
  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      actions={
        <Button
          variant="outline"
          className="flex-1"
          onClick={() => {
            onOpenChange(false);
          }}
        >
          Close
        </Button>
      }
    >
      <NumberedSteps
        className="divide-y divide-border [&>li]:py-3"
        steps={[
          <>
            Tap{" "}
            <Share
              aria-hidden="true"
              className="inline size-[18px] align-text-bottom text-[#0a84ff]"
            />{" "}
            <b>Share</b> in Safari&apos;s bottom bar
          </>,
          <>
            Tap <b>Add to Home Screen</b>{" "}
            <Plus
              aria-hidden="true"
              className="inline size-[18px] rounded-[3px] border border-[#0a84ff] align-text-bottom text-[#0a84ff]"
            />
          </>,
          <>Open AgriBid from your Home Screen, then {thenDo}</>,
        ]}
      />
    </BottomSheet>
  );
}
