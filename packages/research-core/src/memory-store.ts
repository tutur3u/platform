import type { GoldLabel, ReviewSubmission } from './domain';
import type {
  Collection,
  PageQuery,
  RecordPage,
  ResearchRecords,
  Store,
} from './ports';
import { goldFromReview, immutableCollection, pageSize } from './records';

export class MemoryStore implements Store {
  private readonly collections = new Map<
    Collection,
    Map<string, ResearchRecords[Collection]>
  >();
  private readonly revisions = new Map<string, number>();

  controlRevision(projectId: string): number {
    return this.revisions.get(projectId) ?? 0;
  }

  private records(collection: Collection) {
    const existing = this.collections.get(collection);
    if (existing) return existing;
    const created = new Map<string, ResearchRecords[Collection]>();
    this.collections.set(collection, created);
    return created;
  }

  project(projectId: string) {
    return this.records('projects').get(
      JSON.stringify([projectId, projectId])
    ) as ResearchRecords['projects'] | undefined;
  }

  policy(projectId: string) {
    return this.records('policies').get(
      JSON.stringify([projectId, projectId])
    ) as ResearchRecords['policies'] | undefined;
  }

  async get<K extends Collection>(
    collection: K,
    projectId: string,
    id: string
  ): Promise<ResearchRecords[K] | null> {
    const record = this.records(collection).get(
      JSON.stringify([projectId, id])
    );
    return record === undefined
      ? null
      : structuredClone(record as ResearchRecords[K]);
  }

  async list<K extends Collection>(
    collection: K,
    projectId: string,
    query?: PageQuery
  ): Promise<RecordPage<ResearchRecords[K]>> {
    const limit = pageSize(query);
    const page = [...this.records(collection).entries()]
      .map(([key, value]) => ({
        key: JSON.parse(key) as [string, string],
        value,
      }))
      .filter(
        ({ key }) =>
          key[0] === projectId &&
          (query?.after === undefined || key[1] > query.after)
      )
      .sort((a, b) =>
        a.key[1] < b.key[1] ? -1 : a.key[1] === b.key[1] ? 0 : 1
      )
      .slice(0, limit + 1);
    return {
      items: page
        .slice(0, limit)
        .map(({ value }) => structuredClone(value as ResearchRecords[K])),
      next: page.length > limit ? page[limit - 1]?.key[1] : undefined,
    };
  }

  private write<K extends Collection>(
    collection: K,
    record: ResearchRecords[K],
    insert: boolean
  ): void {
    const projectId = 'projectId' in record ? record.projectId : record.id;
    const id = 'id' in record ? record.id : projectId;
    const key = JSON.stringify([projectId, id]);
    const records = this.records(collection);
    const existing = records.get(key);
    if (insert && existing) return;
    if (collection === 'projects' || collection === 'policies') {
      if (JSON.stringify(existing) !== JSON.stringify(record)) {
        this.revisions.set(projectId, this.controlRevision(projectId) + 1);
      }
    }
    records.set(key, structuredClone(record));
  }

  async put<K extends Collection>(
    collection: K,
    record: ResearchRecords[K]
  ): Promise<void> {
    if (immutableCollection(collection))
      throw new TypeError('Collection is append-only');
    this.write(collection, record, false);
  }

  async insert<K extends Collection>(
    collection: K,
    records: readonly ResearchRecords[K][]
  ): Promise<void> {
    if (
      new Set(
        records.map((record) =>
          'projectId' in record ? record.projectId : record.id
        )
      ).size > 1
    ) {
      throw new TypeError('Records must belong to one project');
    }
    for (const record of records) this.write(collection, record, true);
  }

  async saveReview(submission: ReviewSubmission): Promise<GoldLabel> {
    const key = JSON.stringify([submission.projectId, submission.id]);
    const existing = this.records('gold').get(key) as GoldLabel | undefined;
    if (existing) {
      if (
        existing.reviewerId !== submission.reviewerId ||
        existing.target.id !== submission.target.id ||
        existing.target.kind !== submission.target.kind ||
        JSON.stringify(existing.decision) !==
          JSON.stringify(submission.decision)
      ) {
        throw new TypeError('Review ID already used');
      }
      return structuredClone(existing);
    }
    const target = this.records(
      submission.target.kind === 'edge' ? 'edges' : 'facts'
    ).get(JSON.stringify([submission.projectId, submission.target.id])) as
      | ResearchRecords['edges' | 'facts']
      | undefined;
    if (!target) throw new TypeError('Review target unavailable');
    const review = {
      ...submission,
      modelId: target.modelId,
      promptVersion: target.promptVersion,
    };
    const label = goldFromReview(review);
    this.write('reviews', review, true);
    this.write('gold', label, true);
    return label;
  }
}
