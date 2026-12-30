# Retrying company connection cleanup

Company cleanup must disconnect local execution immediately and retain enough information to retry provider revocation after a temporary failure. Previously, deleting the connection before revocation lost the only copy of its credential when the provider failed.

Local OAuth credentials are now moved atomically from executable `connections` into `connection_revocations`. The stored value uses the same secret codec as the original connection. It is unavailable through normal connection lookup, listing, execution and refresh. Company cleanup can read it by the original ID, retry revocation and erase it once the provider call succeeds. The table participates in secret-key rotation and explicit runtime data reset.

Staging checks the credential revision and refuses credentials with active remote Trigger subscriptions. A stale refresh or cleanup cannot restore/remove a newly created connection. Providers without revocation support retain the existing local-disconnect behavior; successful local cleanup is not a claim that unsupported provider authorization was revoked. Shared-grant ownership decisions remain the calling company's authority's responsibility.

Apply `0019_connection_revocations.sql` using the existing runtime migration process before deploying this code on PostgreSQL or D1. SQLite applies its normal startup migrations. The missing `0018` is intentional: that number was used by the retired user-mapping migration. No new feature flag is required.

Tests cover retry after a provider failure, exclusion from execution, persistent storage on SQLite/D1/PostgreSQL, stale credential replacement, late refresh, restart, key rotation and active-subscription protection. Live provider revocation remains a manual acceptance check after an authorized deployment. This is a cleanup prerequisite, not the complete account/company deletion workflow.
