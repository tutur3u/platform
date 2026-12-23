import { useI18n } from '../i18n';
import type { ProviderInfo } from '../types';
import { ProviderMark } from './provider-mark';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

/** The source of a model, chosen inside the model picker itself. For `ModelPicker`'s `providerChoice`. */
export const providerChoice = (props: { provider: ProviderInfo; providers: readonly ProviderInfo[]; disabled?: boolean; onChange: (id: string) => void }) => ({
  mark: <ProviderMark provider={props.provider.id} size={16} />,
  menu: <ProviderMenu {...props} />,
});

function ProviderMenu({ provider, providers, disabled, onChange }: Parameters<typeof providerChoice>[0]) {
  const { t } = useI18n();
  return (
    <div className="border-b p-2">
      <Select value={provider.id} disabled={disabled} onValueChange={onChange}>
        <SelectTrigger className="w-full" aria-label={t('generate.provider')}><SelectValue /></SelectTrigger>
        <SelectContent>
          {providers.map((item) => (
            <SelectItem key={item.id} value={item.id} title={item.label}>
              <span className="inline-flex items-center gap-2"><ProviderMark provider={item.id} size={16} />{item.label}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
