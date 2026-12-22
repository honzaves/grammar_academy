# Grammar Academy on the iPhone

The phone keeps its own copy of the exercises and lessons and practises from it. It needs
the Mac only to sync and to update. Nothing is generated on the phone.

## Set up, once

Tailscale must be running on the Mac and the iPhone, in the same tailnet.

1. On the Mac, start the app and leave it running: `./run.sh`
2. On the Mac, publish it inside your tailnet, on its own port:

   ```bash
   # only if the shell doesn't know the command:
   alias tailscale="/Applications/Tailscale.app/Contents/MacOS/Tailscale"

   tailscale serve --bg --https=8444 http://localhost:8001
   tailscale serve status     # lists the new :8444 entry, and your other apps as before
   ```

   It stays set up after a restart. To undo it: `tailscale serve --https=8444 off` (the
   first command also prints how).
   Don't use `tailscale serve reset`: it removes your other apps' entries too.
   At this address the Mac offers only the app and its sync: generating, deleting, the
   database viewer and the API docs work only at `localhost`, on the Mac itself.
3. On the iPhone, open `https://<mac-name>.<tailnet>.ts.net:8444` in Safari
   (`tailscale serve status` on the Mac prints the real address), then
   Share → **Add to Home Screen**.
4. Open it **from the home screen** and wait until the home page says "… synced …".
   Always practise from this icon: Safari keeps a separate copy, and results made in the
   Safari tab wait there.
5. Check that it opens without the Mac: close it in the app switcher, turn on airplane mode
   (with Wi-Fi off) and open it again. It must open and show your exercise and lesson counts.
   If it doesn't: close the app, turn airplane mode off, open it, wait for "synced", then
   repeat this step.

## Before a trip

The phone can only practise what is on the Mac. Spanish is ready: its 81 topics come with a lesson
and 60 exercises each (`backend/seed`), so steps 1 and 2 are only for the other languages.

1. On the Mac, start the app with `GENERATE_BUTTONS=1 ./run.sh`; without it, the buttons that
   generate content are hidden. Pick the explanation language in Settings, then open each language you want
   and press **＋ Generate missing**. It adds missing lessons and tops topics up to
   50 exercises (script topics get a lesson only). Only one run can go at a time (the button
   is greyed out meanwhile), so do the languages one after another.
2. **Allow hours.** This is an estimate, not a measured run: from the exercises generated so
   far, a language with 47 topics takes 5 hours or more, so give each language a night.
   Keep the browser tab open and the Mac plugged in, with the lid open. Running it again
   continues where it stopped.
3. Open the app on the phone while the Mac is still running (or use **Settings → Sync now**)
   and wait for "synced" with the new counts.

Don't start a **⟳ Reset & Generate All** shortly before a trip: it deletes the language's
exercises and lessons first, and the phone copies whatever exists when it syncs.

A lesson shows on the phone only if the phone's explanation language is the one it was
generated in.

## Without the Mac

**Works:** opening the app, sessions, the lessons on the phone, XP, streaks and progress.

**Doesn't:** generating anything, getting new content or a new version, and seeing what you
did on the Mac since the last sync. A topic marked "Not on this phone yet" has nothing to
open. A session ends early once all of the topic's exercises have been
shown in that session.

## Syncing

The Mac must be awake with `./run.sh` running. `run.sh` stops the Mac from sleeping when
idle, but don't count on that with the lid closed or after choosing Sleep.

The phone syncs:

- when the app starts,
- when you return to it, or the phone gets its network back,
- at the end of a session (the results page, also reached with **✕ End**),
- on **Settings → Sync now**.

Leaving a session through the top bar doesn't sync by itself.

The home page shows the state, for example
`279 exercises, 8 lessons · synced 22 Dec · 3 results waiting · Mac not reachable`.
Waiting results stay on the phone until the Mac has them, and are counted once.

The phone's settings (questions per session, explanation language) stay on the phone.
They start from the Mac's, if you saved any there.

## New version

Restart `./run.sh` on the Mac (it rebuilds the app). Then, with the Mac reachable:

1. Close the app on the phone in the app switcher. (Just returning to it reloads nothing.)
2. Open it and leave it open for a moment.
3. Close it in the app switcher again, and open it. This second launch shows the new version.

## Troubleshooting

**"Mac not reachable"** (or "The Mac is not reachable right now.")
Normal while travelling. At home, check that the Mac is awake, `./run.sh` is running,
Tailscale is connected on both, and `tailscale serve status` lists `:8444`. Then **Sync now**.

**"Open this once with the Mac running to download your exercises."**
The phone has never finished a download. Check the same things, and keep the app open until
it says "synced".

**"A result could not be saved."**
On the phone this is the phone's storage, not the Mac: that answer is lost. Close the app
and open it again, and check that the iPhone has free space.

**Deleting the app from the home screen deletes the results not yet synced.** Sync first.
