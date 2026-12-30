---
name: oscar
description: Read the McMaster OSCARplus job boards and prepare documents for the postings that fit, for the user to send. Use when the user says /oscar, with or without a subcommand (signin, check, list, open), "OSCARplus", "co-op postings", or asks why a co-op posting was not applied to.
argument-hint: "[signin | check | list | open <id>]"
model: claude-sonnet-5-6
effort: low
---

# /oscar

The tool reads OSCARplus, rates each posting like any other job, and writes
a resume (and a cover letter where one is needed) for the ones that fit.
**The user sends each one**, with "Send it" on the dashboard. The tool then
uploads the documents, makes the package and submits, once.

| They type | You do |
|---|---|
| `/oscar` | `npx jev oscar list`. Say what waits, soonest deadline first. |
| `/oscar signin` | Show `npx jev oscar signin` in a `bash` block for them to run. The tool's Chrome opens and waits five minutes for them to sign in with their own McMaster account. |
| `/oscar check` | `npx jev oscar check`. Reads both boards, rates what is new, writes documents. A few minutes: it pauses between pages. |
| `/oscar open <id>` | `npx jev oscar open <id>`. Brings that posting to the front of the tool's Chrome, to apply by hand. |

Everything is also on the dashboard (`/report`, Needs you): the documents,
"Send it" (only where OSCARplus itself takes the application), "Open it on OSCARplus", "I sent it" and "Not for me". With "Read OSCARplus
too" ticked in the daily rules, each daily run checks it first.

## What to tell them

- Many postings are applied to on the employer's own site. The card has
  that link.
- OSCARplus takes PDF or Word files of at most 1 MB. A co-op package holds
  a resume, a cover letter and an unofficial transcript. MOSAIC's own
  transcript PDF is password protected, so they print it to a new PDF.
- "Closed to you" means a term's conditions wait for them on their co-op
  record. Only they read and accept those.
- "Signed you out": `/oscar signin` again.

## What you never do

- Never sign in for them, and never ask for their password or a code.
- Never accept a condition, press "Send it", Apply or Shortlist, or upload a file.
- Never mark one as sent unless they say they sent it.
