import { registerRootComponent } from 'expo';
import React from 'react';
import { Platform, Text, View } from 'react-native';
import { AccountApi } from './src/data/account-api';
import { type Fetch, send } from './src/data/request';

// Only scripts/mobile-request-check starts this entry, on GitHub's emulator and
// simulator. Store checks refuse every app that contains this text.
console.log('TUTURUUU_REQUEST_CHECK_V1');

/** scripts/mobile-request-check/stand-in.mjs, on the machine that runs this. */
const SERVER = 'http://localhost:8787';
type Account = 'account-a' | 'account-b';

const appFetch: Fetch = (url, init) => fetch(url, init);
const signedIn = (account: Account) => ({ Authorization: `Bearer ${account}` });

/** The list one account gets through the app's own code. */
async function workspaceName(account: Account) {
  const api = new AccountApi({
    apiBase: SERVER,
    tasksBase: SERVER,
    token: async () => account,
    fetch: appFetch,
  });
  return (await api.workspaces())[0]?.name;
}

const sent = async (path: string, account: Account) =>
  (await send(appFetch, SERVER + path, { headers: signedIn(account) })).body;

/**
 * A request without the app's protection. On iPhone the whole of `fetch` is
 * protected, while XMLHttpRequest still uses the phone's shared cache.
 */
async function unprotected(path: string, account: Account): Promise<string> {
  if (Platform.OS !== 'ios') {
    const response = await fetch(SERVER + path, { headers: signedIn(account) });
    return response.text();
  }
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.onload = () => resolve(request.responseText);
    request.onerror = () => reject(new Error('no answer'));
    request.open('GET', SERVER + path);
    request.setRequestHeader('Authorization', `Bearer ${account}`);
    request.send();
  });
}

const outcome = (work: Promise<unknown>) =>
  work.then(
    () => 'answered',
    (error: unknown) => (error instanceof Error ? error.name : 'unknown')
  );

/** A cache stores an answer a little after the app has read it. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 2000));

/** The second account asks once the first one's answer could be cached. */
async function inTurn<T>(ask: (account: Account) => Promise<T>) {
  const first = await ask('account-a');
  await settle();
  const second = await ask('account-b');
  await settle();
  return [first, second];
}

async function check() {
  return {
    lists: await inTurn(workspaceName),
    redirect: await outcome(sent('/redirect', 'account-a')),
    control: await inTurn((account) => unprotected('/control', account)),
    // The same address again: an answer the cache already holds is not used.
    afterControl: await sent('/control', 'account-b'),
    controlRedirect: await outcome(
      unprotected('/control-redirect', 'account-a')
    ),
  };
}

registerRootComponent(() => (
  <View>
    <Text>Request check</Text>
  </View>
));

void check()
  .catch((error: unknown) => ({ problem: String(error) }))
  .then((report) =>
    send(appFetch, `${SERVER}/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(report),
    })
  )
  .catch((error: unknown) => console.error('No report', error));
