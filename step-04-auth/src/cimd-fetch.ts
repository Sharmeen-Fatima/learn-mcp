// Fetches a client's Client ID Metadata Document (for example https://chatgpt.com/oauth/client.json).
//
// The client_id is a URL the *client* chose, so this is a server-side request to an address an
// outsider controls. Better Auth's Node transport pins DNS and blocks private addresses; on Workers
// we can't do that ourselves, but Cloudflare already refuses fetches to private and loopback
// addresses. What we must do here:
// - HTTPS only.
// - Never follow a redirect (301, 302, 303, 307, 308): a redirect could send the request somewhere
//   the client_id never named. 304 Not Modified is not a redirect and must pass through, because
//   the CIMD plugin revalidates a cached document with If-None-Match.
// - A short timeout and a size limit, so a slow or huge "document" can't tie up the Worker.

const timeoutMs = 5_000;
const maxBytes = 64 * 1024;
const redirectStatuses = new Set([301, 302, 303, 307, 308]);

export class CimdFetchError extends Error {}

export async function fetchClientMetadataResource(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input.toString());
  if (url.protocol !== "https:") throw new CimdFetchError("Client metadata documents must use HTTPS.");

  const response = await fetch(url, {
    ...init,
    method: "GET",
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (redirectStatuses.has(response.status)) {
    throw new CimdFetchError(`Refused a ${response.status} redirect while fetching client metadata.`);
  }
  if (response.status === 304) return response;

  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new CimdFetchError("Client metadata document is too large.");
  const body = await response.arrayBuffer();
  if (body.byteLength > maxBytes) throw new CimdFetchError("Client metadata document is too large.");

  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}
