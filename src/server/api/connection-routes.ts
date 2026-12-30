import type { ConnectionService } from "../../connection-service.ts";
import type { OAuthFlowService } from "../../oauth/oauth-flow-service.ts";
import type { SaasOAuthService } from "../../saas/saas-oauth-service.ts";
import type { z } from "zod";

import { Hono } from "hono";
import { ConnectionError } from "../../connection-service.ts";
import { OAuthClientConfigError } from "../../oauth/oauth-client-config-service.ts";
import { OAuthFlowError } from "../../oauth/oauth-flow-service.ts";
import { SaasError } from "../../saas/saas-client.ts";
import { hasAdminBearer } from "./auth.ts";
import { readJsonBody, HttpRequestError } from "./http-utils.ts";
import {
  connectionManagementFailure,
  serializeManagedConnection,
  writeRuntimeSuccess,
  writeRuntimeFailure,
} from "./runtime-api.ts";

interface ConnectionRoutesOptions {
  connections: ConnectionService;
  oauthFlow: OAuthFlowService;
  saasOAuth?: SaasOAuthService;
}

/** Personal connection management. Authentication runs in the parent app. */
export function createConnectionRoutes({ connections, oauthFlow, saasOAuth }: ConnectionRoutesOptions): Hono {
  const app = new Hono();
  // The local runtime has one administrator principal, including its bearer and browser sessions.
  const owner = "local-admin";
  app.onError((error, context) => {
    if (error instanceof SaasError) {
      if (error.retryAfter) context.header("Retry-After", error.retryAfter);
      return writeRuntimeFailure(context, {
        status: error.status,
        errorCode: error.code,
        message: error.message,
        data: error.connectionRequestId ? { connectionRequestId: error.connectionRequestId } : undefined,
      });
    }
    if (
      error instanceof ConnectionError ||
      error instanceof OAuthFlowError ||
      error instanceof OAuthClientConfigError
    ) {
      return writeRuntimeFailure(context, connectionManagementFailure(error));
    }
    throw error;
  });
  app.get("/connections", async (context) => {
    const { connectionStatusInput } = await import("./connection-input.ts");
    const status = parseBody(connectionStatusInput, context.req.query("status"));
    const apps = (await connections.listManagedConnections()).map(serializeManagedConnection);
    return writeRuntimeSuccess(context, status ? apps.filter((app) => app.status === status) : apps);
  });
  app.get("/connections/by-alias/:service/:alias", async (context) => {
    return writeRuntimeSuccess(
      context,
      serializeManagedConnection(
        await connections.getManagedConnectionByAlias(context.req.param("service"), context.req.param("alias")),
      ),
    );
  });
  app.get("/connections/by-id/:appId", async (context) => {
    return writeRuntimeSuccess(
      context,
      serializeManagedConnection(await connections.getManagedConnection(context.req.param("appId"))),
    );
  });
  app.delete("/connections/by-id/:appId", async (context) => {
    const connection = await connections.getStoredConnection(context.req.param("appId"));
    await connections.disconnect(connection.service, connection.connectionName);
    return writeRuntimeSuccess(context, null);
  });
  app.post("/connections/by-id/:appId/company-cleanup", async (context) => {
    if (!hasAdminBearer(context))
      return writeRuntimeFailure(context, {
        status: 403,
        errorCode: "forbidden",
        message: "An administrator bearer is required.",
      });
    const body = await readJsonBody(context);
    await connections.disconnectForCompany(context.req.param("appId"), body.revoke === true);
    return writeRuntimeSuccess(context, null);
  });
  app.post("/connection-requests/:connectionRequestId/cancel", async (context) => {
    if (!hasAdminBearer(context))
      return writeRuntimeFailure(context, {
        status: 403,
        errorCode: "forbidden",
        message: "An administrator bearer is required.",
      });
    const { service } = await readJsonBody(context);
    if (typeof service !== "string" || !service) throw new HttpRequestError("invalid_input", "A service is required.");
    const result = await oauthFlow.cancelConnectionRequest(context.req.param("connectionRequestId"), owner, service);
    if (!result)
      return writeRuntimeFailure(context, {
        status: 404,
        errorCode: "connection_request_not_found",
        message: "Connection request not found.",
      });
    return writeRuntimeSuccess(context, result);
  });
  app.get("/connection-requests/:connectionRequestId", async (context) => {
    const id = context.req.param("connectionRequestId");
    const request =
      saasOAuth && hasAdminBearer(context)
        ? await saasOAuth.sync(id, owner, context.req.raw.signal)
        : await oauthFlow.getConnectionRequest(id, owner);
    if (!request)
      return writeRuntimeFailure(context, {
        status: 404,
        errorCode: "connection_request_not_found",
        message: "Connection request not found.",
      });
    return writeRuntimeSuccess(context, request);
  });
  app.post("/connections/by-id/:appId/google-account", async (context) => {
    if (!hasAdminBearer(context))
      return writeRuntimeFailure(context, {
        status: 403,
        errorCode: "forbidden",
        message: "An administrator bearer is required.",
      });
    const body = await readJsonBody(context);
    if ((body.service !== "gmail" && body.service !== "googlecalendar") || typeof body.email !== "string")
      throw new HttpRequestError("invalid_input", "A service and expected email are required.");
    const { materializeGoogleAccount } = await import("../../oauth/google-workspace.ts");
    const child = await materializeGoogleAccount(connections, context.req.param("appId"), body.service, body.email);
    return writeRuntimeSuccess(context, child ? serializeManagedConnection(child) : null);
  });
  app.get("/connections/by-id/:appId/microsoft-accounts", async (context) => {
    if (!hasAdminBearer(context))
      return writeRuntimeFailure(context, {
        status: 403,
        errorCode: "forbidden",
        message: "An administrator bearer is required.",
      });
    const children = [];
    for (const service of ["outlook", "outlook_calendar"]) {
      try {
        children.push(
          serializeManagedConnection(
            await connections.getManagedConnectionByAlias(
              service,
              `microsoft-${context.req.param("appId")}-${service}`,
            ),
          ),
        );
      } catch (error) {
        if (!(error instanceof ConnectionError) || error.code !== "connection_not_found") throw error;
      }
    }
    return writeRuntimeSuccess(context, children);
  });
  app.post("/connections/by-id/:appId/microsoft-account", async (context) => {
    if (!hasAdminBearer(context))
      return writeRuntimeFailure(context, {
        status: 403,
        errorCode: "forbidden",
        message: "An administrator bearer is required.",
      });
    const body = await readJsonBody(context);
    if ((body.service !== "outlook" && body.service !== "outlook_calendar") || typeof body.subject !== "string")
      throw new HttpRequestError("invalid_input", "A service and expected Microsoft identity are required.");
    const { materializeMicrosoftAccount } = await import("../../oauth/microsoft-workspace.ts");
    const child = await materializeMicrosoftAccount(
      connections,
      context.req.param("appId"),
      body.service,
      body.subject,
    );
    return writeRuntimeSuccess(context, serializeManagedConnection(child));
  });
  for (const reconnect of [false, true]) {
    const path = reconnect ? "/connections/by-id/:appId/connect" : "/connections/:service/connect";
    app.post(path, async (context) => {
      const { oauthConnectionInput } = await import("./connection-input.ts");
      const input = parseBody(oauthConnectionInput, await readJsonBody(context));
      const target = reconnect ? await connections.getStoredConnection(context.req.param("appId")!) : undefined;
      return writeRuntimeSuccess(
        context,
        await oauthFlow.startConnectionRequest({
          ...input,
          service: target?.service ?? context.req.param("service")!,
          owner,
          signal: context.req.raw.signal,
          target,
        }),
      );
    });
    for (const authType of ["api-key", "custom-credential"]) {
      app.post(`${path}/${authType}`, async (context) => {
        const { apiKeyConnectionInput, customConnectionInput } = await import("./connection-input.ts");
        const body = await readJsonBody(context);
        const target = reconnect ? await connections.getStoredConnection(context.req.param("appId")!) : undefined;
        if (
          target &&
          (target.source === "saas" ||
            target.credential.authType !== (authType === "api-key" ? "api_key" : "custom_credential"))
        ) {
          throw new ConnectionError("unsupported_auth_type", "The connection uses a different credential type.");
        }
        const service = target?.service ?? context.req.param("service")!;
        const options = {
          connectionName: target?.connectionName ?? crypto.randomUUID(),
          expectedConnection: target,
          signal: context.req.raw.signal,
        };
        let summary;
        if (authType === "api-key") {
          const input = parseBody(apiKeyConnectionInput, body);
          if (target && input.connectionName && input.connectionName !== target.connectionName)
            throw new ConnectionError(
              "connection_not_found",
              "Connection alias does not match the selected connection.",
            );
          summary = await connections.connectWithApiKey(service, {
            ...options,
            connectionName: target?.connectionName ?? input.connectionName ?? options.connectionName,
            values: { ...input.extra, apiKey: input.apiKey },
            comment: input.comment,
          });
        } else {
          const input = parseBody(customConnectionInput, body);
          summary = await connections.connectWithCustomCredential(service, {
            ...options,
            values: input.values,
            comment: input.comment,
          });
        }
        return writeRuntimeSuccess(
          context,
          serializeManagedConnection(await connections.getManagedConnection(summary.id)),
        );
      });
    }
  }
  return app;
}

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success)
    throw new HttpRequestError(
      "invalid_input",
      parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "),
    );
  return parsed.data;
}
