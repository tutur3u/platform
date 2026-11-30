import 'server-only';
import { tracks } from '@tuturuuu/roadmap-core/content/tracks.ts';
import { getProductionStatus } from '../production-status/production-status.server';
import { fetchRoadmapFacts, type GitHubFacts } from './github-facts';
import { buildRoadmapAdminView, type RoadmapAdminView } from './roadmap-admin';

/** Pull request facts change slowly; one read serves ten minutes. */
const FACTS_TTL_MS = 10 * 60_000;

let cachedFacts: { at: number; facts: GitHubFacts } | null = null;
let inflight: Promise<GitHubFacts> | null = null;

const deliverables = () =>
  tracks.flatMap((track) =>
    track.milestones.flatMap((milestone) => milestone.deliverables)
  );

async function getFacts(): Promise<GitHubFacts> {
  const now = Date.now();
  if (cachedFacts && now - cachedFacts.at < FACTS_TTL_MS)
    return cachedFacts.facts;
  inflight ??= fetchRoadmapFacts({
    fetcher: (url, init) => fetch(url, init),
    token: process.env.GITHUB_TOKEN,
    pulls: deliverables().flatMap((item) => item.prs),
    commits: deliverables().flatMap((item) => item.commits ?? []),
  })
    .then((facts) => {
      // A failed read is retried on the next view instead of being cached.
      if (facts.state === 'ok') cachedFacts = { at: Date.now(), facts };
      return facts;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** The staff roadmap view with live pull request and production facts. */
export async function getRoadmapAdminView(): Promise<{
  generatedAt: string;
  view: RoadmapAdminView;
}> {
  const [facts, production] = await Promise.all([
    getFacts(),
    getProductionStatus(),
  ]);
  const now = new Date();
  return {
    generatedAt: now.toISOString(),
    view: buildRoadmapAdminView({ tracks, facts, production, now }),
  };
}
