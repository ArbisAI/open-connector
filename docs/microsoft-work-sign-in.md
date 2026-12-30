# Microsoft work account sign-in

Nexo only supports work or school member accounts for Outlook. Showing the
personal account option first can lead to a failed connection after sign-in.

On a Microsoft 365 connection request, `extra.tenant = "organizations"`
narrows the shared `common` sign-in to work and school accounts. A specific
organization stays restricted to that organization. An app registered only for
consumers needs its configuration corrected. Stored settings and unrelated
sign-ins are unchanged.

A return from Microsoft uses the address saved when sign-in started. If that
address cannot be recovered, the browser gives instructions to return safely.
Only an explicit access denial produces `access_denied`. Mailboxes that Graph
identifies as unavailable to apps get a separate result. Other access failures
stay generic and temporary service failures remain retryable.

Automated tests cover account selection, denial, replay, invalid browser
returns, and simulated mailbox responses. Before rollout, verify the deployed
Microsoft application accepts organizational sign-in. Check a real work
account on web, iOS and Android after the backend and Chat changes are live.
