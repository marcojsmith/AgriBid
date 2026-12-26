# Spec: efficiency review

## Goal

Reduce critical-path media latency and avoid unnecessary catalogue, bid and background work while retaining auction correctness and public visibility.

## Work packages

| ID  | Outcome                                                                                 |
| --- | --------------------------------------------------------------------------------------- |
| #1  | Prioritize lead media and resize gallery and moderation previews, preserving originals. |
| #2  | Keep active browsing responsive through accumulated closed lots.                        |
| #3  | Separate compact live bid changes from stable lot detail.                               |
| #4  | Page sale cards and reuse sale totals.                                                  |
| #5  | Reuse validated bid state within the mutation.                                          |
| #6  | Improve sign-in readiness and acknowledge pending watch taps.                           |
| #7  | Pilot public HTML and cacheable public content with visibility invalidation.            |
| #8  | Query watch status only for relevant lots.                                              |
| #9  | Refresh engagement from bounded dirty work.                                             |
| #10 | Narrow saved-search alert candidates.                                                   |

## Constraints and acceptance

- Preserve demo data, original photos, auction ordering, keyboard access and reserved dimensions. No paid services, hosting changes or enabling settlement without separate owner approval.
- Test closing and cursor behavior for #2/#4; preserve bid consistency, atomicity and fresh live state for #3/#5; enforce fail-closed public cache visibility and invalidation for #7.
- Compare current-build measurements on an isolated backend; distinguish historical lab observations from current traces and user timings. Validate changes and regressions per package.
- Owner has approved the proposed visible improvements. Paid services, hosting changes and enabling settlement remain separate decisions.
