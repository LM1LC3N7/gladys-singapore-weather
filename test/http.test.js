import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NetworkError, getJson, retryAfterMs } from '../src/http.js';

const URL_ = 'https://api-open.data.gov.sg/v2/real-time/api/psi';

test('a body over the limit is cut while it is read, never read whole', async () => {
  let pulled = 0;
  const stream = new ReadableStream({
    pull(controller) {
      pulled += 1;
      controller.enqueue(new Uint8Array(64 * 1024));
      if (pulled > 1000) controller.close();
    },
  });
  const fetchImpl = async () => new Response(stream, { status: 200 });
  await assert.rejects(getJson(URL_, { fetchImpl, maxBytes: 256 * 1024 }), (err) => {
    assert.ok(err instanceof NetworkError);
    assert.match(err.message, /too large/);
    return true;
  });
  assert.ok(pulled < 10, String(pulled));
});

test('a declared Content-Length over the limit is refused at once', async () => {
  const fetchImpl = async () =>
    new Response('{}', { status: 200, headers: { 'content-length': String(10 * 1024 * 1024) } });
  await assert.rejects(getJson(URL_, { fetchImpl }), /too large/);
});

test('HTML or a cut body is not JSON: body undefined, status kept', async () => {
  const html = async () =>
    new Response('<html>busy</html>', { status: 503, headers: { 'content-type': 'text/html' } });
  const a = await getJson(URL_, { fetchImpl: html });
  assert.equal(a.status, 503);
  assert.equal(a.body, undefined);
  const cut = async () => new Response('{"code":0,"data":{', { status: 200 });
  assert.equal((await getJson(URL_, { fetchImpl: cut })).body, undefined);
});

test('the error names the host only, never the key nor the query', async () => {
  const key = ['secret', 'value'].join('-');
  const fetchImpl = async () => {
    throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
  };
  await assert.rejects(getJson(`${URL_}?api=wbgt`, { fetchImpl, apiKey: key }), (err) => {
    assert.equal(err.message, 'network ENOTFOUND on api-open.data.gov.sg');
    assert.ok(!err.message.includes(key));
    return true;
  });
});

test('headers: User-Agent, Accept JSON, no redirect, key only in x-api-key', async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, init };
    return new Response('{"code":0,"data":{}}', {
      status: 200,
      headers: { date: 'Mon, 05 Jan 2026 02:00:00 GMT' },
    });
  };
  const key = ['a', 'b'].join('-');
  const r = await getJson(URL_, { fetchImpl, apiKey: key });
  assert.equal(seen.url, URL_);
  assert.equal(seen.init.redirect, 'error');
  assert.equal(seen.init.headers['x-api-key'], key);
  assert.equal(seen.init.headers.Accept, 'application/json');
  assert.equal(r.serverDate, Date.UTC(2026, 0, 5, 2, 0));
});

test('Retry-After: seconds or a date; garbage is unknown', () => {
  assert.equal(retryAfterMs('120', 0), 120_000);
  assert.equal(retryAfterMs('Mon, 05 Jan 2026 02:01:00 GMT', Date.UTC(2026, 0, 5, 2, 0)), 60_000);
  assert.equal(retryAfterMs('soon', 0), undefined);
  assert.equal(retryAfterMs('-5', 0), undefined);
  assert.equal(retryAfterMs(null, 0), undefined);
});
