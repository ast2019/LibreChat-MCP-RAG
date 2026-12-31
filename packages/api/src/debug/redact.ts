import { redactMessage } from '@librechat/data-schemas';

const SHARE_LINE_CHARS = 1_000;

const IPV4 = /\b(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}\b/g;
/** Four or more hex groups: IPv6, never a `12:33:28` time */
const IPV6 = /\b([0-9a-f]{1,4})(?::[0-9a-f]{0,4}){3,7}\b/gi;

/**
 * What the logger's own redaction does not cover, applied after it: Iranian mobile numbers
 * (phone sign-in), secret-named JSON fields and query parameters, long hex secrets (the
 * deployment's `SERVICE_HEX_*` values), GitHub and AWS keys. Ids stay readable: a Mongo id is
 * 24 hex characters and a request id 32, both under the 48 the hex rule needs.
 */
const EXTRA_PATTERNS: Array<[RegExp, string]> = [
  [/(?<![\d+])(?:\+98|0098|0)9\d{9}(?!\d)/g, '[phone]'],
  [
    /("(?:password|passwd|pass|secret|token|apiKey|api_key|accessToken|refreshToken|clientSecret|client_secret|authorization|cookie|otp|pin)"\s*:\s*")(?:\\.|[^"\\])*"/gi,
    '$1[REDACTED]"',
  ],
  [/\b((?:password|passwd|token|secret|apikey|otp)=)[^\s&"']+/gi, '$1[REDACTED]'],
  [/\b((?:gh[pousr]_|github_pat_))[A-Za-z0-9_]{10,}/g, '$1[REDACTED]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED_AWS_KEY]'],
  [/\b[a-f0-9]{48,}\b/gi, '[hex]'],
];

/**
 * A stack frame's location: `(file:///app/node_modules/@remotion/renderer/x.js:10:5)`, a bare
 * `at /app/x.js:1:2`, or a Windows path. Scoped packages put an `@` in the path, which the email
 * redaction would otherwise read as `local@domain.js` and mask the whole frame.
 */
const STACK_LOCATION =
  /(?<=\(|\bat )(?:file:\/\/\/?|\/|[A-Za-z]:\\)[^()\s]*?:\d+(?::\d+)?(?=\)|\s|$)/g;
/** The `@` of a scoped package directory (`/@scope/`), the only `@` a frame keeps. */
const SCOPE_AT = /([/\\])@(?=[\w.-]+[/\\])/g;
const SCOPE_SLOT = '\u0000scope\u0000';
const FRAME_SLOT = (i: number): string => `\u0000frame${i}\u0000`;

function redactExtra(text: string): string {
  return EXTRA_PATTERNS.reduce((value, [pattern, replacement]) => {
    return value.replace(pattern, replacement);
  }, text);
}

/** A frame through the full redaction (tokens, keys, emails), its scoped package names intact. */
function maskFrame(location: string): string {
  return redactMessage(location.replace(SCOPE_AT, `$1${SCOPE_SLOT}`)).replaceAll(SCOPE_SLOT, '@');
}

/**
 * Log text made safe for a link anyone holding the code can open: the logger's redaction again
 * (tokens, keys, cookies, emails), the extra patterns above, IP addresses cut to their network
 * and a length cap. Stack frames keep their paths.
 */
export function maskShareLogText(text: string, maxChars: number = SHARE_LINE_CHARS): string {
  const frames: string[] = [];
  const shielded = text.replace(STACK_LOCATION, (location) => {
    frames.push(maskFrame(location));
    return FRAME_SLOT(frames.length - 1);
  });
  return (
    redactExtra(redactMessage(shielded))
      // eslint-disable-next-line no-control-regex -- NUL is the frame placeholder delimiter
      .replace(/\u0000frame(\d+)\u0000/g, (_, i: string) => frames[Number(i)] ?? '')
      .replace(IPV4, '$1.$2.x.x')
      .replace(IPV6, '$1:…')
      .slice(0, maxChars)
  );
}

/** Every string of a JSON-like value through {@link maskShareLogText}. */
export function maskDeep<T>(value: T, depth = 0): T {
  if (typeof value === 'string') {
    return maskShareLogText(value) as T;
  }
  if (depth > 8 || value == null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => maskDeep(item, depth + 1)) as T;
  }
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    out[key] = maskDeep(item, depth + 1);
  }
  return out as T;
}
