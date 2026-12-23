import { afterEach, describe, expect, test } from 'bun:test';
import { type LocalJob, LocalJobs } from '../src/local-ai/jobs';
import { Pace } from '../src/local-ai/pace';
import { isJobOf, percentOf, retryBody } from '../src/ui/lib/local-job';

const open: LocalJobs[] = [];
afterEach(() => { for (const jobs of open.splice(0)) jobs.close(); });

describe('pace of a download', () => {
  test('gives the time left from what arrived in the last seconds', () => {
    const pace = new Pace();
    pace.add(0, 0); pace.add(100, 1_000);
    expect(pace.secondsLeft(1_000, 1_000)).toBeUndefined();
    pace.add(400, 4_000);
    expect(pace.secondsLeft(1_000, 4_000)).toBe(6);
    // Slower later on: the early speed no longer counts.
    for (let s = 5; s <= 40; s++) pace.add(400 + (s - 4), s * 1_000);
    expect(pace.secondsLeft(1_000, 40_000)! > 400).toBe(true);
  });
  test('says when nothing arrives, and gives no time then', () => {
    const pace = new Pace();
    pace.add(0, 0); pace.add(500, 5_000); pace.add(500, 25_000);
    expect(pace.stalled(25_000)).toBe(true);
    expect(pace.secondsLeft(1_000, 25_000)).toBeUndefined();
    pace.add(600, 26_000);
    expect(pace.stalled(26_000)).toBe(false);
  });
  test('starts over with another file', () => {
    const pace = new Pace();
    pace.add(900, 0); pace.add(10, 5_000);
    expect(pace.secondsLeft(1_000, 5_000)).toBeUndefined();
  });
});

test('every job is listed with its progress, and a failure keeps what it was for', async () => {
  const ended = Promise.withResolvers<LocalJob>();
  const jobs = new LocalJobs((_, state) => ended.resolve(state));
  open.push(jobs);
  const gate = Promise.withResolvers<void>();
  expect(jobs.all()).toEqual({});
  jobs.start('ollama', async ({ report }) => { report({ completed: 5, total: 10, phase: 'downloading' }); await gate.promise; throw new Error('gone'); }, { model: 'qwen3:4b', purposes: ['ask'] });
  await Bun.sleep(1);
  expect(jobs.all()).toEqual({ ollama: { state: 'working', progress: { completed: 5, total: 10, phase: 'downloading', model: 'qwen3:4b', purposes: ['ask'] } } });
  gate.resolve();
  expect(await ended.promise).toEqual({ state: 'failed', error: 'local_job_failed', model: 'qwen3:4b', purposes: ['ask'] });
});

describe('the row of a job', () => {
  const working: LocalJob = { state: 'working', progress: { completed: 1, model: 'gemma4:e4b' } };
  test('is found by either name of the model, and by no other', () => {
    expect(isJobOf(working, ['gemma4:e4b'])).toBe(true);
    expect(isJobOf({ state: 'failed', error: 'x', model: 'nomic-embed-text' }, [undefined, 'nomic-embed-text:latest'])).toBe(true);
    expect(isJobOf(working, ['gemma4:e2b', undefined])).toBe(false);
    expect(isJobOf({ state: 'done', model: 'gemma4:e4b' }, ['gemma4:e4b'])).toBe(false);
  });
  test('shows a percentage only while downloading', () => {
    expect(percentOf({ completed: 1, total: 3, phase: 'downloading' })).toBe(33);
    expect(percentOf({ completed: 1, total: 3 })).toBe(33);
    expect(percentOf({ completed: 3, total: 3, phase: 'verifying' })).toBeUndefined();
    expect(percentOf({ completed: 0, phase: 'downloading' })).toBeUndefined();
  });
  test('retries the same thing', () => {
    const failed = { state: 'failed' as const, error: 'x', model: 'a:1', purposes: ['ask' as const] };
    expect(retryBody(failed, true, 'ask')).toEqual({ action: 'use', model: 'a:1', purposes: ['ask'] });
    expect(retryBody(failed, false, 'ask')).toMatchObject({ action: 'pull', setup: true, consent: true, purposes: ['ask'] });
    expect(retryBody({ state: 'failed', error: 'x', model: 'a:1' }, false, 'embeddings')).toEqual({ action: 'pull', consent: true, model: 'a:1', purpose: 'embeddings', use: false });
    // A model that was only being loaded is loaded again, not downloaded.
    expect(retryBody({ state: 'failed', error: 'local_guard', model: 'a:1' }, true, 'ask')).toEqual({ action: 'load', model: 'a:1', purposes: ['ask'] });
    expect(retryBody({ state: 'failed', error: 'local_load_failed', model: 'a:1' }, true, 'ask')).toEqual({ action: 'load', model: 'a:1', purposes: ['ask'], again: true });
  });
});
