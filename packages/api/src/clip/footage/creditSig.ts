import { createHmac, timingSafeEqual } from 'node:crypto';

const DOMAIN = 'clip-footage-credit-v2';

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

/**
 * The file a credit belongs to: `file:<fileId>` for a saved file, `asset:<assetId>` for a video
 * proxy. It is part of the signature, so a credit signed for one file is void on any other.
 */
export const creditFile = {
  file: (fileId: string): string => `file:${fileId}`,
  asset: (assetId: string): string => `asset:${assetId}`,
};

const mac = (secret: string, credit: SignableCredit, file: string): Buffer =>
  createHmac('sha256', secret)
    .update(
      [DOMAIN, file, credit.text, credit.url ?? '', credit.source, credit.licence].join('\u0000'),
    )
    .digest();

/** Signs the credit the server found at pick time, so a client cannot change it afterwards. */
export function signCredit(
  env: Record<string, string | undefined>,
  credit: SignableCredit,
  file: string,
): string | undefined {
  const secret = secretOf(env);
  return secret ? mac(secret, credit, file).toString('base64url') : undefined;
}

/** Whether `sig` was made by `signCredit` for exactly this credit on this file. */
export function verifyCredit(
  env: Record<string, string | undefined>,
  credit: SignableCredit,
  sig: unknown,
  file: string,
): boolean {
  const secret = secretOf(env);
  if (!secret || typeof sig !== 'string' || sig.length > 100) {
    return false;
  }
  const given = Buffer.from(sig, 'base64url');
  const expected = mac(secret, credit, file);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
