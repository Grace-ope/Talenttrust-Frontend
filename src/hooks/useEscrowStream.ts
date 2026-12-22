'use client';

import { useEffect, useState } from 'react';
import { useSWRConfig } from 'swr';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { createEscrowStream, type EscrowStreamStatus } from '@/lib/escrowStream';
import { contractKey } from '@/lib/swr';

function getDocumentVisible(): boolean {
  if (typeof document === 'undefined') return true;
  return document.visibilityState !== 'hidden';
}

/**
 * Subscribes to live SSE updates for an escrow contract and revalidates its
 * SWR cache key on each incoming event.
 *
 * Automatically closes the stream when the tab is hidden, when the browser
 * goes offline, or on unmount, and reopens it when visible and online again.
 */
export function useEscrowStream(id: number | string | null | undefined): EscrowStreamStatus {
  const { mutate } = useSWRConfig();
  const isOnline = useOnlineStatus();
  const [isVisible, setIsVisible] = useState<boolean>(getDocumentVisible);
  const [status, setStatus] = useState<EscrowStreamStatus>('closed');

  useEffect(() => {
    if (typeof document === 'undefined') return;
    setIsVisible(getDocumentVisible());

    const handleVisibilityChange = () => {
      setIsVisible(getDocumentVisible());
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  useEffect(() => {
    if (id == null || !isOnline || !isVisible) {
      setStatus('closed');
      return;
    }

    const key = contractKey(id);
    const stream = createEscrowStream(id, {
      onEvent: () => {
        void mutate(key);
      },
      onStatusChange: setStatus,
    });

    return () => {
      stream.close();
    };
  }, [id, isOnline, isVisible, mutate]);

  return status;
}
