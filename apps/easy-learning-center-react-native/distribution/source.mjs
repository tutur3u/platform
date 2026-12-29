import assert from 'node:assert/strict';

export const app = 'easy';
const sha = /^[a-f0-9]{40}$/u;

// Actions preserves both the event inputs and GITHUB_SHA across reruns.
export function selection(env, checkout) {
  const dispatch = env.GITHUB_SHA;
  const source = env.SOURCE_SHA;
  assert.match(dispatch, sha);
  assert.match(source, sha);
  assert.equal(checkout, dispatch, 'Untrusted release controls');
  if (env.EASY_SOURCE_SHA) {
    assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
    assert.equal(env.EASY_OFFLINE_DEMO, 'true');
    assert.equal(source, env.EASY_SOURCE_SHA);
  } else {
    assert.equal(source, dispatch);
  }
  return { app, source, dispatch };
}
