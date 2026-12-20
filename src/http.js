// -----------------------------------------------------------------------------
// The only place that talks HTTP: `fetch` with a timeout covering the body, a
// User-Agent that names the integration, no redirection followed and a body
// bounded while it is read. The API key, when there is one, only travels in
// the `x-api-key` header. No error message built here carries more than the
// host of the URL (never the key, never a query).
// -----------------------------------------------------------------------------

import { HTTP_TIMEOUT, MAX_BODY_BYTES, USER_AGENT } from './constants.js';

/** Retry-After: seconds, or an HTTP date. Undefined when absent or unreadable. */
export function retryAfterMs(header, now) {
  if (header === null || header === undefined || header === '') {
    return undefined;
  }
  const text = String(header).trim();
  if (/^\d+$/.test(text)) {
    return Number(text) * 1000;
  }
  // An HTTP date only ("Mon, 05 Jan 2026 02:01:00 GMT"): Date.parse reads
  // far too much ("-5" is a year).
  if (!/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(text)) {
    return undefined;
  }
  const date = Date.parse(text);
  return Number.isFinite(date) ? Math.max(0, date - now) : undefined;
}

/** The network failed (DNS, timeout, a body too large...): the host only. */
export class NetworkError extends Error {
  constructor(url, reason) {
    super(`network ${reason} on ${new URL(url).host}`);
    this.name = 'NetworkError';
  }
}

const reasonOf = (err) =>
  err?.name === 'TimeoutError' || err?.name === 'AbortError'
    ? 'timeout'
    : String(err?.cause?.code ?? 'failure')
        .replace(/[^A-Za-z0-9_-]/g, '')
        .slice(0, 40) || 'failure';

/** Read at most `maxBytes` of the body; past it, the read stops and fails. */
async function readBounded(response, url, maxBytes) {
  const declared = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel?.().catch(() => {});
    throw new NetworkError(url, 'answer too large');
  }
  if (!response.body?.getReader) {
    const text = await response.text();
    if (Buffer.byteLength(text) > maxBytes) {
      throw new NetworkError(url, 'answer too large');
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new NetworkError(url, 'answer too large');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * GET a JSON answer. Never throws on an HTTP status: resolves `{ status,
 * body, retryAfterMs, serverDate }`, `body` the parsed JSON or undefined when
 * the answer is not JSON (whatever its Content-Type), `serverDate` the `Date`
 * header in ms (undefined when unreadable). Throws a NetworkError when the
 * request or the body read fails.
 */
export async function getJson(
  url,
  {
    apiKey = null,
    fetchImpl = globalThis.fetch,
    now = Date.now,
    maxBytes = MAX_BODY_BYTES,
    signal,
  } = {},
) {
  let response;
  let text;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
        ...(apiKey ? { 'x-api-key': apiKey } : {}),
      },
      redirect: 'error',
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(HTTP_TIMEOUT)])
        : AbortSignal.timeout(HTTP_TIMEOUT),
    });
    text = await readBounded(response, url, maxBytes);
  } catch (err) {
    throw err instanceof NetworkError ? err : new NetworkError(url, reasonOf(err));
  }
  let body;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }
  const date = Date.parse(response.headers?.get?.('date') ?? '');
  return {
    status: response.status,
    body,
    retryAfterMs: retryAfterMs(response.headers?.get?.('retry-after'), now()),
    serverDate: Number.isFinite(date) ? date : undefined,
  };
}
