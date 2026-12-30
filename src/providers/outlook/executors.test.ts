import type { ExecutionContext, ResolvedCredential } from "../../core/types.ts";
import type { PreparedAction } from "../approval.ts";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { executeAction } from "../../core/execution.ts";
import { setDefaultGuardedFetchDnsLookup } from "../../core/guarded-fetch.ts";
import { approvalInputHash, isPreparedAction } from "../approval.ts";
import { provider } from "./definition.ts";
import { executors, outlookJsonRequest } from "./executors.ts";

// The allowlist runs before any fetch, so whether the fetcher was
// called tells which side of it a URL landed on.
function recordingFetcher(calls: string[]): typeof fetch {
  return (async (input: string | URL | Request) => {
    calls.push(String(input));
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

describe("outlook nextLink path allowlist", () => {
  it("accepts Graph's parenthesized folder-scoped continuation URL", async () => {
    // Real wire shape, id elided.
    const calls: string[] = [];
    await outlookJsonRequest(
      "https://graph.microsoft.com/v1.0/me/mailFolders('AQMkADAwATM3ZmYtRFRM')/messages?%24select=id&%24top=2&%24skiptoken=RFRM9",
      { accessToken: "test-token", fetcher: recordingFetcher(calls) },
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("/v1.0/me/mailFolders('AQMkADAwATM3ZmYtRFRM')/messages");
  });

  it("accepts the unscoped messages URL and the slash-form folder URL", async () => {
    for (const url of [
      "https://graph.microsoft.com/v1.0/me/messages?%24top=2&%24skiptoken=RFRM9",
      "https://graph.microsoft.com/v1.0/me/mailFolders/AQMkADAwATM3ZmYtRFRM/messages?%24top=2",
    ]) {
      const calls: string[] = [];
      await outlookJsonRequest(url, { accessToken: "test-token", fetcher: recordingFetcher(calls) });
      expect(calls).toHaveLength(1);
    }
  });

  it("accepts the delta continuation URLs on both folder-scoped message-collection shapes", async () => {
    for (const url of [
      "https://graph.microsoft.com/v1.0/me/mailFolders('AQMkADAwATM3ZmYtRFRM')/messages/delta?%24skiptoken=RFRM9",
      "https://graph.microsoft.com/v1.0/me/mailFolders/AQMkADAwATM3ZmYtRFRM/messages/delta?%24deltatoken=RFRM9",
    ]) {
      const calls: string[] = [];
      await outlookJsonRequest(url, { accessToken: "test-token", fetcher: recordingFetcher(calls) });
      expect(calls).toHaveLength(1);
      expect(calls[0]).toContain("/messages/delta?");
    }
  });

  it("rejects a delta suffix on anything but a folder's message collection", async () => {
    for (const url of [
      "https://graph.microsoft.com/v1.0/me/messages/delta?%24deltatoken=RFRM9",
      "https://graph.microsoft.com/v1.0/me/contacts/delta",
      "https://graph.microsoft.com/v1.0/me/delta",
      "https://graph.microsoft.com/v1.0/me/mailFolders/delta",
      "https://graph.microsoft.com/v1.0/me/mailFolders/AQMkADAwATM3ZmYtRFRM/delta",
      "https://graph.microsoft.com/v1.0/me/mailFolders/AQMkADAwATM3ZmYtRFRM/messages/delta/delta",
      "https://graph.microsoft.com/v1.0/me/mailFolders('')/messages/delta",
    ]) {
      const calls: string[] = [];
      await expect(
        outlookJsonRequest(url, { accessToken: "test-token", fetcher: recordingFetcher(calls) }),
      ).rejects.toThrow("nextLink does not target an allowed Microsoft Graph endpoint");
      expect(calls).toHaveLength(0);
    }
  });

  it("rejects foreign hosts, non-mail Graph paths, http downgrades, and an empty parenthesized id", async () => {
    for (const url of [
      "https://evil.example.com/v1.0/me/messages",
      "https://graph.microsoft.com/v1.0/me/events",
      "http://graph.microsoft.com/v1.0/me/messages",
      "https://graph.microsoft.com/v1.0/me/mailFolders('')/messages",
    ]) {
      const calls: string[] = [];
      await expect(
        outlookJsonRequest(url, { accessToken: "test-token", fetcher: recordingFetcher(calls) }),
      ).rejects.toThrow();
      expect(calls).toHaveLength(0);
    }
  });

  it("accepts the mail-folder listing URL under the mailFolders policy", async () => {
    const calls: string[] = [];
    await outlookJsonRequest("https://graph.microsoft.com/v1.0/me/mailFolders?%24top=10&%24skiptoken=RFRM9", {
      accessToken: "test-token",
      fetcher: recordingFetcher(calls),
      absoluteUrlPolicy: "mailFolders",
    });
    expect(calls).toHaveLength(1);
  });

  it("preserves the Outlook-specific guidance for inefficient filters", async () => {
    const fetcher = (async () =>
      Response.json(
        { error: { code: "InefficientFilter", message: "The restriction is invalid." } },
        { status: 400 },
      )) as typeof fetch;

    await expect(outlookJsonRequest("me/messages", { accessToken: "test-token", fetcher })).rejects.toThrow(
      "include every orderby property in filter",
    );
  });
});

const credential: Extract<ResolvedCredential, { authType: "oauth2" }> = {
  authType: "oauth2",
  accessToken: "outlook-token",
  tokenType: "Bearer",
  profile: { accountId: "outlook-user", displayName: "Outlook User", grantedScopes: [] },
  metadata: {},
};

describe("outlook list_messages delta", () => {
  beforeEach(() => setDefaultGuardedFetchDnsLookup(null));

  afterEach(() => {
    setDefaultGuardedFetchDnsLookup(undefined);
    vi.unstubAllGlobals();
  });

  it("lists a folder through messages/delta and returns the deltaLink with raw rows", async () => {
    const deltaLink =
      "https://graph.microsoft.com/v1.0/me/mailFolders('AQMkADAwATM3ZmYtRFRM')/messages/delta?%24deltatoken=RFRM9";
    let request: Request | undefined;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      request = input instanceof Request ? input : new Request(input, init);
      return Response.json({
        value: [
          { id: "msg-1", subject: "Hello" },
          { id: "msg-2", "@removed": { reason: "deleted" } },
        ],
        "@odata.deltaLink": deltaLink,
      });
    });

    const result = await execute("list_messages", {
      mailFolderId: "AQMkADAwATM3ZmYtRFRM",
      delta: true,
      select: ["id", "subject"],
    });

    expect(result).toEqual({
      ok: true,
      output: {
        messages: [
          { id: "msg-1", subject: "Hello" },
          { id: "msg-2", "@removed": { reason: "deleted" } },
        ],
        nextLink: null,
        deltaLink,
      },
    });
    expect(request?.url).toContain("/v1.0/me/mailFolders/AQMkADAwATM3ZmYtRFRM/messages/delta?");
    expect(request?.url).toContain("%24select=id%2Csubject");
    expect(request?.headers.get("authorization")).toBe("Bearer outlook-token");
  });

  it("reports an in-round nextLink with deltaLink null until the round completes", async () => {
    const nextLink =
      "https://graph.microsoft.com/v1.0/me/mailFolders('AQMkADAwATM3ZmYtRFRM')/messages/delta?%24skiptoken=RFRM9";
    let request: Request | undefined;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      request = input instanceof Request ? input : new Request(input, init);
      return Response.json({ value: [{ id: "msg-1" }], "@odata.nextLink": nextLink });
    });

    const result = await execute("list_messages", { mailFolderId: "AQMkADAwATM3ZmYtRFRM", delta: true });

    expect(result).toEqual({ ok: true, output: { messages: [{ id: "msg-1" }], nextLink, deltaLink: null } });
    expect(request?.url).toBe("https://graph.microsoft.com/v1.0/me/mailFolders/AQMkADAwATM3ZmYtRFRM/messages/delta");
  });

  it("rejects delta without a mail folder before any fetch", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    const result = await execute("list_messages", { delta: true });

    expect(result).toMatchObject({
      ok: false,
      error: { code: "invalid_input", message: "mailFolderId is required when delta is true." },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("honours a deltaLink follow-up as the request URL, ignoring the listing query inputs", async () => {
    const deltaLink =
      "https://graph.microsoft.com/v1.0/me/mailFolders('AQMkADAwATM3ZmYtRFRM')/messages/delta?%24deltatoken=RFRM9";
    let request: Request | undefined;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      request = input instanceof Request ? input : new Request(input, init);
      return Response.json({ value: [], "@odata.deltaLink": `${deltaLink}0` });
    });

    const result = await execute("list_messages", { deltaLink, top: 5, bodyContentType: "text" });

    expect(result).toEqual({ ok: true, output: { messages: [], nextLink: null, deltaLink: `${deltaLink}0` } });
    expect(request?.url).toBe(deltaLink);
    expect(request?.headers.get("prefer")).toBe('outlook.body-content-type="text"');
  });

  it("rejects a deltaLink outside the message allowlist before any fetch", async () => {
    for (const deltaLink of [
      "https://graph.microsoft.com/v1.0/me/contacts/delta?%24deltatoken=RFRM9",
      "https:me/drive/root/children",
    ]) {
      const fetch = vi.fn();
      vi.stubGlobal("fetch", fetch);

      const result = await execute("list_messages", { deltaLink });

      expect(result).toMatchObject({ ok: false, error: { code: "invalid_input" } });
      expect(fetch).not.toHaveBeenCalled();
    }
  });

  it("keeps the plain listing shape, with deltaLink null", async () => {
    let request: Request | undefined;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      request = input instanceof Request ? input : new Request(input, init);
      return Response.json({ value: [{ id: "msg-1" }] });
    });

    const result = await execute("list_messages", { top: 1 });

    expect(result).toEqual({ ok: true, output: { messages: [{ id: "msg-1" }], nextLink: null, deltaLink: null } });
    expect(request?.url).toBe("https://graph.microsoft.com/v1.0/me/messages?%24top=1");
  });
});

async function execute(
  actionName: string,
  input: Record<string, unknown>,
  approval?: ExecutionContext["approval"],
  scopes: string[] = [],
) {
  const context: ExecutionContext = {
    approval,
    async getCredential(service) {
      expect(service).toBe("outlook");
      return { ...credential, profile: { ...credential.profile, grantedScopes: scopes } };
    },
  };
  return executeAction(
    provider.actions.find((action) => action.name === actionName)!,
    executors[`outlook.${actionName}`],
    input,
    context,
  );
}

describe("Outlook invoice attachments", () => {
  beforeEach(() => setDefaultGuardedFetchDnsLookup(null));
  afterEach(() => {
    setDefaultGuardedFetchDnsLookup(undefined);
    vi.unstubAllGlobals();
  });

  it("sends a PDF in the same Graph message as its subject, body and recipient", async () => {
    const requests: Request[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push(input instanceof Request ? input : new Request(input, init));
      return new Response(null, { status: 202 });
    });
    const result = await execute("send_email", {
      subject: "Invoice 12",
      body: "Please find your invoice attached.",
      toRecipients: ["buyer@example.test"],
      attachments: [{ filename: "invoice.pdf", mimeType: "application/pdf", contentBase64: "JVBERi0=" }],
    });
    expect(result.ok).toBe(true);
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe("https://graph.microsoft.com/v1.0/me/sendMail");
    expect(await requests[0].json()).toMatchObject({
      message: {
        subject: "Invoice 12",
        toRecipients: [{ emailAddress: { address: "buyer@example.test" } }],
        attachments: [
          {
            "@odata.type": "#microsoft.graph.fileAttachment",
            name: "invoice.pdf",
            contentType: "application/pdf",
            contentBytes: "JVBERi0=",
          },
        ],
      },
    });
  });

  it("rejects malformed attachment bytes without sending a partial invoice", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const result = await execute("send_email", {
      subject: "Invoice",
      body: "Invoice",
      toRecipients: ["buyer@example.test"],
      attachments: [{ filename: "invoice.pdf", mimeType: "application/pdf", contentBase64: "not base64!" }],
    });
    expect(result.ok).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

it("rejects a large file without draft permissions before sending", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  try {
    const result = await execute("send_email", {
      subject: "Invoice",
      body: "Invoice",
      toRecipients: ["buyer@example.test"],
      attachments: [
        {
          filename: "invoice.pdf",
          mimeType: "application/pdf",
          contentBase64: Buffer.alloc(3000000).toString("base64"),
        },
      ],
    });
    expect(result.ok).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

describe("reviewed Outlook attachments", () => {
  const scopes = ["Mail.Send", "Mail.ReadWrite"];
  const inputFor = (size: number) => ({
    subject: "Invoice",
    body: "Attached",
    toRecipients: ["buyer@example.test"],
    attachments: [
      { filename: "scan.pdf", mimeType: "application/pdf", contentBase64: Buffer.alloc(size, 9).toString("base64") },
    ],
  });
  beforeEach(() => setDefaultGuardedFetchDnsLookup(null));
  afterEach(() => {
    setDefaultGuardedFetchDnsLookup(undefined);
    vi.unstubAllGlobals();
  });
  it.each([2_999_999, 3_000_000, 10 * 1024 * 1024])("reviews and sends exactly %i bytes", async (size) => {
    const input = inputFor(size);
    const calls: string[] = [];
    const uploadUrl = "https://outlook.office.com/upload?sig=private";
    let offset = 0;
    let interrupted = false;
    vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(url, init);
      const path = new URL(request.url).pathname;
      calls.push(path);
      if (path.endsWith("/sendMail")) {
        const mail = await request.json();
        expect(mail.message.attachments[0].contentBytes).toBe(input.attachments[0].contentBase64);
        offset = size;
        return new Response(null, { status: 202 });
      }
      if (path.endsWith("/messages")) {
        expect(await request.json()).not.toHaveProperty("attachments");
        return Response.json({ id: "draft" });
      }
      if (path.endsWith("/createUploadSession")) {
        expect(await request.json()).toMatchObject({ AttachmentItem: { name: "scan.pdf", size } });
        return Response.json({ uploadUrl, nextExpectedRanges: ["0"] });
      }
      if (path === "/upload") {
        expect(request.headers.has("authorization")).toBe(false);
        if (request.method === "GET") return Response.json({ nextExpectedRanges: [String(offset)] });
        const bytes = Buffer.from(await request.arrayBuffer());
        expect(bytes.length).toBeLessThan(4_000_000);
        expect(request.headers.get("content-range")).toBe(
          "bytes " + offset + "-" + (offset + bytes.length - 1) + "/" + size,
        );
        expect(bytes.equals(Buffer.alloc(bytes.length, 9))).toBe(true);
        offset += bytes.length;
        if (offset === size) return new Response(null, { status: 201 });
        if (!interrupted) {
          interrupted = true;
          throw new Error("lost range response");
        }
        return Response.json({ nextExpectedRanges: [String(offset)] });
      }
      expect(path).toBe("/v1.0/me/messages/draft/send");
      expect(offset).toBe(size);
      return new Response(null, { status: 202 });
    });
    const actionId = "outlook.send_email";
    const preview = await execute("send_email", input, { mode: "prepare", actionId }, scopes);
    expect(preview.ok).toBe(true);
    expect(calls).toHaveLength(0);
    const prepared = {
      ...(preview.output as PreparedAction),
      version: 1 as const,
      actionId,
      connectionId: "outlook",
      inputHash: approvalInputHash(input),
    };
    expect(isPreparedAction(prepared)).toBe(true);
    const mismatch = await execute("send_email", inputFor(size - 1), { mode: "execute", prepared }, scopes);
    expect(mismatch.ok).toBe(false);
    expect(calls).toHaveLength(0);
    const result = await execute("send_email", input, { mode: "execute", prepared }, scopes);
    expect(result).toMatchObject({ ok: true });
    expect(offset).toBe(size);
    expect(calls.filter((path) => path.endsWith("/sendMail") || path.endsWith("/send"))).toHaveLength(1);
  });
  it.each(["https://outlook.office.com.example.test/secret", "https://outlook.office.com/secret"])(
    "never sends after invalid or interrupted upload %s",
    async (uploadUrl) => {
      const calls: string[] = [];
      vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(url, init);
        calls.push(request.method + " " + request.url);
        if (request.url.endsWith("/messages")) return Response.json({ id: "draft" });
        if (request.url.endsWith("/createUploadSession"))
          return Response.json({ uploadUrl, nextExpectedRanges: ["0"] });
        if (request.method === "DELETE") return new Response(null, { status: 204 });
        return new Response(null, { status: 302, headers: { location: "https://example.test/wrong" } });
      });
      const result = await execute("send_email", inputFor(3_000_000), undefined, scopes);
      expect(result.ok).toBe(false);
      expect(JSON.stringify(result)).not.toContain("secret");
      expect(calls.at(-1)).toBe("DELETE https://graph.microsoft.com/v1.0/me/messages/draft");
      expect(calls.join(" ")).not.toMatch(/example\.test|\/send/u);
    },
  );
  it("does not repeat a send or delete the draft when Outlook loses the final response", async () => {
    const methods: string[] = [];
    vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(url, init);
      methods.push(request.method);
      if (request.url.endsWith("/messages")) return Response.json({ id: "draft" });
      if (request.url.endsWith("/createUploadSession"))
        return Response.json({ uploadUrl: "https://outlook.office.com/upload", nextExpectedRanges: ["0"] });
      if (request.method === "PUT") return new Response(null, { status: 201 });
      throw new Error("lost response");
    });
    const result = await execute("send_email", inputFor(3_000_000), undefined, scopes);
    expect(result.ok).toBe(false);
    expect(methods).toEqual(["POST", "POST", "PUT", "POST"]);
  });
  it("rejects more than 10 MiB before writing", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    expect((await execute("send_email", inputFor(10 * 1024 * 1024 + 1), undefined, scopes)).ok).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
