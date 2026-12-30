import { BackHandler } from 'react-native';
import { Store } from '../../state/store';

type Handler = Parameters<typeof BackHandler.addEventListener>[1];
type BackEvent = Parameters<Handler>[0];

/**
 * The open pages that Back closes, newest last. `BackHandler` does nothing on
 * iPhone, so the app keeps this list itself: the button on Android and the
 * swipe on iPhone then take the same step, and the shell knows whether a page
 * is open. The value is the number of open pages.
 */
export class BackSteps extends Store<number> {
  private steps: { readonly run: Handler }[] = [];

  constructor() {
    super(0);
  }

  readonly add = (run: Handler): { remove: () => void } => {
    const step = { run };
    this.change([...this.steps, step]);
    return {
      remove: () => this.change(this.steps.filter((item) => item !== step)),
    };
  };

  /** False when no page took the step. */
  readonly back = (event: BackEvent = {} as BackEvent): boolean =>
    [...this.steps].reverse().some(({ run }) => run(event) === true);

  private change(steps: BackSteps['steps']): void {
    this.steps = steps;
    this.set(steps.length);
  }
}

export const backSteps = new BackSteps();

/** What the shell itself does once no page is left to close. */
let shellStep: () => boolean = () => false;

export function setShellStep(step: () => boolean): () => void {
  shellStep = step;
  return () => {
    if (shellStep === step) shellStep = () => false;
  };
}

/** One step back. False at the first screen, where Android leaves the app. */
export const goBack = (event?: BackEvent): boolean =>
  backSteps.back(event) || shellStep();

const listenToSystem = BackHandler.addEventListener;
listenToSystem('hardwareBackPress', goBack);
BackHandler.addEventListener = (_name, handler) => backSteps.add(handler);
