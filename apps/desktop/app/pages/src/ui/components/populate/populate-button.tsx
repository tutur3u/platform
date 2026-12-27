import { WandSparkles } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { type ComponentProps, useState } from 'react';
import { PopulateDialog } from './populate-dialog';
import { usePopulateText } from './use-populate-text';

/** Opens Smart Populate for one dataset, or for all data when no dataset is given. */
export function PopulateButton({ collectionId, ...props }: { collectionId?: string } & Omit<ComponentProps<typeof Button>, 'onClick'>) {
  const { p } = usePopulateText();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" {...props} onClick={() => setOpen(true)}>
        <WandSparkles aria-hidden="true" />
        {p('populate.button')}
      </Button>
      {open && <PopulateDialog open onOpenChange={setOpen} collectionId={collectionId} />}
    </>
  );
}
