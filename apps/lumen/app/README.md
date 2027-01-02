# Lumen

[![Tuturuuu](src/ui/brand/light-rounded.png)](https://tuturuuu.com)

Lumen, a research project by Tuturuuu.

Read the [English guide](docs/wiki/en/getting-started.mdx) or [hướng dẫn tiếng Việt](docs/wiki/vi/getting-started.mdx).

Lumen creates structured records on your own computer: notes, tasks, contacts, or
rows of a dataset whose fields you define. Edit them, search them and export them
as JSON or CSV. The interface is in English and Vietnamese. No account is needed.

## Standalone installation

On a Mac with Apple silicon, download the app from
[Tuturuuu Downloads](https://tuturuuu.com/download#lumen), open the disk image and
drag Lumen to Applications. It opens in its own window and updates itself.
[All release files and checksums](https://github.com/tutur3u/platform/releases/tag/lumen-latest)
are public.

The standalone command below runs the same app in your browser instead.

On macOS (Apple silicon only, including translated terminals) or Linux
(glibc, x64 or ARM64), use a terminal. Intel Macs are unsupported.

```sh
curl -fsSL https://github.com/tutur3u/platform/releases/download/lumen-latest/install.sh | sh
~/.local/bin/lumen start
```

Lumen for Windows has ended and can no longer be downloaded. If you still have it,
stop using it and [remove it](docs/wiki/en/windows.mdx). Keep your Lumen data folder.

Stop Lumen with Ctrl+C. Use the same executable with `--version`, `update --check`
or `update` to check or install a newer release. Restart after updating.
On macOS and Linux, use the full path above unless `~/.local/bin` is on PATH.
The release installer leaves existing executables in place. Checksums come
from the same GitHub release. They depend on trusting the release publisher.

Desktop shortcut registration and the built-in native embedding model require
a source installation. Standalone builds can connect to Ollama and LM Studio.
Keep a backup before opening a data folder with a newer version. See
[Going back to an earlier version](#going-back-to-an-earlier-version).

## Install from source

You need [Bun](https://bun.sh) 1.3 or newer.

```sh
git clone --depth 1 https://github.com/tutur3u/platform.git
cd platform/apps/lumen/app
./install.sh
```

The installer sets up the locked dependencies, database and per-user desktop
launcher. Search for **Lumen** in Applications, Start or the Linux application
menu. Keep the installation folder in place. If you upgrade an existing copy,
open Settings → About and choose the install or repair action. A disconnected
tab can ask the OS to reopen Lumen through `lumen://open`. The link carries no
project information. See [desktop setup and removal](docs/desktop.md).

Use `--no-start` to skip opening the app and `--no-desktop` to skip registration
(PowerShell `-NoStart` and `-NoDesktop`). The flags work in either order.
Headless setups can set `LUMEN_NO_DESKTOP=1`. For manual setup or removal run
`bun run lumen desktop install` or `bun run lumen desktop remove`.

## Review your graph

Zoom out to see named groups and counts, select an area to explore it, or
open the graph review for suggested links, possible duplicates and links that
may no longer fit. A model makes every suggestion, with a label, a reason and
whether it is clear or only possible. **Find connections** runs once when you
press it, with the model chosen for Ask, and first says which model that is,
where it runs and how many records it will read. Later runs read only new and
changed records. A cloud model receives the text of the records it reads, your
profile and examples of your earlier decisions. Background reading stays off
until you switch it on in Settings, and it has a daily limit. Quick apply uses
only clear suggestions in the displayed list, up to 50 per action.
Asking a question prepares a draft scoped to the records you chose. You decide
whether to send it. Review never merges or deletes the source records.

## Run it again

```sh
bun run lumen start
```

| Option | Effect |
| --- | --- |
| `--port 4800` | use another port (the default is 4747) |
| `--no-open` | do not open the browser |

Press Ctrl+C to stop. The link contains a secret that changes on every start, so
use the newest one.

## Upgrade a source checkout

Stop Lumen, then run this from the Lumen folder:

```sh
git pull --ff-only
./install.sh
```

The installer updates the locked dependencies, migrates the database and starts
Lumen. Make a backup in Settings first if you want to be able to go back; the
steps are in [Going back to an earlier version](#going-back-to-an-earlier-version).

## Use it

- **Add** creates a record by hand; click a cell (or press Enter or F2) to
  edit it in place, and click a record's title to open it in the side panel.
- **Generate** fills a dataset with [your own AI key](#generate-with-your-own-ai-key)
  or a [model on this computer](#use-a-model-on-this-computer). With **Review
  before adding** on, valid records appear as they arrive. You choose which ones
  to keep. The offline sample source creates placeholders without a key or network.
- In the side panel, each record can be copied as Markdown, JSON or plain text,
  duplicated, used as an example to **generate more like this**, **rewritten with
  AI**, converted to another dataset, or deleted (with Undo).
- Select rows to copy, export, tag, convert or delete them together. Tags are
  clickable everywhere and filter the dataset.
- Tasks show open, overdue and done; tick them off in the table.
- **Ask** uses the records of the datasets you choose, and only those. Records
  they link to in other datasets stay out until you include them in that chat.
  A chat about everything follows links anywhere. By default, with no selection, it starts with the most
  relevant indexed records in the dataset when [local embeddings](#local-embeddings)
  are available, or the newest records otherwise. Citations open the records used.
- **Settings → Retrieval** switches Ask between Classic, Keywords, Outline
  and Hybrid. Compare methods on the built-in English and Vietnamese examples
  or import a JSON test set. The [retrieval guide](docs/retrieval.md) covers
  ranking, data boundaries, custom suites, CLI reports and scoring.
- **Import** maps CSV or JSON columns to fields. For CSV relation columns, use
  comma-separated record IDs or titles from the target dataset. Title matches
  ignore case and pick the oldest record when titles repeat. The import reports
  values it could not match. **Export** downloads CSV or JSON.
- **New dataset** defines your own fields: text, long text, number, yes/no, date,
  choice, or a link to records of another dataset. Fields can be edited later
  from the dataset's menu.
- Type `[[` in a text field (other than the title) or in long text to link another record by its title. Links keep pointing
  at the same record when it is renamed; a link to a title that does not exist yet
  offers to create that record. The side panel lists incoming and outgoing links.
  Related records show direct links first, then suggestions based on local
  embeddings or shared words and tags.
- **Folders and zip files** can be added several at once. Every one has a page
  that shows what was found, read and left out, and why. **Undo import** deletes
  the records an import made, and you can put them back.
- On a Mac, Lumen reads the **words in pictures and scanned PDFs** without
  internet. They become part of the records, so a cloud model you allowed to read
  the records gets them too. The page of a folder has the switch, **Read words in
  pictures**. If photos in a folder with this on are only in iCloud, macOS
  downloads them. The switch starts off for folders you connected before 0.7.0,
  and for every folder on Linux and Windows. Pictures need Tesseract there, and
  scanned PDFs are not read yet.
- On a Mac, a cloud model can **search the web** for your question. This is off
  until you turn it on, with **Web** beside the model or in **Settings → Web**. The
  search words and the addresses of pages it opens go to Firecrawl, a service in
  the USA. Words that only your records contain are sent only if you allow them.
  A web page can try to influence the answer, and also which page the model opens
  next. That choice can hint at something in your records.
  After its first web search, a project can never use Tuturuuu AI Studio again.
- **CSV and Excel files** open as tables you can filter and sort. PowerPoint
  files are read slide by slide.
- **Chat** takes pictures and files you paste or drop, and says who gets them
  before you send. When you say that something changed, it can offer a card with
  the exact change. Nothing is saved until you press **Save**, unless you turn on
  small changes at once, and you can undo it.
- On a Mac, the speaker button reads a message aloud with a voice of your Mac.
- **Graph** (in the sidebar, or <kbd>⌘K</kbd>) draws records as points and their
  links as lines, coloured by dataset. Drag to move, scroll to zoom, filter by
  dataset, find a record by title, and click or press Enter on a point to open
  its record.

Shortcuts: <kbd>⌘K</kbd> / <kbd>Ctrl K</kbd> searches everything, <kbd>/</kbd>
searches, <kbd>N</kbd> adds a record, <kbd>G</kbd> generates, and <kbd>J</kbd> /
<kbd>K</kbd> move between records in the side panel.

From the terminal:

```sh
bun run lumen collections
bun run lumen export default-notes --format csv --out notes.csv
```

## Use a model on this computer

[Ollama](https://ollama.com) and [LM Studio](https://lmstudio.ai) run models
locally, with no key. Start one, and Lumen finds it and lists its models:

```sh
ollama serve              # Ollama, at http://localhost:11434
lms server start          # LM Studio, at http://localhost:1234
```

Change the address under **Settings > Local models**. Lumen only connects to the
address you set there, and only to this computer or a private network address
(`localhost`, `*.local`, `127.x`, `10.x`, `172.16-31.x`, `192.168.x`, or the IPv6
equivalents). Models that cannot follow a JSON schema are asked for plain JSON,
which Lumen checks and, once, asks the model to fix.

LM Studio can be linked with your other computers through LM Link. Requests to
`localhost` can then be answered by one of them, and Lumen says so beside the model. A
project that **Stays on this Mac** refuses LM Studio until LM Link is off.

### Local embeddings

In **Settings > Models > Find related records**, choose Ollama or LM Studio as the
source and pick an embedding model installed there (for example
`ollama pull all-minilm`). Lumen sends dataset names, field labels,
and record values to the configured local model address to make the index. Ask
also sends its question to that address to find relevant records.

Lumen indexes in the background while it is open, a few records at a time, and goes on
after a restart. A model on another computer starts only after **Index now**. Lumen
skips unchanged text and keeps the vectors in its local database.

### Embeddings from Google

The same list has **Google Gemini**, which uses your saved Google key. Before the first
record is sent, Lumen says how many records go to Google and what that costs, and asks you
to confirm. New and changed records and the question in each chat go there too. Google uses
content from its free tier to improve its products. The index you have keeps working until
the new one is complete. Requests stop when your monthly budget is used up. Choosing
**Off** or another model ends it, and so does removing the key. What was sent cannot be
called back.

## Generate with your own AI key

Add a key under **Settings > AI keys**, or in the terminal:

```sh
bun run lumen keys set anthropic     # paste the key at the hidden prompt
bun run lumen keys                   # show which keys are set
bun run lumen keys delete anthropic
```

| Key name | Provider | Default model |
| --- | --- | --- |
| `openai` | OpenAI | `gpt-6-luna` |
| `anthropic` | Anthropic | `claude-haiku-5-5` |
| `google` | Google Gemini | `gemini-3.8-flash` |
| `tuturuuu-ai` | Tuturuuu AI Studio | `google/gemini-3.5-flash-lite` |

Then press **Generate** and choose the provider. You can type any other model it
offers. The provider bills you for each generation. An AI Studio key starts with
`ttr_ai_`; creating one needs the `manage_ai_keys` permission and approval from
the Tuturuuu platform.

### Files that go to a model as they are

Claude models from Anthropic can take a PDF itself, and Gemini models from
Google a PDF, a recording or a video. The line above **Send** says which files
go themselves, and to whom. Everything in such a file goes: pictures, hidden
text, and what is saved with it, such as a place or a date. Lumen blanks nothing
inside it. The record of the file in Library goes too, with the text that Lumen
read in the file and what you added to it. That also holds for a file that
you attach again from your disk, and for one of which only the text goes.

An answer can take several requests. Each one sends the file and its record
again, up to 4 times in all, or 5 with Google, and the provider charges for it
each time. Lumen lets the files of one question take up to about 460,000 tokens
for each request. That is its own estimate, not what the provider bills. Usage
shows the cost after the answer.

Every provider keeps requests by its own rules, for a time that it sets itself.
With an unpaid Google key, Google can use what you send to improve its products,
and people may read it. Do not send private files with such a key.

The pages of a PDF are drawn in the desktop app and in browsers based on
Chrome, which keep the reader apart from the page. Other browsers show the text.

### Several keys per provider

**Settings > Models > AI keys > Add key** saves another named key for a provider,
for example one for work and one for a class. Each provider has at most one key in
use, and it is used for everything that provider does: Generate, Ask, every chat
and model discovery, sent only to that provider. Choose it with **Use this
key**, or from the key list under any model picker; choosing there changes it for
the whole provider. Removing the key in use leaves the provider with no key in use
until you choose another; Lumen never switches to a different key by itself. Names
are unique per provider, and **Default** is kept for the key saved before keys had
names, which keeps working unchanged. `bun run lumen keys` lists the named keys and
any removal still waiting. A key that a provider already has is not saved a second
time under another name. Names live in `~/.lumen/key-slots.json`, which holds
names only, never a key. If that file is damaged, no AI key is used at all, rather
than a different one, until you restore or remove it.

A build of Lumen from before named keys ignores `key-slots.json` and always uses
each provider's **Default** key. Going back to such a build switches calls, and
billing, to that key: choose the Default key first, or remove it.

### Viewing a saved key

The browser never receives a saved key. **View key** asks on your own screen, in a
system window, before the key is read, then shows it there for 30 seconds. Where no
such window is available, Lumen names the keychain entry to open in your system's
password manager, which asks for your password first; with the key file, it gives
`bun run lumen keys show <name> <key>`, which runs only in a terminal, asks you
to type `show`, and prints the key. The key stays in that terminal's scrollback
until you clear it. A key from an environment variable is never stored, so it is
never shown.

Lumen sends the provider your instruction, the dataset's name and fields, and
the number of records. It sends records you already have only when you choose
them as examples or rewrite one.

If a reply repeats the key it was sent, Lumen keeps none of it. It looks for the
key as is, JSON-escaped, URL-encoded (also one inside the other) and in base64.
This catches a provider echoing the key by accident; it is not a defence against
a provider that sets out to hide it. Other encodings, a key split across fields,
HTML entities and other Unicode forms are not detected.

### Where keys are kept

In your system keychain (Keychain on macOS, the Secret Service on Linux). Other
programs running under your user account may be able to read them there.

Keys belong to the Lumen data folder and are used in every project of it. A project
can have a key of its own instead, and then never goes on with the shared one by
itself. The keychain entry names the folder by its path, so after the folder moves
to another place each key has to be entered again. Keys are never copied into a
project's folder, export or backup.

Reading a saved key can make the system ask you for permission, so Lumen reads a key only
when a request to its provider is about to be sent, and once per run. It then stays in
memory until you close Lumen or replace or remove the key. Starting Lumen, opening pages and
showing which keys are set read no key; `key-generations.json` answers them. Requests that
come while the system asks share the one question. After a refusal Lumen asks again only when
you use that provider or choose Try again. Background work never makes the system ask: it
uses a key already read in this run, and otherwise waits and says so.

The macOS app that is signed by its developer also remembers which keys you allowed. Once
you have used a key yourself or chosen Allow key, background work reads it by itself after a
restart or an update, and only when macOS gives it without a window. The choice is in
`key-allowed.json` in the data folder. It holds no key: only the name of the keychain entry,
a hash of the app's signing identity, and a proof made with the key that cannot be turned
back into it. Lumen asks again when the key was replaced or removed, when the app is signed
by somebody else, or when macOS refuses. A locked keychain only makes background work wait.
Stop allowing, in Settings > Models under that provider, ends it; what you start yourself
still uses the key. Deleting this file or restoring an older copy of it also undoes Stop
allowing; to end it for good, remove the key. A remembered key starts nothing: whether
anything is sent in the background is decided by the settings of that work. Every other
build, and every command, works as described above and keeps no such choice.

If the keychain cannot be used, for example in an SSH session, Lumen saves
nothing and says so. Only then does it offer to keep keys in a file, which you
can also choose yourself:

```sh
bun run lumen keys store file       # ~/.lumen/secrets.json, readable by your account only
bun run lumen keys store keychain   # go back; deletes the file and the keys in it
```

For tests and the smoke script, `LUMEN_KEYCHAIN=off` turns the system keychain
off: Lumen never opens it, keys live only in the key file, `keys store keychain`
is refused, and a key removed in this mode stays pending until
`keys clear-pending`. Only the exact value `off` does this, and any other value
stops Lumen from starting.

If the keychain cannot be reached when you remove a key, Lumen says so and uses
no copy of that key, from either place, until it has removed it from the
keychain as well. The record of such removals, `~/.lumen/key-removals.json`
beside the key file, holds key names, an id per removal and whether the key is
already gone from the key file, never the keys. A removal is finished in that
order, key file first, then keychain, then the record, so an interrupted one never
brings an old copy back. A save or a removal holds the key file lock (below) for its
whole length, keychain call included: while the system shows a keychain prompt,
other key changes stop after 5 seconds. A removal's keychain delete and a save's
keychain write are the only keychain calls made under the lock; reading a key never
holds it. Another key change of the same Lumen process that waits behind one of them
stops with `key_change_running`; `key_file_busy` is for a lock left behind or held
by another process.
A generation waits at most 10 seconds for its key (150 seconds while the system asks you about it),
or until its request is cancelled, before it takes its turn, then stops with `key_unavailable` and sends nothing;
a request cancelled by the time its key is got also sends nothing, and cancelling a request whose provider call
has started stops that call. Other generations, the sample data and the page go on meanwhile. The keychain call
runs inside Lumen and cannot be cancelled, so the key file lock stays held until it ends. A key cannot be saved
under a name whose removal is not finished (`key_removal_pending`). A key this data folder never saved in the
keychain is removed from the key file alone, without the keychain. On a computer where the keychain cannot be used
at all, the removal of a key that was saved there cannot finish that way.
`bun run lumen keys` shows each unfinished removal with its id. Once you
are sure the keychain holds no copy of the key, end that removal with:

```sh
bun run lumen keys clear-pending <name> --removal <id> --yes-no-keychain-copy
```

The confirmation covers that removal only. If another removal of the key has
started since, for example after the key was saved again, nothing is changed
(`removal_changed`); check `bun run lumen keys` again before confirming.

The command does not delete the keychain entry the removal named, and always names
it. That entry is no longer used, but if the keychain holds it, its key stays
there until you delete it; for an entry named with a generation, the command gives
the command to delete it. If
`key-removals.json` is damaged, no key is used until it is fixed or deleted;
deleting it loses the names of unfinished removals, so those keys can come back
from the keychain.

Each data folder keeps its own keychain entries. They are stored under the
account `<id>:<key name>:<generation>`, where the id comes from the folder's real
path (the first 16 hex digits of its SHA-256) and is shown by `bun run lumen keys`,
and the generation is recorded in the folder's `key-generations.json`. Every save
gets a new, random generation. Until the keychain confirms the new key, the record
of removals names, in one write, the new entry to delete and the replaced generation
to record again, so a save stopped at any step before that comes back with the key
saved before. If the keychain does not take the new key, the save stops with
`key_not_saved` and the key saved before is kept; if the keychain also does not
confirm deleting the entry the failed write may have stored, that removal waits,
and removing the key finishes it before removing the key saved before. Once the new key is confirmed, one
write makes the removal name the replaced entry instead, so a save stopped from then
on comes back with the new key; if the keychain does not confirm deleting the
replaced entry, the new key is saved and that removal waits like any other
(`key_removal_pending`). A generation also
ends when a removal of the key begins, so each keychain entry is written once and
holds the key of one save. A Lumen run
with another `LUMEN_HOME` therefore neither reads nor replaces nor removes this
folder's keys, and the key file lock, the record of removals and the keychain
entries always belong to the same folder. A removal deletes the exact entry it
recorded when it began: that one generation, never a key saved after it. If
`key-generations.json` is damaged, no key in the keychain is used or changed
(`key_generations_damaged`); keys in the key file are not affected. If you move
or rename the data folder, its id
changes: the keys saved in the keychain for the old path are not used (set them
again with `bun run lumen keys set <name>`) and stay in the keychain under the
service `com.tutur3u.lumen` until you delete them there.
No released version of Lumen stored keys in the keychain under any other
account name, so there is nothing to convert, and an entry without a folder id
is never read. If you built Lumen from source between two releases, the keychain may
hold an entry named `<id>:<key name>`, without a generation. It is not read either,
and stays there until you delete it. A removal that such a build recorded still
deletes its entry, under which nothing is saved any more.

A record of waiting removals whose entries have no `account`, such as
`{"removals":[{"name":"openai","id":"…","fileDone":true}]}`, is not read: Lumen
reports the record as damaged and uses no key. A record written by a development
build, `{"names":["openai"]}`, names keys being removed but not which keychain
entries to delete; Lumen leaves it as written, finishes none of its removals and
uses no key while it names any (one that names none, `{"names":[]}`, holds no
removal). Remove either kind by hand, after checking
that no key it names remains in the keychain or in the key file. Entries that
belong to a record without `account` are stored under the service
`com.tutur3u.lumen` with the bare key name as the account (for example
`openai`), not `<id>:<key name>`; on macOS,
`security find-generic-password -s com.tutur3u.lumen -a openai` shows whether one
is left, without showing the key. The key file is `<data folder>/secrets.json`.
Then delete `<data folder>/key-removals.json` (by default
`~/.lumen/key-removals.json`, or under `LUMEN_HOME` when it is set).

The id belongs to the path, the generations to the folder: a new data folder
created at a path another folder used before starts with no generations, so it
neither reads nor replaces the keys that folder saved there. Lumen resolves the
data folder's real path once when it
starts and uses it for the keychain id, the key file, its lock and the record of
removals, so pointing a link to the folder elsewhere while Lumen runs moves none
of them. If another folder, or a link to one, is put at that real path while Lumen
runs, every key read and change stops with `data_folder_changed` until Lumen is
restarted. That includes a change already under way: one that was waiting on the
keychain stops before it writes anything into the folder now at the path. The key
file lock it held stays in the folder that was moved; if that folder is used
again, remove the lock by hand as the `key_file_busy` message says. A removal left
waiting is finished only at the location where it began.
If the folder was moved or copied since, Lumen refuses to finish it there
(`removal_in_other_folder`), before anything is written, and the key stays
unused. Removing the key again keeps that recorded entry. The way out is local:
`bun run lumen keys clear-pending <name> --removal <id> --yes-no-keychain-copy`
ends the removal for this folder, changing only its record of removals and its
key file, never the keychain. `bun run lumen keys` marks such a removal with the
other location's id, and the command names the keychain entry it did not delete.
It offers that entry for deletion only when the entry names the removed key's
generation, because no later key is ever saved under it; an entry recorded
without a generation (by such a build from source) may hold a key saved since, so it
is named but never offered.

A removal left waiting in a folder that was set aside, or in an older copy of a
folder brought back to its path, deletes only the generation it recorded. Keys
saved since, by that folder, by another one at the same path, or by a backup of it
restored there (even one taken before the removal began), have other generations,
and finishing that removal never deletes them.

Restoring a backup of the data folder brings back the `key-generations.json` it
held. A key saved after that backup was taken keeps its keychain entry, but no
record names that entry any more, so Lumen never reads, replaces or removes it,
and Lumen cannot list keychain entries to find it. To delete such an entry by hand:

1. Note the folder's id from `bun run lumen keys`.
2. List the entry names (accounts) under the service `com.tutur3u.lumen`. On
   macOS, this prints them without their keys:

   ```sh
   security dump-keychain | grep -E '"(acct|svce)"<blob>' | grep -B1 '"svce"<blob>="com.tutur3u.lumen"'
   ```

   On other systems, use the system's credential manager. On Linux, do not use
   `secret-tool search`: it prints each entry's key.
3. Consider only entries named `<id>:<key name>:<generation>` with this folder's
   id. An entry without a generation, or with another id, is not covered here.
4. Delete an entry only if no copy of the folder records its generation: not
   the folder in use, not one set aside, and not a backup you may restore. Look
   for the generation in each copy's `key-generations.json` and
   `key-removals.json`, for example with `grep -l <generation> <folder>/key-*.json`.
5. Delete it in the credential manager, or on macOS with:

   ```sh
   security delete-generic-password -s com.tutur3u.lumen -a '<account>'
   ```

The file is deleted, not overwritten, so its contents may be recoverable from the
disk until the space is reused. If that matters, revoke those keys with the
provider.

The key file is changed by one process at a time. Every save, delete and switch
between the keychain and the file first takes a lock, `~/.lumen/secrets.json.lock`
(readable by your account only), so the command line and a running Lumen cannot
overwrite each other's changes. A change waits up to 5 seconds for the lock, then
stops with `key_file_busy` and changes nothing; try again. Reading which keys are
set needs no lock, and nothing else in Lumen uses it: datasets, records and
generation that needs no key are never held up by it.

A lock is never taken over automatically. If a Lumen process is killed or the
computer loses power while it holds the lock, the lock stays, and every key
change then fails with `key_file_busy` until you remove it by hand. The error
names the full path of the lock file. First check that no Lumen process is
running (`bun run lumen` in another terminal, or the browser tab's server), then
delete that file; nothing else needs repairing, because the key file itself is
always replaced whole. The error also says when the process that took the lock no
longer exists, but that is only information: Lumen does not remove the lock on
that basis, because it cannot do so safely when two processes recover at once.

The same holds for a removal whose keychain delete was still running when Lumen
was stopped or crashed: there is no automatic stale-lock breaking, so the lock and
the record of removals stay. A restart then fails closed with `key_file_busy`: no
key is used and nothing is deleted. Recovery is the manual removal of
`secrets.json.lock` with no Lumen running; after that a restart resumes the
pending removal and deletes only the keychain entry it recorded, and only at the
location where the removal began.

Its other limits:

- It works on one computer. A home folder shared between computers is not
  protected.
- A filesystem that does not support hard links cannot take the lock, so changes
  stop with `key_file_busy` instead of going ahead without it.
- While another process holds the lock, the waiting process does nothing else
  for up to 5 seconds, unless the change is one that already waits for the system
  keychain, which keeps working meanwhile.

In scripts, use `keys set <name> --stdin` or `keys set <name> --from-env VAR`.
A key is never accepted as part of a command, so it stays out of your shell
history. Keys are never written to the database or to exports.

## Logs

`bun run lumen logs` prints recent activity with the time, level, source, event
and message. Use `--level warn` for warnings and errors, `--source ai` for
model requests, `--search TEXT` to match an event or message, or `--limit N`
to show up to 500 entries. `--follow` checks for new entries every second.
`--json` prints one JSON object per line.

Lumen keeps redacted logs in its own private `logs.db`, with 14 days of
retention by default and a maximum of 50,000 entries. Prompt text is off by
default. Verbose logging can include up to 2,000 characters of redacted
instruction text from regular generation. Logs can be cleared or exported
as JSONL or CSV.

## Settings and data

Use the pencil beside a custom dataset name or open **Settings → Datasets**
to edit the name, icon and fields. Built-in datasets keep their fixed fields.

**Chat** starts with a fresh prompt. Select **Resume last chat** in
**Settings → Chat** to return to the last conversation in this
project and browser. A direct conversation link always opens that conversation.
Open the model name to choose a provider or view pricing and capabilities.
Your choice stays with the open composer even if another tab switches models.
Open the scope menu above the conversation to inspect record titles, datasets
and short IDs before confirming a change.
On a Mac, the speaker button on a message reads it aloud with the voices of
macOS, in English or Vietnamese. The bar above the question box pauses, stops
and changes speed and voice. The text stays on the Mac.
In the command-line version of Lumen, which opens in your browser, the
microphone menu offers dictation and live voice. Control+Shift+Space starts
and stops dictation, or records while you hold it; Escape discards. The words
go into your unsent message. The Mac app does not have it yet. If another tab changes
your sources or its memories and skill, review it before sending. Removing
a selection takes effect immediately. Deleting a chat leaves the list open
until you choose or start another conversation.

With a cloud model, the quick first reply in a chat is one more small paid request
for your question. It is made from the question alone, without your records.

**Settings → Usage** sets a monthly spending alert in one of 12 currencies.
Usage is recorded in USD. Saving a non-USD budget lets Lumen request the
[public USD table](https://www.exchangerate-api.com/docs/free) without sending
amounts or project data. Rates are cached locally for 24 hours. If refresh fails,
Lumen labels older rates and stops using them after seven days. Without a usable
rate, spending displays in USD and converted alerts pause. Budget alerts do
not cap spending.

Models, limits, the monthly alert and keys are chosen once and count in every
project, also in new ones. Each of these settings has a switch between **Uses your default**
and **Only for this project**. Before a cloud model reads a new project in the background
for the first time, one line names it, with a way to change or stop it. A project that
**Stays on this Mac** uses Lumen's own models, and Ollama or LM Studio only when they show,
right before each request, that the model runs on this computer. Ollama has to know the
model and name no other computer. LM Studio has to say through its `lms` command that LM
Link is off, because a linked computer could do the work otherwise. Without a clear answer
nothing is sent, and other model servers, such as llama.cpp or vLLM, are refused in such a
project. With a proxy in the environment, such a project also needs Bun 1.4.3 or newer,
because an older one uses the proxy for this computer too. Lumen can't detect a tunnel,
or a server that passes requests on, behind a local address. Programs you connected through
[MCP](docs/mcp.md) are refused there unless you allow them in **Settings → Models**. Adding a
web page by its address still contacts that site.

Background AI is the exception: turning it on counts in that project and in the ones you
create from then on. Projects that were there before stay off until you use their own
switch in **Settings → Autopilot**. Turning it off counts in every project that uses your
default. After an upgrade, each project keeps its own limits, and the limit for all
projects together is US$3 a day, or the lowest one you had chosen if that is less.

Background work has two daily cost limits in **Settings → Autopilot**: one for each project
and one for all projects together. The first one reached stops cloud models until tomorrow.
Before each request, Lumen sets aside the most it can cost at list prices from the limit for all projects.
A request that was cut off after it was sent stays counted. An amount cannot limit a model
without a known price, so its requests are counted instead: in each project by the daily number
of requests, and in all projects together by a number of their own.

**Settings → About** offers a manual check and optional automatic checks.
Turning off automatic checks also stops future checks from other tabs in the
same project. When an update is available, choose **Upgrade** in the bottom-right notification
or in Settings. Save drafts before confirming the restart. Lumen never enables telemetry.

Data export downloads the collections, their fields, records and links in one JSON
file. Import puts built-in collections, such as Notes and Tasks, into the ones
here and adds the fields that are missing. If a field has another type here, that
collection becomes a new dataset with ` (imported)` in its name. Other
collections are restored as new datasets, never under a name that is taken. Before
anything is added, Lumen shows where everything goes and asks about records that
are already here. Imported facts keep their dates and quotes, and name the import
as their source instead of you. A record that is left out because it is here
already keeps the facts it has here. The JSON export excludes keys, settings, logs
and suggestions that still wait for an answer. A Lumen from before facts reads the
file without them. A database
backup takes a private SQLite snapshot in `$LUMEN_HOME/backups/`. Manual and
upgrade snapshots share the five-backup
retention limit.

## Your data

Records and settings are in `~/.lumen/lumen.db`, readable only by your user
account. Set `LUMEN_HOME` to keep Lumen’s files somewhere else. The databases
are plaintext, so use disk encryption on a laptop.

Lumen's own small files (the session token and the records of saved keys) are written
to a temporary file, flushed to disk, renamed into place, and their folder flushed. On a
file system that refuses to flush a folder, as some network shares do, such a write
fails with an error rather than going on unflushed. On macOS the flush does not empty
the drive's own write cache, so a power loss can still lose the last change there.

Lumen listens on `127.0.0.1` only. Generating with an AI provider connects to
that provider. The list of cloud models and their prices comes from Vercel AI
Gateway, and each project keeps its own copy. Lumen gets the list when a page
needs it and the copy is missing or more than a day old, and when you press
**Refresh**. A request to a cloud model can also bring it while there is no copy
yet. If that fails, Lumen tries again after a short pause, once a page or request
needs the list. Getting it sends no key, question or record. Checking for an
upgrade connects to tuturuuu.com, and also to GitHub if it finds none there. A copy
installed from source asks only GitHub, and installing an upgrade there can also reach
the package registry. The sample collections come from `https://tuturuuu.com/lumen/packs/`, and
only when you download one or open one that is not on this computer yet. That
sends Lumen's version number and which collection you chose. Web search connects to
Firecrawl (`api.firecrawl.dev`), only in a project where you turned it on. Lumen sends
no telemetry.

## Tuturuuu CLI

The install includes the Tuturuuu CLI, available as `bun run ttr --help`. Lumen
does not call it, and you do not need to sign in.

## Dependencies

Cloud generation uses the Vercel AI SDK: `ai`, `@ai-sdk/openai`, `@ai-sdk/anthropic`
and `@ai-sdk/google`. `ai` also installs `@ai-sdk/gateway` and `@vercel/oidc`.
Lumen does not use them: every request goes straight to the provider you chose.
Local models use TanStack AI (`@tanstack/ai`, `@tanstack/ai-openai`) over the
OpenAI-compatible API that Ollama and LM Studio serve.

The interface is built with `@tuturuuu/ui`, Tailwind CSS (compiled at start by
`bun-plugin-tailwind`), `sonner` and TanStack Query, Router, Table, Virtual, Form,
Pacer and Hotkeys. `@tuturuuu/ui` brings a large set of packages it does not need
here; Lumen bundles only the components it imports.

## Develop

```sh
bun install --ignore-scripts
bun run typecheck
bun test
```

To smoke-test a fresh clone end to end (needs Bun, curl and perl; headless Chrome
for the rendered-UI step; it uses only the two empty folders you give it as its
home and data folder), run
`test/smoke.sh <clone> <empty-home> <empty-data> [<output-folder>]`.
It runs every Lumen command with `LUMEN_KEYCHAIN=off` and keys in the key file,
and stops before writing any data unless the app reports exactly that, no key
set, and only the offline sample source ready. The smoke points Ollama and
LM Studio at an unused loopback port in its disposable database.

The exit status of the smoke is `0` when every step was checked and passed, `1`
when a step failed, and `3` when none failed but the run is incomplete: a step is
listed as NOT CHECKED (`ps` denied, no Chrome found, or Chrome's DevTools port
or answers unavailable) or a leftover is listed as NOT CLEANED (one of an earlier
killed run, or a Chrome not seen to exit after SIGKILL, whose profile is kept
until a later run sees it gone). A Chrome record that is not exactly the two
lines a run writes, the Chrome's process id and the profile the record is named
after, stays NOT CLEANED with its folder until you remove it by hand. Records
written by older versions of the smoke hold only a process id, so they stay too.
An incomplete run is not a pass. Only `SMOKE_CHROME=none` leaves the rendered-UI
step out as SKIP, on request. A killed run's app is stopped by the next run only
when that run recorded its process id and start time, both still agree, and the
process carries that run's id. A process that only carries the id is listed as
NOT CLEANED with its number and left running. The app's session token goes only
with the run's scratch folder, when `-` was given for the data folder; a token
in any other data folder is left in place and reported. The scratch folder is
made in `$TMPDIR`, whose path must have no whitespace.

Known limits of the smoke harness:

- It signals a process by its id, after a lookup shows the recorded start time
  and the run's id. If that process exits and its id is reused in the instant
  between the lookup and the signal, the signal reaches the new process. The
  run's record is kept whenever a lookup fails.

## Sorbet and local AI

Lumen combines the published `@tuturuuu/ui` primitives with the Sorbet styles
from [Tuturuuu UI](https://github.com/tutur3u/platform/tree/106f164e0d5b4bdb2eda50eaa0f7c6c9b828ddf4/packages/ui/src).
The same source supplies the official logo assets.

The local download in **Settings → Models** uses the text-only GGUF variant
of EmbeddingGemma 2 under Apache 2.0. Lumen verifies the artifact against the
model host's SHA-256 digest before loading it through node-llama-cpp. Existing
embedding preferences are preserved.

For local media extraction, Lumen detects `tesseract` for images and
`ffmpeg` plus `whisper-cli` for audio and video. Set `LUMEN_WHISPER_MODEL`
to a compatible local Whisper model file if it is outside the standard cache.
**Settings → Data → Time for each kind** reviews deletions before applying them.
**Settings → Guide** includes setup, examples, and a walkthrough. Documentation links
are enabled with `LUMEN_DOCUMENTATION_ENABLED=1` once the Wiki route is reachable.

## Research and conversations in 0.2.0

- **Smart populate** creates made-up records for one dataset or a selection under All data. Choose a model, industries and number of rounds. Review before saving or choose automatic saving for this run. Stop after the current round or cancel immediately. Cost caps use estimates. The Made up label stays with the records when a dataset is saved as it was at a past date. Treat generated samples separately from real observations.
- **Analyze** profiles the rows you can see or have selected. Inspect missing values, repeated values and numeric distributions, then open an editable research question for up to 200 records. Sending the question is separate. Explicit record scope omits adjacent records. Existing chat history can still contain earlier answers, so start a new conversation when narrowing access.
- **Graph** opens each node in a dialog. Follow connections and use Back to retrace them. Close the dialog to return to the same graph. In a past frame, the fields come from the selected time. Use Open in Data on a current record to leave the graph.
- **Link record** in the record panel creates a labeled connection without a schema change. Graph and related records also offer links. In chat, use the AI record action to preview new records and links, resolve ambiguous matches and confirm the changes together. An undo can be refused if the records have since changed.
- **Settings → Memory** controls automatic learning. It starts off. Review mode proposes facts and connections from your messages. Automatic mode can save clear matches from new turns. Inspect the cards, edit or skip proposals and undo accepted changes. Model extraction is a separate opt-in. So is **Compare my chat messages too** in the settings for background work, which sends new messages to your default model to find changes to your facts. Saved records are independent of the conversation. Remove them separately before deleting the chat if you want to forget them.
- **Thinking** requests a provider summary where supported. **Research** makes two model calls, first to prepare an evidence checklist and then to answer. Expand the steps above an answer or open chat activity to see timing, context counts and citations. Viewed means that the end of the answer was visible in this browser.
- In the command-line version of Lumen, which opens in your browser, **Settings → Chat** configures Gemini Live 1 and Gemini Transcribe 1. The Mac app does not have them yet. Both use the active Google key. A live conversation sends microphone audio. It has no access to your Lumen records unless you turn on **Let Gemini look things up**, which starts off in each project and needs a key on a paid plan. Gemini can then search and open the records the chat may use, and records linked to them. It cannot change anything. Each record it gets stands on the screen, the talk is saved in the chat as text without its sound, and the talk ends when a record it has read is deleted. The cost on the screen is an estimate from Google's list prices. **Natural conversation (English)** uses Gemini Live Duplex 1: Gemini listens while it speaks, and Google charges for every minute the talk is open. Lumen first asks you to confirm that people near you know Gemini can hear them. Dictation sends a recording to Google after confirmation. Review the transcript before inserting it in a message. Provider charges may apply.
- **Settings → Chat → Quick first reply** starts on. A short first line then comes within seconds of a question. With a cloud model it is one more small paid request for each question, which gets the question and no records. It counts toward the cost limit per day (US$1 unless you change it), and there is none once that limit is reached or when Lumen knows no price for the model while there is a limit.
- **Settings → Models** lists saved keys together with their providers. Each provider still uses its own selected key.

An update from 0.5.2 or earlier adds SQLite columns and tables. Lumen makes a backup before it does, so keep that backup. An earlier version needs the database from it and cannot open the upgraded database directly.

An update from 0.6.0 or later does not change how your data is stored, so **Lumen makes no backup by itself then**. If you may want to go back, choose **Back up now** under **Settings → Data** before you update, in every project. That copy leaves out the files you added. For a copy of everything, quit Lumen, stop every `lumen` command that is still running, and copy the whole data folder to another place. Step 3 below says where it is.

### Going back to an earlier version

Before you go back to an earlier version, finish or put back every undo and every disconnect of an import that is not done.

#### From 0.7 or 0.6 to 0.5.2 or earlier

Version 0.5.2 and earlier cannot open data that 0.6.0 has updated, so you put the backup from before the update back by hand. What you changed since the update is lost, and records you deleted for good since then come back.

1. In Lumen, export everything under **Settings → Data**, so that nothing newer is lost for good.
2. Quit Lumen, and stop every `lumen` command that is still running.
3. Copy the whole data folder to another place. For the installed Mac app it is `~/Library/Application Support/Lumen/data`, otherwise `~/.lumen`, or the folder in `LUMEN_HOME`.
4. In the data folder, open `backups`. Find the file made when the new version first opened this data. Its name holds the time in UTC, for example `lumen-2026-12-24T02:15:00.000Z.db` (on Windows with dashes in the time).
5. Move `lumen.db`, and `lumen.db-wal` and `lumen.db-shm` if they are there, out of the data folder. Copy the backup into the data folder and name the copy `lumen.db`.
6. Every other project is a folder inside `projects`, with its own `lumen.db` and `backups`. Do steps 4 and 5 there too. A project you have not opened since the update has no such backup and needs nothing.
7. Install the earlier version and open it. In **Settings → About**, turn off **Update automatically**, or it updates again.

#### To an earlier version from 0.6.0 on

Version 0.6.0 and later open the same data, so nothing has to be put back. But this version keeps some things that earlier ones do not know about: what the model thought, the short first message of an answer, the questions on a card and what you chose there, cards with a plan that you have not saved, the questions Lumen suggests about your data, a big picture that is still being written, and the pages and search words of an answer that used the web. They can quote a record. When you delete a record for good in an earlier version, they stay in the database. So clear them before you go back. Your answers and records stay, and so do the plans you saved. An answer that used the web no longer lists its pages or its steps. Lumen suggests new questions when you update again. Versions before 0.6.5 also do not know the choice **Stays on this Mac**. There, a project with that choice sends to its cloud model again when you ask something. Versions before 0.7.0 let connected programs use such a project without asking. If you turn **Stays on this Mac** off and on again there, check **Let connected programs use this project** after you update: a choice you made before counts again. Versions before 0.7.0 also do not know **Stop allowing**: background work there uses a key again once you have used it yourself since Lumen started. They do not read program code either, so records made from it stay but no longer follow their files. Versions before 0.7.0 also do not know that a project used web search. There, it can use Tuturuuu AI Studio again, and an answer made with the web can go along with a later question. Quit Lumen, stop every `lumen` command that is still running, and make a copy of the whole data folder. Then run the command below on your own database.

- Set up from this repository: `~/.lumen/lumen.db`, as written below.
- The installed Mac app: `"$HOME/Library/Application Support/Lumen/data/lumen.db"`, with the quotes.
- With `LUMEN_HOME` set: `lumen.db` in that folder.

```sh
sqlite3 ~/.lumen/lumen.db "PRAGMA secure_delete = ON; UPDATE chat_turns SET activity = json_remove(activity, '$.thinking', '$.opening', '$.ask', '$.answers') WHERE json_valid(activity); UPDATE chat_turns SET activity = json_set(activity, '$.web.searches', json('[]'), '$.web.pages', json('[]'), '$.steps', json('[]')) WHERE json_valid(activity) AND json_type(activity, '$.web') = 'object'; DELETE FROM learning_items WHERE key LIKE 'plan:%' AND status IN ('open', 'skipped'); DELETE FROM meta WHERE key IN ('setting.mind.questions', 'setting.mind.ai.reading'); PRAGMA wal_checkpoint(TRUNCATE);"
```

Each other project has its own database at `projects/<id>/lumen.db` in the same folder; run it for each of them too. Backups and the copy you made still hold all of it.

## Workspaces and Studio in 0.3.0

Open the workspace switcher in the sidebar to create, rename, search or switch projects. Existing data stays in Personal / General. In **Settings → Workspaces** you can drag workspaces and projects into the order you want, or move them with the arrow keys, and move a project to another workspace; its files stay where they are. A workspace can have its own icon and color, and **When Lumen starts** opens the project used last or one you choose. The project in a tab stays fixed until you switch in that tab. Bookmarks include the project identifier. Each additional project has a separate local database, files, history, provider configuration and chat under the projects directory. Keep the entire Lumen home when backing up across projects. A project export includes only that project's supported data. Workspaces group projects for one local user. They provide no access control between local users and no automatic sync to Tuturuuu.

**Settings → Memory** keeps reusable memories in each project, and **Settings → Skills and plugins** keeps skills. Both were called Studio before. Select up to six summaries and one skill per conversation. Their text is shared with the selected provider when you ask a question. Removing a selection stops future use and cannot retract earlier answers. Local plugins start disabled. **Tidy up**, on the Memory page, shows links a model suggests between your records. Review each one before it changes your data.

Open **Settings → About** to see the installed version and explore the features in each version. To use Lumen from another local client, see the [MCP setup and permissions](docs/mcp.md). The stdio server starts with read access. Enable edits and model calls separately.
