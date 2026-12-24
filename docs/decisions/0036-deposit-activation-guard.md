# 0036 - Registration deposit activation guard

Date: 2026-12-24 | Status: Accepted

## Context

Registration deposits and won-lot payments both use the EFT details stored in Admin. An admin could enable deposits without complete banking details or clear a bank field while deposits were on. Legacy settings can have incomplete bank details or no deposit toggle at all.

## Decision

- An absent or malformed `deposit_enabled` setting retains the legacy required behavior. The toggle guard applies to explicit saves. Changing the fallback would release buyers for bidding without running the disable mutation that records their registration clearance. Seeding leaves the toggle to Admin and preserves existing settings.
- While deposits are off, admins can save bank details in stages. Enabling deposits requires all four fields with valid formatting. Saving bank details while deposits are on also requires all four fields. Both checks run in the same transactions as their writes and read the settings the other transaction changes. An admin can always turn deposits off or supply a complete account to repair legacy settings.
- Registration and won-lot payment screens use the same account validation. When the account is unavailable they offer the configured WhatsApp or telephone, then Help. Buyers who already paid with separately verified details can still report the payment. After deposits are disabled, buyers with an existing awaiting reference can report it without seeing EFT instructions. Refunded deposits cannot be reported while the requirement is off.

## Operations

On an unconfigured deployment, save the deposit requirement as off in Admin before staging bank details. A missing row still requires deposits through the legacy fallback. Before switching deposits on, verify the receiving account and save all four bank fields. Activation validates fields and formatting. Existing deployments require no settings write or backfill for this release.
