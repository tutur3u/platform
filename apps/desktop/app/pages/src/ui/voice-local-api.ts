import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LocalJob } from '../local-ai/jobs';
import type { LocalSpeechStatus } from '../voice/local-catalog';
import { api } from './api';

type Status = LocalSpeechStatus & { job: LocalJob; /** The model that `job` is about. */ jobModel?: string };
export const VOICE_LOCAL = ['voice-local'];

/** Speech models on this computer: what is here, what is downloading, and the ways to change it. */
export function useLocalSpeech() {
  const client = useQueryClient();
  const keep = (value: Status) => client.setQueryData<Status>(VOICE_LOCAL, value);
  const status = useQuery({
    queryKey: VOICE_LOCAL,
    queryFn: () => api<Status>('/api/voice/local'),
    refetchInterval: (query) => query.state.data?.job.state === 'working' ? 800 : false,
    refetchOnMount: 'always',
  });
  const download = useMutation({
    mutationFn: (model: string) => api<Status>('/api/voice/local', { method: 'POST', body: { consent: true, model } }), onSuccess: keep,
  });
  const cancel = useMutation({ mutationFn: () => api<Status>('/api/voice/local/download', { method: 'DELETE' }), onSuccess: keep });
  const remove = useMutation({ mutationFn: (model: string) => api<Status>(`/api/voice/local/models/${model}`, { method: 'DELETE' }), onSuccess: keep });
  return { status, download, cancel, remove };
}
