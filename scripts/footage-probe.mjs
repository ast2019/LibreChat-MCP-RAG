#!/usr/bin/env node
/**
 * Probes every footage and stock source with the real keys of the machine it runs on (production)
 * and prints, per source, how many results came back and which licences they carry. A source
 * whose key is not set is skipped and said so. Nothing is written; no file is downloaded.
 *
 *   PEXELS_API_KEY=... UNSPLASH_ACCESS_KEY=... PIXABAY_API_KEY=... \
 *   FOOTAGE_ARCHIVE_COLLECTIONS=prelinger FOOTAGE_CONTACT=ops@example.com \
 *   node scripts/footage-probe.mjs "sea waves" [--json]
 *
 * It calls the same endpoints as packages/api/src/clip (stock.ts and footage/), with the same
 * licence rules, but standalone so it runs from a plain checkout. Exit code 1 when a source that
 * has a key (or needs none) answered with an error; skipped sources do not fail the run.
 */
const args = process.argv.slice(2);
const asJson = args.includes('--json');
const query = args.find((a) => !a.startsWith('--')) || 'ocean';
const env = process.env;
const UA = `HiveGPT/1.0 (+https://hivelink.co${env.FOOTAGE_CONTACT ? `; ${env.FOOTAGE_CONTACT}` : ''}) footage-probe`;

const REJECT = /(^|[-\s])(nc|nd)([-\s]|$)|gfdl|fair use|copyright(ed)?\b|all rights|non-?commercial|no ?deriv/i;
const allowedName = (name) => {
  const v = String(name ?? '').replace(/\s+/g, ' ').trim();
  if (!v || REJECT.test(v)) return null;
  if (/^cc[- ]?0\b/i.test(v)) return 'CC0 1.0';
  if (/^(public domain|pd)(\b|-)/i.test(v)) return 'Public Domain';
  if (/^cc[- ]by[- ]sa\b/i.test(v) || /^cc[- ]by(\s+\d|\s*$)/i.test(v)) return v;
  return null;
};
const allowedUrl = (url) => {
  try {
    const u = new URL(url);
    if (!/(^|\.)creativecommons\.org$/.test(u.hostname)) return null;
    const p = u.pathname.replace(/\/+$/, '');
    if (p === '/publicdomain/zero/1.0') return 'CC0 1.0';
    if (p === '/publicdomain/mark/1.0') return 'Public Domain Mark';
    const m = /^\/licenses\/(by|by-sa)\/(\d\.\d)$/.exec(p);
    return m ? `CC ${m[1].toUpperCase()} ${m[2]}` : null;
  } catch {
    return null;
  }
};

async function get(url, headers = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const probes = {
  pexels: {
    key: env.PEXELS_API_KEY,
    run: async () => {
      const body = await get(`https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=6`, {
        Authorization: env.PEXELS_API_KEY,
      });
      return (body.photos ?? []).map(() => 'Pexels License');
    },
  },
  unsplash: {
    key: env.UNSPLASH_ACCESS_KEY,
    run: async () => {
      const body = await get(`https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&per_page=6`, {
        Authorization: `Client-ID ${env.UNSPLASH_ACCESS_KEY}`,
        'Accept-Version': 'v1',
      });
      return (body.results ?? []).map(() => 'Unsplash License');
    },
  },
  pixabay: {
    key: env.PIXABAY_API_KEY,
    run: async () => {
      const body = await get(
        `https://pixabay.com/api/?key=${encodeURIComponent(env.PIXABAY_API_KEY)}&q=${encodeURIComponent(query)}&per_page=6&safesearch=true`,
      );
      return (body.hits ?? []).map(() => 'Pixabay Content License');
    },
  },
  openverse: {
    key: 'keyless',
    run: async () => {
      const body = await get(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&license=cc0,pdm&page_size=6`);
      return (body.results ?? []).map((r) => (r.license === 'cc0' ? 'CC0 1.0' : 'Public Domain Mark'));
    },
  },
  wikimedia: {
    key: 'keyless',
    run: async () => {
      const url =
        'https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&generator=search&gsrnamespace=6' +
        `&gsrsearch=${encodeURIComponent(`${query} filetype:bitmap`)}&gsrlimit=30&prop=imageinfo&iiprop=url|mime|extmetadata` +
        '&iiextmetadatafilter=LicenseShortName';
      const body = await get(url);
      const seen = [];
      for (const page of body.query?.pages ?? []) {
        const name = page.imageinfo?.[0]?.extmetadata?.LicenseShortName?.value;
        const ok = allowedName(name);
        seen.push(ok ?? `REJECTED (${name ?? 'none'})`);
      }
      return seen;
    },
  },
  nasa: {
    key: 'keyless',
    run: async () => {
      const body = await get(`https://images-api.nasa.gov/search?q=${encodeURIComponent(query)}&media_type=image&page_size=6`);
      return (body.collection?.items ?? []).map(() => 'NASA media (public domain)');
    },
  },
  archive: {
    key: env.FOOTAGE_ARCHIVE_COLLECTIONS,
    skipNote: 'set FOOTAGE_ARCHIVE_COLLECTIONS=id1,id2',
    run: async () => {
      const cols = env.FOOTAGE_ARCHIVE_COLLECTIONS.split(',').map((s) => s.trim()).filter(Boolean);
      const q = `collection:(${cols.join(' OR ')}) AND mediatype:movies AND (${query})`;
      const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}&fl[]=identifier&fl[]=licenseurl&rows=12&output=json`;
      const body = await get(url);
      return (body.response?.docs ?? []).map((d) => allowedUrl(d.licenseurl) ?? `REJECTED (${d.licenseurl ?? 'none'})`);
    },
  },
};

const report = {};
let failed = false;
for (const [name, probe] of Object.entries(probes)) {
  if (!probe.key) {
    report[name] = { status: 'skipped', reason: probe.skipNote ?? 'key not set' };
    continue;
  }
  try {
    const licences = await probe.run();
    const rejected = licences.filter((l) => l.startsWith('REJECTED')).length;
    const counts = {};
    for (const l of licences.filter((x) => !x.startsWith('REJECTED'))) counts[l] = (counts[l] ?? 0) + 1;
    report[name] = { status: 'ok', results: licences.length, usable: licences.length - rejected, rejected, licences: counts };
  } catch (error) {
    failed = true;
    report[name] = { status: 'error', error: String(error?.message ?? error).slice(0, 120) };
  }
  await new Promise((r) => setTimeout(r, 500));
}

if (asJson) {
  console.log(JSON.stringify({ query, report }, null, 2));
} else {
  console.log(`footage probe for "${query}"`);
  for (const [name, r] of Object.entries(report)) {
    if (r.status === 'ok') {
      console.log(`  ${name.padEnd(10)} ok       ${r.usable}/${r.results} usable  ${JSON.stringify(r.licences)}${r.rejected ? `  rejected=${r.rejected}` : ''}`);
    } else if (r.status === 'skipped') {
      console.log(`  ${name.padEnd(10)} skipped  (${r.reason})`);
    } else {
      console.log(`  ${name.padEnd(10)} ERROR    ${r.error}`);
    }
  }
}
process.exit(failed ? 1 : 0);
