# Benchmark runner

Runs Tuturuuu's own tests of language models and adds the results to `src/benchmark/results.json`, which ships with Lumen. Nothing in here is part of the app: people who use Lumen see the results, run nothing and need no key.

```sh
bun tools/benchmark/cli.ts --help
```

## Before a paid test

1. Read each maker's price page again and update `prices.ts`. A price older than 30 days, or none, means no test.
2. Decide the most you want to spend, and start the one spending ledger with it, once: `budget open --limit 10 --spent 0`, in US dollars. If anything was spent without it, say how much.
3. Put each key in a file of its own, outside every repository, and run `chmod 600` on it. Use a key made only for this, not tied to a region, with a spending limit at the service. The limits of all keys together are at most your own.
4. The first use of each service is the first 5% of one test. Compare it with that service's own bill before going on.

A key is sent only to the service it begins like: a project or service account key of OpenAI, an API key of Anthropic, or a Gemini key. Anything else is refused before it is sent. So is every test, also of an open model, while a proxy, an added certificate authority or switched off certificate checks are set.

## The spending limit

Your `--limit` is for all tests together, ever. There is no built-in amount: without a limit no ledger starts, and without a ledger nothing paid runs. No command changes it afterwards.

- Before each request leaves, its highest possible cost is written to `~/.lumen-benchmark/spending.sqlite`. If that would pass the limit, nothing is sent.
- The real cost replaces it only when the service finished the answer and counted all of it. A request that failed, was cancelled or has an unknown outcome stays at its highest possible cost.
- It holds with several tests at once and after a crash. The ledger belongs to one computer, so run every paid test on the same one.
- If a request ever costs more than its highest possible cost, everything paid stops until the prices are checked.
- Never delete the ledger. Without it nothing paid runs; a new one must be told what was already spent, and does not accept less than the paid tests on this computer say they cost.
- Leave it out when you restore a backup, as an older copy has forgotten the requests since. A ledger with a request taken out, or one that holds a later time than the clock, stops everything paid.

Gemini is counted at the longest answer the model can give, about US$0.25 a request and US$0.50 from 31 December 2026, because people report that it passes the limit in the request. The real cost is far lower and replaces it at once, but only when Google's own total is the sum of its parts. Each failed request keeps the high one.

## A test

```sh
bun tools/benchmark/cli.ts run open --model qwen/qwen3.5-9b --name "Qwen 3.5 9B" --maker Alibaba --compression Q4_K_M \
  --engine-version 0.4.28 --language en --private-cases PATH
bun tools/benchmark/cli.ts run paid --model gpt-6-luna --key-file PATH --language vi --private-cases PATH
```

It asks 5% of the questions and pauses. Look at them with `show ID`, then go on with `continue ID --all` and the same `--private-cases`, `--key-file` and skill flags. Ctrl+C pauses after the question being asked. Every answer is saved before the next question, and a test never continues with other questions, instructions or another skill than it began with.

- Open models are asked only on this computer (`127.0.0.1`), one test at a time. Load the model first and leave the computer alone.
- `--reasoning` is `off` unless said otherwise; `default` leaves it to the model.
- A model that reasons is ranked with one level, whatever its scores: medium where its maker offers it, otherwise the nearest one, the lower of two as near. Test that one, and publish English and Vietnamese together. The page chooses by this rule alone and puts other levels into the details.
- `--pid` with the process of the model server also measures memory. If the server maps the model's file instead of loading it, macOS does not count it and the result says "not measured".
- For a test with a skill, put it in `tools/benchmark/skills/NAME.md` and add `--skill NAME --skill-version VERSION`. Skills are public. They are read from nowhere else, so that no other file can be sent to a service.
- An answer that ends early counts as no answer.

## Publishing

`publish ID --private-cases PATH` adds a finished test to the results. Every saved answer is judged again first, and a verdict that is not the rule's own is refused. So is a test that is not complete or ran without the private questions, any text that looks like a path, a name of this computer, an address, an email or a key, and any text that gives away a private question or its answer.

Results are never edited: `correct ID --text "..." --private-cases PATH` adds a dated note beside one, and `--withdraw` takes it out of the comparison. Before anything is added, the file is compared with every version of it ever committed, on this branch and the main one, and everything in it must still be as it was first committed. This needs the whole git history. Each result names a digest of the file with its answers in `~/.lumen-benchmark/runs`; `show ID` says whether that file is still the same, and whether every figure of the result still follows from it. Run `test/benchmark-runner.test.ts` in the repository itself before each release: a copy without history skips the comparison. All days are days in Vietnam.

## Questions

`cases-en.ts` and `cases-vi.ts` are public. The private ones are a JSON file with mode 600, kept outside every repository: `{"version": "...", "cases": [...]}`, each case with the fields of `BenchmarkCase`. With any change to a question, give `TEST_SET` a new version and day. With any change to the instructions in `prompt.ts`, give `PROMPT_VERSION` a new name.
