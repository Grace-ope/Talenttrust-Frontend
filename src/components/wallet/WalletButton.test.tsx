import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { WalletButton } from './WalletButton';
import { WalletProvider } from './WalletProvider';
import * as freighter from '@/lib/stellar/freighterWallet';
import * as network from '@/lib/stellar/network';
import { clearAuthSession, getAuthToken } from '@/lib/auth';
import * as React from 'react';

let mockWatchCallback:
  | ((params: {
      address?: string;
      network?: string;
      networkPassphrase?: string;
      error?: unknown;
    }) => void)
  | null = null;

const mockSignMessage = vi.fn();

vi.mock('@/lib/stellar/freighterWallet');
vi.mock('@/lib/stellar/network');
vi.mock('@stellar/freighter-api', () => ({
  WatchWalletChanges: class {
    watch = vi.fn((cb) => {
      mockWatchCallback = cb;
      return {};
    });
    stop = vi.fn();
  },
  signMessage: (...args: unknown[]) => mockSignMessage(...args),
}));

const TestWrapper = ({ children }: { children: React.ReactNode }) => (
  <WalletProvider>{children}</WalletProvider>
);

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

describe('WalletButton', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWatchCallback = null;
    clearAuthSession();
    localStorage.clear();
    vi.mocked(network.expectedPassphrase).mockReturnValue('Test SDF Network ; September 2015');
    vi.mocked(freighter.isInstalled).mockResolvedValue(true);
    vi.mocked(freighter.requestAccessSafe).mockResolvedValue({
      address: 'GACCOUNT111111111111111111111111111111111111111111111111',
    });
    vi.mocked(freighter.getNetworkPassphrase).mockResolvedValue('Test SDF Network ; September 2015');
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
      writable: true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearAuthSession();
  });

  it('renders without crashing', () => {
    render(
      <TestWrapper>
        <WalletButton />
      </TestWrapper>,
    );
  });

  it('is keyboard navigable with Tab', () => {
    render(
      <TestWrapper>
        <WalletButton />
      </TestWrapper>,
    );

    const button = screen.getByRole('button');
    button.focus();
    expect(button).toHaveFocus();
  });

  it('supports signing in and signing out from the wallet menu', async () => {
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/api/v1/auth/challenge')) {
        return jsonResponse({ challenge: 'challenge-xyz' });
      }
      if (url.includes('/api/v1/auth/token')) {
        return jsonResponse({ token: 'jwt-123', tokenType: 'Bearer', expiresAt });
      }
      if (url.includes('/api/v1/auth/logout')) {
        return jsonResponse({ ok: true });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    mockSignMessage.mockResolvedValue({ signedMessage: 'c2lnbmF0dXJl' });

    render(
      <TestWrapper>
        <WalletButton />
      </TestWrapper>,
    );

    fireEvent.click(screen.getByRole('button', { name: /connect wallet/i }));
    const addressBtn = await screen.findByRole('button', { name: /GACCOU\.\.\.1111/i });
    fireEvent.click(addressBtn);

    const signInItem = screen.getByRole('menuitem', { name: /^sign in$/i });
    fireEvent.click(signInItem);

    await waitFor(() => {
      expect(screen.getByRole('menuitem', { name: /^sign out$/i })).toBeInTheDocument();
    });
    expect(getAuthToken()).toBe('jwt-123');

    fireEvent.click(screen.getByRole('menuitem', { name: /^sign out$/i }));
    await waitFor(() => {
      expect(getAuthToken()).toBeNull();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/auth/logout'),
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('clears the session and calls logout when the Freighter account changes', async () => {
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/api/v1/auth/challenge')) {
        return jsonResponse({ challenge: 'challenge-1' });
      }
      if (url.includes('/api/v1/auth/token')) {
        return jsonResponse({ token: 'jwt-acct-1', tokenType: 'Bearer', expiresAt });
      }
      if (url.includes('/api/v1/auth/logout')) {
        return jsonResponse({ ok: true });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    mockSignMessage.mockResolvedValue({ signedMessage: 'c2lnMQ==' });

    render(
      <TestWrapper>
        <WalletButton />
      </TestWrapper>,
    );

    fireEvent.click(screen.getByRole('button', { name: /connect wallet/i }));
    const addressBtn = await screen.findByRole('button', { name: /GACCOU\.\.\.1111/i });
    fireEvent.click(addressBtn);
    fireEvent.click(screen.getByRole('menuitem', { name: /^sign in$/i }));

    await waitFor(() => {
      expect(getAuthToken()).toBe('jwt-acct-1');
    });

    await act(async () => {
      mockWatchCallback?.({
        address: 'GACCOUNT222222222222222222222222222222222222222222222222',
        networkPassphrase: 'Test SDF Network ; September 2015',
      });
    });

    await waitFor(() => {
      expect(getAuthToken()).toBeNull();
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/auth/logout'),
        expect.objectContaining({
          method: 'POST',
          headers: { authorization: 'Bearer jwt-acct-1' },
        }),
      );
    });
  });
});
