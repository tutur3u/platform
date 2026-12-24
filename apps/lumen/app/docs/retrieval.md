# Finding and testing evidence in Lumen

In **Settings → Retrieval**, pick a method. Ask uses it on the next question.
Changing the method leaves saved answers, original records, model choice and
sharing permissions alone. You can return to Classic at any time.

| Method | Try it for | How it selects evidence |
| --- | --- | --- |
| Classic (default) | A familiar dataset with an existing embedding index | Whole records: the best matches for the question first, then local vector order when available for one unrestricted dataset or the whole workspace, otherwise the existing selection or recent order |
| Keywords | Product codes, names, distinctive phrases | BM25 over flat text, then the best matching passage |
| Outline | Handbooks, reports and repeated section titles | Ranks heading trees, then narrows the search to promising sections |
| Hybrid | Mixed notes and compound questions | Combines outline and keyword rankings with optional local vector ranks |

A keyword or section match may still answer a different question. Inspect the
excerpt and surrounding source before relying on a result. In particular,
accent folding is no substitute for translation. If a record changed, the
source preview asks you to check its current text.

## What Ask searches

A record selection restricts the initial candidate set. Without a selection,
every method searches the text of the newest 1,000 records across the chosen
datasets. Classic then fills up with at most 200 recent records. For one unrestricted
dataset or the whole workspace, Classic and Hybrid can request up to 200 IDs
from the configured local embedding index. Hybrid merges
them by ID. An empty index still allows text ranking. Text methods rank up to 20 records. Explicit selections and chats about chosen
records keep the rest of the selection in its original order after the matches.
For an unrestricted search with no match, Ask uses up to 20 recent records.
A fallback record is supplied as ordinary context, without a passage locator.
Benchmark searches omit this conversational fallback to measure abstention. A chat about everything also takes
records one link away. One that is limited to datasets follows links only inside them, unless
the person included linked records in that chat. Until then nothing from the other datasets goes to a model:
no text, title, value, id or word of a connection, no title in a `[[link]]`, no line about the user that comes
from there, and no older answer that was written with more than these datasets in front of the model. The same name
written without brackets in a chosen record is that record's own text and is sent. A question can wait behind other
answers: linked records go along only if they were included when it was sent and never left out since. Context stays within
200 records and 40,000 characters. A missing match cannot establish absence from the full project.

For text ranking, Lumen projects record fields into sections with field names
as headings, in dataset order. Relation IDs are excluded. The first field
supplies the title. A title with no other text also serves as the citable span.
Ask builds the index for each question, so large text pools add latency. Benchmark
queries reuse a prepared index for the same corpus. It does not create a remote
index. A citation stores offsets and the record and dataset update times, so the UI can
reconstruct the passage from an unchanged record. Text given to the configured
answer model follows the usual Ask data policy. Running a benchmark never
calls that model, accesses the project or embeds the test documents.

## How the rankings work

1. **Bound the input.** The ranker accepts up to 1,000 unique documents,
   50,000 UTF-16 code units per document and 2 million overall. Long documents
   share the remaining budget after shorter ones fit. Material past a cutoff
   may be missed. Offsets refer to the original input string, with an
   inclusive start and exclusive end.
2. **Index terms.** Normalize Unicode for matching, retain accent-sensitive
   signals, add weaker folded alternatives, filter common words and score
   adjacent pairs. The query budget is 64 terms and 48 pairs. BM25 uses
   saturation 1.2 with separate length normalization for documents,
   passages, headings and summaries. With at least five concepts, a text
   candidate needs at least a third of the concepts. Short questions need
   at least one. These are retrieval heuristics, not confidence scores.
3. **Build sections.** Outline recognizes Markdown headings outside code
   fences, explicit Page or Trang markers and form feeds. Plain text can
   have an empty path. Paragraph and topic boundaries guide splitting, with
   a 1,400-character passage maximum. Weighted terms are combined from leaves
   to parents. These summaries are search features, never invented quotes.
   Search considers up to eight roots and a beam of six branches, using
   headings, summaries and coverage to guide traversal. Pruning can miss a
   weakly signposted section. No PDF parsing or model-based tree reasoning
   runs here.
4. **Fuse lists.** Hybrid adds weight divided by 60 plus the one-based rank
   for each list containing the record. Weights are 1 for Outline, 0.85 for
   Keywords and 0.9 for optional vector matches. For two parts joined by
   “and” or “và” with at least three concepts each, the best additional
   outline rank contributes weight 0.65. This helps when separate records
   answer each part. Full-question hits retain priority for excerpt choice.
   Deterministic tie breaks use evidence scores and document IDs. A vector-only
   hit can start at the first passage. Inspect the source to confirm relevance.

See [ranking](../src/retrieval/rank.ts), [parameters](../src/retrieval/outline-search.ts)
and [evaluation](../src/retrieval/benchmark.ts) for the executable definitions.

## Run a comparison

Choose an English, Vietnamese or bilingual sample, set **Top results** to 1,
3, 5 or 10 and click **Compare all**. Inspect misses and abstentions under
the results. A local worker runs all four methods with the same input.
Stop cancels it and discards partial results. The UI stops after 60 seconds.

**Customize a copy** opens an editable example. You can also select Custom
JSON and import a file. Use **Save test set** before leaving the page.
**Export results** includes all source text, questions, excerpts and scores.
Treat both downloads as sensitive if you used private examples.

```json
{
  "name": "Harbour handbook",
  "documents": [
    {"id": "old", "title": "Archive", "text": "The retired service used the west pier."},
    {"id": "new", "title": "Current timetable", "text": "## Evening ferry\nThe last evening ferry uses the east pier."}
  ],
  "cases": [
    {"question": "Where does the last evening ferry leave?", "expected": ["new"], "evidence": "east pier"},
    {"question": "Which bicycle rental discounts are available?", "expected": []}
  ]
}
```

Use a nonempty name (up to 100 characters), 1–100 documents and 1–100
questions. IDs must be unique (128 characters), titles up to 300 characters,
questions up to 2,000. Text is limited to 50,000 characters per document and
500,000 total. The file limit is 2,000,000 bytes. Only the fields shown are
accepted. List each relevant ID once. Optional evidence must occur verbatim
in an expected document's text. An empty list requests abstention and cannot
include evidence. A quote across two passages may fail even when its document
ranks first.

For repeatable local runs from a source checkout with dependencies installed:

```sh
bun src/retrieval/run.ts 3 > samples.jsonl
bun src/retrieval/run.ts 5 my-suite.json > results.jsonl
bun test test/retrieval-contract.test.ts
```

Each line holds a report with the checked suite, cutoff, per-case hits,
timings, ranking parameters, engine identifier and SHA-256 of the parsed
suite serialized as JSON. Exported reports include all documents and questions.
Review the contents before sharing. Whitespace outside strings is immaterial. Document
and case order matter. Compare identical suite digests, cutoff and source
revision. Record the runtime, hardware and warm-up procedure when comparing
speed. Repeat timings under similar load. The test suite checks ranking
quality and exact source slices independently of elapsed time.

## Reading the scores

The offline Classic column is **input order**. No method uses vectors here.
The experiment measures retrieval in a fixed document pool. It cannot
measure generation quality, actual embedding recall or workspace coverage.

| Measure | Calculation at the chosen cutoff |
| --- | --- |
| Hit rate | Fraction of answerable questions with at least one relevant hit |
| Recall | Mean fraction of expected document IDs retrieved per answerable question |
| MRR | Mean reciprocal rank of the first relevant hit, zero for a miss |
| Exact evidence | Fraction of quote-bearing cases returning the quote in a relevant excerpt |
| Correct abstention | Fraction of unanswerable questions returning no hits |
| Prepare, median and P95 | Shared index preparation per method, then nearest-rank query latencies in milliseconds |

An empty denominator displays a dash. A case passes only if all relevant
records and any required quote are found, or if an unanswerable question
returns no hits. Set the cutoff at least as high as the expected document
count to make full recall possible.

The original samples contain distractors, outdated policies, multilingual
queries and missing facts. They double as development regressions. For a
fair evaluation, reserve unseen questions, label sources before running,
shuffle documents to check ordering effects, and inspect misses by language,
length and ambiguity. Keep hard negatives that share topic words. Avoid
tuning and reporting on the same cases. A small sample gives little evidence
about performance on a new dataset.

## References and scope

- [PageIndex overview](https://x.com/thisguyknowsai/status/2131691092630499435)
  and [PageIndex project](https://github.com/VectifyAI/PageIndex) inspired
  hierarchical navigation. Lumen implements local deterministic traversal.
  It has no PageIndex service dependency or inherited performance claim.
- [Robertson and Zaragoza, The Probabilistic Relevance Framework](https://www.nowpublishers.com/article/Details/INR-019)
  describes the BM25 family.
- [Cormack, Clarke and Buettcher, Reciprocal Rank Fusion](https://doi.org/10.1145/1571941.1572114)
  motivates combining ranks across incompatible score scales.
- [FinanceBench](https://arxiv.org/abs/2311.11944) illustrates evidence-backed
  evaluation on financial reports. The included samples are original and
  have a different task and scoring protocol.
- [Poteto on deterministic engineering checks](https://x.com/poteto/status/2130046873268334977)
  informs the replayable suites, source-slice checks and regression tests.
