import { InternalApiError } from '@tuturuuu/internal-api/client';
import type { workspaceWiki } from '@tuturuuu/internal-api/wiki';
import {
  wikiSourceSpaceSlugSchema,
  wikiSourceVisibilitySchema,
  wikiSpaceMemberSchema,
} from '@tuturuuu/wiki-core/source/schemas';
import type { FlagValue } from './args';
import { render } from './render';

export const wikiAccessCommands = [
  'share status <space> [--show-link]',
  'share on <space> [--replace] [--show-link]',
  'share off <space>',
  'visibility <space> <workspace|restricted|authenticated|public> [--yes]',
  'members <space>',
  'members set <space> <user-id> --role viewer|editor|admin',
  'members remove <space> <user-id>',
];

export const wikiAccessFlags = ['replace', 'role', 'show-link', 'yes'];

function enabled(flags: Record<string, FlagValue>, name: string) {
  if (!Object.hasOwn(flags, name)) return false;
  if (flags[name] === true) return true;
  throw new Error(`--${name} does not take a value`);
}

function usage(index: number): never {
  throw new Error(`Usage: ttr wiki ${wikiAccessCommands[index]}`);
}

export function parseWikiAccessCommand(
  positionals: readonly string[],
  flags: Record<string, FlagValue>
) {
  const [cmd, first, second, third, ...extra] = positionals;
  if (cmd === 'share') {
    if (first !== 'status' && first !== 'on' && first !== 'off')
      throw new Error('Choose share status, on or off. Run `ttr wiki --help`.');
    const index = first === 'status' ? 0 : first === 'on' ? 1 : 2;
    if (!second || third || extra.length) usage(index);
    if (first !== 'on' && Object.hasOwn(flags, 'replace')) usage(index);
    if (first === 'off' && Object.hasOwn(flags, 'show-link')) usage(index);
    return {
      action: 'share',
      mode: first,
      slug: wikiSourceSpaceSlugSchema.parse(second),
      showLink: enabled(flags, 'show-link'),
      replace: enabled(flags, 'replace'),
    } as const;
  }
  if (cmd === 'visibility') {
    if (!first || !second || third || extra.length) usage(3);
    const visibility = wikiSourceVisibilitySchema.parse(second);
    const confirmed = enabled(flags, 'yes');
    if (
      (visibility === 'authenticated' || visibility === 'public') &&
      !confirmed
    )
      throw new Error(`Pass --yes to set Wiki visibility to ${visibility}.`);
    return {
      action: 'visibility',
      slug: wikiSourceSpaceSlugSchema.parse(first),
      visibility,
    } as const;
  }
  if (cmd === 'members') {
    if (first === 'set' && second) {
      if (!third || extra.length) usage(5);
      const member = wikiSpaceMemberSchema.safeParse({
        user_id: third,
        role: flags.role,
      });
      if (!member.success) usage(5);
      return {
        action: 'member-set',
        slug: wikiSourceSpaceSlugSchema.parse(second),
        member: member.data,
      } as const;
    }
    if (first === 'remove' && second) {
      if (!third || extra.length) usage(6);
      return {
        action: 'member-remove',
        slug: wikiSourceSpaceSlugSchema.parse(second),
        userId: wikiSpaceMemberSchema.shape.user_id.parse(third),
      } as const;
    }
    if (
      !first ||
      second ||
      third ||
      extra.length ||
      Object.hasOwn(flags, 'role')
    )
      usage(4);
    return {
      action: 'members',
      slug: wikiSourceSpaceSlugSchema.parse(first),
    } as const;
  }
}

export type WikiAccessCommand = NonNullable<
  ReturnType<typeof parseWikiAccessCommand>
>;

async function accessRequest<T>(
  request: () => Promise<T>,
  failure: string | ((error: unknown) => string)
) {
  try {
    return await request();
  } catch (error) {
    // Share responses, including errors, can contain the bearer capability.
    const status =
      error instanceof InternalApiError ? ` (HTTP ${error.status})` : '';
    const message = typeof failure === 'string' ? failure : failure(error);
    throw new Error(`${message}${status}`);
  }
}

function shareOnFailure(error: unknown) {
  if (error instanceof InternalApiError) {
    if (
      error.status === 400 &&
      /unrecognized keys?.*share_link_if_missing/i.test(error.message)
    )
      return 'The server must support guarded Wiki share links. Upgrade the server and retry.';
    if (
      error.status === 409 &&
      error.message === 'Wiki share link already exists'
    )
      return 'A Wiki share link already exists. Pass --replace to revoke and replace it.';
  }
  return 'Could not issue a Wiki share link. Check that the space is public.';
}

function shareOutput(
  active: boolean,
  token: string | null,
  showLink: boolean,
  baseUrl: string
) {
  if (!active) return { has_share_link: false, link: null };
  if (!showLink || !token) return { has_share_link: true, link: '[hidden]' };
  const link = new URL('/wiki/s', baseUrl);
  link.hash = encodeURIComponent(token);
  return { has_share_link: true, link: link.toString() };
}

export async function runWikiAccessCommand(
  wiki: ReturnType<typeof workspaceWiki>,
  command: WikiAccessCommand,
  { baseUrl, json }: { baseUrl: string; json: boolean }
) {
  const { slug } = command;
  switch (command.action) {
    case 'share': {
      if (command.mode === 'status') {
        const result = await accessRequest(
          () => wiki.getShareLink(slug),
          'Could not read the Wiki share link'
        );
        return render(
          shareOutput(
            result.has_share_link,
            result.share_token,
            command.showLink,
            baseUrl
          ),
          { json }
        );
      }
      const enable = command.mode === 'on';
      const result = await accessRequest(
        () =>
          wiki.updateSpace(slug, {
            share_link: enable,
            ...(enable && !command.replace && { share_link_if_missing: true }),
          }),
        enable ? shareOnFailure : 'Could not revoke the Wiki share link'
      );
      return render(
        shareOutput(
          result.space.has_share_link,
          result.share_token,
          command.showLink,
          baseUrl
        ),
        { json }
      );
    }
    case 'visibility': {
      const { space } = await accessRequest(
        () => wiki.updateSpace(slug, { visibility: command.visibility }),
        'Could not change Wiki visibility'
      );
      return render(
        {
          slug: space.slug,
          visibility: space.visibility,
          has_share_link: space.has_share_link,
        },
        { json }
      );
    }
    case 'members':
      return render(
        await accessRequest(
          () => wiki.listMembers(slug),
          'Could not list Wiki members'
        ),
        { json }
      );
    case 'member-set':
      return render(
        await accessRequest(
          () => wiki.putMember(slug, command.member),
          'Could not set the Wiki member role'
        ),
        { json }
      );
    case 'member-remove':
      await accessRequest(
        () => wiki.deleteMember(slug, command.userId),
        'Could not remove the Wiki member'
      );
      return render({ user_id: command.userId, removed: true }, { json });
  }
}
