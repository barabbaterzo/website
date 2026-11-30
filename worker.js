/* The site is static (served from ASSETS). The worker only handles:
   - old contact page/API (removed): redirect / gone
   - /api/click: anonymous count of clicks on links that leave the site
   - /admin/api/analytics: visit statistics for the admin "Visits" tab, read
     from Cloudflare Web Analytics with a read-only token kept as a secret
     (CF_ANALYTICS_TOKEN). Only on the real domain, where /admin is behind
     Cloudflare Access (email code). */
const SITE_HOSTS = ['tomasopignocchi.com', 'www.tomasopignocchi.com'];
const ACCESS_TEAM = 'https://fixban.cloudflareaccess.com';

/* ── Cloudflare Access login token (JWT, RS256) ── */
let accessKeys = null, accessKeysAt = 0;
const b64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
async function accessKey(kid, refresh) {
  if (refresh || !accessKeys || Date.now() - accessKeysAt > 3600000) {
    const r = await fetch(ACCESS_TEAM + '/cdn-cgi/access/certs');
    if (!r.ok) return null;
    accessKeys = (await r.json()).keys || [];
    accessKeysAt = Date.now();
  }
  const jwk = accessKeys.find(k => k.kid === kid);
  if (!jwk) return refresh ? null : accessKey(kid, true);
  return crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
}
/* returns '' when the token is valid, otherwise a short reason (shown in the
   admin to help fix a problem; it reveals nothing secret) */
async function accessCheck(token) {
  try {
    if (!token) return 'no login token';
    const [h, p, sig] = token.split('.');
    const head = JSON.parse(new TextDecoder().decode(b64u(h)));
    const body = JSON.parse(new TextDecoder().decode(b64u(p)));
    if (head.alg !== 'RS256') return 'token type ' + head.alg;
    if (String(body.iss || '').replace(/\/+$/, '') !== ACCESS_TEAM) return 'token issuer ' + body.iss;
    const now = Date.now() / 1000;
    if (!body.exp || body.exp < now) return 'login expired';
    if (body.nbf && body.nbf > now + 60) return 'token not yet valid';
    const key = await accessKey(head.kid);
    if (!key) return 'signing key not found';
    const good = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(sig), new TextEncoder().encode(h + '.' + p));
    return good ? '' : 'bad signature';
  } catch (e) { return 'check failed: ' + (e && e.message || e); }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/contact.html' || url.pathname === '/contact' || url.pathname === '/contact/')
      return Response.redirect(url.origin + '/philosophy.html#contact', 301);

    if (url.pathname === '/api/contact')
      return new Response('Gone', { status: 410 });

    if (url.pathname === '/admin/api/analytics')
      return analytics(request, env, url);

    if ((url.pathname === '/api/n' || url.pathname === '/api/click') && request.method === 'POST')
      return click(request, env, url);

    return env.ASSETS.fetch(request);
  }
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

async function analytics(request, env, url) {
  /* only behind Access: real domain + a login token signed by this account's
     Access (checked against its public keys, so it cannot be forged) */
  /* the signed login token is what matters: it can only come from this
     account's Access after the email code, whatever address the admin is on */
  const why = await accessCheck(request.headers.get('Cf-Access-Jwt-Assertion'));
  if (why) return json({ error: 'Not available here (' + why + '). Try logging out of the admin and in again.' }, 403);
  if (!env.CF_ANALYTICS_TOKEN || !env.CF_ACCOUNT_ID)
    return json({ error: 'The analytics token is not set (CF_ANALYTICS_TOKEN).' }, 500);

  const days = Math.min(90, Math.max(1, parseInt(url.searchParams.get('days')) || 30));
  const to = new Date();
  const from = new Date(to.getTime() - (days - 1) * 86400000);
  const d = x => x.toISOString().slice(0, 10);
  const filter = { date_geq: d(from), date_leq: d(to) };

  const f = `{ date_geq: "${filter.date_geq}", date_leq: "${filter.date_leq}" }`;
  const q = `query ($acc: String!) {
    viewer { accounts(filter: { accountTag: $acc }) {
      total: rumPageloadEventsAdaptiveGroups(limit: 1, filter: ${f}) { count sum { visits } }
      days: rumPageloadEventsAdaptiveGroups(limit: 100, filter: ${f}, orderBy: [date_ASC]) { count sum { visits } dimensions { date } }
      pages: rumPageloadEventsAdaptiveGroups(limit: 15, filter: ${f}, orderBy: [count_DESC]) { count sum { visits } dimensions { requestPath } }
      countries: rumPageloadEventsAdaptiveGroups(limit: 15, filter: ${f}, orderBy: [count_DESC]) { count sum { visits } dimensions { countryName } }
      referers: rumPageloadEventsAdaptiveGroups(limit: 15, filter: ${f}, orderBy: [count_DESC]) { count sum { visits } dimensions { refererHost } }
      devices: rumPageloadEventsAdaptiveGroups(limit: 10, filter: ${f}, orderBy: [count_DESC]) { count sum { visits } dimensions { deviceType } }
    } }
  }`;

  let r;
  try {
    r = await fetch('https://api.cloudflare.com/client/v4/graphql', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.CF_ANALYTICS_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: q, variables: { acc: env.CF_ACCOUNT_ID } })
    });
  } catch (e) {
    return json({ error: 'Cloudflare could not be reached.' }, 502);
  }
  const body = await r.json().catch(() => ({}));
  if (!r.ok || body.errors) {
    const msg = (body.errors && body.errors[0] && body.errors[0].message) || ('HTTP ' + r.status);
    return json({ error: 'Cloudflare: ' + msg }, 502);
  }
  const a = (body.data && body.data.viewer && body.data.viewer.accounts && body.data.viewer.accounts[0]) || {};
  const rows = (list, key) => (list || []).map(x => ({ key: (x.dimensions || {})[key] || '', views: x.count || 0, visits: (x.sum || {}).visits || 0 }));
  const t = (a.total && a.total[0]) || {};
  /* link clicks counted by the site itself (D1 database "website-clicks") */
  let clicks = [];
  if (env.DB) {
    try {
      const res = await env.DB.prepare(
        'SELECT href, MAX(label) AS label, SUM(n) AS n FROM clicks WHERE day >= ?1 GROUP BY href ORDER BY n DESC LIMIT 25'
      ).bind(d(from)).all();
      clicks = (res.results || []).map(r => ({ key: r.href, label: r.label || '', visits: r.n || 0, views: r.n || 0 }));
    } catch (_) {}
  }
  return json({
    clicks,
    days, from: d(from), to: d(to),
    totals: { views: t.count || 0, visits: (t.sum || {}).visits || 0 },
    byDay: rows(a.days, 'date'),
    pages: rows(a.pages, 'requestPath'),
    countries: rows(a.countries, 'countryName'),
    referers: rows(a.referers, 'refererHost'),
    devices: rows(a.devices, 'deviceType')
  });
}

/* ── Link clicks: the pages send { page, href, label } when a visitor clicks a
   link that leaves the site (or a PDF / the email). Anonymous: no IP, no
   cookie; only the day, the page, the link and its text are stored. ── */
async function click(request, env, url) {
  const ok = new Response(null, { status: 204 });
  if (!env.DB || !SITE_HOSTS.includes(url.hostname)) return ok;
  /* only from the site's own pages */
  const from = request.headers.get('Origin') || request.headers.get('Referer') || '';
  let fromHost = '';
  try { fromHost = new URL(from).hostname; } catch (_) {}
  if (!SITE_HOSTS.includes(fromHost)) return ok;
  let b;
  try { b = JSON.parse((await request.text()).slice(0, 2000)); } catch (_) { return ok; }
  let href = String(b.href || '').trim();
  const page = String(b.page || '/').slice(0, 80).replace(/[^\w\-./]/g, '') || '/';
  let label = String(b.label || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (/^mailto:/i.test(href)) { href = 'mailto'; label = 'Email'; }      /* never store the address */
  else {
    try {
      const u = new URL(href);
      if (!/^https?:$/.test(u.protocol)) return ok;
      href = (u.origin + u.pathname + u.search).slice(0, 400);
    } catch (_) { return ok; }
  }
  const day = new Date().toISOString().slice(0, 10);
  try {
    await env.DB.prepare(
      'INSERT INTO clicks (day, page, href, label, n) VALUES (?1, ?2, ?3, ?4, 1) ' +
      'ON CONFLICT (day, page, href) DO UPDATE SET n = n + 1, label = excluded.label'
    ).bind(day, page, href, label).run();
  } catch (_) {}
  return ok;
}
