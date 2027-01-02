import { CircleAlert } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { MARK } from '../../../../src/shared/mark';
import type { SignInWords } from './words';

const PATHS = [...MARK.matchAll(/fill="([^"]+)" d="([^"]+)"/g)];

const Logo = () => (
  <svg
    viewBox="0 0 512 512"
    aria-hidden="true"
    className="mx-auto block size-10 max-short:size-8"
  >
    {PATHS.map(([, fill, d]) => (
      <path key={fill} fill={fill} d={d} />
    ))}
  </svg>
);

/**
 * The form that signs in, drawn once when the app is built. It runs no script:
 * `src/preload/native-login.cts` finds its parts by their id and sends what was
 * typed to the app. So every id here is part of that, and so are the `data-`
 * words, which are all that the form can ever say.
 */
export function SignInForm({ t }: { t: SignInWords }) {
  return (
    <>
      <header className="fixed inset-x-0 top-0 h-[52px] [app-region:drag]" />
      <main className="w-full max-w-sm rounded-2xl border border-border bg-card p-8 text-card-foreground max-short:px-6 max-short:py-5">
        <Logo />
        <form id="primary" className="mt-4 grid gap-4 max-short:mt-2 max-short:gap-3">
          <h1 className="mb-2 text-balance text-center font-bold text-xl max-short:mb-0">
            {t.title}
          </h1>
          <div className="grid gap-2">
            <Label htmlFor="email">{t.email}</Label>
            <Input
              required
              autoFocus
              id="email"
              name="username"
              className="h-10"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={254}
              placeholder={t.emailHint}
              aria-describedby="status"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="secret">{t.password}</Label>
            <Input
              required
              id="secret"
              name="password"
              type="password"
              className="h-10"
              autoComplete="current-password"
              maxLength={4096}
              placeholder={t.passwordHint}
              aria-describedby="status"
            />
            <Button
              id="forgot"
              type="button"
              variant="link"
              className="h-auto justify-self-end p-0 text-muted-foreground hover:text-foreground"
            >
              {t.forgot}
            </Button>
          </div>
          <Button type="submit" className="h-10 w-full">
            {t.submit}
          </Button>
        </form>
        <form id="factor" hidden className="mt-4 grid gap-4">
          <div className="mb-2 grid gap-1 text-center">
            <h1 className="text-balance font-bold text-xl">{t.codeTitle}</h1>
            <p id="how" className="text-balance text-muted-foreground text-sm">
              {t.codeText}
            </p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="proof">{t.code}</Label>
            <Input
              required
              id="proof"
              name="code"
              className="h-12 pl-[calc(--spacing(3)+0.4em)] text-center font-medium text-xl tabular-nums tracking-[0.4em] md:text-xl"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              placeholder="000000"
              aria-describedby="how status"
            />
          </div>
          <Button type="submit" className="h-10 w-full">
            {t.verify}
          </Button>
        </form>
        <div className="mt-3 grid gap-3">
          <Button
            id="website"
            type="button"
            variant="outline"
            className="h-10 w-full"
          >
            {t.website}
          </Button>
          <Button
            id="change"
            type="button"
            variant="outline"
            hidden
            className="h-10 w-full"
          >
            {t.change}
          </Button>
        </div>
        <div className="mt-4 flex items-start justify-center gap-2 text-sm has-[#status:empty]:hidden">
          <span id="problem" hidden className="mt-0.5 text-destructive">
            <CircleAlert aria-hidden="true" className="size-4" />
          </span>
          <p
            id="status"
            role="status"
            aria-live="polite"
            className="text-pretty"
            data-busy={t.busy}
            data-refused={t.refused}
            data-code={t.badCode}
            data-wait={t.wait}
            data-offline={t.offline}
            data-unavailable={t.unavailable}
            data-again={t.again}
          />
        </div>
      </main>
      <p className="text-balance text-center text-muted-foreground text-sm">
        {t.stays}
      </p>
      <Button
        id="cancel"
        type="button"
        variant="ghost"
        size="sm"
        className="text-muted-foreground"
      >
        {t.cancel}
      </Button>
    </>
  );
}
