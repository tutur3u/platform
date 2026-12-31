import { ArrowRight } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { type ReactNode, useId } from 'react';
import { Disclosure, DisclosureTitle } from '../../components/disclosure';
import { useI18n } from '../../i18n';
import { useAskAgain } from './home-api';

const row =
  'flex w-full min-w-0 items-center gap-3 rounded-lg px-2 py-2 text-left text-sm';

/** A row leads somewhere once it has a key. Until then it only shows. */
export function Row({
  onOpen,
  before,
  children,
}: {
  onOpen?: (() => void) | undefined;
  /** Something to press that does not open the row. */
  before?: ReactNode;
  children: ReactNode;
}) {
  const line = onOpen ? (
    <button
      type="button"
      className={cn(row, 'cursor-pointer hover:bg-muted')}
      onClick={onOpen}
    >
      {children}
    </button>
  ) : (
    <div className={row}>{children}</div>
  );
  if (!before) return <li>{line}</li>;
  return (
    <li className="flex min-w-0 items-center gap-1 pl-2">
      {before}
      {line}
    </li>
  );
}

export function Section({
  icon,
  title,
  note,
  action,
  onAction,
  children,
}: {
  icon?: ReactNode;
  title: string;
  note?: string | undefined;
  action?: string;
  onAction?: () => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-2">
      <div
        data-widget-title=""
        className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b pb-2"
      >
        <div data-tools="" />
        {icon}
        <h2 id={id} className="text-balance font-semibold text-sm">
          {title}
        </h2>
        {note && (
          <span className="text-muted-foreground text-xs tabular-nums">
            {note}
          </span>
        )}
        {action && (
          <Button
            className="-mr-2 ml-auto"
            data-view-action=""
            variant="ghost"
            size="sm"
            onClick={onAction}
          >
            {action}
            <ArrowRight aria-hidden="true" />
          </Button>
        )}
      </div>
      {children}
    </section>
  );
}

export function Fold({
  label,
  children,
}: {
  label: ReactNode;
  children: ReactNode;
}) {
  return (
    <Disclosure className="group -mx-2">
      <DisclosureTitle className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-2 py-2 font-medium text-sm hover:bg-muted">
        {label}
      </DisclosureTitle>
      {children}
    </Disclosure>
  );
}

export const Quiet = ({ children }: { children: ReactNode }) => (
  <p className="text-pretty text-muted-foreground text-sm">{children}</p>
);

/** Something did not come. It says what, and one click asks for it again. */
export function Failed({
  children,
  onAgain,
}: {
  children: ReactNode;
  /** For what Home itself does not bring, such as a drawing. */
  onAgain?: (() => void) | undefined;
}) {
  const { t } = useI18n();
  const again = useAskAgain();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <Quiet>{children}</Quiet>
      <Button size="sm" variant="outline" onClick={onAgain ?? again}>
        {t('ownHome.again')}
      </Button>
    </div>
  );
}

/** The app's own texts mark what stands out with "*". */
export const Marked = ({ text }: { text: string }) =>
  text
    .split('*')
    .map((part, at) =>
      at % 2 === 1 ? <strong key={at}>{part}</strong> : part
    );
