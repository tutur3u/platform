import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { useEffect } from 'react';
import { Flows } from '../home/charts';
import { flowsQuery, wholeKey } from './calls';
import { isGone, useWords, wordFor } from './words';

/** How many links join each pair of datasets. */
export function Matrix({
  names,
  onOpen,
}: {
  names: Map<string, string>;
  onOpen: (collection: string) => void;
}) {
  const word = useWords();
  const flows = useQuery(flowsQuery);
  const client = useQueryClient();
  const gone = isGone(flows.error);
  // Then the map is read again as well, so that nothing of the project stays in sight.
  useEffect(() => {
    if (gone) void client.invalidateQueries({ queryKey: wholeKey });
  }, [gone, client]);
  if (flows.isError && (gone || !flows.data))
    return (
      <div
        role="alert"
        className="flex min-h-80 flex-1 flex-col items-center justify-center gap-4 rounded-lg border border-dashed p-8 text-center"
      >
        <p className="max-w-md font-medium">{word(wordFor(flows.error))}</p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void flows.refetch()}
        >
          {word('again')}
        </Button>
      </div>
    );
  if (!flows.data) return <Skeleton className="min-h-80 flex-1 rounded-lg" />;
  return (
    <div className="flex-1 overflow-y-auto rounded-lg border bg-card p-4">
      <Flows flows={flows.data} names={names} onOpen={onOpen} />
    </div>
  );
}
