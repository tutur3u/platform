'use client';

import { ChevronDown } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@tuturuuu/ui/collapsible';
import { OptimiserView } from './optimiser-view';
import { Outlook } from './outlook';
import { ProjectionView } from './projection-view';
import type {
  InstrumentLotRow,
  InstrumentProduct,
  ProjectionResponse,
} from './types';
import { useInstrumentFormat } from './use-instrument-format';

export function PlanView({
  currency,
  initialProjection,
  lots,
  products,
  wsId,
}: {
  currency: string;
  initialProjection?: ProjectionResponse | null;
  lots: InstrumentLotRow[];
  products: InstrumentProduct[];
  wsId: string;
}) {
  const { t } = useInstrumentFormat();
  return (
    <div className="space-y-5">
      <OptimiserView
        aside={<Outlook currency={currency} wsId={wsId} />}
        currency={currency}
        lots={lots}
        products={products}
        wsId={wsId}
      />
      <Collapsible>
        <CollapsibleTrigger asChild>
          <Button variant="outline" className="group">
            {t('plan.full_forecast')}
            <ChevronDown className="transition-transform group-data-[state=open]:rotate-180" />
          </Button>
        </CollapsibleTrigger>
        {/* Mounted when opened, so it asks for nothing before that. */}
        <CollapsibleContent className="mt-5">
          <ProjectionView
            currency={currency}
            initialProjection={initialProjection}
            products={products}
            lots={lots}
            wsId={wsId}
          />
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
