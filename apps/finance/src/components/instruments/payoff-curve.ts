import { useQuery } from '@tanstack/react-query';
import { instrumentsUrl } from './api';
import type {
  InstrumentLotRow,
  PayoffCurvePoint,
  ValuationResponse,
} from './types';

export const payoffCurveKey = (wsId: string) => [
  'instrument-payoff-curve',
  wsId,
];

const NO_POINTS: PayoffCurvePoint[] = [];

/**
 * What selling this one lot would pay on each day ahead. Only held lots have a
 * curve, and it is not asked for while the lot's amounts are hidden.
 */
export function usePayoffCurve(
  wsId: string,
  lot: InstrumentLotRow | null,
  hidden: boolean
) {
  const lotId = lot?.id ?? '';
  const query = useQuery({
    enabled: lot?.status === 'holding' && !hidden,
    queryFn: async () => {
      const params = new URLSearchParams({ changes: '0', curve: '1', lotId });
      const res = await fetch(
        instrumentsUrl(wsId, `value?${params.toString()}`)
      );
      if (!res.ok) throw new Error('Payoff curve failed');
      const body = (await res.json()) as ValuationResponse;
      const priced = body.lots.find((item) => item.lotId === lotId);
      return {
        points: priced?.payoffCurve ?? NO_POINTS,
        tooLarge: priced?.payoffCurveTooLarge ?? false,
      };
    },
    queryKey: [...payoffCurveKey(wsId), lotId],
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: 0,
  });
  return {
    isLoading: query.isLoading,
    points: query.data?.points ?? NO_POINTS,
    tooLarge: query.data?.tooLarge ?? false,
  };
}
