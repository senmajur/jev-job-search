# The phone app

An Android app for what needs you while you are away from the laptop. The
laptop still does the work: it finds jobs, writes documents, fills forms and
sends. The phone shows what was sent and what waits, and carries your taps.

## What it does

- **Desk.** The same letters as the dashboard's, one at a time, swiped left
  and right: an OSCARplus
  posting with its resume and cover letter to read, and "Send it", "Not for
  me" or "I sent it myself"; questions a form asked; applications with no
  confirmation; emails to sort.
- **Stamps.** The last applications, each with its company's stamp, and the
  replies to them.
- **Notifications.** About every 15 minutes, which is as often as Android
  lets an app look, it tells you of something new that needs you and of how
  a sent application went.
- **Home screen widget.** What needs you, one line each, and how many were
  sent. Add it from the app's Settings. A tap opens the app; nothing is sent
  from the home screen. It is as fresh as the app's last look.

A tap waits for a laptop that is off or asleep, for a day, and can be undone
until the laptop picks it up. After a day it is refused and nothing is done.

Your profile, policy, accounts and schedule are not on the phone and cannot
be changed from it.

## How the two talk

The laptop opens no port. Both sides dial out to a mailbox: four functions
in a free Supabase project of your own (`src/phone/relay.sql`). Every letter
is encrypted on one end and opened on the other (AES-256-GCM, a key for each
direction, each letter bound to its slot), so Supabase can neither read nor
write one. The keys come from one random secret, shown once as a code to
scan. On the laptop it is in the system's secret store; on the phone it is
encrypted with a key held by Android's key store.

A tap is written down before it is acted on, so none is carried out twice. A
tap to send names the documents you looked at: if they changed since, nothing
is sent. It then goes through the same code as the dashboard's button.

## Setting it up

1. Make a Supabase project and run `src/phone/relay.sql` in its SQL editor.
2. Put its address and its publishable key in `data/phone.json`:
   `{ "url": "https://<project>.supabase.co", "key": "sb_publishable_..." }`.
   The file is git-ignored.
3. Run `npm install`, restart the dashboard, open its **Phone** screen and press **Show the code**.
4. Install the app on the phone, open it and scan the code.

Lost the phone? Press **Shut it out** on the same screen. The old code then
opens nothing.

## Building the app

The app is in `android/`, in plain Java with one dependency, Google's code
scanner. `.github/workflows/android.yml` builds it, runs it on an emulator
against a made-up laptop (`tests/helpers/phoneDemo.ts`), and keeps an unsigned
APK. A pushed tag `phone-v<version>` also signs it and publishes it as a
release. That needs one repository secret, `ANDROID_SIGNING`: the password, a
dot, and a PKCS12 key store in base64. Keep the key: an update
installs only when it is signed with the same one. Raise `versionCode` and
`versionName` in `android/app/build.gradle` for each release.
