'use client';
import { useEffect, useState } from 'react';
import { ApiError, isAbortError } from '@/lib/api';
import { assistantRequest } from '@/lib/assistant-api';
import type { Message, RunDetails } from '@/lib/assistant-contracts';
import type { useAssistantAccess } from './use-assistant-access';

const empty = new Map<string, RunDetails | null>();

export function useRunDetails(id: string, messages: Message[], enabled: boolean, revision: number, { request }: ReturnType<typeof useAssistantAccess>) {
  const keys = enabled ? [...new Set(messages.flatMap(message => message.role === 'ASSISTANT' && message.runId ? [message.runId] : []))].join(',') : '';
  const [legacy, setLegacy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [snapshot, setSnapshot] = useState({ revision, details: empty });
  const details = snapshot.revision === revision ? snapshot.details : empty;
  useEffect(() => {
    if (legacy || !keys) return;
    const missing = keys.split(',').filter(key => !details.has(key));
    if (!missing.length) return;
    const controller = new AbortController();
    setFailed(false);
    void (async () => {
      const next = new Map(details);
      for (let offset = 0; offset < missing.length; offset += 50) {
        const ids = missing.slice(offset, offset + 50);
        const result = await request((token, signal) => assistantRequest<RunDetails[]>(
          `/sessions/${encodeURIComponent(id)}/run-details?runIds=${encodeURIComponent(ids.join(','))}`, token, signal), controller.signal);
        const records = new Map(result.map(record => [record.id, record]));
        ids.forEach(runId => next.set(runId, records.get(runId) ?? null));
      }
      if (!controller.signal.aborted) setSnapshot({ revision, details: next });
    })().catch(error => {
      if (controller.signal.aborted || isAbortError(error)) return;
      if (error instanceof ApiError && [404, 405, 501].includes(error.status)) setLegacy(true);
      else setFailed(true);
    });
    return () => controller.abort();
  }, [id, keys, details, legacy, revision, request, attempt]);
  return { details, legacy, failed, retry: () => setAttempt(value => value + 1) };
}
