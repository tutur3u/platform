export type WorkshopRecord = {
  ref: string
  title: string
  kind: string
  day: string
  status: string
  detail: string
}
export type WorkshopLink = {source: string, target: string, label: string}
export type Workshop = {
  name: string
  fields: {key: string, label: string, type: string}[]
  records: WorkshopRecord[]
  relationships: WorkshopLink[]
}

/** Workshop day stays a local YYYY-MM-DD. Preserve detail verbatim. */
export type TaskItemV1 = WorkshopRecord & {kind: 'Task'}
export type CalendarEventV1 = WorkshopRecord & {kind: 'Event'}
/** Relationships use record refs, never database IDs. */
export type LumenGraphSnapshotV1 = Workshop
export type MutationReceiptV1 = {
  'Idempotency-Key': string
  accountId: string
  workspaceId: string
  ref: string
  acceptedAt: string
  revision: string
}
export type MutationEnvelopeV1 = {
  version: 1
  accountId: string
  workspaceId: string
  'Idempotency-Key': string
  operation: 'task.status'
  ref: string
  status: string
  createdAt: string
} & ({state:'pending', receipt:null} | {state:'accepted', receipt:MutationReceiptV1})
