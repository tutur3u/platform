import type { Child, ChildDetail } from '../data/models';
import { ApiError, type ApiFailure, type ParentApi } from '../data/parent-api';
import { Store } from './store';

export type LoadStatus = 'idle' | 'loading' | 'ready' | 'failed';

export type ParentState = {
  children: Child[];
  selectedChildId: string | null;
  detail: ChildDetail | null;
  childrenStatus: LoadStatus;
  detailStatus: LoadStatus;
  failure: ApiFailure | null;
};

const empty: ParentState = {
  children: [],
  selectedChildId: null,
  detail: null,
  childrenStatus: 'idle',
  detailStatus: 'idle',
  failure: null,
};

const failureOf = (error: unknown): ApiFailure =>
  error instanceof ApiError ? error.failure : 'malformed';

/**
 * Linked children and the selected child's detail for one signed-in parent.
 *
 * One instance belongs to one account: a new controller is built whenever the
 * signed-in user changes, so nothing crosses accounts. Data is held in memory
 * only and is cleared on child switch, authorization loss and any failed
 * refresh, as the parent API contract requires.
 */
export class ParentController extends Store<ParentState> {
  /** Bumped by every load, so a late answer never replaces a newer one. */
  private generation = 0;
  private disposed = false;

  constructor(
    private readonly api: Pick<ParentApi, 'children' | 'child'>,
    /** Called on 401 so the app can sign the parent out. */
    private readonly onSessionLost: () => Promise<void>
  ) {
    super(empty);
  }

  readonly refresh = async (): Promise<void> => {
    if (this.disposed) return;
    const generation = ++this.generation;
    this.patch({
      childrenStatus: 'loading',
      detailStatus: 'idle',
      failure: null,
    });
    try {
      const children = await this.api.children();
      if (generation !== this.generation) return;
      const { selectedChildId: current } = this.getSnapshot();
      const keep = children.some((child) => child.id === current);
      this.patch({
        children,
        childrenStatus: 'ready',
        selectedChildId: keep ? current : (children[0]?.id ?? null),
        detail: null,
      });
      await this.loadDetail(generation);
    } catch (error) {
      if (generation !== this.generation) return;
      const failure = failureOf(error);
      this.set({ ...empty, childrenStatus: 'failed', failure });
      if (failure === 'unauthenticated') await this.onSessionLost();
    }
  };

  readonly selectChild = async (childId: string): Promise<void> => {
    const { children, selectedChildId, detail } = this.getSnapshot();
    if (!children.some((child) => child.id === childId)) return;
    if (childId === selectedChildId && detail) return;
    this.patch({ selectedChildId: childId, detail: null });
    await this.loadDetail(++this.generation);
  };

  readonly retryDetail = async (): Promise<void> => {
    if (this.getSnapshot().selectedChildId === null) return this.refresh();
    await this.loadDetail(++this.generation);
  };

  private async loadDetail(generation: number): Promise<void> {
    const childId = this.getSnapshot().selectedChildId;
    if (childId === null) return;
    this.patch({ detailStatus: 'loading', failure: null, detail: null });
    try {
      const detail = await this.api.child(childId);
      if (generation !== this.generation) return;
      this.patch({ detail, detailStatus: 'ready' });
    } catch (error) {
      if (generation !== this.generation) return;
      const failure = failureOf(error);
      if (failure === 'unauthenticated') {
        this.set({
          ...empty,
          childrenStatus: 'ready',
          detailStatus: 'failed',
          failure,
        });
        await this.onSessionLost();
        return;
      }
      this.patch({
        detailStatus: 'failed',
        failure,
        // The link was revoked or the child is no longer visible: drop it.
        ...(failure === 'notFound' && {
          children: this.getSnapshot().children.filter((c) => c.id !== childId),
          selectedChildId: null,
        }),
      });
    }
  }

  private patch(change: Partial<ParentState>): void {
    if (!this.disposed) this.set({ ...this.getSnapshot(), ...change });
  }

  dispose(): void {
    this.generation++;
    this.set(empty);
    this.disposed = true;
  }
}
