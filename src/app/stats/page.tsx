import type { Metadata } from 'next';
import { StatsDashboard } from '@/components/stats/StatsDashboard';

export const metadata: Metadata = {
  title: 'Protocol Statistics',
  description: 'Public totals and status breakdown for TalentTrust escrows.',
};

export default function StatsPage() {
  return (
    <div className="container">
      <div className="page-head">
        <h1>Protocol statistics</h1>
        <p>Public totals from the TalentTrust API for a quick health and activity read.</p>
      </div>
      <StatsDashboard />
    </div>
  );
}
