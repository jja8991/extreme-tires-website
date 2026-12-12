// Newest Google reviews feed for the review-text tracking (ops database db/348, review_watch_tick reads this hourly).
// GET /api/review-feed/ -> {ok, rating, count, source, reviews:[{author, rating, time (unix seconds), text (<=300 chars)}]}
// Only public Google data. The key (GOOGLE_PLACES_API_KEY) stays server-side and is never logged or returned.
// Cost guard: per-instance memory cache 50 min + CDN cache (s-maxage 50 min), so extra visitors never cost extra Google calls.
// Order of tries: Places API (legacy) Place Details with reviews_sort=newest (the only Google API that returns the NEWEST reviews),
// then Places API (New) (its 5 reviews are "most relevant", still gives the total count) if the legacy API is not enabled on the key.
'use strict';

const PLACE_ID = 'ChIJl0Mnr4YH2YgRlBZK7OTtVvs';   // Extreme Mobile Tires, Sunrise FL (same id as the review link in the texts)
const TTL_MS = 50 * 60 * 1000;
const TIMEOUT_MS = 8000;
const CACHE_OK = 'public, max-age=0, s-maxage=3000';
const CACHE_FAIL = 'public, max-age=0, s-maxage=120';

let _fetch = (...a) => fetch(...a);
let mem = { data: null, at: 0 };
const _setFetch = (f) => { _fetch = f; };
const _reset = () => { mem = { data: null, at: 0 }; };

async function timed(url, opt) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try { return await _fetch(url, { ...(opt || {}), signal: ac.signal }); } finally { clearTimeout(t); }
}
const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const placeId = () => (/^[A-Za-z0-9_-]{10,200}$/.test(process.env.GOOGLE_PLACE_ID || '') ? process.env.GOOGLE_PLACE_ID : PLACE_ID);

async function legacy(key) {
  const u = 'https://maps.googleapis.com/maps/api/place/details/json?place_id=' + encodeURIComponent(placeId())
    + '&fields=rating,user_ratings_total,reviews&reviews_sort=newest&reviews_no_translations=true&language=en&key=' + encodeURIComponent(key);
  const r = await timed(u);
  if (!r.ok) throw new Error('legacy http ' + r.status);
  const j = await r.json();
  if (j.status !== 'OK' || !j.result) throw new Error('legacy ' + clean(j.status, 40));
  const p = j.result;
  return { ok: true, source: 'newest', rating: Number(p.rating) || null, count: Number(p.user_ratings_total) || null,
    reviews: (Array.isArray(p.reviews) ? p.reviews : []).map((v) => ({ author: clean(v.author_name, 80), rating: Number(v.rating) || null, time: Number(v.time) || null, text: clean(v.text, 300) })) };
}
async function places(key) {
  const r = await timed('https://places.googleapis.com/v1/places/' + encodeURIComponent(placeId()), {
    headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'rating,userRatingCount,reviews' } });
  if (!r.ok) throw new Error('places http ' + r.status);
  const p = await r.json();
  return { ok: true, source: 'relevant', rating: Number(p.rating) || null, count: Number(p.userRatingCount) || null,
    reviews: (Array.isArray(p.reviews) ? p.reviews : []).map((v) => ({ author: clean(v.authorAttribution && v.authorAttribution.displayName, 80), rating: Number(v.rating) || null,
      time: v.publishTime ? Math.floor(Date.parse(v.publishTime) / 1000) || null : null, text: clean(v.text && v.text.text, 300) })) };
}

function send(res, status, body, cache) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.setHeader('Cache-Control', cache);
  res.setHeader('CDN-Cache-Control', cache);
  res.end(JSON.stringify(body));
}

async function handler(req, res, now = Date.now()) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET'); return send(res, 405, { ok: false }, 'no-store'); }
  if (mem.data && now - mem.at < TTL_MS) return send(res, 200, mem.data, CACHE_OK);
  const key = process.env.GOOGLE_PLACES_API_KEY;
  if (!key) return send(res, 200, { ok: false, reason: 'not_configured' }, CACHE_FAIL);
  const errs = [];
  for (const fn of [legacy, places]) {
    try {
      const d = await fn(key);
      if (!(d.count > 0)) throw new Error(fn.name + ' no count');
      d.reviews = d.reviews.filter((v) => v.author && v.time > 0).slice(0, 10);
      d.at = new Date(now).toISOString();
      if (errs.length) d.note = errs.join('; ');
      mem = { data: d, at: now };
      return send(res, 200, d, CACHE_OK);
    } catch (e) { errs.push(String(e && e.message || e).split(key).join('[key]').slice(0, 80)); }
  }
  console.error('review-feed', errs.join(' | '));
  return send(res, 200, { ok: false, reason: 'unavailable' }, CACHE_FAIL);
}

module.exports = handler;
module.exports._setFetch = _setFetch;
module.exports._reset = _reset;
