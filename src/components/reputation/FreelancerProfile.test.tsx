/// <reference types="vitest" />
/// <reference types="@testing-library/jest-dom/vitest" />

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Keypair } from '@stellar/stellar-sdk';
import { FreelancerProfile } from './FreelancerProfile';
import FreelancerProfilePage, { generateMetadata } from '@/app/freelancers/[address]/page';
import { readOnChainReputation } from '@/lib/stellar/reputation';
import { parseReviewList } from '@/lib/schemas';
import type { EscrowContract } from '@/lib/api';

const notFoundMock = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
);

vi.mock('next/navigation', () => ({
  notFound: notFoundMock,
}));

vi.mock('@/lib/stellar/reputation', () => ({
  readOnChainReputation: vi.fn(),
}));

const mockReadOnChain = vi.mocked(readOnChainReputation);
const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

const makeAddress = () => Keypair.random().publicKey();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeContract(overrides: Partial<EscrowContract> = {}): EscrowContract {
  return {
    id: 1,
    title: 'Design system build',
    client: makeAddress(),
    freelancer: makeAddress(),
    token: 'USDC',
    milestones: [{ index: 0, title: 'Delivery', amount: 500, released: true }],
    totalAmount: 500,
    fundedAmount: 500,
    releasedAmount: 500,
    status: 'Completed',
    reputationIssued: true,
    ...overrides,
  };
}

describe('FreelancerProfile', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    mockReadOnChain.mockReset();
    notFoundMock.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows API reputation, on-chain reputation, reviews, completed escrows, and copy-link control', async () => {
    const address = makeAddress();
    const otherClient = makeAddress();
    const freelancerEscrow = makeContract({ id: 10, title: 'Smart contract audit', freelancer: address, client: otherClient });
    const clientEscrow = makeContract({ id: 11, title: 'Client-side contract', client: address, freelancer: otherClient });

    mockReadOnChain.mockResolvedValue({
      address,
      completedContracts: 3,
      totalRating: 15,
      averageRating: 5,
    });

    fetchMock.mockImplementation((url: string) => {
      if (url.includes('/reviews')) {
        return Promise.resolve(
          jsonResponse({
            reviews: [
              {
                id: 'rev-1',
                contractId: 10,
                reviewer: otherClient,
                rating: 5,
                comment: 'Clear communication and fast delivery.',
                createdAt: '2026-01-15T00:00:00Z',
              },
            ],
            nextCursor: null,
          }),
        );
      }
      if (url.includes('/api/v1/contracts')) {
        return Promise.resolve(jsonResponse({ data: [freelancerEscrow, clientEscrow] }));
      }
      return Promise.resolve(
        jsonResponse({
          address,
          completedContracts: 3,
          totalRating: 15,
          averageRating: 5,
        }),
      );
    });

    render(<FreelancerProfile address={address} />);

    expect(screen.getByRole('button', { name: /copy profile link/i })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getAllByText('5.00 / 5')).toHaveLength(2);
    });

    expect(screen.getByRole('heading', { name: 'On-chain (verified)' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'TalentTrust API (demo)' })).toBeInTheDocument();
    expect(screen.getByText('Clear communication and fast delivery.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Smart contract audit' })).toHaveAttribute('href', '/contracts/10');
    expect(screen.queryByText('Client-side contract')).not.toBeInTheDocument();
  });

  it('paginates reviews by cursor and hides the button when exhausted', async () => {
    const address = makeAddress();
    mockReadOnChain.mockResolvedValue({
      address,
      completedContracts: 2,
      totalRating: 9,
      averageRating: 4.5,
    });

    fetchMock.mockImplementation((url: string) => {
      if (url.includes('/reviews')) {
        if (url.includes('cursor=page-2')) {
          return Promise.resolve(
            jsonResponse({
              reviews: [{ id: 'rev-2', rating: 4, comment: 'Second page review.' }],
              nextCursor: null,
            }),
          );
        }
        return Promise.resolve(
          jsonResponse({
            reviews: [{ id: 'rev-1', rating: 5, comment: 'First page review.' }],
            nextCursor: 'page-2',
          }),
        );
      }
      if (url.includes('/api/v1/contracts')) {
        return Promise.resolve(jsonResponse({ data: [] }));
      }
      return Promise.resolve(
        jsonResponse({
          address,
          completedContracts: 2,
          totalRating: 9,
          averageRating: 4.5,
        }),
      );
    });

    const user = userEvent.setup();
    render(<FreelancerProfile address={address} />);

    await waitFor(() => expect(screen.getByText('First page review.')).toBeInTheDocument());
    const loadMore = screen.getByRole('button', { name: /load more reviews/i });
    await user.click(loadMore);

    await waitFor(() => expect(screen.getByText('Second page review.')).toBeInTheDocument());
    expect(screen.getByText('First page review.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /load more reviews/i })).not.toBeInTheDocument();
  });

  it('handles empty reviews and empty completed escrows states', async () => {
    const address = makeAddress();
    mockReadOnChain.mockResolvedValue({
      address,
      completedContracts: 0,
      totalRating: 0,
      averageRating: 0,
    });

    fetchMock.mockImplementation((url: string) => {
      if (url.includes('/reviews')) {
        return Promise.resolve(jsonResponse({ reviews: [], nextCursor: null }));
      }
      if (url.includes('/api/v1/contracts')) {
        return Promise.resolve(jsonResponse({ data: [] }));
      }
      return Promise.resolve(
        jsonResponse({
          address,
          completedContracts: 0,
          totalRating: 0,
          averageRating: 0,
        }),
      );
    });

    render(<FreelancerProfile address={address} />);

    await waitFor(() => expect(screen.getByText('No written reviews yet.')).toBeInTheDocument());
    expect(screen.getByText('No completed escrows yet.')).toBeInTheDocument();
  });
});

describe('FreelancerProfilePage and metadata', () => {
  beforeEach(() => {
    notFoundMock.mockClear();
  });

  it('calls notFound() for invalid or checksum-failing addresses', async () => {
    await expect(
      FreelancerProfilePage({ params: Promise.resolve({ address: 'not-a-valid-address' }) }),
    ).rejects.toThrow('NEXT_NOT_FOUND');
    expect(notFoundMock).toHaveBeenCalledTimes(1);

    const valid = makeAddress();
    const badChecksum = `${valid.slice(0, -1)}${valid.endsWith('X') ? 'Y' : 'X'}`;
    await expect(
      FreelancerProfilePage({ params: Promise.resolve({ address: badChecksum }) }),
    ).rejects.toThrow('NEXT_NOT_FOUND');
    expect(notFoundMock).toHaveBeenCalledTimes(2);
  });

  it('generates per-address Open Graph metadata for valid addresses', async () => {
    const valid = makeAddress();
    const meta = await generateMetadata({ params: Promise.resolve({ address: valid }) });

    expect(meta.title).toContain(valid.slice(0, 6));
    expect(meta.description).toContain(valid);
    expect(meta.openGraph?.title).toContain(valid.slice(0, 6));
    expect(meta.openGraph?.description).toContain(valid);
    expect(meta.openGraph?.url).toBe(`/freelancers/${encodeURIComponent(valid)}`);
  });
});

describe('parseReviewList', () => {
  it('parses envelope, object, and array shapes', () => {
    const wrapped = parseReviewList({
      data: {
        reviews: [{ id: 1, rating: 5, comment: 'Great' }],
        nextCursor: 'abc',
      },
    });
    expect(wrapped.ok).toBe(true);
    if (wrapped.ok) {
      expect(wrapped.data.reviews).toHaveLength(1);
      expect(wrapped.data.nextCursor).toBe('abc');
    }

    const plainArray = parseReviewList([{ rating: 4 }]);
    expect(plainArray.ok).toBe(true);
    if (plainArray.ok) {
      expect(plainArray.data.reviews).toHaveLength(1);
      expect(plainArray.data.nextCursor).toBeNull();
    }

    const invalid = parseReviewList({ reviews: [{ rating: 'bad' }] });
    expect(invalid.ok).toBe(false);
  });
});
