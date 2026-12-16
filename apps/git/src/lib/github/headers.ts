import { GITHUB_API_VERSION } from '@/constants/common';

export const GITHUB_USER_AGENT = 'Tuturuuu-Git (+https://tuturuuu.com/git)';

export function buildGitHubHeaders({
  accept = 'application/vnd.github+json',
  token,
}: {
  accept?: string;
  token?: string | null;
} = {}): Record<string, string> {
  return {
    Accept: accept,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    'User-Agent': GITHUB_USER_AGENT,
    'X-GitHub-Api-Version': GITHUB_API_VERSION,
  };
}
