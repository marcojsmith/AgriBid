import * as React from "react";
import { Popover as PopoverPrimitive } from "radix-ui";

import { cn } from "@/lib/utils";

/**
 * Root of a popover: owns the open state of a floating panel.
 *
 * @param props - Props forwarded to the Radix popover root
 * @returns The popover root element
 */
function Popover(props: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />;
}

/**
 * The element that opens and closes a popover. Pass `asChild` to reuse a button.
 *
 * @param props - Props forwarded to the Radix popover trigger
 * @returns The trigger element
 */
function PopoverTrigger(
  props: React.ComponentProps<typeof PopoverPrimitive.Trigger>
) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />;
}

/**
 * The floating panel. It sits in a portal, above the page, with a 1px border
 * and the popover token colours.
 *
 * @param props - Props for the content; `align` and `sideOffset` place it
 * @param props.className - Extra classes merged onto the panel
 * @param props.align - Edge of the trigger the panel aligns to
 * @param props.sideOffset - Gap between the trigger and the panel, in px
 * @returns The panel element
 */
function PopoverContent({
  className,
  align = "center",
  sideOffset = 4,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          "z-50 rounded-md border bg-popover text-popover-foreground shadow-md outline-hidden",
          className
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}

export { Popover, PopoverTrigger, PopoverContent };
