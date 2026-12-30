# Independent connector sign-ins for Nexo members

Two people at the same company can connect at the same time. Nexo uses a shared service identity to reach open-connector, so that identity alone cannot distinguish the members. Starting a local Google, Microsoft, OneDrive or Mercado Pago sign-in leaves other pending requests intact. Expiration still applies.

ArbisChat tracks progress. The prd_backend service checks membership and account ownership before it requests cancellation. The provider route checks the request identifier, owner and service together. A cancellation that wins the race with a callback prevents credential storage. If the callback finished first, the backend can discard the unclaimed credential without revoking the member's other connections.

An explicit denial and a provider failure have distinct outcomes. API key setup is unchanged. Deploy this version before the matching prd_backend and ArbisChat changes.

Automated tests cover overlapping member requests, cancellation during authorization and different failure reasons. For manual verification, start two Mercado Pago sign-ins for different Nexo members. Cancel one and complete the other. Confirm each person sees only their own result.
