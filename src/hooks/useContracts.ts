'use client';

import { useMemo } from 'react';
import useSWR from 'swr';
import { ApiError, api, EscrowContract, Reputation, AllowedActions } from '@/lib/api';
import { parseAllowedActions, unwrapData } from '@/lib/schemas';
import { allowedActionsKey, contractKey, contractsListKey, type ContractFilters } from '@/lib/swr';
import { ApiError, apiWithMeta, EscrowContract, getResponseEtag, Reputation, unwrapContract } from '@/lib/api';

interface ContractListResponse {
  data: EscrowContract[];
}

export function useContracts(filters?: ContractFilters) {
  const { data, error, isValidating, isLoading, mutate } = useSWR<ContractListResponse>(contractsListKey(filters), {
    revalidateOnFocus: true,
    revalidateOnReconnect: true,
  });
  const contracts = useMemo(
    () => (data?.data ? [...data.data].sort((a, b) => b.id - a.id) : null),
    [data],
  );
  return {
    contracts,
    error: (error as ApiError | null) ?? null,
    isLoading,
    isValidating,
    mutate,
  };
}

export function useContract(id: number | string | null, initialContract?: EscrowContract) {
  const { data, error, isValidating, isLoading, mutate } = useSWR<
    EscrowContract | { data: EscrowContract }
  >(id == null ? null : contractKey(id), initialContract ? { fallbackData: initialContract, revalidateOnMount: false } : {});
  >(id == null ? null : contractKey(id), async (key: string) => {
    const response = await apiWithMeta<unknown>(key, { retries: 0 });
    const parsed = unwrapContract(response.data);
    if (!parsed) {
      throw new ApiError({
        kind: 'schema',
        message: 'Invalid contract response.',
        userMessage: 'Invalid contract response.',
      });
    }
    return parsed;
  });
  const contract = data && 'data' in data ? data.data : data ?? null;
  return {
    contract,
    etag: id == null ? null : getResponseEtag(contractKey(id)),
    error: (error as ApiError | null) ?? null,
    isLoading,
    isValidating,
    mutate,
  };
}

export function useReputation(address: string | null) {
  const key = address ? `/api/v1/reputation/${encodeURIComponent(address)}` : null;
  const { data, error, isValidating, isLoading, mutate } = useSWR<Reputation>(key);
  return {
    reputation: data ?? null,
    error: (error as ApiError | null) ?? null,
    isLoading,
    isValidating,
    mutate,
  };
}

export function useAllowedActions(id: number | string | null, address: string | null) {
  const key = allowedActionsKey(id, address);
  const { data, error, isValidating, isLoading, mutate } = useSWR<AllowedActions>(
    key,
    async (requestKey: string) => {
      const raw = await api<unknown>(requestKey, { retries: 0 });
      const parsed = parseAllowedActions(unwrapData(raw), 'data');
      if (!parsed.ok) {
        throw new ApiError({
          kind: 'schema',
          message: `${parsed.path}: ${parsed.message}`,
          userMessage: 'The API returned an invalid allowed-actions response.',
        });
      }
      return parsed.data;
    },
  );
  return {
    allowedActions: data ?? null,
    error: (error as ApiError | null) ?? null,
    isLoading,
    isValidating,
    mutate,
  };
}
