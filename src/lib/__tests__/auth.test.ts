import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  AuthSignatureFormatError,
  clearAuthSession,
  exchangeToken,
  getAuthSession,
  getAuthToken,
  logout,
  requestChallenge,
  signChallengeWithFreighter,
  signIn,
} from '@/lib/auth';

const mockSignMessage = vi.fn();

vi.mock('@stellar/freighter-api', () => ({
  signMessage: (...args: unknown[]) => mockSignMessage(...args),
}));

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

describe('wallet auth', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearAuthSession();
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    clearAuthSession();
  });

  it('calls challenge and token endpoints in order and stores the token only in memory', async () => {
    const address = 'GABC1234567890';
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const calls: string[] = [];

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.includes('/api/v1/auth/challenge')) {
        return jsonResponse({ challenge: 'sign-this-nonce' });
      }
      if (url.includes('/api/v1/auth/token')) {
        const body = JSON.parse(String(init?.body));
        expect(body).toEqual({
          address,
          challenge: 'sign-this-nonce',
          signature: 'YmFzZTY0c2ln',
        });
        return jsonResponse({
          token: 'jwt-token-123',
          tokenType: 'Bearer',
          expiresAt,
        });
      }
      throw new Error(`Unexpected url: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    mockSignMessage.mockResolvedValue({ signedMessage: 'YmFzZTY0c2ln' });

    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');

    const session = await signIn(address);

    expect(calls[0]).toContain('/api/v1/auth/challenge?address=GABC1234567890');
    expect(calls[1]).toContain('/api/v1/auth/token');
    expect(session.token).toBe('jwt-token-123');
    expect(getAuthToken(address)).toBe('jwt-token-123');
    expect(getAuthToken()).toBe('jwt-token-123');
    expect(setItemSpy).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
  });

  it('expires the stored token once expiresAt has passed', async () => {
    vi.useFakeTimers();
    const now = Date.UTC(2026, 5, 1, 12, 0, 0);
    vi.setSystemTime(now);

    const address = 'GEXPIRE123';
    const expiresAt = new Date(now + 30_000).toISOString();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse({
          token: 'short-lived-jwt',
          tokenType: 'Bearer',
          expiresAt,
        }),
      ),
    );

    await exchangeToken(address, 'nonce', 'sig');
    expect(getAuthToken(address)).toBe('short-lived-jwt');

    vi.advanceTimersByTime(29_999);
    expect(getAuthToken(address)).toBe('short-lived-jwt');

    vi.advanceTimersByTime(1);
    expect(getAuthToken(address)).toBeNull();
    expect(getAuthSession(address)).toBeNull();
  });

  it('raises AuthSignatureFormatError when backend rejects the signature format', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(
          {
            error: 'invalid_signature',
            message: 'Invalid ed25519 signature over UTF-8 challenge bytes',
          },
          401,
        ),
      ),
    );

    await expect(exchangeToken('GADDR', 'challenge-1', 'sep53-sig')).rejects.toBeInstanceOf(
      AuthSignatureFormatError,
    );
  });

  it('isolates Freighter signing in signChallengeWithFreighter', async () => {
    mockSignMessage.mockResolvedValue({ signedMessage: 'c2lnbmVk' });
    await expect(signChallengeWithFreighter('GADDR', 'hello')).resolves.toBe('c2lnbmVk');
    expect(mockSignMessage).toHaveBeenCalledWith('hello', { address: 'GADDR' });
  });

  it('clears the in-memory session and calls POST /api/v1/auth/logout on logout', async () => {
    const address = 'GLOGOUT123';
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ token: 'tok-abc', tokenType: 'Bearer', expiresAt }),
      )
      .mockResolvedValueOnce(jsonResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await exchangeToken(address, 'nonce', 'sig');
    expect(getAuthToken(address)).toBe('tok-abc');

    await logout(address);

    expect(getAuthToken(address)).toBeNull();
    expect(fetchMock).toHaveBeenLastCalledWith(
      expect.stringContaining('/api/v1/auth/logout'),
      expect.objectContaining({
        method: 'POST',
        headers: { authorization: 'Bearer tok-abc' },
      }),
    );
  });

  it('requestChallenge unwraps nested data payloads', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ data: { challenge: 'nested-challenge' } })),
    );
    await expect(requestChallenge('GNESTED')).resolves.toBe('nested-challenge');
  });
});
