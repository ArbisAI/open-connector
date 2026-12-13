# Outlook invoice attachments

Nexo's Email default can select Outlook. Invoice emails must therefore carry their PDF through Outlook's existing `send_email` action as well as Gmail.

The Outlook action now accepts up to ten attachments with `filename`, `mimeType` and `contentBase64`. The executor validates base64 and requires decoded attachment bytes to total less than 3,000,000. It produces Microsoft Graph `fileAttachment` objects in the same `sendMail` request as the subject, recipients and body. Invalid/oversized attachments fail before any provider request, so a partial invoice is never sent.

The existing request runtime and delegated Mail.Send permission remain unchanged. The connector performs no new default selection; Nexo supplies the selected account. Microsoft Graph's successful response confirms acceptance for sending, not recipient inbox delivery.

The provider tests verify the exact Graph message body and rejection before network activity. `npm run fix-check` validates lint/format/types; build the generated catalog through the normal release workflow. Deploy this support before Chat starts sending invoice attachments through Outlook. Live mailbox delivery and PDF opening remain manual acceptance checks after authorized deployment.

Reference: [Microsoft Graph sendMail](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0).
