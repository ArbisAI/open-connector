# Outlook invoice attachments

Nexo's Email default can select Outlook. Invoice emails must therefore carry their PDF through Outlook's existing `send_email` action as well as Gmail.

For Outlook, up to ten attachments under 3,000,000 bytes in total use the normal sendMail request. One attachment from 3,000,000 bytes through 10 MiB uses Microsoft’s draft upload flow. This covers scanned invoices accepted by Nexo. It requires Mail.Send and Mail.ReadWrite. Invalid content, excessive size, and insufficient permissions stop the operation before creating a draft.

The gateway prepares a review containing the sender’s message and a SHA-256 fingerprint of each attachment. The fingerprint identifies the exact bytes without placing a second copy into the 1 MiB approval record. Execution verifies the reviewed content before any send. Gmail already accepts PDFs. Its large base64 invoice path now uses the same principle so the approval record remains small while the original file is available in the preview.

For a large Outlook file, the connector creates one draft, requests an upload session and uploads sequential ranges. It sends only when Microsoft confirms the final range. A lost range response triggers one progress check against that same session. The temporary upload URL stays in memory, accepts only HTTPS Outlook hosts and never receives a bearer token. Redirects are refused. An incomplete upload triggers a best-effort draft deletion. After the final send starts, a lost reply never triggers a second send or deletion.

Automated cases cover 2,999,999 and 3,000,000 bytes, 10 MiB, oversized files, changed approvals, missing permissions, interrupted transfers, redirects, and uncertain sends. Test the final attachment and sender with live Gmail and Outlook mailboxes after authorized deployment. Microsoft’s acceptance for sending does not prove inbox delivery.

See [Microsoft Graph large attachments](https://learn.microsoft.com/en-us/graph/outlook-large-attachments) and [sendMail](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0).

## Independent release base and checks

This branch includes development `9698080b`, including the already-merged connection-revocation changes. It does not depend on the pending member-removal Backend, Core, Runtime or Chat PRs.

The release also updates the lockfile within existing package ranges for cross-spawn, react-router, source-map-js and Vite, and overrides the pinned transitive ws dependency to compatible patched 8.x. These correct the development dependency-audit failures; obsolete high/critical audit exceptions are removed rather than expanded. The repository formatter also corrects existing WhatsApp audio formatting. Validate the web build and connector tests with the updated lockfile before release.

The full suite exposed existing failures now corrected: the provider-token test uses a frozen clock so it cannot expire with calendar time; Microsoft identity verification loads jose on first use while preserving signature/audience/issuer/nonce checks; Mercado Pago uses plain action names instead of a duplicate union, as required by the provider source guard.

Verification (14 December 2026): `npm run fix-check`, catalog generation and web build passed. The complete connector suite passed 4,099 tests with 20 environment/optional skips. The production audit gate passed with zero high/critical advisories, no accepted exceptions and seven moderate advisories. Live Microsoft delivery/revocation is not verified by these tests.
