# ADR 0020 · South African business days for lot review

- **Status** Accepted
- **Date** 2026-12-01

## Context

AgriBid promises to review a lot within the platform's configured number of business days. A deadline must use South African dates regardless of the administrator's time zone. The existing buyer payment helper skips weekends and retains the time of day. The locked review design counts from the next business day and closes the target day at midnight SAST.

## Decision

Compute South African calendar dates at UTC+2. Generate the recurring holidays in Schedule 1 of the Public Holidays Act for each year, using Gregorian Easter to find Good Friday and Family Day. Add the following Monday when a listed holiday falls on Sunday. Count each local business date once. A review is due through 23:59:59.999 SAST on its target date. [Public Holidays Act, section 2 and Schedule 1](https://www.gov.za/sites/default/files/gcis_document/201409/act36of1994.pdf)

Use the latest `submittedAt` as the start. Dated submissions use the current configured target and sort oldest first, which also puts overdue items first. Legacy lots with no timestamp appear after dated submissions with an unknown date. Report-hidden lots use the same calendar starting from `hiddenByFlagsAt` and appear in a separate group. An explicit null submission token lets staff review those lots while preserving the stale-submission check.

## Consequences

The recurring calendar needs no annual data refresh. One-off holidays proclaimed separately ([issue #458](https://github.com/marcojsmith/AgriBid/issues/458)) are an admin-edited list of up to 50 SAST dates, stored in the `proclaimed_holidays` setting and added to the recurring set. A date listed as proclaimed is taken as entered, with no Sunday to Monday substitution. Review deadlines are not stored, so a change to the list applies to lots already waiting.

**Update 2026-12-22 (owner decision).** The buyer's pay-by date now uses the same calendar, recurring and proclaimed, and keeps the sale's time of day. It is stored when the payment is created, so existing dates and later changes to the list leave it alone.
