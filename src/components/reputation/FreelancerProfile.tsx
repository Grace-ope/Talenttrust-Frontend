'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  api,
  EscrowContract,
  getReviews,
  listContracts,
  Reputation,
  Review,
} from '@/lib/api';
import { OnChainReputation, readOnChainReputation } from '@/lib/stellar/reputation';
import { site } from '@/lib/site';
import { CopyButton } from '@/components/CopyButton';

function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  if ((error as { name?: unknown }).name === 'AbortError') return true;
  return (error as { kind?: unknown }).kind === 'aborted';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function truncateAddress(addr: string): string {
  if (addr.length <= 12) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function formatDate(iso?: string): string | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function FreelancerProfile({ address }: { address: string }) {
  const [profileUrl, setProfileUrl] = useState(`/freelancers/${encodeURIComponent(address)}`);

  const [apiResult, setApiResult] = useState<Reputation | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [apiLoading, setApiLoading] = useState(true);

  const [chainResult, setChainResult] = useState<OnChainReputation | null>(null);
  const [chainError, setChainError] = useState<string | null>(null);
  const [chainLoading, setChainLoading] = useState(true);

  const [reviews, setReviews] = useState<Review[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [reviewsError, setReviewsError] = useState<string | null>(null);
  const [reviewsLoading, setReviewsLoading] = useState(true);
  const [loadingMoreReviews, setLoadingMoreReviews] = useState(false);

  const [escrows, setEscrows] = useState<EscrowContract[]>([]);
  const [escrowsError, setEscrowsError] = useState<string | null>(null);
  const [escrowsLoading, setEscrowsLoading] = useState(true);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setProfileUrl(`${window.location.origin}/freelancers/${encodeURIComponent(address)}`);
    }
  }, [address]);

  const fetchApiReputation = useCallback(
    async (signal?: AbortSignal) => {
      setApiLoading(true);
      setApiError(null);
      try {
        const res = await api<Reputation>(`/api/v1/reputation/${encodeURIComponent(address)}`, {
          signal,
        });
        if (signal?.aborted) return;
        setApiResult(res);
      } catch (err) {
        if (signal?.aborted || isAbortError(err)) return;
        setApiError(errorMessage(err));
      } finally {
        if (!signal?.aborted) setApiLoading(false);
      }
    },
    [address],
  );

  const fetchChainReputation = useCallback(
    async (signal?: AbortSignal) => {
      setChainLoading(true);
      setChainError(null);
      try {
        const res = await readOnChainReputation(address);
        if (signal?.aborted) return;
        setChainResult(res);
      } catch (err) {
        if (signal?.aborted || isAbortError(err)) return;
        setChainError(errorMessage(err));
      } finally {
        if (!signal?.aborted) setChainLoading(false);
      }
    },
    [address],
  );

  const fetchInitialReviews = useCallback(
    async (signal?: AbortSignal) => {
      setReviewsLoading(true);
      setReviewsError(null);
      try {
        const page = await getReviews(address, null, { signal });
        if (signal?.aborted) return;
        setReviews(page.reviews);
        setNextCursor(page.nextCursor);
      } catch (err) {
        if (signal?.aborted || isAbortError(err)) return;
        setReviewsError(errorMessage(err));
      } finally {
        if (!signal?.aborted) setReviewsLoading(false);
      }
    },
    [address],
  );

  const loadMoreReviews = useCallback(async () => {
    if (!nextCursor || loadingMoreReviews) return;
    setLoadingMoreReviews(true);
    setReviewsError(null);
    try {
      const page = await getReviews(address, nextCursor);
      setReviews((prev) => [...prev, ...page.reviews]);
      setNextCursor(page.nextCursor);
    } catch (err) {
      if (!isAbortError(err)) {
        setReviewsError(errorMessage(err));
      }
    } finally {
      setLoadingMoreReviews(false);
    }
  }, [address, loadingMoreReviews, nextCursor]);

  const fetchEscrows = useCallback(
    async (signal?: AbortSignal) => {
      setEscrowsLoading(true);
      setEscrowsError(null);
      try {
        const list = await listContracts({ party: address, status: 'Completed', signal });
        if (signal?.aborted) return;
        setEscrows(list.filter((c) => c.freelancer === address && c.status === 'Completed'));
      } catch (err) {
        if (signal?.aborted || isAbortError(err)) return;
        setEscrowsError(errorMessage(err));
      } finally {
        if (!signal?.aborted) setEscrowsLoading(false);
      }
    },
    [address],
  );

  useEffect(() => {
    const controller = new AbortController();
    void fetchApiReputation(controller.signal);
    void fetchChainReputation(controller.signal);
    void fetchInitialReviews(controller.signal);
    void fetchEscrows(controller.signal);
    return () => controller.abort();
  }, [fetchApiReputation, fetchChainReputation, fetchEscrows, fetchInitialReviews]);

  const mismatch =
    apiResult &&
    chainResult &&
    (apiResult.averageRating !== chainResult.averageRating ||
      apiResult.completedContracts !== chainResult.completedContracts ||
      apiResult.totalRating !== chainResult.totalRating);

  const statRow = (label: string, value: React.ReactNode, id: string) => (
    <div key={id} className="stat-row">
      <dt id={id}>{label}</dt>
      <dd aria-labelledby={id}>{value}</dd>
    </div>
  );

  return (
    <div className="stack" style={{ paddingBottom: 64 }}>
      <div className="page-head">
        <p className="small muted">
          <Link href="/reputation">&larr; Reputation lookup</Link>
        </p>
        <h1>Freelancer profile</h1>
        <p className="mono" style={{ wordBreak: 'break-all' }}>
          {address}
        </p>
        <div className="row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center', marginTop: 8 }}>
          <CopyButton value={profileUrl} label="Copy profile link" />
          <a
            href={`https://stellar.expert/explorer/${site.network}/account/${encodeURIComponent(address)}`}
            target="_blank"
            rel="noreferrer"
            className="small"
            aria-label={`View account ${address} on stellar.expert (opens in a new tab)`}
          >
            View on stellar.expert
          </a>
        </div>
      </div>

      {mismatch && (
        <div className="notice notice-info" role="status">
          <strong>The values differ.</strong> The TalentTrust API is a demo mirror &mdash; its data lives in memory and
          can reset. The on-chain value recorded by the escrow contract on Stellar is authoritative.
        </div>
      )}

      <section aria-label="Reputation summary">
        <div className="grid grid-2">
          <div className="card">
            <h2 id="profile-onchain-heading">On-chain (verified)</h2>
            <p className="small muted">Stellar {site.network} &middot; get_reputation</p>
            {chainLoading ? (
              <p className="small muted">Loading on-chain reputation…</p>
            ) : chainError ? (
              <>
                <div className="alert alert-error">{chainError}</div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void fetchChainReputation()}
                >
                  Retry on-chain
                </button>
              </>
            ) : (
              chainResult && (
                <dl className="stats" aria-labelledby="profile-onchain-heading">
                  {statRow('Completed contracts', chainResult.completedContracts, 'profile-onchain-contracts')}
                  {statRow('Total rating points', chainResult.totalRating, 'profile-onchain-total')}
                  {statRow('Average rating', `${chainResult.averageRating.toFixed(2)} / 5`, 'profile-onchain-average')}
                </dl>
              )
            )}
          </div>

          <div className="card">
            <h2 id="profile-api-heading">TalentTrust API (demo)</h2>
            <p className="small muted">In-memory demo data; may reset.</p>
            {apiLoading ? (
              <p className="small muted">Loading API reputation…</p>
            ) : apiError ? (
              <>
                <div className="alert alert-error">{apiError}</div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void fetchApiReputation()}
                >
                  Retry API
                </button>
              </>
            ) : (
              apiResult && (
                <dl className="stats" aria-labelledby="profile-api-heading">
                  {statRow('Completed contracts', apiResult.completedContracts, 'profile-api-contracts')}
                  {statRow('Total rating points', apiResult.totalRating, 'profile-api-total')}
                  {statRow('Average rating', `${(apiResult.averageRating ?? 0).toFixed(2)} / 5`, 'profile-api-average')}
                </dl>
              )
            )}
          </div>
        </div>
      </section>

      <section className="card" aria-labelledby="reviews-heading">
        <h2 id="reviews-heading">Client reviews</h2>
        {reviewsLoading ? (
          <p className="small muted">Loading reviews…</p>
        ) : reviewsError && reviews.length === 0 ? (
          <>
            <div className="alert alert-error">{reviewsError}</div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void fetchInitialReviews()}
            >
              Retry reviews
            </button>
          </>
        ) : reviews.length === 0 ? (
          <p className="muted">No written reviews yet.</p>
        ) : (
          <div className="stack">
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }} className="stack">
              {reviews.map((review, idx) => {
                const key = review.id !== undefined ? String(review.id) : `${review.contractId ?? 'r'}-${idx}`;
                const formattedDate = formatDate(review.createdAt);
                return (
                  <li key={key} className="card" style={{ padding: 16 }}>
                    <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                      <strong>{review.rating} / 5</strong>
                      <div className="row small muted" style={{ gap: 12 }}>
                        {review.reviewer && (
                          <span className="mono" title={review.reviewer}>
                            {truncateAddress(review.reviewer)}
                          </span>
                        )}
                        {review.contractId !== undefined && (
                          <Link href={`/contracts/${review.contractId}`}>Escrow #{review.contractId}</Link>
                        )}
                        {formattedDate && <span>{formattedDate}</span>}
                      </div>
                    </div>
                    {review.comment ? (
                      <p style={{ marginTop: 8, marginBottom: 0 }}>{review.comment}</p>
                    ) : (
                      <p className="small muted" style={{ marginTop: 8, marginBottom: 0 }}>
                        No written comment.
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
            {reviewsError && <div className="alert alert-error">{reviewsError}</div>}
            {nextCursor && (
              <div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={loadingMoreReviews}
                  onClick={() => void loadMoreReviews()}
                >
                  {loadingMoreReviews ? 'Loading more reviews…' : 'Load more reviews'}
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="completed-escrows-heading">
        <h2 id="completed-escrows-heading">Completed escrows</h2>
        {escrowsLoading ? (
          <p className="small muted">Loading completed escrows…</p>
        ) : escrowsError ? (
          <>
            <div className="alert alert-error">{escrowsError}</div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void fetchEscrows()}
            >
              Retry escrows
            </button>
          </>
        ) : escrows.length === 0 ? (
          <p className="muted">No completed escrows yet.</p>
        ) : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }} className="stack">
            {escrows.map((escrow) => (
              <li key={escrow.id} className="card" style={{ padding: 16 }}>
                <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <Link href={`/contracts/${escrow.id}`}>
                      <strong>{escrow.title}</strong>
                    </Link>
                    <p className="small muted" style={{ margin: '4px 0 0' }}>
                      Client:{' '}
                      <span className="mono" title={escrow.client}>
                        {truncateAddress(escrow.client)}
                      </span>{' '}
                      &middot; {escrow.milestones.length}{' '}
                      {escrow.milestones.length === 1 ? 'milestone' : 'milestones'}
                    </p>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <strong>
                      {escrow.releasedAmount} {escrow.token}
                    </strong>
                    <p className="small muted" style={{ margin: '4px 0 0' }}>
                      Completed
                    </p>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
