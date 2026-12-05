import { useMutation } from '@tanstack/react-query';
import { Check, Copy, Terminal } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { useCopy } from '../../i18n';

/** The same action from a terminal with ttr, for folders and big batches. */
export function CliHint({ command }: { command: string }) {
  const { m } = useCopy();
  const copy = m.add.cli;
  const copyCommand = useMutation({
    mutationFn: () => navigator.clipboard.writeText(command),
  });
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-muted p-3">
      <p className="m-0 flex items-center gap-2 font-medium text-sm">
        <Terminal aria-hidden className="size-4" />
        {copy.title}
      </p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-lg bg-background px-3 py-2 font-mono text-sm">
          {command}
        </code>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => copyCommand.mutate()}
        >
          {copyCommand.isSuccess ? <Check aria-hidden /> : <Copy aria-hidden />}
          {copyCommand.isSuccess ? copy.copied : copy.copy}
        </Button>
      </div>
      <p className="m-0 text-muted-foreground text-sm">
        {copyCommand.isError ? copy.copy_failed : copy.description}
      </p>
    </div>
  );
}
