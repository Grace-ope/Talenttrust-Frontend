'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ApiError, Reputation, ReputationSort, listReputation } from '@/lib/api';

const SORTS: { value: ReputationSort; label: string }[] = [
  { value: 'rating_desc', label: 'Highest rated' },
  { value: 'completed_desc', label: 'Most completed' },
  { value: 'recent_desc', label: 'Most recent' },
];

function parseSort(value: string | null): ReputationSort {
  if (value === 'completed_desc' || value === 'recent_desc' || value === 'rating_desc') return value;
  return 'rating_desc';
}

function parseMinCompleted(value: string | null): number {
  if (!value) return 0;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) return 0;
  return n;
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.userMessage;
  return error instanceof Error ? error.message : String(error);
}

export function Leaderboard() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const sort = parseSort(searchParams.get('sort'));
  const minCompleted = parseMinCompleted(searchParams.get('minCompleted'));

  const [items, setItems] = useState<Reputation[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  const requestRef = useRef(0);

  const updateParams = useCallback(
    (next: { sort?: ReputationSort; minCompleted?: number }) => {
      const params = new URLSearchParams(searchParams.toString());
      const nextSort = next.sort ?? sort;
      const nextMin = next.minCompleted ?? minCompleted;
      if (nextSort === 'rating_desc') params.delete('sort');
      else params.set('sort', nextSort);
      if (nextMin <= 0) params.delete('minCompleted');
      else params.set('minCompleted', String(nextMin));
      const qs = params.toString();
      router.replace(`${pathname}${qs ? `?${qs}` : ''}`, { scroll: false });
    },
    [minCompleted, pathname, router, searchParams, sort],
  );

  const load = useCallback(async () => {
    const seq = ++requestRef.current;
    setLoading(true);
    setError(null);
    setMoreError(null);
    try {
      const page = await listReputation({ sort, minCompleted: minCompleted || undefined });
      if (seq !== requestRef.current) return;
      setItems(page.items);
      setNextCursor(page.nextCursor);
    } catch (e) {
      if (seq !== requestRef.current) return;
      setError(errorMessage(e));
      setItems([]);
      setNextCursor(null);
    } finally {
      if (seq === requestRef.current) setLoading(false);
    }
  }, [minCompleted, sort]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    const cursor = nextCursor;
    const seq = requestRef.current;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await listReputation({ sort, minCompleted: minCompleted || undefined, cursor });
      if (seq !== requestRef.current) return;
      setItems((prev) => {
        const seen = new Set(prev.map((item) => item.address));
        const merged = [...prev];
        for (const item of page.items) {
          if (seen.has(item.address)) continue;
          seen.add(item.address);
          merged.push(item);
        }
        return merged;
      });
      setNextCursor(page.nextCursor);
    } catch (e) {
      if (seq !== requestRef.current) return;
      setMoreError(errorMessage(e));
    } finally {
      if (seq === requestRef.current) setLoadingMore(false);
    }
  };

  const rows = useMemo(() => items, [items]);

  return (
    <div className="stack">
      <div className="card">
        <div className="toolbar" aria-label="Leaderboard filters">
          <div className="field">
            <label htmlFor="leaderboard-sort">Sort</label>
            <select
              id="leaderboard-sort"
              className="input"
              value={sort}
              onChange={(e) => updateParams({ sort: parseSort(e.target.value) })}
            >
              {SORTS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="leaderboard-min-completed">Minimum completed</label>
            <input
              id="leaderboard-min-completed"
              className="input"
              type="number"
              min={0}
              step={1}
              inputMode="numeric"
              value={String(minCompleted)}
              onChange={(e) => {
                const next = e.target.value === '' ? 0 : Number(e.target.value);
                updateParams({ minCompleted: Number.isFinite(next) && next >= 0 ? Math.floor(next) : 0 });
              }}
            />
          </div>
        </div>
      </div>

      {loading ? (
        <div className="card muted" role="status" aria-live="polite">
          Loading freelancer leaderboard...
        </div>
      ) : error ? (
        <div className="card stack" role="alert">
          <p className="error-text" style={{ margin: 0 }}>{error}</p>
          <div>
            <button type="button" className="btn btn-secondary" onClick={() => void load()}>
              Retry
            </button>
          </div>
        </div>
      ) : rows.length === 0 ? (
        <div className="card muted">No freelancers match these filters.</div>
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Freelancer leaderboard ranked by reputation</caption>
              <thead>
                <tr>
                  <th scope="col">Rank</th>
                  <th scope="col">Address</th>
                  <th scope="col">Completed</th>
                  <th scope="col">Average rating</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((item, index) => (
                  <tr key={item.address}>
                    <td>{index + 1}</td>
                    <td>
                      <Link className="mono" href={`/reputation?address=${encodeURIComponent(item.address)}`}>
                        {item.address}
                      </Link>
                    </td>
                    <td>{item.completedContracts}</td>
                    <td>{item.averageRating.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {moreError && (
            <p className="error-text" role="alert" style={{ marginTop: 12 }}>
              {moreError}
            </p>
          )}
          {nextCursor && (
            <div style={{ marginTop: 16 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void loadMore()}
                disabled={loadingMore}
              >
                {loadingMore ? 'Loading more...' : 'Load more'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
