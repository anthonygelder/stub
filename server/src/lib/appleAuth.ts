import crypto from 'crypto';
import jwt from 'jsonwebtoken';

/**
 * Verifies an identity token from native Sign in with Apple (App Review Guideline 4.8).
 * Checks the signature against Apple's published keys, the issuer, the audience
 * (the iOS bundle ID and/or Services ID) and expiry.
 */
const APPLE_ISSUER = 'https://appleid.apple.com';
const APPLE_KEYS_URL = 'https://appleid.apple.com/auth/keys';
const KEY_CACHE_MS = 60 * 60 * 1000;

interface AppleJwk { kid: string; kty: string; alg: string; use: string; n: string; e: string }
let cachedKeys: { keys: AppleJwk[]; fetchedAt: number } | null = null;

async function getAppleKeys(forceRefresh = false): Promise<AppleJwk[]> {
  if (!forceRefresh && cachedKeys && Date.now() - cachedKeys.fetchedAt < KEY_CACHE_MS) return cachedKeys.keys;
  const res = await fetch(APPLE_KEYS_URL);
  if (!res.ok) throw new Error(`Apple keys request failed: ${res.status}`);
  const body = (await res.json()) as { keys: AppleJwk[] };
  cachedKeys = { keys: body.keys, fetchedAt: Date.now() };
  return body.keys;
}

export interface AppleIdentity {
  sub: string;
  email?: string;
  emailVerified: boolean;
  isPrivateEmail: boolean;
}

export async function verifyAppleIdentityToken(identityToken: string, audiences: string[]): Promise<AppleIdentity> {
  const allowed = audiences.filter(Boolean);
  if (allowed.length === 0) throw new AppleAuthError('Sign in with Apple is not configured', 503, 'APPLE_NOT_CONFIGURED');

  const decoded = jwt.decode(identityToken, { complete: true });
  const kid = decoded && typeof decoded === 'object' ? decoded.header.kid : undefined;
  if (!kid) throw new AppleAuthError('Invalid Apple identity token', 401, 'INVALID_APPLE_TOKEN');

  let jwk = (await getAppleKeys()).find((k) => k.kid === kid);
  if (!jwk) jwk = (await getAppleKeys(true)).find((k) => k.kid === kid); // Apple rotated keys
  if (!jwk) throw new AppleAuthError('Invalid Apple identity token', 401, 'INVALID_APPLE_TOKEN');

  const publicKey = crypto.createPublicKey({ key: jwk as unknown as crypto.JsonWebKey, format: 'jwk' });

  try {
    const payload = jwt.verify(identityToken, publicKey, {
      algorithms: ['RS256'],
      issuer: APPLE_ISSUER,
      audience: allowed as [string, ...string[]],
    }) as jwt.JwtPayload & { email?: string; email_verified?: string | boolean; is_private_email?: string | boolean };

    if (!payload.sub) throw new Error('missing sub');
    return {
      sub: payload.sub,
      email: payload.email,
      emailVerified: payload.email_verified === true || payload.email_verified === 'true',
      isPrivateEmail: payload.is_private_email === true || payload.is_private_email === 'true',
    };
  } catch {
    throw new AppleAuthError('Invalid Apple identity token', 401, 'INVALID_APPLE_TOKEN');
  }
}

export class AppleAuthError extends Error {
  constructor(message: string, public statusCode: number, public code: string) {
    super(message);
  }
}
