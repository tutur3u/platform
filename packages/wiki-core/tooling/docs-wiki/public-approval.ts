import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { z } from 'zod';

const sha256Hex = z.string().regex(/^[a-f0-9]{64}$/);
const commitShaHex = z.string().regex(/^[a-f0-9]{40}$/);
const relativeDocsPath = z
  .string()
  .regex(/^(?!\/)(?!.*\.\.)[a-zA-Z0-9._/-]+\.mdx?$/);

const publicApprovalPageSchema = z.strictObject({
  path: relativeDocsPath,
  sourceSha256: sha256Hex,
  allowUnimportedLinkText: z.boolean().default(false),
});

const publicApprovalSchema = z.strictObject({
  version: z.literal(1),
  status: z.enum(['APPROVED', 'UNAPPROVED']),
  ack: z.string().trim().min(1),
  sourceCommit: commitShaHex,
  classificationBase: commitShaHex.optional(),
  classificationSha256: sha256Hex,
  cohortFile: z.string().trim().min(1).optional(),
  cohortSha256: sha256Hex,
  droppedByAck: z.array(relativeDocsPath).default([]),
  pages: z.array(publicApprovalPageSchema).min(1),
});

export type PublicApprovalPage = z.infer<typeof publicApprovalPageSchema>;

export interface PublicApproval extends z.infer<typeof publicApprovalSchema> {
  sha256: string;
  pagesByPath: Map<string, PublicApprovalPage>;
}

/** `cohortFile` is relative to the approval file that names it. */
function verifyCohort(file: string, expected: string) {
  let cohort: Buffer;
  try {
    cohort = readFileSync(file);
  } catch {
    throw new Error('Public approval cohortFile cannot be read');
  }
  if (createHash('sha256').update(cohort).digest('hex') !== expected) {
    throw new Error('Public approval cohortSha256 does not match cohortFile');
  }
}

export function readPublicApproval(
  approvalFile: string,
  options: { allowUnapprovedStaging?: boolean } = {}
): PublicApproval {
  const raw = readFileSync(approvalFile, 'utf8');
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    throw new Error('Public approval file is not valid JSON');
  }
  const parsed = publicApprovalSchema.parse(parsedJson);

  if (parsed.status !== 'APPROVED' && !options.allowUnapprovedStaging) {
    throw new Error(
      'Public approval file is not APPROVED; obtain ACK-CLASSIFY before public staging'
    );
  }
  if (parsed.status === 'APPROVED' && !parsed.ack.startsWith('ACK-CLASSIFY')) {
    throw new Error('Approved public file must carry an ACK-CLASSIFY record');
  }
  if (parsed.cohortFile) {
    verifyCohort(
      resolve(dirname(approvalFile), parsed.cohortFile),
      parsed.cohortSha256
    );
  }

  const dropped = new Set(parsed.droppedByAck);
  const pagesByPath = new Map<string, PublicApprovalPage>();
  for (const page of parsed.pages) {
    if (pagesByPath.has(page.path)) {
      throw new Error(`Duplicate approved public page: ${page.path}`);
    }
    if (dropped.has(page.path)) {
      throw new Error(
        `Approved public page is also listed as dropped: ${page.path}`
      );
    }
    pagesByPath.set(page.path, page);
  }

  return {
    ...parsed,
    sha256: createHash('sha256').update(raw).digest('hex'),
    pagesByPath,
  };
}
