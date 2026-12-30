# Ten steps for Lumen in the signed Canary

Hosted Mac only, started by hand from protected main
(`.github/workflows/desktop-canary-lumen-use.yaml`). Three jobs, each with a new
library: `unsent` (steps 1 to 3), `library` (steps 4 to 8, 10, then 9) and
`control` (a record is deleted for good, and the same look has to find it gone).
Export comes last, so the save window of macOS can't hold up delete and restore.

A stop writes `FAIL APP` or `NOT TESTED TEST`, the step and the word.

Step 10 writes the numbers of the question into the log and wants exactly
`Records: 1` and `Memories: 1`: the project began empty (step 6 shows "No
records yet."), so a double after "Undo" is noticed there. A project is there
when its row has `Actions for <name>`, and in use when it has no `Open <name>`
button. Every step ends with a look for questions of macOS.

A page of Settings is found with the search there, because its entry can stand
below the edge of the window. The step goes on only when a text of the page
itself has come. Before a memory is added, "Back" closes Lumen's list in the
sidebar, so the button of the page is the only "Add memory" left.

A page can be read behind an open question, and the app still runs there. So
every answer is followed by a look at the whole page that the question is gone
(`question.mjs`), and only then the step goes on. "Go Back" and "Cancel" are
chosen with Escape, because Return does nothing in these questions. Step 3
begins with the text still in the field and wants the question a second time, so
it also shows that nothing stays stuck after "Go Back". If a question about
unsent text does not come, the log says if the app still runs and if the text
was seen.

Not shown by it:

- that two rows named `Garden` can't stand beside each other
- that the choice `Collection` says `Notes`
- that "Add memory" in the sidebar works
- that Return chooses the darker button of a question; it does not

It needs `desktop-canary-update` (its report and look files).
