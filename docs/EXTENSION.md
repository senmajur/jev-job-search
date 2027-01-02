# The Chrome extension

It works on the job page you have open, in your own Chrome, with the profile
you already filled in. There is nothing to set up in it.

## Add it to Chrome (once)

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and choose the `extension` folder inside the
   `jev-job-search` folder.
3. Click the puzzle piece in the toolbar and pin **Job Search**.

Start the Job Search app once before you use it. The extension finds it by
itself. If you move the folder, load it again from the new place. After an
update of the tool, press the reload arrow on the extension's card.

## Use it

Open a job posting and click the icon. A panel opens beside the page.

| Button | What happens |
|---|---|
| **Apply for me** (Alt+Shift+J) | Writes your resume for the job, goes to the form, fills it in, checks every answer and sends it. |
| **Fill it in, I'll send it** | The same, and stops before sending. Change what you like, then press **Send it** or the page's own button. |
| **Save for later** | Puts the job first in line for the next automatic run. |
| **Write my resume** | Only the resume, to open and use yourself. Nothing is applied to. |

If the form asks something your profile does not answer, the panel asks you,
remembers the answer and carries on. On OSCARplus the panel lists the
postings that are ready, each with its own **Send it**.

Chrome shows a bar that says the extension is debugging the browser while it
works. That is how it types and attaches your resume. **Cancel** on that bar
stops it. Keep the tab in front until it is done.

## What it does not do

- On LinkedIn, Indeed and other lists of jobs, press their Apply button first
  and use the panel on the company's own page.
- It does not sign in, and does not pass a robot check or type an emailed
  code. Do those yourself. The application is then recorded by itself while
  the panel is open.
- It talks only to the tool on your computer. Web pages cannot reach it.
