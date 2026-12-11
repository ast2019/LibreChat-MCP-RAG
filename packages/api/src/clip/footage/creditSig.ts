import { createHmac, timingSafeEqual } from 'node:crypto';

const DOMAIN = 'clip-footage-credit-v1';

export interface SignableCredit {
  text: string;
  url?: string;
  source: string;
  licence: string;
}

/** The key the credit is signed with; absent when the server has no secret configured. */
function secretOf(env: Record<string, string | undefined>): string | null {
  const secret = env.CREDS_KEY || env.JWT_SECRET;
  return secret ? secret : null;
}

const mac = (secret: string, credit: SignableCredit): Buffer =>
  createHmac('sha256', secret)
    .update([DOMAIN, credit.text, credit.url ?? '', credit.source, credit.licence].join('\u0000'))
    .digest();

/** Signs the credit the server found at pick time, so a client cannot change it afterwards. */
export function signCredit(
  env: Record<string, string | undefined>,
  credit: SignableCredit,
): string | undefined {
  const secret = secretOf(env);
  return secret ? mac(secret, credit).toString('base64url') : undefined;
}

/** Whether `sig` was made by `signCredit` for exactly this credit. */
export function verifyCredit(
  env: Record<string, string | undefined>,
  credit: SignableCredit,
  sig: unknown,
): boolean {
  const secret = secretOf(env);
  if (!secret || typeof sig !== 'string' || sig.length > 100) {
    return false;
  }
  const given = Buffer.from(sig, 'base64url');
  const expected = mac(secret, credit);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
