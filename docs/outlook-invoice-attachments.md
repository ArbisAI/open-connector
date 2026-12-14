# Outlook invoice attachments

Nexo's Email default can select Outlook. Invoice emails must therefore carry their PDF through Outlook's existing `send_email` action as well as Gmail.

The Outlook action now accepts up to ten attachments with `filename`, `mimeType` and `contentBase64`. The executor validates base64 and requires decoded attachment bytes to total less than 3,000,000. It produces Microsoft Graph `fileAttachment` objects in the same `sendMail` request as the subject, recipients and body. Invalid/oversized attachments fail before any provider request, so a partial invoice is never sent.

The existing request runtime and delegated Mail.Send permission remain unchanged. The connector performs no new default selection; Nexo supplies the selected account. Microsoft Graph's successful response confirms acceptance for sending, not recipient inbox delivery.

The provider tests verify the exact Graph message body and rejection before network activity. `npm run fix-check` validates lint/format/types; build the generated catalog through the normal release workflow. Deploy this support before Chat starts sending invoice attachments through Outlook. Live mailbox delivery and PDF opening remain manual acceptance checks after authorized deployment.

Reference: [Microsoft Graph sendMail](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0).

## Independent release base and checks

This branch includes development `9698080b`, including the already-merged connection-revocation changes. It does not depend on the pending member-removal Backend, Core, Runtime or Chat PRs.

The release also updates the lockfile within existing package ranges for cross-spawn, react-router, source-map-js and Vite, and overrides the pinned transitive ws dependency to compatible patched 8.x. These correct the development dependency-audit failures; obsolete high/critical audit exceptions are removed rather than expanded. The repository formatter also corrects existing WhatsApp audio formatting. Validate the web build and connector tests with the updated lockfile before release.

The full suite exposed existing failures now corrected: the provider-token test uses a frozen clock so it cannot expire with calendar time; Microsoft identity verification loads jose on first use while preserving signature/audience/issuer/nonce checks; Mercado Pago uses plain action names instead of a duplicate union, as required by the provider source guard.

Verification (14 December 2026): `npm run fix-check`, catalog generation and web build passed. The complete connector suite passed 4,099 tests with 20 environment/optional skips. The production audit gate passed with zero high/critical advisories, no accepted exceptions and seven moderate advisories. Live Microsoft delivery/revocation is not verified by these tests.
