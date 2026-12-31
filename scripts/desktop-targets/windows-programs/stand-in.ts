// A small program that records its start. Built twice, with two exit codes.
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
declare const ROLE: string;
const marks = process.env.CHECK_MARKS;
if (marks) appendFileSync(join(marks, `${ROLE}.txt`), `${process.execPath}\n`);
process.exit(ROLE === 'other' ? 77 : 0);
