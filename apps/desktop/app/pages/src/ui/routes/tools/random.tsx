import {
  Copy,
  Fingerprint,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
} from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import {
  type Dispatch,
  type SetStateAction,
  useId,
  useMemo,
  useState,
} from 'react';
import { IconChoices } from '../../components/setting-parts';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/single-line-select';
import { useI18n } from '../../i18n';
import { copyText } from '../../lib/clipboard';
import {
  type GeneratedRandomValue,
  generateRandomValues,
} from './random-generator';
import {
  buildRandomGeneratorOptions,
  clampNumber,
  FIELD_LIMITS,
  type IdFormat,
  isWeak,
  type RandomGeneratorSettings,
  type TokenFormat,
} from './random-generator-state';

const SETS = [
  ['includeUppercase', 'tools.random.uppercase'],
  ['includeLowercase', 'tools.random.lowercase'],
  ['includeNumbers', 'tools.random.numbers'],
  ['includeSymbols', 'tools.random.symbols'],
] as const;
const KINDS = {
  uuid: 'tools.random.uuid',
  id: 'tools.random.id',
  token: 'tools.random.token',
  password: 'tools.random.password',
} as const;

/** What is typed waits until the person is done, so that "16" is not cut short at "1". */
function NumberField({
  label,
  limits,
  value,
  onChange,
}: {
  label: string;
  limits: { min: number; max: number };
  value: number;
  onChange: (value: number) => void;
}) {
  const id = useId();
  const [typed, setTyped] = useState<string | null>(null);
  const done = () => {
    if (typed === null) return;
    setTyped(null);
    onChange(clampNumber(typed, limits.min, limits.max));
  };
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>
        {label} ({limits.min}–{limits.max})
      </Label>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        placeholder={`${limits.min}–${limits.max}`}
        {...limits}
        value={typed ?? value}
        onBlur={done}
        onKeyDown={(event) => {
          if (event.key === 'Enter') done();
        }}
        onChange={(event) => {
          const { value: next } = event.target;
          const number = Number(next);
          if (
            next &&
            Number.isInteger(number) &&
            number >= limits.min &&
            number <= limits.max
          ) {
            setTyped(null);
            onChange(number);
          } else setTyped(next);
        }}
      />
    </div>
  );
}

/** Random values from the browser's secure source. They are passwords and keys: never kept, logged or sent. */
export function RandomTool({
  settings,
  setSettings,
}: {
  settings: RandomGeneratorSettings;
  setSettings: Dispatch<SetStateAction<RandomGeneratorSettings>>;
}) {
  const { t } = useI18n();
  const id = useId();
  /** How often new ones were asked for, and how many. A changed setting takes the words about them away. */
  const [again, setAgain] = useState({ turn: 0, n: 0 });
  const put = (change: Partial<RandomGeneratorSettings>) => {
    setAgain(({ turn }) => ({ turn, n: 0 }));
    setSettings((before) => ({ ...before, ...change }));
  };
  const { values, failure } = useMemo((): {
    values: GeneratedRandomValue[];
    failure?: 'tools.random.noSet' | 'tools.random.failed';
  } => {
    const options = buildRandomGeneratorOptions(settings);
    if (!options) return { values: [], failure: 'tools.random.noSet' };
    try {
      return { values: generateRandomValues(options) };
    } catch {
      return { values: [], failure: 'tools.random.failed' };
    }
  }, [settings, again.turn]);
  const copy = async (text: string) => {
    if (await copyText(text)) toast.success(t('tools.copied'));
    else toast.error(t('tools.notCopied'));
  };
  const { activeTab: kind, idFormat, tokenFormat } = settings;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[20rem_minmax(0,1fr)]">
      <div className="space-y-5">
        <IconChoices
          label={t('tools.random.kind')}
          value={kind}
          onChange={(activeTab) => put({ activeTab })}
          choices={[
            { value: 'ids', label: t('tools.random.ids'), icon: Fingerprint },
            {
              value: 'tokens',
              label: t('tools.random.tokens'),
              icon: KeyRound,
            },
            {
              value: 'passwords',
              label: t('tools.random.passwords'),
              icon: Lock,
            },
          ]}
        />
        <NumberField
          label={t('tools.random.count')}
          limits={FIELD_LIMITS.batchCount}
          value={settings.batchCount}
          onChange={(batchCount) => put({ batchCount })}
        />
        {kind === 'ids' && (
          <>
            <div className="space-y-2">
              <Label htmlFor={`${id}-id`}>{t('tools.random.format')}</Label>
              <Select
                value={idFormat}
                onValueChange={(value) => put({ idFormat: value as IdFormat })}
              >
                <SelectTrigger id={`${id}-id`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="nanoid">
                    {t('tools.random.nanoid')}
                  </SelectItem>
                  <SelectItem value="uuid">UUID v4</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {idFormat === 'nanoid' && (
              <NumberField
                label={t('tools.random.length')}
                limits={FIELD_LIMITS.idLength}
                value={settings.idLength}
                onChange={(idLength) => put({ idLength })}
              />
            )}
          </>
        )}
        {kind === 'tokens' && (
          <>
            <div className="space-y-2">
              <Label htmlFor={`${id}-token`}>{t('tools.random.format')}</Label>
              <Select
                value={tokenFormat}
                onValueChange={(value) =>
                  put({ tokenFormat: value as TokenFormat })
                }
              >
                <SelectTrigger id={`${id}-token`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="base64url">Base64url</SelectItem>
                  <SelectItem value="hex">Hex</SelectItem>
                  <SelectItem value="api-key">
                    {t('tools.random.apiKey')}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <NumberField
              label={t('tools.random.bytes')}
              limits={FIELD_LIMITS.tokenByteLength}
              value={settings.tokenByteLength}
              onChange={(tokenByteLength) => put({ tokenByteLength })}
            />
            {tokenFormat === 'api-key' && (
              <div className="space-y-2">
                <Label htmlFor={`${id}-prefix`}>
                  {t('tools.random.prefix')}
                </Label>
                <Input
                  id={`${id}-prefix`}
                  maxLength={40}
                  value={settings.tokenPrefix}
                  placeholder={t('tools.random.prefixHint')}
                  onChange={(event) => put({ tokenPrefix: event.target.value })}
                />
              </div>
            )}
          </>
        )}
        {kind === 'passwords' && (
          <>
            <NumberField
              label={t('tools.random.length')}
              limits={FIELD_LIMITS.passwordLength}
              value={settings.passwordLength}
              onChange={(passwordLength) => put({ passwordLength })}
            />
            <fieldset className="space-y-3">
              <legend className="mb-3 font-medium text-sm">
                {t('tools.random.sets')}
              </legend>
              {SETS.map(([field, name]) => (
                <Label
                  key={field}
                  className="flex items-center gap-2 font-normal"
                >
                  <Checkbox
                    checked={settings[field]}
                    onCheckedChange={(checked) =>
                      put({ [field]: checked === true })
                    }
                  />
                  {t(name)}
                </Label>
              ))}
            </fieldset>
            <Label className="flex items-center justify-between gap-4">
              <span>
                {t('tools.random.clear')}
                <span className="block font-normal text-muted-foreground text-xs">
                  {t('tools.random.clearHint')}
                </span>
              </span>
              <Switch
                checked={settings.excludeAmbiguous}
                onCheckedChange={(excludeAmbiguous) =>
                  put({ excludeAmbiguous })
                }
              />
            </Label>
          </>
        )}
        <Button
          type="button"
          className="w-full"
          disabled={failure === 'tools.random.noSet'}
          onClick={() =>
            setAgain({ turn: again.turn + 1, n: settings.batchCount })
          }
        >
          <RefreshCw aria-hidden="true" />
          {t('tools.random.again')}
        </Button>
        {/* Always here. A new part each time, so that the same words are read out again. */}
        <p role="status" className="sr-only">
          {again.n > 0 && !failure && (
            <span key={again.turn}>
              {t('tools.random.made', { n: again.n })}
            </span>
          )}
        </p>
        <p className="text-muted-foreground text-xs">
          {t('tools.random.private')}
        </p>
      </div>
      <section
        aria-label={t('tools.random.values')}
        className="min-w-0 space-y-3"
      >
        {failure ? (
          <p
            role="alert"
            className="rounded-lg border border-destructive/50 p-3 text-sm"
          >
            {t(failure)}
          </p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-semibold">{t('tools.random.values')}</h2>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  void copy(values.map(({ value }) => value).join('\n'))
                }
              >
                <Copy aria-hidden="true" />
                {t('tools.random.copyAll')}
              </Button>
            </div>
            {isWeak(values) && (
              <p
                role="status"
                className="rounded-lg border border-destructive/50 p-3 text-sm"
              >
                {t('tools.random.weak')}
              </p>
            )}
            <ul className="divide-y rounded-lg border">
              {values.map((item, index) => (
                <li key={item.id} className="flex items-start gap-3 p-3">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <code className="block select-all break-all text-sm">
                      {item.value}
                    </code>
                    <div className="flex gap-1.5">
                      <Badge variant="secondary">{t(KINDS[item.kind])}</Badge>
                      <Badge variant="outline">
                        <ShieldCheck aria-hidden="true" />
                        {t('tools.random.bits', { n: item.entropyBits })}
                      </Badge>
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label={t('tools.random.copyOne', { n: index + 1 })}
                    title={t('tools.random.copyOne', { n: index + 1 })}
                    onClick={() => void copy(item.value)}
                  >
                    <Copy aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
