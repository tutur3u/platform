import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import {
  shortLinkCreate,
  shortLinkDelete,
  shortLinkSearch,
  shortLinkSlug,
  shortLinkUpdate,
} from '@tuturuuu/internal-api/shortener-links';
import { ShortenerLinksClient } from '../platform-shortener-links';
import { getClient } from './account-group';
import type { FlagValue } from './args';
import { argumentFlags } from './argument-flags';
import { readCommandConfig } from './command-config';
import { render } from './render';

const string = { type: 'string' } as const;
const boolean = { type: 'boolean' } as const;
const flagsByAction = {
  list: { search: string },
  get: {},
  create: {
    title: string,
    protected: boolean,
    expires: string,
    'dry-run': boolean,
  },
  update: {
    url: string,
    title: string,
    protected: string,
    'dry-run': boolean,
    'force-protected': boolean,
  },
  delete: { yes: boolean, 'force-protected': boolean, 'dry-run': boolean },
  qr: {
    svg: boolean,
    png: boolean,
    output: { type: 'string', short: 'o' } as const,
  },
  stats: {},
};

const linkArgumentFlags = new Set([
  ...argumentFlags,
  ...Object.values(flagsByAction).flatMap((options) => Object.keys(options)),
]);

export function resolveLinkArgumentFlags(group?: string) {
  return group === 'links' ? linkArgumentFlags : argumentFlags;
}

type Action = keyof typeof flagsByAction;

function protection(value: string | boolean | undefined) {
  if (value === undefined) return undefined;
  if (value === 'true' || value === 'false') return value === 'true';
  throw new Error('--protected requires true or false for update.');
}

async function writeQr(slug: string, png: boolean, output?: string) {
  const { default: qrcode } = await import('qrcode');
  const target = `https://ttr.gg/${slug}`;
  const bytes = png
    ? await qrcode.toBuffer(target, { type: 'png' })
    : await qrcode.toString(target, { type: 'svg' });
  if (output) {
    await writeFile(output, bytes, { flag: 'wx' });
  } else {
    await new Promise<void>((resolve, reject) => {
      process.stdout.write(bytes, (error) =>
        error ? reject(error) : resolve()
      );
    });
  }
}

export async function runLinksCommand(
  actionName: string | undefined,
  argv: string[],
  flags: Record<string, FlagValue>
) {
  if (!actionName || !Object.hasOwn(flagsByAction, actionName))
    throw new Error('Use `ttr links --help` for available commands.');
  const action = actionName as Action;
  const actionIndex = argv.indexOf(actionName, argv.indexOf('links') + 1);
  const args = argv.slice(actionIndex + 1);
  const authenticatedClient = async () => {
    const cli = getClient(
      await readCommandConfig({
        ...flags,
        'no-update-check': action === 'qr' || flags['no-update-check'] === true,
      })
    );
    return new ShortenerLinksClient(cli.getClientOptions());
  };

  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      json: boolean,
      'no-update-check': boolean,
      ...flagsByAction[action],
    } as Record<string, { type: 'string' | 'boolean'; short?: string }>,
  });
  const [slugInput, url] = positionals;
  const expected = action === 'list' ? 0 : action === 'create' ? 2 : 1;
  if (positionals.length !== expected)
    throw new Error(`Check the arguments with \`ttr links ${action} --help\`.`);

  const print = (data: unknown) => render(data, { json: values.json === true });
  if (action === 'list') {
    const search = shortLinkSearch.optional().parse(values.search);
    print(await (await authenticatedClient()).list(search));
    return;
  }
  const slug = shortLinkSlug.parse(slugInput);

  switch (action) {
    case 'get':
      print(await (await authenticatedClient()).get(slug));
      break;
    case 'stats':
      print(await (await authenticatedClient()).stats(slug));
      break;
    case 'create': {
      const payload = {
        url,
        title: values.title,
        protected: values.protected,
        expires: values.expires,
        dryRun: values['dry-run'] === true,
      };
      shortLinkCreate.parse(payload);
      print(await (await authenticatedClient()).write(action, slug, payload));
      break;
    }
    case 'update': {
      const payload = shortLinkUpdate.parse({
        url: values.url,
        title: values.title,
        protected: protection(values.protected),
        dryRun: values['dry-run'] === true,
        forceProtected: values['force-protected'] === true,
      });
      print(await (await authenticatedClient()).write(action, slug, payload));
      break;
    }
    case 'delete': {
      if (values.yes !== true)
        throw new Error('Pass --yes to confirm deletion.');
      const payload = shortLinkDelete.parse({
        yes: true,
        dryRun: values['dry-run'] === true,
        forceProtected: values['force-protected'] === true,
      });
      print(await (await authenticatedClient()).write(action, slug, payload));
      break;
    }
    case 'qr': {
      if (values.svg && values.png) throw new Error('Choose --svg or --png.');
      if (values.json) throw new Error('QR output is SVG or PNG.');
      await (await authenticatedClient()).get(slug);
      await writeQr(
        slug,
        values.png === true,
        typeof values.output === 'string' ? values.output : undefined
      );
      break;
    }
  }
}
