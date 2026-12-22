import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';

/** Asks a named person for the names the service requires; none are guessed. */
export function NameForm({
  csrf,
  handle,
  labels,
  locale,
}: {
  csrf: string;
  handle: string;
  labels: { given: string; family: string; save: string };
  locale: 'en' | 'vi';
}) {
  return (
    <form
      method="post"
      action={`/api/v1/sso/transactions/${handle}/name`}
      className="flex flex-col gap-4"
    >
      <input type="hidden" name="csrf" value={csrf} />
      <input type="hidden" name="locale" value={locale} />
      <div className="space-y-2">
        <Label htmlFor="sso-given-name">{labels.given}</Label>
        <Input
          id="sso-given-name"
          name="given_name"
          autoComplete="given-name"
          maxLength={128}
          required
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="sso-family-name">{labels.family}</Label>
        <Input
          id="sso-family-name"
          name="family_name"
          autoComplete="family-name"
          maxLength={128}
          required
        />
      </div>
      <Button type="submit" className="h-12 w-full">
        {labels.save}
      </Button>
    </form>
  );
}
