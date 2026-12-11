#!/usr/bin/env node
/**
 * HyperFrames registry audit (clip engines map, phase 1).
 *
 * Reads registry/registry.json of github.com/heygen-com/hyperframes and, for every id, the HTML files
 * listed in its registry-item.json. It assigns exactly one family (the families of
 * docs/saas/clip-engines-map-fa.md) and a `needsFootage` value derived from the HTML itself:
 *
 *   required  a real <video> element whose src is not a file shipped with the item (remote URL, empty
 *             or a placeholder such as "video.mp4"): the item is built around the user's footage
 *   optional  a <video> that ships with the item, an <img>, an image-type variable or a
 *             slot (data-slot in markup or code): better with footage, complete without it
 *   none      no media element, image variable or slot
 *
 * Comments are removed first, because many items only mention <video> in their usage notes.
 *
 * Usage:
 *   node scripts/hyperframes-audit.mjs [--repo <checkout>] [--json <file>] [--expected 456] [--quiet]
 *
 * Without --repo the script clones the repository (depth 1) into a temporary directory. Exit code is
 * 0 when the total matches --expected (default 456) and every id has a family, 1 otherwise.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO_URL = 'https://github.com/heygen-com/hyperframes.git';
const TYPE_DIR = {
  'hyperframes:block': 'blocks',
  'hyperframes:component': 'components',
  'hyperframes:example': 'examples',
};

/** Family -> [docNeedsFootage, ids]. First family listed wins for an id listed twice. */
export const FAMILIES = {
  'hf-typography': [
    'none',
    'hw-title hw-write-title hw-path-text hw-text-cloud hw-scribble-transition glass-hero glass-shard-title wireframe-portal-title yt-prism-title canopy-part-title weight-wave vfx-text-cursor split-flap-board news-ticker editorial-flash-overlay extruded-logo logo-outro yt-logo-intro blue-sweater-intro-video code-slice-hero',
  ],
  'hf-kinetic-type-parts': [
    'none',
    'bottom-up-letters top-down-letters char-slam-explode text-stagger text-shimmer typewriter typed-prompt scramble-reveal matrix-decode morph-text kinetic-center-build kinetic-type-swap headline-slam blur-in blur-out-up tracking-in per-word-crossfade per-word-rise line-by-line-slide line-swap streaming-text stitched-text-draw text-match-cut type-match-cut text-state-swap texture-mask-text particle-text-dissolve rgb-glitch-text variable-axis-type variable-font-flex mk-emphasis-type inline-highlight marker-highlight strikethrough-replace staggered-fade-up stagger-cascade stagger-lattice',
  ],
  'hf-titlecards': [
    'none',
    'titlecard-calm titlecard-lockup cta-close cta-lockup logo-brand-close logo-sting logo-wall wordmark-tiles store-badge-lockup trust-strip',
  ],
  'hf-lower-thirds': [
    'none',
    'lower-third-bild lt-accent-underline lt-bold-block lt-clean-bar lt-color-block lt-dark-card lt-kicker-name lt-mask-reveal lt-neon-border lt-side-rule lt-soft-pill lt-stack-bars yt-lower-third',
  ],
  'hf-data-charts': [
    'none',
    'data-chart bar-chart-race mk-line-graph mk-progress-stat apple-money-count heatmap week-in-merges ai-answer-rank animated-bar-chart chart-story decline-chart count-up number-pop-in number-wheel conic-progress-ring star-rating-fill cut-the-curve mk-usage-arc oscilloscope-trace waveform',
  ],
  'hf-maps': [
    'none',
    'world-map us-map us-map-bubble us-map-flow us-map-hex spain-map nyc-paris-flight north-korea-locked-down arc-motion-path offset-path-traveler',
  ],
  'hf-steps-timeline': [
    'none',
    'flowchart flowchart-vertical decision-tree hw-pipeline onboarding-stepper-flow signup-flow marker-checklist-card beat-timeline state-chip-rail mk-specs-list constellation-hub locked-nucleus-orbit three-orbiting-cards',
  ],
  'hf-handdrawn': [
    'none',
    'hw-frame hw-arrow hw-boil hw-box-label hw-callout-circle hw-underline whiteboard-ink vox-annotate outline-draw svg-line-draw-loader svg-stroke-trace ink-bleed-reveal yt-circle-pointer yt-feather-highlight mk-callout-highlight cursor-annotate',
  ],
  'hf-code': [
    'none',
    'code-3d-extrude code-diff code-highlight code-morph code-particle-assemble code-scroll code-shader-dissolve code-snippet-apple-terminal-pro code-snippet-dark-2026 code-snippet-dark-modern code-typing code-terminal-run terminal-simulator telemetry-hud',
  ],
  'hf-ui-mock': [
    'none',
    'ai-chat-reveal chatgpt-exchange claude-exchange message-thread-reveal thread-message-stack chat-message chat-thread slack-notification-ad macos-notification liquid-glass-notification native-notification-pop notification-cascade notification-pileup notification-stack instagram-follow tiktok-follow x-post x-follow-card reddit-post yt-comment-card spotify-card share-sheet-carousel ios26-liquid-glass liquid-glass-widgets macos-tahoe-liquid-glass app-showcase heygen-avatar-promo-card vpn-youtube-spot notes-reveal notes-typing ui-3d-reveal vfx-iphone-device device-frame-stage browser-device-stage multi-device-splay parallax-device-dive social-proof-card testimonial-card testimonial-proof-card typing-indicator agent-cursor dart-cursor magnetic-cursor multiplayer-cursors oversized-cursor touch-indicator press-ripple gesture-tap vector-editor-rig',
  ],
  'hf-3d-product': [
    'optional',
    'product-turntable cuboid-carousel exploded-stack gallery-tunnel orbit-card camcorder-hud camera-rig-depth-stack camera-scan-gate frost-sequence-camera-orbit spotlight-card grid-card-assemble tilt-card',
  ],
  'hf-carousels': ['optional', ''],
  'hf-backgrounds': [
    'none',
    'aurora blob chrome-orb cosmic-orb color-wheel flowing-gradient fractal-noise gabor-noise halftone-field hologram holographic liquid-metal marble mesh-gradient mk-background nebula obsidian plasma plastic prism ridged-burn ripple-waves ripples sine-wave snow spiral spiral-galaxy starfield strands stripes sun-burst swirl swirl-vortex thin-film voronoi water worley-noise yt-lcd-background yt-vertical-fill vfx-liquid-background falling-lines godrays goo gooey-split mesh-gradient-bg aurora-drift dynamic-grid grain-field grain-overlay vignette',
  ],
  'hf-transitions': [
    'optional',
    'transitions-3d transitions-blur transitions-cover transitions-destruction transitions-dissolve transitions-distortion transitions-grid transitions-light transitions-mechanical transitions-other transitions-push transitions-radial transitions-scale cross-warp-morph domain-warp-dissolve flash-through-white whip-pan whip-pan-cut beat-freeze-cut chromatic-aberration-wipe colorama-wipe directional-wipe grid-pixelate-wipe halftone-dissolve iris-reveal sdf-iris curtain-reveal torn-paper-rip slit-scan-reveal zoom-through-transition match-cut micro-transitions fade-through shared-axis-y shared-axis-z page-slide mk-clone-wall-transition before-after-wipe',
  ],
  'hf-camera-vfx': [
    'optional',
    'camera-dolly-zoom cinematic-zoom rack-focus focus-rack focus-swap focus-blur-resolve push-in pull-back-reveal parallax-zoom parallax-unzoom pan-stations camera-shake drift-hold yt-camera-move scroll-camera-story chromatic-radial-split chromatic-aberration frost gravitational-lens thermal-distortion lens-flare light-edge light-leak organic-light-leak-overlay light-sweep-pass vfx-anamorphic-flare glitch vfx-magnetic vfx-portal vfx-shatter vfx-liquid-glass freeze-frame-dressing motion-blur echo-smear echo-trail shutter-slam rubber-band-bumper velocity-throw-snap physical-exit ascii-render-pass ordered-dither-pass ascii-trail-reveal path-tracing cinemagraph yt-screen-warp filmed-screen ui-focus-zoom',
  ],
  'hf-motion-atoms': [
    'none',
    'badge-pop beat-accent beat-pulse-background card-resize caret-swap confetti extended-keyframe facet-morph gloss-sweep icon-morph-beat icon-swap input-feedback keyframe-scrub-stack menu-morph modal-morph morph-swap panel-reveal paper-collage-reveal particle-image-reveal pendulum-swing perspective-marquee pull-to-refresh radial-surround scan-band scroll-feed segmentation-flood separator settings-toggle-flow sheet-spring-up shimmer-sweep skeleton-reveal slot-machine-roll soft-blob-touch soft-blur-in spring-pop spring-stack-shuffle split-tilt-cards sticky-mock-swap stop-motion-cadence success-check svg-mask-reveal swipe-rail tabs-slide-indicator ticker-takeover toggle-flip tracing-beam overwhelm-surround lottie-character-walk mk-placeholder-grid avatar-cloud avatar-group-hover comparison-split grade-split-reveal screen-flow-carousel',
  ],
  'hf-captions-text': [
    'none',
    'caption-blend-difference caption-camera-follow caption-clip-wipe caption-editorial-emphasis caption-emoji-pop caption-glitch-rgb caption-gradient-fill caption-highlight caption-kinetic-slam caption-matrix-decode caption-neon-accent caption-neon-glow caption-parallax-layers caption-particle-burst caption-pill-karaoke caption-texture caption-weight-shift',
  ],
  'hf-examples': [
    'none',
    'decision-tree kinetic-type nyt-graph play-mode product-promo swiss-grid vignelli warm-grain',
  ],
  'hf-pr-docs': ['none', ''],
  'hf-avatar': ['required', 'avatar-presenter'],
};

/** Ids that the map lists under two families: the audit takes the family named here. */
const OVERRIDES = {
  'heygen-avatar-promo-card': 'hf-avatar',
  'decision-tree': 'hf-examples',
  'code-diff': 'hf-pr-docs',
  'week-in-merges': 'hf-pr-docs',
};

/** Prefix rules for ids the map lists as a range (carousel-*-N, cursor-*). */
const PREFIX_RULES = [
  [/^carousel-/, 'hf-carousels'],
  [/^cursor-/, 'hf-ui-mock'],
  [/^caption-/, 'hf-captions-text'],
];

/** Families of the map that no registry id belongs to (skills, guides): reported, never assigned. */
export const NON_REGISTRY_FAMILIES = [
  'hf-captions-video',
  'hf-explainer-styles',
  'hf-flat-explainer',
  'hf-site-intro',
  'hf-slides',
  'hf-figma',
  'hf-remotion-port',
  'hf-reverse',
  'hf-music-media',
  'hf-render-features',
];

const FAMILY_BY_ID = new Map();
for (const [family, [, ids]] of Object.entries(FAMILIES)) {
  for (const id of ids.split(/\s+/).filter(Boolean)) {
    if (!FAMILY_BY_ID.has(id)) FAMILY_BY_ID.set(id, family);
  }
}
for (const [id, family] of Object.entries(OVERRIDES)) FAMILY_BY_ID.set(id, family);

export function familyOf(id, type) {
  if (type === 'hyperframes:example') return 'hf-examples';
  const exact = FAMILY_BY_ID.get(id);
  if (exact) return exact;
  for (const [re, family] of PREFIX_RULES) if (re.test(id)) return family;
  return null;
}

export function stripComments(src) {
  return src
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '');
}

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
  return m ? (m[1] ?? m[2]) : null;
}

const isRemote = (s) => /^(?:https?:)?\/\//i.test(s) || /^data:/i.test(s);

/**
 * @param {string} html all HTML of one item, comments included
 * @param {string[]} shipped paths (relative to the item folder and targets) of files shipped with it
 * @param {Array<{type?: string}>} variables
 */
export function classifyFootage(html, shipped, variables) {
  const src = stripComments(html);
  const reasons = [];
  let required = false;
  let optional = false;
  const shippedSet = new Set(shipped.map((p) => p.replace(/^\.?\//, '')));

  for (const tag of src.match(/<video\b[^>]*>/gi) ?? []) {
    const s = attr(tag, 'src');
    const local = s && !isRemote(s) && !s.includes('{{') && shippedSet.has(s.replace(/^\.?\//, ''));
    if (local) {
      optional = true;
      reasons.push('video:shipped');
    } else {
      required = true;
      reasons.push(!s ? 'video:no-src' : isRemote(s) ? 'video:remote-src' : 'video:src-not-shipped');
    }
  }
  if (/<img\b/i.test(src)) {
    optional = true;
    reasons.push('img');
  }
  if ((variables ?? []).some((v) => v?.type === 'image')) {
    optional = true;
    reasons.push('image-variable');
  }
  if (/data-slot\b/i.test(src)) {
    optional = true;
    reasons.push('slot');
  }
  const audio = /<audio\b/i.test(src);
  if (audio) reasons.push('audio');
  return {
    needsFootage: required ? 'required' : optional ? 'optional' : 'none',
    reasons: [...new Set(reasons)],
    audio,
  };
}

export function auditRegistry(repoDir) {
  const registry = JSON.parse(readFileSync(join(repoDir, 'registry', 'registry.json'), 'utf8'));
  const rows = [];
  const problems = [];
  for (const item of registry.items) {
    const folder = TYPE_DIR[item.type];
    if (!folder) {
      problems.push(`${item.name}: unknown type ${item.type}`);
      continue;
    }
    const dir = join(repoDir, 'registry', folder, item.name);
    const metaPath = join(dir, 'registry-item.json');
    if (!existsSync(metaPath)) {
      problems.push(`${item.name}: missing ${folder}/${item.name}/registry-item.json`);
      continue;
    }
    const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
    const files = meta.files ?? [];
    const shipped = files.flatMap((f) => [f.path, f.target].filter(Boolean));
    let html = '';
    for (const f of files) {
      if (!/\.html?$/i.test(f.path)) continue;
      const p = join(dir, f.path);
      if (existsSync(p)) html += `\n${readFileSync(p, 'utf8')}`;
    }
    const footage = classifyFootage(html, shipped, meta.variables);
    rows.push({
      id: item.name,
      type: item.type.replace('hyperframes:', ''),
      family: familyOf(item.name, item.type),
      needsFootage: footage.needsFootage,
      reasons: footage.reasons,
      audio: footage.audio,
      htmlBytes: html.length,
    });
  }
  return { total: registry.items.length, rows, problems };
}

function parseArgs(argv) {
  const out = { expected: 456, quiet: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') out.repo = argv[++i];
    else if (a === '--json') out.json = argv[++i];
    else if (a === '--expected') out.expected = Number(argv[++i]);
    else if (a === '--quiet') out.quiet = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  let repo = args.repo;
  if (!repo) {
    repo = join(mkdtempSync(join(tmpdir(), 'hf-audit-')), 'hyperframes');
    execFileSync('git', ['clone', '--depth', '1', REPO_URL, repo], { stdio: 'ignore' });
  }
  const commit = (() => {
    try {
      return execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    } catch {
      return 'unknown';
    }
  })();
  const { total, rows, problems } = auditRegistry(repo);
  const unclassified = rows.filter((r) => !r.family).map((r) => r.id);
  const registryIds = new Set(rows.map((r) => r.id));
  const mapOnly = [...FAMILY_BY_ID.keys()].filter((id) => !registryIds.has(id));

  const byFamily = {};
  const mismatch = [];
  for (const r of rows) {
    const f = r.family ?? 'UNCLASSIFIED';
    byFamily[f] ??= { count: 0, none: 0, optional: 0, required: 0 };
    byFamily[f].count++;
    byFamily[f][r.needsFootage]++;
    const doc = FAMILIES[f]?.[0];
    if (doc && doc !== r.needsFootage) mismatch.push(`${r.id} (${f}): map ${doc}, html ${r.needsFootage}`);
  }
  const totals = { none: 0, optional: 0, required: 0 };
  for (const r of rows) totals[r.needsFootage]++;

  const report = {
    source: REPO_URL,
    commit,
    registryTotal: total,
    expected: args.expected,
    totalMatches: total === args.expected,
    audited: rows.length,
    unclassified,
    mapIdsNotInRegistry: mapOnly,
    nonRegistryFamilies: NON_REGISTRY_FAMILIES,
    problems,
    totals,
    byFamily,
    mismatchesAgainstMap: mismatch,
    rows,
  };
  if (args.json) writeFileSync(args.json, `${JSON.stringify(report, null, 2)}\n`);

  if (!args.quiet) {
    console.log(`source: ${REPO_URL} @ ${commit}`);
    console.log(`registry ids: ${total} (expected ${args.expected}) -> ${total === args.expected ? 'MATCH' : 'MISMATCH'}`);
    console.log(`audited: ${rows.length}, with a family: ${rows.length - unclassified.length}`);
    console.log(`needsFootage: none ${totals.none}, optional ${totals.optional}, required ${totals.required}`);
    console.log('\nfamily                    count  none optional required');
    for (const [f, c] of Object.entries(byFamily).sort()) {
      console.log(`${f.padEnd(25)} ${String(c.count).padStart(5)} ${String(c.none).padStart(5)} ${String(c.optional).padStart(8)} ${String(c.required).padStart(8)}`);
    }
    if (unclassified.length) console.log(`\nunclassified: ${unclassified.join(', ')}`);
    if (mapOnly.length) console.log(`\nids named in the map but absent from the registry: ${mapOnly.join(', ')}`);
    if (problems.length) console.log(`\nproblems:\n  ${problems.join('\n  ')}`);
    const nonNone = rows.filter((r) => r.needsFootage !== 'none');
    console.log(`\nids that need or accept footage (${nonNone.length}):`);
    for (const r of nonNone) console.log(`  ${r.needsFootage.padEnd(8)} ${r.id} [${r.family}] ${r.reasons.join(',')}`);
    if (mismatch.length) {
      console.log(`\nmismatches against the map's needsFootage column (${mismatch.length}):`);
      for (const m of mismatch) console.log(`  ${m}`);
    }
  }
  process.exit(report.totalMatches && !unclassified.length && !problems.length ? 0 : 1);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
