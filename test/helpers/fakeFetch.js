// -----------------------------------------------------------------------------
// A fake fetch for the data.gov.sg API: tests never touch the network. Each
// path answers from `routes` (a body, a function, or { status, body, headers,
// raw }); every call is recorded with its headers, and the number of calls in
// flight is tracked (the integration keeps one at most).
// -----------------------------------------------------------------------------

export const API = 'https://api-open.data.gov.sg/v2/real-time/api/';

export function createFakeFetch({ routes = {}, date = () => Date.now(), delay } = {}) {
  const calls = [];
  let inFlight = 0;
  const fake = async (url, init = {}) => {
    const path = String(url).replace(API, '');
    calls.push({ path, headers: { ...init.headers }, at: date() });
    inFlight += 1;
    fake.peak = Math.max(fake.peak, inFlight);
    try {
      if (delay) {
        await delay(path, init.signal);
      }
      if (init.signal?.aborted) {
        throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      }
      let route = fake.routes[path];
      if (typeof route === 'function') {
        route = await route({ path, headers: init.headers ?? {}, calls });
      }
      if (route === undefined) {
        route = {
          status: 404,
          body: { code: 28, name: 'NOT_FOUND', data: null, errorMsg: 'Route not found' },
        };
      }
      const isReply = route && typeof route === 'object' && ('status' in route || 'raw' in route);
      const status = isReply ? (route.status ?? 200) : 200;
      const text =
        isReply && 'raw' in route ? route.raw : JSON.stringify(isReply ? route.body : route);
      const headers = new Headers({
        'content-type': 'application/json',
        date: new Date(date()).toUTCString(),
        ...(isReply ? route.headers : {}),
      });
      // A light response (text() only): one turn of the event loop, so the
      // virtual clock does not move while the body is read. The streamed,
      // bounded read is tested on real Responses in test/http.test.js.
      return { status, headers, body: null, text: async () => text };
    } finally {
      inFlight -= 1;
    }
  };
  fake.routes = routes;
  fake.calls = calls;
  fake.peak = 0;
  fake.count = (path) => calls.filter((c) => c.path === path).length;
  return fake;
}
