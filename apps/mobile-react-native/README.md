# Tuturuuu (React Native)

The Tuturuuu phone app for iPhone and Android, built with Expo and React
Native. It is being built to replace the Flutter app in `apps/mobile` as an
update of the same store entry.

`APP_VARIANT` chooses the identity in `distribution/identity.json`.
`development`, the default, is `com.tuturuuu.app.mobile.dev` and installs next
to the public app. `production` is `com.tuturuuu.app.mobile` and replaces it, so
it is built only for the stores' internal tracks.

A production build takes `MOBILE_BUILD_NAME` and `MOBILE_BUILD_NUMBER` from the
release ledger, and these public values, which must equal the reviewed ones in
`distribution/identity.json`: `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `API_BASE_URL`, `TURNSTILE_SITE_KEY` and
`TURNSTILE_BASE_URL`. `TASKS_BASE_URL`, `FINANCE_BASE_URL` and
`CALENDAR_BASE_URL` are optional.

## Checks and internal builds

Run `bun setup:mobile` and `bun check:mobile` from the repository root.
CI uses the same frozen workspace dependencies, checks both platform IDs and
requires all eight Jest shards. `development` builds start from
`index.preview.tsx` and open sample data. `production` builds start from the
package's own entry and connect to the servers. Use the
[internal delivery runbook](../docs/build/devops/mobile-store-deployment.mdx)
for both identities: store registrations, protected environments, signing and
store readback.

## Run locally on a development host

The app needs a development build; Expo Go does not include its native modules.
`ios/` and `android/` are generated from `app.config.ts` and are not committed.

```sh
bun run ios       # or: bun run android
bun run start     # later runs, when only TypeScript changed
```

Rerun `bun run prebuild` after changing `app.config.ts`, a plugin or a native
dependency.

## Google and Apple sign-in

`modules/provider-sign-in` is the app's own native module. It opens Google's
sheet on both platforms and Apple's on iPhone, and returns an ID token once. The
app sends that token with the raw nonce to
`POST /api/v1/auth/mobile/provider-login` and never to the auth provider itself.

- The buttons show only while `GET /api/v1/auth/otp/settings?client=mobile`
  answers `providerLoginEnabled: true`.
- Every attempt has a new nonce. Google and Apple get its SHA-256 only.
- No provider token is stored. On iPhone, Google's library is signed out after
  each attempt and when the person signs out. On Android, its state is cleared
  when the person signs out.
- A sign-in that was stopped, or replaced by a newer one, opens nothing. If its
  session arrives later, the app asks the auth server once, in the background, to
  end that session only.
- Every sign-in, also with a password, first ends a stored session that is not
  open. A session that the app closed is neither stored nor opened again when an
  answer for it arrives later.
- Google's client IDs are the ones `apps/mobile` uses, so both apps open the same
  account. They are public and belong in `distribution/identity.json`. Only the
  `production` identity has them, and Sign in with Apple.
- Android needs the SHA-1 of the installed app's signing certificate registered
  for its package name in the same Google project.
- GoogleSignIn 10.1.0 is the last version published to CocoaPods. A newer one
  needs Swift Package Manager.

The Google logo in `assets` is the unmodified one from GoogleSignIn (Apache-2.0).

## Language and light or dark

`tuturuuu-rn-appearance.json` in the app's documents holds only the chosen
language and light or dark, nothing about an account, and stays after sign-out.

## Adding a feature to the connected app

`src/connected/shell/features.ts` lists every feature a signed-in person can
open. One entry (`id`, `name`, `icon`, `component`) puts it in the apps list;
`daily: true` gives it a place in the bar as well. Only working features belong
there.

- The component gets `workspace`, `api`, `locale` and, when it was opened from
  the apps list, `onBack`. It starts again from nothing after a change of
  workspace or account.
- `api` holds the server addresses, the token and the fetch for requests through
  `src/data/authorized.ts`. After a change of workspace or account it sends
  nothing more and drops late answers. `api.signal` stops a longer job, and
  `api.sessionEnded()` leads to signing in again.
- `useReload` from `src/connected/shell/useReload.ts` shows changes made
  elsewhere: it loads when the screen opens, when the app comes back to the
  front, once a minute while it is there, and on pull to refresh. Text that is
  being typed is kept apart from what is loaded. `onlyOnReturn` and `fresh` keep a
  feature that loads a lot, such as notes, from loading every minute.
- Signing out first sends what only this phone has, in every workspace, for at
  most 15 seconds. The dialog then names what is left and would be deleted. Each
  account has its own part of what the phone keeps. It waits there for that
  account when its session ends, and another account neither sees nor deletes it
  (`test/send-kept.test.ts`).
- A page with text that is not saved calls `useHoldSignIn(hasUnsavedText)` from
  `src/connected/shell/signInHold.ts`. An ended session then leaves the page
  open. The shell says that the person has to sign in again, and that the text
  will be lost. Until then only a page that opens loads by itself, and only
  once. Every page still calls `api.sessionEnded()`, also with such text.
- `useDraftPlace` from `src/connected/shell/DraftsContext.ts` keeps one unsaved
  draft of a feature in memory while the shell is gone, for the same account and
  workspace. Notes uses it.
- A page inside a feature that Back should close registers with React Native's
  `BackHandler`. The shell runs the same step for the swipe on iPhone, and hides
  its bars while such a page is open.
- `AppLogo` draws the logo of an app by its `id`, in the apps list, the picker,
  the pins and the bars. `src/ui/app-logos.ts` is the file of Tuturuuu Desktop,
  byte for byte, and a test compares the two. `icon` is for an app without a logo.
- From `theme.mobile.tabletBreakpoint` on, `SideBar` takes the place of the two
  bars and lists every app. A split screen that is narrower has the bars of a
  phone, and the open page stays as it is.

## Home

`src/connected/home` shows today: open tasks that are due or late, what is still
to come in the calendar, and how many habits are done. Home names no habit,
because anybody who sees the phone could read it; Habits lists them. Home has no
requests of its own and reads through the controllers of those features.

- Every card loads, fails and is tried again by itself. A failed reload says so
  above what is shown, also when that is nothing, with the time it is from.
- The cards load together on opening and on a pull. By themselves they take
  turns, so that they do not all ask the server at the same moment.
- The date and the greeting follow the time zone of the calendar, as its events do.
- Next 7 days is a card to add in Customize Home. It counts the events of each
  day and names none. It comes from the same read as Calendar.
- Finished tasks is another card to add. It counts the tasks finished on each of
  the last seven days, by the phone's time, and compares them with the seven days
  before. Only a Home that shows the card asks the server for them.
- Home shows no amounts of money and does not read the descriptions of events.
- Customize Home saves card order, visibility and widths on this device for the
  current account and workspace. Compact cards share a row when at least 640
  points are available. Reset restores Calendar, Tasks and Habits.

`test/home.test.tsx` covers this.

## Finance

`src/data/finance-api.ts` reads a workspace's finances from `FINANCE_BASE_URL`,
over the routes of `apps/mobile`. It cannot change anything.

- Amounts stay decimal strings and are added exactly. Balances are totalled per
  currency over every wallet, archived ones too, and are never converted here.
- Income and expense totals come from the server, for the same filters as the
  list. They leave out transfers. The screen says when amounts are hidden,
  converted or missing, and when the person sees only a part.
- What a person may not see is shown as hidden, never as zero.
- Only the platform decides whether a session ended. After a 401 from
  `FINANCE_BASE_URL` the app asks it, and says that there is no access to
  finance when the session is valid.
- A failed reload says so above what is shown, also above an empty list, and
  says when that was last loaded.
- `useAmounts` in `src/state/amounts-visibility.ts` is the one switch for
  amounts. They start hidden, are hidden again after signing out and when the
  app goes to the background, and nothing about it is stored. A budget then
  shows neither its bar nor whether it is over.
- The app switcher shows no picture of the app: `plugins/with-ios-scene.js`
  covers the window, `plugins/with-covered-recents.js` does it on Android.
- Categories are listed without totals.

`test/finance-api.test.ts`, `test/finance-items.test.ts`,
`test/transactions-controller.test.ts` and `test/finance.test.tsx` cover these
rules.

## Creating and changing tasks

`src/data/task-api.ts` uses the routes of `apps/mobile` on `TASKS_BASE_URL`.

- A task in My Tasks opens to read, with its dates, people and labels. Its form
  changes it. The open task is read again together with the list.
- A task counts as saved only after the server confirmed it. Until then the form
  keeps what was typed. Nothing is stored for later while the phone is offline.
- The app chooses a new task's ID and sends the same one on every try, so a
  repeat creates nothing. The server takes no assignee together with an ID;
  a team's task is assigned to its creator in a second request.
- Before a change, the task is read again. A field that somebody else changed in
  the meantime is shown, and is replaced only when the person says so.
- The app never sends a write again by itself after a lost answer; the person
  does. `plugins/with-requests-sent-once.js` keeps Android's network layer from
  repeating one that has a body. A DELETE without a body is not covered, so after
  a 404 the entry is read again before a failure is shown.
- A write can be refused with `x-abuse-challenge`. The app then runs its security
  check and repeats the request once with that check's token.
- Signing out, or choosing another account or workspace, stops a save before its
  next request.
- A description with formatting is not editable here, because plain text would
  lose it.
  If a description gets formatting while it is edited here, the typed text is
  never sent. The other changes are saved and the text stays in the form.
- The form holds the exact start and due times and shows both. Another day keeps
  the time. Without a time, a start is the first moment of its day and a due date
  the last. One date never moves the other: a start after the due date is only
  pointed out (`test/task-form-dates.test.tsx`).
- A task is done when My Tasks shows it as done. That depends on its list, or on
  the person's own mark, not on the task's `completed` field.
- A subtask is a task of its own, linked to its parent. The app creates it on the
  parent's board under an ID of its own and links it in a second request. A link
  whose answer was lost is looked up before it is sent again.
- My Tasks opens the boards of the workspace. A board is read 200 tasks at a
  time and says when there are more. A board with more than 50 tasks, and a list
  of more than 200 boards, load again only on opening, on return to the app and
  on pull to refresh, not every minute. Tasks of other workspaces are not shown
  on a personal board, and the board says so. A task moves to another list only if
  it is still in the one the board shows.
- After the form closes, nothing more is sent and the list is read again. My Tasks
  leaves out tasks due more than about a week ahead, and a team's tasks without
  an assignee. If the list lacks the task, the app says why, or that a task or a
  later due date the server never confirmed may have been saved.

## Reading the calendar

`src/data/calendar-api.ts` reads from the Calendar app on `CALENDAR_BASE_URL`.
Preferences for the time zone and the first day of the week come from the
platform origin.

- Single events and events of connected calendars come from `calendar/events`.
  The dates of Tuturuuu's own repeating events come expanded from
  `calendar/series`. The app never works out a repeat rule itself.
- Events of a connected calendar say which one. They are copies on the server, and
  reading them again does not fetch from Google or Outlook. The screens say when
  the server last copied them, that some may be out of date because a calendar
  failed or its account needs attention, or that nobody knows.
- While the calendar is open, the app asks the server for new copies
  (`src/state/calendar-sync.ts`): at once, on pull to refresh, and at most every
  five minutes. It does so only while `phoneSync` of `calendar/features` is on and
  a connected calendar is shown. Nothing is sent to Google or Outlook. After a
  problem or a lost answer only a pull asks again.
- The server also sends the events of calendars the person switched off. The app
  leaves them out by the same rule as the website (`isCalendarOn`).
- The person can switch these calendars. The switches are the website's own, on
  the server, so they count for everyone in the workspace. A switch moves once
  the server confirmed it. A change is sent once: after a lost answer the app
  only reads the switches again, and the person decides whether to try again.
- The server has no search. The search looks at the events in memory and says
  which months those are.
- Events are kept in memory by month, for one account and workspace. Only the
  months on screen, with a week on each side, are read.
- An answer replaces the events of its months, also when it is empty. A failed
  answer, or one whose rows cannot be read, leaves them on screen. Without access
  to the workspace's calendar they are taken away.
- Text that arrives still encrypted is never shown. The event keeps its time and
  says that its text could not be opened.
- `calendarOf` keeps what was read with the access of one account in one
  workspace, so a change of either starts from nothing.

## Creating and changing notes

`src/data/notes-api.ts` uses the notes routes on `API_BASE_URL`. A text stays in
the form until the server confirmed it.

Changing and deleting an existing note are not offered yet: `noteOffers` in
`src/data/note-offers.ts` has a switch for each. While a switch is off, no button
leads there and `NotesApi` sends no such request. What follows about changes and
deleting applies with the switches on.

- After a save without an answer, the next try looks for the note first. It
  changes the note that is there, and asks before it creates one again. With the
  switch off, it offers to save other text as a new note instead.
- A change sends only the title or the text the person changed. A text that was
  changed, locked or deleted elsewhere is not replaced; it can be saved as a new
  note. Another title is shown and replaced by saving once more.
- Deleting compares the note with what is on the screen and stops at a
  difference.
- When the session ends or the workspace leaves the list, `UnsavedDrafts` keeps
  the text in memory. My Tasks says that it is waiting, and Notes opens it
  again, only for the same account in the same workspace. Saving, discarding and
  signing out clear it.
- Text with formatting can be read here, not changed. Its title can.

## Creating and changing habits

`src/data/habits-api.ts` uses the habit routes of `apps/tasks`, on
`TASKS_BASE_URL`.

- A habit or an entry counts as saved only after the server confirmed it, and is
  sent again only when the person asks. A repeat uses the same key and creates
  nothing twice.
- Before a change, the habit is read again. Only what the person changed is sent,
  together with four composer settings that every change includes.
- The warnings about fields that have entries know only the latest 50 entries.

## The day of a habit

`src/connected/habits/day` shows one day: what is left, the next habit to do and
what is done. What a day, a week and the garden are worth comes from
`packages/habits-core`, which every app shares.

- The list gives the totals of today. `HabitHistory` reads the person's own
  entries for the week and the garden, and reads a habit again only when the list
  shows a change in it, after five minutes, or when the person asks.
- Days that could not be read are shown as unknown, never as empty. The garden
  shows its level only when every habit is known.
- A habit that is done moves to the completed ones a moment later, so that the
  button for undoing stays under the finger.
- Undo takes back the last entry of the shown day. An entry that never left the
  phone is taken away there. One that the server may have, because its answer was
  lost, stays on the phone as undone, also after a restart. With a connection the
  phone asks the server about it by its key and deletes it, unless another device
  changed it since. What is logged on that day meanwhile is sent after that.
- A waiting entry keeps its `id` when it gets another key, and undoing, changing or
  deleting it names that `id`. A value that the person changes while the entry is
  settled or sent stays on the phone. The older one is not sent any more, and the
  new one gets a turn of its own in the same round. When the server refuses a value,
  only that value is stopped. When it refuses the account, any value is.
- A phone that cannot store sends no entry. When it could not note a refusal before
  the app ended, the next start cannot tell it from an answer that was lost. An
  amount is then sent once more under the same key. The server keeps no record of a
  refusal, so it refuses again or logs the amount once. In a habit with one entry a
  day the person is asked instead, because the note that the phone is looking for
  another entry only goes in the same step that notes the refusal.
- `entries/settle` tells which entry belongs to a key and keeps a late request with
  that key from logging. Equal values and times prove nothing, as another device
  can log the same or change an entry back. Without an answer from that route, an
  undo or another value stays on the phone. The same holds when it has no entry and
  does not say why: `never_saved` lets the phone log what the person entered under
  a new key, and after `removed` the person is asked first.
- The phone deletes or changes such an entry by itself only when the server says
  that it is still the version its key wrote (`is_own_version`, a `revision` from 1
  on and the full time of the version with its offset), and names that version in
  the request. Else the entry stays, and the phone says so until the person
  decides.
- Comparing only reads, also after a restart. When the other entry is gone by
  then, the person is asked whether to add theirs, and nothing is sent before that.
  An entry that waits for a decision goes on waiting under a new key too, so that
  no round and no restart sends it before the person answered what is asked now.
- In a habit with one entry a day, the phone notes on a waiting entry that it is
  looking for another one on that day, and only then looks and sends. The note goes
  when the attempt met no other entry, or had no connection.
- An app that ends before that does not know what it met. The next start settles
  what was sent under the key, and shows it as saved if it was. It logs nothing
  without asking, also when the day is empty by then.
- When the phone cannot write that note, it sends nothing. When it cannot note
  afterwards that an entry has to wait, it remembers that until the app ends, and
  the first note speaks for it after that.
- Deleting a waiting entry that never left the phone asks once and deletes it there.
  One that was sent may be on the server, so the question says that it is deleted
  there too. It then goes the way of an undo: its key is settled, so that a late copy
  logs nothing, and the phone keeps the undo until the server has answered. Deleting
  again changes nothing. An entry that is sent while the question is open is asked
  about again.
- Of two entries that look the same, the phone hides and deletes neither until the
  server has said which one belongs to the undo.
- The first entry of a day, for a habit with one a day, is logged through
  `entries/if-absent`. It leaves a day alone that another device filled at the last
  moment, and the person compares both. What they entered is kept on the phone
  before the question appears, and stays there until they decide. A phone that
  cannot keep it says so, and the form stays open with what was typed. On a server
  without these routes the entry waits. It is never sent in a way that could replace another, so a build needs the
  routes to be live first.
- Another mood replaces one that is still waiting in a single step, so that the
  phone always keeps one of them.
- A form that is opened from an earlier day changes the entry of that day, or
  logs a new one on it.
- One timer runs in a workspace. It is kept with the unsent entries, also while
  the app is closed, and logs whole minutes on the day they were measured.
- The line under the day names the workspace and says when it was last up to
  date, or what is not sent yet. The list loads on opening and on return to the
  app.
- Another goal counts from the day it is set. The phone sends its day with the
  change and the server keeps the goals of earlier days.

`test/habits-day.test.tsx`, `test/habit-undo.test.ts`, `test/habit-replace.test.ts`,
`test/habit-compare.test.ts`,
`test/habit-history.test.ts` and `test/habit-timer.test.ts` cover this.

## Data of the Flutter app

`src/flutter-upgrade` reads what the Flutter app stored on the phone. It never
writes or deletes there: a file that cannot be read completely is reported as
damaged and stays where it is.

`test/fixtures/hive.ts` contains a synthetic Hive fixture for read-only migration tests.
