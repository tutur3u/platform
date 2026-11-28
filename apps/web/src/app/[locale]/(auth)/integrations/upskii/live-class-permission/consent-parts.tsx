import {
  Check,
  EyeOff,
  Lock,
  type LucideIcon,
  Plus,
  ShieldCheck,
  Users,
  Video,
} from '@tuturuuu/icons/lucide-static';
import { Avatar, AvatarFallback, AvatarImage } from '@tuturuuu/ui/avatar';
import { TUTURUUU_LOCAL_LOGO_URL } from '@tuturuuu/ui/custom/tuturuuu-logo-urls';
import type { ReactNode } from 'react';
import type { ConsentAccount, ConsentCopy } from './consent-model';

const UPSKII_LOGO_URL = '/media/logos/upskii/upskii-transparent.png';
const TILE =
  'relative grid size-14 place-items-center rounded-2xl border bg-background shadow-elevation-1';

/** Upskii and Tuturuuu Meet side by side, joined by a verified connector. */
export function AppPair({ label }: { label: string }) {
  return (
    <div
      aria-label={label}
      className="flex items-center justify-center gap-3 pt-2"
      role="img"
    >
      <span className={TILE}>
        <img alt="" className="size-9 object-contain" src={UPSKII_LOGO_URL} />
      </span>
      <span aria-hidden className="flex items-center gap-1.5">
        <span className="h-px w-5 bg-border" />
        <span className="grid size-7 place-items-center rounded-full border bg-card text-success">
          <ShieldCheck className="size-4" />
        </span>
        <span className="h-px w-5 bg-border" />
      </span>
      <span className={TILE}>
        <img
          alt=""
          className="size-9 object-contain"
          src={TUTURUUU_LOCAL_LOGO_URL}
        />
        <span className="absolute -right-1.5 -bottom-1.5 grid size-6 place-items-center rounded-full border-2 border-card bg-primary text-primary-foreground">
          <Video className="size-3.5" />
        </span>
      </span>
    </div>
  );
}

function initials(account: ConsentAccount) {
  const source = account.displayName?.trim() || account.email;
  return source.slice(0, 1).toUpperCase();
}

/** The account the decision applies to, with a way to use another one. */
export function AccountRow({
  account,
  copy,
  switchHref,
  upskiiLine,
}: {
  account: ConsentAccount;
  copy: Pick<ConsentCopy, 'signedInAs' | 'switchAccount'>;
  switchHref: string;
  upskiiLine?: string;
}) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border px-3.5 py-3">
      <Avatar className="mt-0.5 size-10">
        {account.avatarUrl ? (
          <AvatarImage alt="" src={account.avatarUrl} />
        ) : null}
        <AvatarFallback aria-hidden className="font-semibold text-sm">
          {initials(account)}
        </AvatarFallback>
      </Avatar>
      <div className="flex min-w-0 flex-1 flex-col items-start text-left [overflow-wrap:anywhere]">
        <p className="text-muted-foreground text-xs">{copy.signedInAs}</p>
        <p className="font-semibold text-sm">
          {account.displayName?.trim() || account.email}
        </p>
        {account.displayName?.trim() ? (
          <p className="text-muted-foreground text-xs">{account.email}</p>
        ) : null}
        {upskiiLine ? (
          <p className="text-muted-foreground text-xs">{upskiiLine}</p>
        ) : null}
        <a
          className="-ml-1 mt-1 rounded-full px-1 py-0.5 font-semibold text-xs underline underline-offset-4 decoration-input hover:decoration-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
          href={switchHref}
        >
          {copy.switchAccount}
        </a>
      </div>
    </div>
  );
}

const CAN_ICONS: LucideIcon[] = [Plus, Video, Users];
const CANNOT_ICONS: LucideIcon[] = [EyeOff, Lock];

function ScopeGroup({
  icons,
  items,
  title,
  tone,
}: {
  icons: LucideIcon[];
  items: readonly string[];
  title: string;
  tone: 'can' | 'cannot';
}) {
  return (
    <section className="flex flex-col gap-1.5 text-left">
      <h2 className="font-semibold text-muted-foreground text-xs">{title}</h2>
      <ul className="flex flex-col">
        {items.map((item, index) => {
          const Icon = icons[index] ?? Check;
          return (
            <li className="flex items-start gap-2.5 py-1.5 text-sm" key={item}>
              <span
                aria-hidden
                className={
                  tone === 'can'
                    ? 'grid size-6 shrink-0 place-items-center rounded-full bg-success/10 text-success'
                    : 'grid size-6 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground'
                }
              >
                <Icon className="size-3.5" />
              </span>
              <span className="pt-0.5">{item}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** What the grant allows and, from the same scope, what it never allows. */
export function ScopeList({
  copy,
}: {
  copy: Pick<
    ConsentCopy,
    'canItems' | 'canTitle' | 'cannotItems' | 'cannotTitle'
  >;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl border px-3.5 py-3">
      <ScopeGroup
        icons={CAN_ICONS}
        items={copy.canItems}
        title={copy.canTitle}
        tone="can"
      />
      <div aria-hidden className="h-px bg-border" />
      <ScopeGroup
        icons={CANNOT_ICONS}
        items={copy.cannotItems}
        title={copy.cannotTitle}
        tone="cannot"
      />
    </div>
  );
}

/** The focused consent column with its slim legal footer. */
export function ConsentFrame({
  children,
  copy,
  locale,
}: {
  children: ReactNode;
  copy: Pick<ConsentCopy, 'privacy' | 'terms'>;
  locale: string;
}) {
  const prefix = locale === 'vi' ? '/vi' : '';
  const link =
    'rounded-sm underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2';
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background px-4 py-8 text-foreground">
      <div className="flex w-full max-w-[440px] flex-col gap-4">{children}</div>
      <footer className="flex gap-4 font-semibold text-muted-foreground text-xs">
        <a className={link} href={`${prefix}/privacy`}>
          {copy.privacy}
        </a>
        <a className={link} href={`${prefix}/terms`}>
          {copy.terms}
        </a>
      </footer>
    </main>
  );
}
