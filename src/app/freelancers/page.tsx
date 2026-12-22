import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Leaderboard } from '@/components/reputation/Leaderboard';

export const metadata: Metadata = { title: 'Freelancers' };

export default function FreelancersPage() {
  return (
    <div className="container">
      <div className="page-head">
        <h1>Freelancer leaderboard</h1>
        <p>Discover proven freelancers ranked by completed, paid escrow work.</p>
      </div>
      <Suspense fallback={<div className="card muted">Loading leaderboard...</div>}>
        <Leaderboard />
      </Suspense>
    </div>
  );
}
