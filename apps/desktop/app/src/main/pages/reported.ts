/**
 * What a reported press may start (`presses.ts`). `start`: at once, because it
 * opens, shows or looks, can be undone in the same place, or asks in a box or
 * window of its own. A choice, a setting of the notices and a read mark are
 * also saved to the account. `ask`: the app asks first, because the call agrees
 * to something, sends something away, installs, or changes a key or a model.
 * What isn't here needs a mouse or a keyboard. A new name needs a security
 * review.
 */
export const REPORTED: Readonly<Record<string, 'start' | 'ask'>> = {
  'apps.open': 'start',
  'apps.openHere': 'start',
  'apps.openShop': 'start',
  'apps.openTeam': 'start',
  'apps.signIn': 'start',
  changeAppLock: 'start',
  // Asks by itself before anything leaves this Mac, for a reported press each time.
  'chat.ask': 'start',
  'chat.deleteChat': 'start',
  'chat.models': 'start',
  'choices.set': 'start',
  'habits.change': 'start',
  'home.log': 'start',
  'home.open': 'start',
  'keys.add': 'start',
  'keys.remove': 'start',
  'keys.rename': 'ask',
  'keys.use': 'ask',
  'labs.setTeam': 'start',
  lockNow: 'start',
  'look.export': 'start',
  'look.import': 'start',
  'models.choose': 'ask',
  'models.state': 'start',
  'models.turnOn': 'ask',
  'notices.set': 'start',
  'notifications.markAllRead': 'start',
  'notifications.open': 'start',
  'notifications.setRead': 'start',
  saveFile: 'start',
  'search.app': 'start',
  'search.open': 'start',
  'settings.accept': 'ask',
  'settings.channel': 'start',
  'settings.check': 'start',
  'settings.expandActivity': 'start',
  'settings.export': 'start',
  'settings.go': 'start',
  'settings.install': 'ask',
  'settings.retry': 'ask',
  'settings.updateAuto': 'ask',
  'settings.updateWhen': 'ask',
  signIn: 'start',
  'val.accept': 'ask',
  'val.enroll': 'start',
  'val.list': 'ask',
  'val.remove': 'start',
  'val.retry': 'start',
  'val.verify': 'ask',
  'val.withdraw': 'ask',
};

/** Own names only, so that no name of every object gets through. */
export const wayFor = (name: string): 'start' | 'ask' | null =>
  Object.hasOwn(REPORTED, name) ? (REPORTED[name] ?? null) : null;
