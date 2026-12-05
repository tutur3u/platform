import { Sparkles } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Card } from '@tuturuuu/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useId } from 'react';
import { useCopy } from '../../i18n';
import type { SampleScenario, SampleSize } from '../../lib/ports/types';

const SIZES: readonly SampleSize[] = ['small', 'medium', 'large'];

/** Realistic generated data to test with: a scenario and a size. */
export function SampleForm({
  scenario,
  size,
  pending,
  onScenarioChange,
  onSizeChange,
  onGenerate,
}: {
  scenario: SampleScenario;
  size: SampleSize;
  pending: boolean;
  onScenarioChange: (scenario: SampleScenario) => void;
  onSizeChange: (size: SampleSize) => void;
  onGenerate: () => void;
}) {
  const { m } = useCopy();
  const copy = m.add.sample;
  const scenarioId = useId();
  const sizeId = useId();
  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex flex-col gap-0.5">
        <h2 className="m-0 font-semibold text-base tracking-tight">
          {copy.title}
        </h2>
        <p className="m-0 text-muted-foreground text-sm">{copy.description}</p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={scenarioId} className="font-medium text-sm">
            {copy.scenario}
          </label>
          <Select
            value={scenario}
            onValueChange={(value) => {
              if (value === 'compliance-finance') onScenarioChange(value);
            }}
          >
            <SelectTrigger id={scenarioId}>
              <SelectValue placeholder={copy.scenario_placeholder} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="compliance-finance">
                {copy.scenarios['compliance-finance']}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={sizeId} className="font-medium text-sm">
            {copy.size}
          </label>
          <Select
            value={size}
            onValueChange={(value) => {
              const next = SIZES.find((entry) => entry === value);
              if (next) onSizeChange(next);
            }}
          >
            <SelectTrigger id={sizeId}>
              <SelectValue placeholder={copy.size_placeholder} />
            </SelectTrigger>
            <SelectContent>
              {SIZES.map((entry) => (
                <SelectItem key={entry} value={entry}>
                  {copy.sizes[entry]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="flex justify-end">
        <Button disabled={pending} onClick={onGenerate}>
          <Sparkles aria-hidden />
          {copy.generate}
        </Button>
      </div>
    </Card>
  );
}
