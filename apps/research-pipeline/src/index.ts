import {
  WorkerEntrypoint,
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from 'cloudflare:workers';
import { D1PipelineStore } from '@tuturuuu/research-cloudflare';
import type { PipelineMessage } from '@tuturuuu/research-core';
import { makeRuntime, type Env } from './worker-runtime';

/** Bind only to an authorized server that enforces the workspace flag and project grant. */
export class ResearchPipelineIngress extends WorkerEntrypoint<Env> {
  enqueue(projectId: string, documentId: string) {
    return makeRuntime(this.env).enqueue(projectId, documentId);
  }
}

/** Separate privileged binding. Stop remains available when the feature is disabled. */
export class ResearchPipelineControl extends WorkerEntrypoint<Env> {
  fence(projectId: string) {
    return new D1PipelineStore(this.env.RESEARCH_CONTROL).getFence(projectId);
  }

  stop(projectId: string, expectedEpoch: number) {
    return new D1PipelineStore(this.env.RESEARCH_CONTROL).setFence(
      projectId,
      expectedEpoch,
      0
    );
  }
}

export class ResearchWorkflow extends WorkflowEntrypoint<Env, PipelineMessage> {
  run(event: WorkflowEvent<PipelineMessage>, step: WorkflowStep) {
    return makeRuntime(this.env).workflow(
      event.payload,
      event.instanceId,
      step
    );
  }
}

export default {
  fetch: () => new Response(null, { status: 404 }),
  queue: (batch, env) => makeRuntime(env).queue(batch),
} satisfies ExportedHandler<Env>;
