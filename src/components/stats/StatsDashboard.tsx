'use client';

import { useMemo } from 'react';
import { EscrowContract, Stats } from '@/lib/api';
import { useStats } from '@/hooks/useStats';

const STATUS_ORDER: EscrowContract['status'][] = [
  'Created',
  'Funded',
  'Completed',
  'Disputed',
  'Resolved',
  'Cancelled',
];

function ratio(stats: Stats): string {
  if (stats.totalEscrowed <= 0) return '0%';
  const value = (stats.totalReleased / stats.totalEscrowed) * 100;
  if (!Number.isFinite(value)) return '0%';
  return `${value.toFixed(1)}%`;
}

function StatCard(props: { label: string; value: string; id: string }) {
  return (
    <div className="card stat-card">
      <p className="small muted" id={props.id}>{props.label}</p>
      <p className="stat-card-value" aria-labelledby={props.id}>{props.value}</p>
    </div>
  );
}

export function StatsDashboard() {
  const { stats, error, isLoading, mutate } = useStats();

  const maxCount = useMemo(() => {
    if (!stats) return 0;
    return Math.max(0, ...STATUS_ORDER.map((status) => stats.byStatus[status] ?? 0));
  }, [stats]);

  if (isLoading) {
    return <div className="card muted" role="status" aria-live="polite">Loading protocol statistics...</div>;
  }

  if (error) {
    return (
      <div className="card stack" role="alert">
        <p className="error-text" style={{ margin: 0 }}>{error.message || 'Could not load protocol statistics.'}</p>
        <div>
          <button type="button" className="btn btn-secondary" onClick={() => void mutate()}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!stats) {
    return <div className="card muted">No statistics available.</div>;
  }

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="grid grid-4" aria-label="Protocol totals">
        <StatCard id="stat-total-escrows" label="Total escrows" value={String(stats.contracts)} />
        <StatCard id="stat-total-escrowed" label="Total escrowed" value={String(stats.totalEscrowed)} />
        <StatCard id="stat-total-released" label="Total released" value={String(stats.totalReleased)} />
        <StatCard id="stat-release-ratio" label="Release ratio" value={ratio(stats)} />
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Escrows by status</h2>
        <p className="small muted" id="status-chart-desc">
          Horizontal bars show the number of escrows in each status. Exact values are listed in the table below.
        </p>

        <div className="status-bars" role="img" aria-label="Escrow counts by status" aria-describedby="status-chart-desc">
          {STATUS_ORDER.map((status) => {
            const count = stats.byStatus[status] ?? 0;
            const width = maxCount > 0 ? (count / maxCount) * 100 : 0;
            return (
              <div key={status} className="status-bar-row">
                <span className="status-bar-label">{status}</span>
                <div className="status-bar-track" aria-hidden="true">
                  <div className="status-bar-fill" style={{ width: `${width}%` }}>
                    <span className="sr-only">{count}</span>
                  </div>
                </div>
                <span className="status-bar-value">{count}</span>
              </div>
            );
          })}
        </div>

        <div className="table-wrap" style={{ marginTop: 20 }}>
          <table className="data-table">
            <caption>Escrow status breakdown</caption>
            <thead>
              <tr>
                <th scope="col">Status</th>
                <th scope="col">Count</th>
              </tr>
            </thead>
            <tbody>
              {STATUS_ORDER.map((status) => (
                <tr key={status}>
                  <th scope="row">{status}</th>
                  <td>{stats.byStatus[status] ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
