/* ── Tomaso Pignocchi — shared page script ─────────────────────────────
   Reads published content from Contentful (read-only public token) and
   fills the pages. Every page ships with real fallback text in its HTML,
   so it reads correctly even if Contentful is slow or unreachable. */

const TP = (() => {
  const SPACE = 'fejt7dmbrv9e';
  const TOKEN = 'tOHgPb2AaW4raBzCEnxzs5QhFMnNdyOGJDF3sTKGAgc';
  const dimsByUrl = {};

  async function get(contentType, params = {}) {
    const qs = new URLSearchParams({ content_type: contentType, limit: 200, include: 2, ...params });
    const r = await fetch(`https://cdn.contentful.com/spaces/${SPACE}/environments/master/entries?${qs}`,
      { headers: { Authorization: `Bearer ${TOKEN}` } });
    if (!r.ok) throw new Error('Contentful ' + r.status);
    const data = await r.json();
    const assets = {};
    ((data.includes && data.includes.Asset) || []).forEach(a => {
      if (!a.fields || !a.fields.file) return;
      const url = 'https:' + a.fields.file.url;
      assets[a.sys.id] = url;
      const im = a.fields.file.details && a.fields.file.details.image;
      if (im && im.width && im.height) dimsByUrl[url] = { w: im.width, h: im.height };
    });
    return (data.items || []).map(it => {
      const f = { ...it.fields, _id: it.sys.id };
      for (const [k, v] of Object.entries(f)) {
        if (v && v.sys && v.sys.linkType === 'Asset') f[k] = assets[v.sys.id] || null;
      }
      return f;
    });
  }

  async function main(contentType) {
    const items = await get(contentType, { 'fields.key': 'main' }).catch(() => []);
    if (items.length) return items[0];
    const all = await get(contentType).catch(() => []);
    return all[0] || null;
  }

  /* Resized image from Contentful's Images API (only for Contentful-hosted images) */
  function img(url, width, quality) {
    if (!url || !/^https?:\/\/images\.ctfassets\.net\//.test(url)) return url;
    const u = new URL(url);
    u.searchParams.set('w', String(width));
    u.searchParams.set('fm', 'webp');
    u.searchParams.set('q', String(quality || 80));
    return u.toString();
  }
  const dims = url => dimsByUrl[url] || null;

  /* Put a Contentful photo into an <img>, resized, with focal point x/y (0–100) */
  function setPhoto(el, url, x, y, widths, sizes) {
    if (!el || !url) return;
    const ws = widths || [800, 1400, 2200];
    el.addEventListener('load', () => el.classList.add('is-loaded'), { once: true });
    if (/images\.ctfassets\.net/.test(url)) {
      el.srcset = ws.map(w => img(url, w) + ' ' + w + 'w').join(', ');
      el.sizes = sizes || '(max-width: 820px) 100vw, 50vw';
      el.src = img(url, ws[Math.min(1, ws.length - 1)]);
    } else {
      el.src = url;
    }
    if (x != null || y != null) el.style.objectPosition = `${x != null ? x : 50}% ${y != null ? y : 50}%`;
    if (el.complete && el.naturalWidth) el.classList.add('is-loaded');
    /* remember it, so the next visit shows this photo at once (see tpImg in the page) */
    if (el.id) { try { localStorage.setItem('tp_img_' + el.id, JSON.stringify({ u: url, p: el.style.objectPosition || '' })); } catch (_) {} }
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  /* Only allow http(s)/mailto links from content */
  function safeUrl(u) {
    const s = String(u || '').trim();
    return /^(https?:|mailto:)/i.test(s) ? s : '';
  }
  function paragraphs(text) {
    return String(text || '').split(/\n+/).map(t => t.trim()).filter(Boolean).map(t => '<p>' + esc(t) + '</p>').join('');
  }

  /* Accent colour and black-and-white choice from the admin
     (remembered so the next page opens with them straight away) */
  function accent(ss) {
    const t = (ss && ss.theme) || {};
    const c = String(t.accentColor || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(c)) {
      document.documentElement.style.setProperty('--accent', c);
      try { localStorage.setItem('tp_accent', c); } catch (_) {}
    }
    document.documentElement.classList.toggle('tp-no-abstracts', t.showAbstracts === false);
    const colour = t.photosBw === false;
    document.documentElement.classList.toggle('tp-colour', colour);
    try { localStorage.setItem('tp_colour', colour ? '1' : '0'); } catch (_) {}
    /* mouse-over effect of the Philosophy portrait and the Elsewhere photo */
    const fx = t.photoHover || {};
    document.querySelectorAll('[data-fx]').forEach(el => {
      const mode = fx[el.dataset.fx];
      ['colour', 'invert', 'warm', 'shadows', 'lights'].forEach(m => el.classList.toggle('tp-hover-' + m, mode === m));
    });
    /* Philosophy portrait "warm toning → colour": sepia at rest, colour on mouse-over.
       Kept on <html> (and remembered) so the page opens with it, without a flash. */
    const warmBio = fx.bio === 'warmcolour';
    document.documentElement.classList.toggle('tp-fx-bio-warmcolour', warmBio);
    try { localStorage.setItem('tp_fx_bio', warmBio ? 'warmcolour' : ''); } catch (_) {}
  }

  /* Site title in the header brand, current year in the footer */
  function common(ss) {
    accent(ss);
    const title = (ss && ss.siteTitle) || '';
    if (title) document.querySelectorAll('[data-site-title]').forEach(el => { el.textContent = title; });
    document.querySelectorAll('[data-year]').forEach(el => { el.textContent = String(new Date().getFullYear()); });
  }

  return { get, main, img, dims, setPhoto, esc, safeUrl, paragraphs, common, accent };
})();

/* Images that are already in the HTML fade in when loaded */
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.tp-photo img[src]').forEach(el => {
    if (el.complete && el.naturalWidth) el.classList.add('is-loaded');
    else el.addEventListener('load', () => el.classList.add('is-loaded'), { once: true });
  });
  document.querySelectorAll('[data-year]').forEach(el => { el.textContent = String(new Date().getFullYear()); });
});

/* Email address, protected from harvesters: it is not in the HTML at all.
   It is put together here only after a real visitor interacts with the page
   (mouse, touch, scroll or keyboard). Bots that read the source, or render the
   page without interacting, never see it. Without JavaScript nothing is shown.
   Placeholders: <span data-email></span> inside an element with class
   "tp-email-pending" (kept invisible, with its space reserved, until then). */
const TPmail = (() => {
  const P = [[67, 66, 73, 73, 69, 68, 77, 67, 90, 4, 69, 89, 75, 71, 69, 94], [71, 69, 73, 4, 70, 67, 75, 71, 77]];
  const dec = a => a.slice().reverse().map(c => String.fromCharCode(c ^ 42)).join('');
  const EV = ['pointermove', 'pointerdown', 'touchstart', 'keydown', 'scroll', 'wheel', 'focusin'];
  let revealed = false;
  function fill(root) {
    if (!revealed) return;
    const addr = dec(P[0]) + String.fromCharCode(64) + dec(P[1]);
    (root || document).querySelectorAll('[data-email]').forEach(el => {
      const a = document.createElement('a');
      a.href = 'mai' + 'lto:' + addr;
      a.textContent = addr;
      if (el.dataset.email) a.className = el.dataset.email;
      el.replaceWith(a);
    });
    (root || document).querySelectorAll('.tp-email-pending').forEach(el => el.classList.remove('tp-email-pending'));
  }
  function reveal() {
    if (revealed) return;
    revealed = true;
    EV.forEach(e => removeEventListener(e, reveal, true));
    fill(document);
  }
  EV.forEach(e => addEventListener(e, reveal, { capture: true, passive: true }));
  return { fill };
})();

/* Anonymous click count for links that leave the site, PDFs and the email
   (shown only to the owner in the admin). No cookie, nothing personal. */
document.addEventListener('click', e => {
  try { if (localStorage.getItem('tp_owner') === '1') return; } catch (_) {}   /* the owner's own clicks */
  const a = e.target.closest && e.target.closest('a[href]');
  if (!a) return;
  const href = a.href || '';
  const external = /^https?:/i.test(href) && new URL(href).host !== location.host;
  if (!external && !/^mailto:/i.test(href) && !/\.pdf($|\?)/i.test(href)) return;
  const label = (a.querySelector('.tp-link-label') || a).textContent;
  const body = JSON.stringify({ page: location.pathname, href, label });
  /* a plain same-site request (beacons are often blocked by privacy add-ons) */
  try { fetch('/api/n', { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(() => {}); } catch (_) {}
}, { capture: true });
