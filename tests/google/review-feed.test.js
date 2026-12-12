// node tests/google/review-feed.test.js  (no network: fetch stubbed)
const path = require('path');
const h = require(path.join(__dirname, '..', '..', 'api', 'review-feed.js'));
let fails = 0, total = 0;
const ck = (n, c) => { total++; console.log((c ? 'PASS ' : 'FAIL ') + n); if (!c) fails++; };
const mkRes = () => { const hd = {}; return { hd, statusCode: 0, body: '', setHeader(k, v) { hd[k.toLowerCase()] = v; }, end(b) { this.body = b || ''; } }; };
const KEY = 'AIzaTESTKEY123';
const LEG = { status: 'OK', result: { rating: 4.7, user_ratings_total: 1330, reviews: [
  { author_name: 'Micah Pinnock', rating: 5, time: 1765500000, text: 'Great\nservice' }, { author_name: '', rating: 5, time: 1 }, { author_name: 'X', rating: 4, time: 0 }] } };
const NEW = { rating: 4.7, userRatingCount: 1331, reviews: [{ authorAttribution: { displayName: 'Chris Rose' }, rating: 5, publishTime: '2026-12-05T14:00:00Z', text: { text: 'ok' } }] };
let calls;
const stub = (leg, nw) => async (url, opt) => { calls.push(url);
  if (url.includes('maps.googleapis.com')) return leg === 'denied' ? { ok: true, json: async () => ({ status: 'REQUEST_DENIED', error_message: 'API not enabled ' + KEY }) } : leg === 'throw' ? (() => { throw new Error('net ' + KEY); })() : { ok: true, json: async () => LEG };
  return nw === 'fail' ? { ok: false, status: 403, json: async () => ({}) } : { ok: true, json: async () => NEW }; };
(async () => {
  process.env.GOOGLE_PLACES_API_KEY = KEY;
  calls = []; h._reset(); h._setFetch(stub('ok')); let r = mkRes(); await h({ method: 'GET' }, r, 1e12);
  let b = JSON.parse(r.body);
  ck('legacy newest used first', b.ok && b.source === 'newest' && b.count === 1330 && calls.length === 1 && /reviews_sort=newest/.test(calls[0]));
  ck('bad rows dropped, text cleaned', b.reviews.length === 1 && b.reviews[0].author === 'Micah Pinnock' && b.reviews[0].text === 'Great service');
  ck('key never in the answer', !r.body.includes(KEY) && /s-maxage=3000/.test(r.hd['cache-control']));
  calls = []; r = mkRes(); await h({ method: 'GET' }, r, 1e12 + 60000);
  ck('second call within 50 min = cache, no Google call', calls.length === 0 && JSON.parse(r.body).count === 1330);
  calls = []; h._reset(); h._setFetch(stub('denied')); r = mkRes(); await h({ method: 'GET' }, r, 2e12); b = JSON.parse(r.body);
  ck('legacy not enabled -> Places (New) fallback', b.ok && b.source === 'relevant' && b.count === 1331 && b.reviews[0].author === 'Chris Rose' && b.reviews[0].time === Date.parse('2026-12-05T14:00:00Z') / 1000);
  ck('error note has no key', !r.body.includes(KEY));
  calls = []; h._reset(); h._setFetch(stub('throw', 'fail')); r = mkRes(); const ce = console.error; let logged = ''; console.error = (...a) => { logged += a.join(' '); }; await h({ method: 'GET' }, r, 3e12); console.error = ce;
  ck('both fail -> ok:false, short cache, key not logged', JSON.parse(r.body).ok === false && /s-maxage=120/.test(r.hd['cache-control']) && !logged.includes(KEY));
  r = mkRes(); await h({ method: 'POST' }, r); ck('POST refused', r.statusCode === 405);
  delete process.env.GOOGLE_PLACES_API_KEY; h._reset(); r = mkRes(); await h({ method: 'GET' }, r); ck('no key -> not_configured', JSON.parse(r.body).reason === 'not_configured');
  console.log(`\n${total - fails}/${total} passed`); process.exit(fails ? 1 : 0);
})();
