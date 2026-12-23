# Blocks in an entry's text

A block is a fenced part of Markdown. Its first line names the kind, a title and options, and its content is plain text. A version of Lumen or another app that does not know a block shows it as that text. A block that cannot be read is also shown as its text and is never changed.

## Live blocks

`records` (a table), `number` and `upcoming` read their records each time they are shown. The text holds only where they come from and which ones, so an export or a copy carries the filter and not the results.

    ```records Open tasks
    From: Tasks (default-tasks)
    Only status: todo, in_progress
    Only due_date: from 2026-12-24 to 2026-12-31
    Only title: contains "boat"
    Show: title, due_date
    Sort: due_date, last first
    Rows: 10
    ```

- `Only` takes the same conditions as a filter in Explorer, and the same code applies them. Several values are apart by commas, and a value with a comma or a quote stands in quotes. `""` is an empty value.
- `number` has `Count: records`, or `income`, `expense` or `net` for Transactions. Totals come from the code behind Totals in Explorer, one currency at a time. Other collections have no totals.
- `upcoming` has `Date:` and `Days:` (7, 14, 30 or 90), and leaves out finished tasks. Repeating events and tasks and birthdays are included.
- A block shows at most 50 records and says how many more there are. Nothing is read before the block comes into view.
- A collection or field that no longer exists gives one sentence. A condition is never dropped.

## Known limits

- The same file added twice to one collection is stored once. If a file was first added under Data without making a record, and was then put into an entry's text, deleting that entry for good also deletes the file under Data. The preview before the deletion names the file.
- Changing one word in a part, such as a list or a table, may write that whole part in Lumen's own Markdown style. The other parts stay byte for byte the same.
