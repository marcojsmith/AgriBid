# 0019. Help ticket threads and Messages retirement

Date 2026-11-30. Status accepted.

## Context

The approved Help design gives customers a public FAQ, a private contact form and a conversation with AgriBid. Buyer–seller Messages are retired. The same release includes the admin Support inbox (round 2): open tickets oldest first, a closed tab newest first, the full thread paged backwards, the private photo through the authenticated download, reply, Close ticket and links to the lot and the customer. Grouped FAQ editing follows in H2.

## Decision

- Keep the original request on `supportTickets` and append customer and staff replies to `supportTicketMessages`, indexed by ticket and creation time. This lets older tickets participate without copying or backfilling their first message. Threads open with the newest replies and page backwards. The latest staff reply stays visible when it falls outside that window. An owner read timestamp advances through the staff reply shown. A customer may send ten replies per ten minutes and each ticket accepts up to 200 replies. Closed and resolved tickets are read-only. A new ticket can refer to a closed ticket owned by the same customer.
- Assign a stable reference from a transactional sequence. A legacy ticket gets a deterministic reference from its ID and continues to show its original subject. Internal resolution notes remain in the audit log. New staff replies and closes are audited without copying the private reply text to the audit log.
- Store ticket photos as encrypted ciphertext using the existing document encryption key. The authenticated upload creates the ticket and ownership registry row in one transaction after storage. Only the owner and admins can retrieve the decrypted bytes through the protected HTTP action. The orphan sweep tracks ticket photos.
- Retire peer writes immediately and redirect both legacy Messages routes to protected My tickets. Keep the legacy rows and scoped reads while data retention is decided. Staff replies use a dedicated `support_reply` notification type and link to the ticket. They are never recorded as bid or seller activity; when the bell gains its Bids/Account filter, this type belongs under Account. An all-off state across the three existing push switches opts the user out of support pushes.
- Public FAQs gain permanent slugs and one of four topics. Existing rows keep their answers and receive stable metadata. Run the internal migration once after deploying the backend to populate metadata and publish the missing approved Help answers. The migration adopts exact matches, unpublishes superseded seed text, assigns unique orders and records completion to respect subsequent deletions.

## Rollout

Deploy the Convex schema and functions before publishing the updated frontend, then run `bunx convex run faq:migrateHelpFaqs '{}'` against that deployment. Subsequent batches are scheduled by the migration. The ticket photo HTTP origin must be configured through the existing `VITE_CONVEX_SITE_URL` and `DOCUMENT_ENCRYPTION_KEY` settings.

The locked-out contact line is hidden until Business Info has a dedicated support email. H2 owns grouped FAQ editing.
