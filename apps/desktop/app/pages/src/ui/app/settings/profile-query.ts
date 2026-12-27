import { useQuery } from '@tanstack/react-query';
import { call } from '../../this-mac';
import { useAppFacts } from './mac-api';

export function useProfile() {
  const facts = useAppFacts().data;
  const enabled = facts?.signedIn === true && facts.isHere === false;
  return useQuery({
    queryKey: ['settings-mac', 'profile'],
    enabled,
    queryFn: async () => {
      const answer = await call('settings.profile');
      if (!answer.ok) throw new Error();
      return answer.value as { name: string; email: string };
    },
    staleTime: Infinity,
    retry: false,
    retryOnMount: false,
  });
}
