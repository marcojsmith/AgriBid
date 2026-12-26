import {
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@/components/ui/dropdown-menu";
import { useTheme } from "@/hooks/useTheme";
import type { ThemePreference } from "@/lib/theme";

import { SegmentedControl, type SegmentOption } from "./SegmentedControl";

const THEME_OPTIONS: readonly SegmentOption<ThemePreference>[] = [
  { value: "system", label: "Device" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/**
 * The theme choice (Device, Light, Dark) as a segmented control, for the footer
 * and the account bottom sheet. Inside a dropdown menu use `ThemeMenuItems`.
 *
 * @param props - Component props
 * @param props.className - Extra classes merged onto the control
 * @returns The picker
 */
export function ThemePicker({ className }: { className?: string }) {
  const { preference, setPreference } = useTheme();
  return (
    <SegmentedControl
      ariaLabel="Theme"
      options={THEME_OPTIONS}
      value={preference}
      onChange={setPreference}
      className={className}
      optionClassName="md:min-h-11"
    />
  );
}

/**
 * The same choice as menu radio items, so it works with a Radix menu's arrow
 * keys. Choosing leaves the menu open so the change can be seen.
 *
 * @returns The "Theme" label and radio group
 */
export function ThemeMenuItems() {
  const { preference, setPreference } = useTheme();
  return (
    <DropdownMenuRadioGroup
      aria-label="Theme"
      value={preference}
      onValueChange={(value) => {
        const option = THEME_OPTIONS.find((o) => o.value === value);
        if (option) setPreference(option.value);
      }}
    >
      <DropdownMenuLabel className="text-xs text-muted-foreground">
        Theme
      </DropdownMenuLabel>
      {THEME_OPTIONS.map((option) => (
        <DropdownMenuRadioItem
          key={option.value}
          value={option.value}
          onSelect={(event) => {
            event.preventDefault();
          }}
          className="h-11 rounded-md text-sm font-semibold"
        >
          {option.label}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}
