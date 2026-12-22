import { signMessage } from '@stellar/freighter-api';
import { site } from './site';

export interface AuthSession {
  address: string;
  token: string;
  tokenType: 'Bearer';
  expiresAt: string;
  expiresAtMs: number;
}

export class AuthError extends Error {
  readonly code: string;
  readonly status?: number;

  constructor(message: string, opts: { code?: string; status?: number } = {}) {
    super(message);
    this.name = 'AuthError';
    this.code = opts.code ?? 'auth_error';
    this.status = opts.status;
  }
}

/**
 * Raised when Freighter's signature format (e.g. SEP-53 prefixed hash) is
 * rejected by the backend, which expects base64 ed25519 over the exact UTF-8
 * challenge bytes.
 */
export class AuthSignatureFormatError extends AuthError {
  constructor(
    message = 'Wallet signature format was rejected by the server. Freighter may be using a SEP-53 prefixed signature instead of raw UTF-8 bytes.',
    status?: number,
  ) {
    super(message, { code: 'signature_format_unsupported', status });
    this.name = 'AuthSignatureFormatError';
  }
}

export type ChallengeSigner = (address: string, challenge: string) => Promise<string>;

const sessions = new Map<string, AuthSession>();
let activeAddress: string | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore listener errors
    }
  }
}

export function subscribeAuth(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setActiveAuthAddress(address: string | null): void {
  activeAddress = address;
  notify();
}

export function getActiveAuthAddress(): string | null {
  return activeAddress;
}

export function getAuthSession(address?: string, now: number = Date.now()): AuthSession | null {
  const key = address ?? activeAddress;
  if (!key) return null;
  const session = sessions.get(key);
  if (!session) return null;
  if (now >= session.expiresAtMs) {
    sessions.delete(key);
    notify();
    return null;
  }
  return session;
}

export function getAuthToken(address?: string, now: number = Date.now()): string | null {
  return getAuthSession(address, now)?.token ?? null;
}

export function setAuthSession(session: AuthSession): void {
  sessions.set(session.address, session);
  activeAddress = session.address;
  notify();
}

export function clearAuthSession(address?: string): void {
  if (address) {
    const deleted = sessions.delete(address);
    if (activeAddress === address) {
      activeAddress = null;
    }
    if (deleted || activeAddress === null) {
      notify();
    }
    return;
  }

  if (activeAddress) {
    sessions.delete(activeAddress);
  } else {
    sessions.clear();
  }
  notify();
}

function unwrapPayload(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object') {
    const rec = raw as Record<string, unknown>;
    if (rec.data && typeof rec.data === 'object') {
      return rec.data as Record<string, unknown>;
    }
    return rec;
  }
  return {};
}

function extractErrorInfo(raw: unknown): { code?: string; message?: string } {
  if (raw && typeof raw === 'object') {
    const rec = raw as Record<string, unknown>;
    return {
      code:
        typeof rec.error === 'string'
          ? rec.error
          : typeof rec.code === 'string'
            ? rec.code
            : undefined,
      message: typeof rec.message === 'string' ? rec.message : undefined,
    };
  }
  return {};
}

function isSignatureFormatRejection(status: number, code?: string, message?: string): boolean {
  if (status !== 400 && status !== 401 && status !== 422) return false;
  const haystack = `${code ?? ''} ${message ?? ''}`.toLowerCase();
  return (
    haystack.includes('signature') ||
    haystack.includes('sep-53') ||
    haystack.includes('sep53') ||
    haystack.includes('ed25519')
  );
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Isolated Freighter signing adapter.
 *
 * Freighter's `signMessage` may sign a SEP-53 prefixed hash rather than raw
 * UTF-8 bytes; keeping signing isolated here allows swapping or adapting the
 * wallet signing method in one place.
 */
export async function signChallengeWithFreighter(
  address: string,
  challenge: string,
): Promise<string> {
  if (typeof window === 'undefined') {
    throw new AuthError('Wallet signing is only available in the browser.', {
      code: 'ssr_unavailable',
    });
  }

  const result = await signMessage(challenge, { address });
  if (result.error) {
    const msg =
      typeof result.error === 'string'
        ? result.error
        : result.error.message || 'Freighter failed to sign the challenge.';
    throw new AuthError(msg, { code: 'wallet_sign_failed' });
  }

  const signed = result.signedMessage as unknown;
  if (typeof signed === 'string' && signed.length > 0) {
    return signed;
  }
  if (signed instanceof Uint8Array && signed.length > 0) {
    return bytesToBase64(signed);
  }
  if (
    signed &&
    typeof signed === 'object' &&
    'data' in signed &&
    Array.isArray((signed as { data: unknown }).data)
  ) {
    return bytesToBase64(Uint8Array.from((signed as { data: number[] }).data));
  }

  throw new AuthSignatureFormatError('Freighter did not return a valid base64 signature.');
}

/**
 * Request a fresh sign-in challenge for `address`.
 */
export async function requestChallenge(address: string): Promise<string> {
  const url = `${site.apiUrl}/api/v1/auth/challenge?address=${encodeURIComponent(address)}`;
  const res = await fetch(url, {
    method: 'GET',
    cache: 'no-store',
  });

  const raw = await res.json().catch(() => ({}));
  if (!res.ok) {
    const { code, message } = extractErrorInfo(raw);
    throw new AuthError(message || `Failed to request auth challenge (${res.status})`, {
      code: code ?? 'challenge_failed',
      status: res.status,
    });
  }

  const payload = unwrapPayload(raw);
  if (typeof payload.challenge !== 'string' || payload.challenge.length === 0) {
    throw new AuthError('Auth challenge response did not include a challenge string.', {
      code: 'invalid_challenge_response',
    });
  }

  return payload.challenge;
}

/**
 * Exchange a signed challenge for a Bearer JWT and store it in memory keyed by address.
 */
export async function exchangeToken(
  address: string,
  challenge: string,
  signature: string,
): Promise<AuthSession> {
  const url = `${site.apiUrl}/api/v1/auth/token`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ address, challenge, signature }),
    cache: 'no-store',
  });

  const raw = await res.json().catch(() => ({}));
  if (!res.ok) {
    const { code, message } = extractErrorInfo(raw);
    if (isSignatureFormatRejection(res.status, code, message)) {
      throw new AuthSignatureFormatError(
        message ||
          'Server rejected the wallet signature format. Freighter may have signed a SEP-53 prefixed hash.',
        res.status,
      );
    }
    throw new AuthError(message || `Failed to exchange auth token (${res.status})`, {
      code: code ?? 'token_exchange_failed',
      status: res.status,
    });
  }

  const payload = unwrapPayload(raw);
  const token = payload.token;
  const expiresAt = payload.expiresAt;
  const tokenType = payload.tokenType === 'Bearer' ? 'Bearer' : 'Bearer';

  if (typeof token !== 'string' || token.length === 0 || typeof expiresAt !== 'string') {
    throw new AuthError('Auth token response was missing token or expiresAt.', {
      code: 'invalid_token_response',
    });
  }

  const expiresAtMs = Date.parse(expiresAt);
  if (Number.isNaN(expiresAtMs)) {
    throw new AuthError('Auth token response contained an invalid expiresAt timestamp.', {
      code: 'invalid_token_response',
    });
  }

  const session: AuthSession = {
    address,
    token,
    tokenType,
    expiresAt,
    expiresAtMs,
  };

  setAuthSession(session);
  return session;
}

/**
 * Complete the full challenge -> sign -> token exchange flow.
 */
export async function signIn(
  address: string,
  signer: ChallengeSigner = signChallengeWithFreighter,
): Promise<AuthSession> {
  const challenge = await requestChallenge(address);
  const signature = await signer(address, challenge);
  return exchangeToken(address, challenge, signature);
}

/**
 * Clear the in-memory session and notify the backend logout endpoint.
 */
export async function logout(address?: string): Promise<void> {
  const target = address ?? activeAddress;
  const token = target ? (sessions.get(target)?.token ?? null) : null;

  if (target) {
    sessions.delete(target);
    if (activeAddress === target) {
      activeAddress = null;
    }
  } else {
    sessions.clear();
  }
  notify();

  const headers: Record<string, string> = {};
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }

  try {
    await fetch(`${site.apiUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: Object.keys(headers).length > 0 ? headers : undefined,
      cache: 'no-store',
    });
  } catch {
    // Local session is already cleared; ignore network errors during logout.
  }
}
