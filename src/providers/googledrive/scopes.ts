import { googleIdentityScopes } from "../googleads/scopes.ts";

export const googleDriveReadonlyScope = "https://www.googleapis.com/auth/drive.readonly";
export const googleDriveMetadataReadonlyScope = "https://www.googleapis.com/auth/drive.metadata.readonly";
export const googleDriveFullScope = "https://www.googleapis.com/auth/drive";

export const googledriveReadScopes: string[] = [googleDriveReadonlyScope, googleDriveMetadataReadonlyScope];
export const googledriveWriteScopes: string[] = [googleDriveFullScope];

/**
 * Scopes a SERVICE ACCOUNT token is minted for, and the proxy's scopes. Unchanged:
 * a domain-wide-delegation grant lists these exact scopes in the Workspace admin
 * console, so this list cannot grow without breaking existing service accounts.
 */
export const googledriveOAuthScopes: string[] = [
  googleDriveReadonlyScope,
  googleDriveMetadataReadonlyScope,
  googleDriveFullScope,
];

/**
 * The menu a user OAuth authorization may request. Identity scopes let the
 * connection prove which Google account it belongs to, so a caller can keep Drive
 * on the same account as Gmail and Calendar. They are not in googledriveOAuthScopes,
 * so a service-account mint stays unchanged.
 */
export const googledriveAuthorizableScopes: string[] = [...googledriveOAuthScopes, ...googleIdentityScopes];

/** Read-only by default: a caller must name the full Drive scope to request write access. */
export const googledriveDefaultSelectedScopes: ReadonlySet<string> = new Set([
  ...googledriveReadScopes,
  ...googleIdentityScopes,
]);
