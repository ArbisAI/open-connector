import type { ResolvedCredential } from "../../core/types.ts";
import type { RuntimeDatabase } from "./runtime-database.ts";

import { describe, expect, it } from "vitest";

const credential: Extract<ResolvedCredential, { authType: "oauth2" }> = {
  authType: "oauth2",
  accessToken: "revocation-test-access",
  refreshToken: "revocation-test-refresh",
  tokenType: "Bearer",
  profile: { accountId: "fixture", displayName: "Fixture", grantedScopes: [] },
  metadata: {},
};

/** Run the cleanup contract against each supported persistent storage backend. */
export function connectionRevocationTests(getDatabase: () => RuntimeDatabase): void {
  describe("pending provider revocation", () => {
    it("preserves a reconnect when cleanup does not revoke the shared provider grant", async () => {
      const store = getDatabase().connectionStore;
      const original = await store.set("example", crypto.randomUUID(), credential);
      const replacement = await store.set("example", original.connectionName, {
        ...credential,
        accessToken: "replacement",
      });
      expect(await store.deleteExact?.(original)).toBe(false);
      expect(await store.getById?.(replacement.id)).toMatchObject({ revision: replacement.revision });
      expect(await store.deleteExact?.(replacement)).toBe(true);
      expect(await store.getById?.(replacement.id)).toBeUndefined();
    });
    it("detaches execution while retaining the credential until cleanup completes", async () => {
      const store = getDatabase().connectionStore;
      const original = await store.set("example", crypto.randomUUID(), credential);
      expect(await store.stageRevocation?.(original)).toBe(true);
      expect(await store.get(original.service, original.connectionName)).toBeUndefined();
      expect(await store.getById?.(original.id)).toBeUndefined();
      expect((await store.list()).some((row) => row.id === original.id)).toBe(false);
      expect(await store.getPendingRevocation?.(original.id)).toMatchObject({ credential });
      expect(await store.stageRevocation?.(original)).toBe(true);
      await store.completeRevocation?.(original.id);
      await store.completeRevocation?.(original.id);
      expect(await store.getPendingRevocation?.(original.id)).toBeUndefined();
    });

    it("does not detach a credential replaced after cleanup selected it", async () => {
      const store = getDatabase().connectionStore;
      const original = await store.set("example", crypto.randomUUID(), credential);
      const replacement = await store.set("example", original.connectionName, {
        ...credential,
        accessToken: "new-token",
      });
      expect(await store.stageRevocation?.(original)).toBe(false);
      expect(await store.getPendingRevocation?.(original.id)).toBeUndefined();
      expect(await store.get(original.service, original.connectionName)).toMatchObject({
        revision: replacement.revision,
      });
    });

    it("does not let cleanup of the old ID remove a newly created connection", async () => {
      const store = getDatabase().connectionStore;
      const original = await store.set("example", crypto.randomUUID(), credential);
      expect(await store.stageRevocation?.(original)).toBe(true);
      const replacement = await store.set("example", original.connectionName, {
        ...credential,
        accessToken: "new-token",
      });
      expect(replacement.id).not.toBe(original.id);
      await store.completeRevocation?.(original.id);
      expect(await store.get(original.service, original.connectionName)).toMatchObject({ id: replacement.id });
    });

    it("rejects a late refresh from restoring the detached connection", async () => {
      const store = getDatabase().connectionStore;
      const original = await store.set("example", crypto.randomUUID(), credential);
      expect(await store.stageRevocation?.(original)).toBe(true);
      expect(
        await store.updateCredential({ ...original, credential: { ...credential, accessToken: "late" } }, true),
      ).toBe(false);
      expect(await store.get(original.service, original.connectionName)).toBeUndefined();
      expect(await store.getPendingRevocation?.(original.id)).toMatchObject({ credential });
    });
  });
}
