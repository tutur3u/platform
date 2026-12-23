import { useQuery } from '@tanstack/react-query';
import type { ReadingSupport, ReadingVoice } from '../voice/read-aloud';
import { api } from './api';

/** Whether the computer Lumen runs on can read aloud. Asks for no voices, which takes macOS a moment. */
export const useCanRead = () => useQuery({
  queryKey: ['read-aloud'], queryFn: () => api<ReadingSupport>('/api/voice/read'), staleTime: Number.POSITIVE_INFINITY,
}).data?.supported ?? false;

/** The voices of this Mac. Asked for again when the window gets the focus back: one can be added in System Settings. */
export const useReadingVoices = () => useQuery({
  queryKey: ['read-aloud', 'voices'], queryFn: () => api<{ voices: ReadingVoice[] }>('/api/voice/read/voices'), staleTime: 5_000, refetchOnWindowFocus: true,
}).data?.voices;
