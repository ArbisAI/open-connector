import type { ResolvedCredential } from "../../core/types.ts";
import type { ProviderFetch } from "../provider-runtime.ts";

import { Buffer } from "node:buffer";
import { sha256Hex } from "../../core/aws-sigv4.ts";
import { optionalString } from "../../core/cast.ts";
import {
  providerInputError,
  ProviderRequestError,
  readProviderJsonBody,
  requiredResponseRecord,
} from "../provider-runtime.ts";
import { microsoftGraphJson, microsoftGraphRequest } from "./microsoft-graph.ts";

interface FileAttachment {
  name: string;
  contentType: string;
  contentBytes: string;
}

const chunkBytes = 10 * 320 * 1024;
const sendUrl = "https://graph.microsoft.com/v1.0/me/sendMail";

function nextOffset(value: unknown, size: number) {
  const ranges = requiredResponseRecord(value, "Outlook upload session").nextExpectedRanges;
  const start = Array.isArray(ranges) && ranges.length === 1 ? optionalString(ranges[0]) : undefined;
  if (!start || !/^\d+-?$/u.test(start)) throw new Error();
  const offset = Number.parseInt(start, 10);
  if (offset >= size) throw new Error();
  return offset;
}

async function uploadFile(
  session: Record<string, unknown>,
  bytes: Buffer,
  fetcher: ProviderFetch,
  signal: AbortSignal,
) {
  const url = new URL(optionalString(session.uploadUrl) ?? "");
  if (
    !["https://outlook.office.com", "https://outlook.office365.com"].includes(url.origin) ||
    url.username ||
    url.password ||
    url.hash
  )
    throw new Error();
  let offset = nextOffset(session, bytes.length);
  if (offset !== 0) throw new Error();
  let resumed = false;
  const progress = async (response: Response) => {
    if (response.status !== 200) throw new Error();
    return nextOffset(
      await readProviderJsonBody(response, { emptyBody: null, invalidJsonMessage: "Invalid upload progress" }),
      bytes.length,
    );
  };
  while (offset < bytes.length) {
    const end = Math.min(offset + chunkBytes, bytes.length);
    let response: Response;
    try {
      response = await fetcher(url, {
        method: "PUT",
        signal,
        redirect: "manual",
        headers: {
          "content-type": "application/octet-stream",
          "content-length": String(end - offset),
          "content-range": "bytes " + offset + "-" + (end - 1) + "/" + bytes.length,
        },
        body: new Uint8Array(bytes.subarray(offset, end)),
      });
      if (response.status >= 500) throw new Error();
    } catch {
      // A lost response can mean the range arrived. Query the same session once.
      // Never retry the final send or persist this pre-authorized URL.
      if (resumed || signal.aborted) throw new Error();
      resumed = true;
      const position = await progress(await fetcher(url, { method: "GET", redirect: "manual", signal }));
      if (position < offset || position > end) throw new Error();
      offset = position;
      continue;
    }
    if (end === bytes.length && response.status === 201) return;
    if ((await progress(response)) !== end) throw new Error();
    offset = end;
  }
  throw new Error();
}

/** Bind the exact bytes to the reviewed message without exceeding the approval snapshot limit. */
export function attachmentTransport(
  message: Record<string, unknown> & { attachments?: FileAttachment[] },
  saveToSentItems: boolean,
  credential: Extract<ResolvedCredential, { authType: "oauth2" }>,
  fetcher: ProviderFetch,
  signal?: AbortSignal,
): { fetcher: ProviderFetch; accessToken: string; signal?: AbortSignal; body: unknown } {
  const { accessToken } = credential;
  const options = { accessToken, fetcher, signal };
  const { attachments, ...draft } = message;
  const body = { message, saveToSentItems: saveToSentItems ? undefined : false };
  if (!attachments?.length) return { ...options, body };
  const files = attachments.map((file) => Buffer.from(file.contentBytes, "base64"));
  const total = files.reduce((sum, file) => sum + file.length, 0);
  const large = total >= 3_000_000;
  if (large) {
    const scopes = credential.profile.grantedScopes.map((scope) => scope.split("/").pop()?.toLowerCase());
    if (!scopes.includes("mail.readwrite") || !scopes.includes("mail.send"))
      throw providerInputError(
        "Reconnect Outlook with permission to manage drafts and send mail for large attachments.",
      );
    if (!saveToSentItems) throw providerInputError("Large Outlook attachments require saving the sent message.");
  }
  const reviewed = {
    ...body,
    message: {
      ...draft,
      attachments: attachments.map(({ name, contentType }, index) => ({
        name,
        contentType,
        size: files[index].length,
        sha256: sha256Hex(files[index]),
      })),
    },
  };
  const transport = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(url, init);
    if (request.url !== sendUrl || request.method !== "POST" || (await request.text()) !== JSON.stringify(reviewed))
      throw providerInputError("The email changed. Review it again.");
    if (!large) return fetcher(sendUrl, { ...init, body: JSON.stringify(body) });
    const graph = { ...options, signal: request.signal, label: "Outlook" };
    let path: string | undefined;
    try {
      const created = await microsoftGraphJson<{ id?: string }>("me/messages", { ...graph, body: draft });
      if (!created?.id || /^\.{1,2}$/u.test(created.id)) throw new Error();
      path = "me/messages/" + encodeURIComponent(created.id);
      const session = await microsoftGraphJson<Record<string, unknown>>(path + "/attachments/createUploadSession", {
        ...graph,
        body: {
          AttachmentItem: {
            attachmentType: "file",
            name: attachments[0].name,
            contentType: attachments[0].contentType,
            size: total,
          },
        },
      });
      await uploadFile(session, files[0], fetcher, request.signal);
    } catch {
      if (path) await microsoftGraphRequest(path, { ...graph, method: "DELETE" }).catch(() => undefined);
      throw new ProviderRequestError(502, "Outlook did not finish attaching the file. No email was sent.", {
        outcome: "not_executed",
      });
    }
    // A lost reply here is uncertain. Do not delete, recreate or send this draft again.
    return microsoftGraphRequest(path + "/send", { ...graph, method: "POST" });
  }) as ProviderFetch;
  return { ...options, fetcher: transport, body: reviewed };
}
