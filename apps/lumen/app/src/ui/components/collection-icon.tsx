import { datasetIcon } from '../lib/dataset-icons';
import type { Collection } from '../types';

/** The collection's chosen icon, or its kind's icon when none is chosen or the collection is unknown. */
export function CollectionIcon({ collection, kind, className }: {
  collection?: Pick<Collection, 'kind' | 'icon'>;
  kind?: Collection['kind'];
  className?: string;
}) {
  const { Icon } = datasetIcon(collection ?? (kind ? { kind } : undefined));
  return <Icon className={className} aria-hidden="true" />;
}
