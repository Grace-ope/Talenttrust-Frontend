import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { validateAddress } from '@/lib/stellar/address';
import { site } from '@/lib/site';
import { FreelancerProfile } from '@/components/reputation/FreelancerProfile';

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ address: string }>;
}): Promise<Metadata> {
  const { address } = await params;
  const validation = validateAddress(decodeURIComponent(address));
  if (!validation.ok) {
    return { title: 'Freelancer not found' };
  }

  const normalized = validation.value;
  const label = shortAddress(normalized);
  const title = `Freelancer ${label}`;
  const ogTitle = `${title} | ${site.name}`;
  const description = `Verified on-chain reputation, client reviews, and completed escrows for ${normalized} on ${site.name}.`;

  return {
    title,
    description,
    openGraph: {
      title: ogTitle,
      description,
      url: `/freelancers/${encodeURIComponent(normalized)}`,
      siteName: site.name,
      type: 'profile',
      locale: 'en_US',
    },
    twitter: {
      card: 'summary',
      title: ogTitle,
      description,
    },
  };
}

export default async function FreelancerProfilePage({
  params,
}: {
  params: Promise<{ address: string }>;
}) {
  const { address } = await params;
  const validation = validateAddress(decodeURIComponent(address));
  if (!validation.ok) {
    notFound();
  }

  return (
    <div className="container">
      <FreelancerProfile address={validation.value} />
    </div>
  );
}
