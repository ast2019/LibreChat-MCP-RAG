import { createHmac, timingSafeEqual } from 'node:crypto';

const PREFIX = 'hk1';
const LABEL = 'hivegpt-hermes-llm';

const sign = (userId: string, secret: string) =>
  createHmac('sha256', secret).update(`${LABEL}:${userId}`).digest('base64url');

/**
 * The key a user's Hermes sends with its model calls: names the user and is signed with the
 * service token, so the api knows whom to bill without storing anything. It grants nothing on
 * its own: every call also needs the egress header, the user's current access and credit.
 */
export function mintHermesLlmKey(userId: string, secret: string): string {
  return `${PREFIX}_${userId}_${sign(userId, secret)}`;
}

/** The user a key belongs to, or null for a key that is malformed or not signed by `secret`. */
export function readHermesLlmKey(key: string | undefined | null, secret: string): string | null {
  const match = /^hk1_([a-f0-9]{24})_([A-Za-z0-9_-]{43})$/.exec(key ?? '');
  if (!match || !secret) {
    return null;
  }
  const [, userId, given] = match;
  const expected = Buffer.from(sign(userId, secret));
  const actual = Buffer.from(given);
  return actual.length === expected.length && timingSafeEqual(actual, expected) ? userId : null;
}

/** Constant-time comparison of a header value with the shared token. */
export function sameSecret(given: string | undefined | null, secret: string): boolean {
  if (!given || !secret) {
    return false;
  }
  const a = createHmac('sha256', LABEL).update(given).digest();
  const b = createHmac('sha256', LABEL).update(secret).digest();
  return timingSafeEqual(a, b);
}
