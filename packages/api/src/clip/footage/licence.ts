/** A licence a clip may use: its display name and whether it asks for credit on the video. */
export interface AllowedLicence {
  label: string;
  burnCredit: boolean;
}

const clip = (value: string, max: number): string =>
  value.replace(/\s+/g, ' ').trim().slice(0, max);

/** Terms that never pass: non-commercial, no-derivatives, GFDL and anything unfree. */
const REJECT =
  /(^|[-\s])(nc|nd)([-\s]|$)|gfdl|fair use|copyright(ed)?\b|all rights|non-?commercial|no ?deriv/i;

/**
 * Reads a licence name as Wikimedia Commons reports it (`LicenseShortName`). Only CC0, public
 * domain, CC BY and CC BY-SA are allowed; everything else returns null.
 */
export function allowedLicenceName(name: unknown): AllowedLicence | null {
  if (typeof name !== 'string') {
    return null;
  }
  const value = clip(name, 60);
  if (!value || REJECT.test(value)) {
    return null;
  }
  if (/^cc[- ]?0\b/i.test(value)) {
    return { label: 'CC0 1.0', burnCredit: false };
  }
  if (/^(public domain|pd)(\b|-)/i.test(value) || /^cc[- ]pdm\b/i.test(value)) {
    return { label: 'Public Domain', burnCredit: false };
  }
  if (/^cc[- ]by[- ]sa\b/i.test(value)) {
    return { label: value, burnCredit: true };
  }
  if (/^cc[- ]by(\s+\d|\s*$)/i.test(value)) {
    return { label: value, burnCredit: true };
  }
  return null;
}

/** Reads a Creative Commons licence URL (the Internet Archive's `licenseurl`). */
export function allowedLicenceUrl(url: unknown): AllowedLicence | null {
  if (typeof url !== 'string') {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.hostname !== 'creativecommons.org' && parsed.hostname !== 'www.creativecommons.org') {
    return null;
  }
  const path = parsed.pathname.replace(/\/+$/, '');
  if (/^\/publicdomain\/zero\/1\.0$/.test(path)) {
    return { label: 'CC0 1.0', burnCredit: false };
  }
  if (/^\/publicdomain\/mark\/1\.0$/.test(path)) {
    return { label: 'Public Domain Mark', burnCredit: false };
  }
  const sa = /^\/licenses\/by-sa\/(\d\.\d)$/.exec(path);
  if (sa) {
    return { label: `CC BY-SA ${sa[1]}`, burnCredit: true };
  }
  const by = /^\/licenses\/by\/(\d\.\d)$/.exec(path);
  if (by) {
    return { label: `CC BY ${by[1]}`, burnCredit: true };
  }
  return null;
}

export const NASA_LICENCE: AllowedLicence = {
  label: 'NASA media (see usage guidelines)',
  burnCredit: false,
};

/** Licences of the keyed stock sources, which a picked item may also carry. */
const KEYED_LICENCES: Record<string, boolean> = {
  'Pexels License': true,
  'Unsplash License': false,
  'Pixabay Content License': false,
  'CC0 1.0': false,
  'Public Domain Mark': false,
};

/**
 * Whether a licence name carried on a scene is one a clip may use, and if so whether the credit
 * goes on the video. The client sends the name back, so the server decides from the name only.
 */
export function creditLicence(name: unknown): { burnCredit: boolean } | null {
  if (typeof name !== 'string') {
    return null;
  }
  /** The earlier label stays valid for scenes saved before the wording changed */
  if (name === NASA_LICENCE.label || name === 'NASA media (public domain)') {
    return { burnCredit: NASA_LICENCE.burnCredit };
  }
  if (Object.prototype.hasOwnProperty.call(KEYED_LICENCES, name)) {
    return { burnCredit: KEYED_LICENCES[name] };
  }
  const parsed = allowedLicenceName(name);
  return parsed ? { burnCredit: parsed.burnCredit } : null;
}
