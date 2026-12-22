'use client';

import useSWR from 'swr';
import { getStats, Stats } from '@/lib/api';

export const STATS_KEY = '/stats';

export function useStats() {
  const { data, error, isLoading, isValidating, mutate } = useSWR<Stats>(STATS_KEY, () => getStats(), {
    revalidateOnFocus: true,
    revalidateOnReconnect: true,
  });

  return {
    stats: data ?? null,
    error: (error as Error | null) ?? null,
    isLoading,
    isValidating,
    mutate,
  };
}
