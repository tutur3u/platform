// How somebody new asks in the private chat: with no model first, then with one
// that came while the app was running. Hosted Macs only.
import {
  note as recordFinding,
  PATHS,
  picture,
  run,
  until,
} from '../desktop-canary/signed-use/mac.mjs';
import { NOT_TESTED, RED, Stop } from '../desktop-canary/signed-use/words.mjs';
import { reachDownload } from './proof.mjs';

/** What `answersFromIt` asks, and what its made-up model says. */
export const QUESTION = 'How much rice is in stock?';
export const ANSWER = 'We have 12 kilos of rice.';
const NEEDS_MODEL = 'Chat needs an AI model on this Mac';
/** The only model of the made-up service. */
const MODEL = 'made-up:1b';
const RETURN = '36';
const TAB = '48';
const ESCAPE = '53';

function need(isDone, what, word = RED) {
  if (!isDone) throw new Stop(word, what);
}
const could = (isDone, what) => need(isDone, what, NOT_TESTED);
const escaped = (text) => text.replace(/[\\^$.*+?()[\]{}|]/gu, '\\$&');

const hasQuestion = (started) =>
  started.hands('focus', '5', `^${escaped(QUESTION)}$`);
/**
 * From the field with the question to Send with Tab, then Return. The app sends
 * nothing for a press through accessibility, so this is the way for somebody
 * who uses no mouse.
 */
function sendWithKeys(started) {
  need(hasQuestion(started), 'The question is not in the field');
  run(PATHS.hands, 'key', TAB);
  need(started.hands('on', '5', '^Send$'), 'Tab does not go to Send');
  run(PATHS.hands, 'key', RETURN);
}
/** Chat has to say that it needs a model, and keep the question. */
function askWithKeys(started) {
  could(started.hands('front'), 'The app is not in front');
  need(started.hands('on', '10', '^Ask a question$'), 'The field has no keys');
  run(PATHS.hands, 'type', QUESTION);
  sendWithKeys(started);
  need(
    started.shows(`^${NEEDS_MODEL}$`, 30),
    'Chat does not say that it needs a model'
  );
}
/**
 * Versions 1.1.0 and 1.1.1 have a menu of their own for it. The link and "Look
 * again" are used with keys alone, and the box that shows the address is closed
 * again. The menu stays open for `firstWithModel`.
 */
function firstWithoutModel(started) {
  const key = (code) => run(PATHS.hands, 'key', code);
  askWithKeys(started);
  picture('chat-without-a-model');
  could(started.hands('click', '^Show how$'), 'click Show how');
  need(
    started.shows('^Look again$', 10) &&
      started.shows('^Open its download page$', 10),
    'The menu did not open'
  );
  const focus = () => started.asked('modelFocus');
  const opening = focus();
  const tab = (from) => {
    key(TAB);
    // The old focus can still be reported just after the key.
    const target =
      from === 'Look again'
        ? '^Open its download page$'
        : '^(Open its download page|Look again)$';
    return started.hands('on', '10', target) ? focus() : null;
  };
  const finding = (target) => {
    const message = `Model menu focus finding. macOS reported ${target} at opening.`;
    recordFinding(message);
    console.log(message);
    picture('model-menu-focus');
  };
  need(
    reachDownload(opening, tab, finding) &&
      started.hands('on', '10', '^Open its download page$'),
    'The keys do not go to the link'
  );
  picture('how-to-get-a-model');
  key(RETURN);
  need(
    started.shows(`^${escaped('Open this link in your browser?')}$`, 10),
    'The link does not ask first'
  );
  need(
    started.shows('^https://ollama\\.com/download$', 5),
    'The box does not show the address'
  );
  picture('link-to-a-model');
  could(started.hands('press', '^Cancel$'), 'press Cancel');
  need(
    started.hands('on', '10', '^Open its download page$'),
    'The keys do not come back to the link'
  );
  key(TAB);
  need(started.hands('on', '5', '^Look again$'), 'Tab does not go on');
  key(RETURN);
  need(
    started.shows('^Still no model found\\.$', 30),
    'It does not say that there is still none'
  );
}
/** The model has come while the app runs. "Look again" finds it, without a new start. */
async function firstWithModel(started) {
  could(started.hands('click', '^Look again$'), 'click Look again');
  need(
    await until(30, () => !started.shows(`^${NEEDS_MODEL}$`, 0)),
    'The new model is not found'
  );
  picture('model-found');
}

/** "Show how" opens the list of models, which leads on to Settings. */
function withoutModel(started) {
  askWithKeys(started);
  picture('chat-without-a-model');
  could(started.hands('click', '^Show how$'), 'click Show how');
  need(
    started.shows('^Mira needs a model to answer\\.$', 10) &&
      started.shows('^Download a model$', 10),
    'The list of models does not say how to get one'
  );
  picture('how-to-get-a-model');
  run(PATHS.hands, 'key', ESCAPE);
  need(
    started.shows(`^${NEEDS_MODEL}$`, 10),
    'The note is gone although there is no model'
  );
}
/** The list is read again when it opens, and then it names the model. */
async function withModel(started) {
  could(started.hands('click', '^Show how$'), 'click Show how');
  need(
    await until(30, () => started.shows(`^${escaped(MODEL)}`, 0)),
    'The new model is not in the list'
  );
  picture('model-found');
}

const hasOwnMenu = ({ menu }) => menu.includes('Lumen');
/**
 * Somebody new has no key and no model. Chat has to say so, keep the question
 * and show how to get one.
 */
export const askWithoutModel = (started, version) =>
  (hasOwnMenu(version) ? firstWithoutModel : withoutModel)(started);
/** The model has come while the app runs. It is found without a new start. */
export async function askWithModel(started, version) {
  await (hasOwnMenu(version) ? firstWithModel : withModel)(started);
  run(PATHS.hands, 'key', ESCAPE);
  need(
    await until(10, () => !started.shows(`^${NEEDS_MODEL}$`, 0)),
    'Chat still asks for a model'
  );
  could(started.hands('click', '^Ask a question$'), 'click the field');
  sendWithKeys(started);
  // The loopback model runs on this event loop. Let it serve each request
  // while the app looks up the model and waits for its answer.
  need(
    await until(30, () => started.shows(`^${escaped(ANSWER)}`, 0)),
    'Return sent no question'
  );
  picture('question-sent-with-keys');
}
