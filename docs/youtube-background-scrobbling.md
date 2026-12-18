# YouTube playback, recovery, and local updates

## Ads and cache recovery in 3.25.0.2

-   YouTube ads do not start a play. An ad break pauses the listening timer
    and preserves the song's metadata. A pre-roll cannot give the next song
    a head start, even if YouTube already displays its title and video ID.
-   The cache hides older disallowed YouTube entries marked as ads and excludes
    them from retries. This does not erase existing history.
-   For new submissions, a manual retry targets only services that did not
    accept the play. Older entries lack per-service results, so check your
    listening history before retrying them. A service uses the account
    currently connected to it.
-   Selecting more than 50 plays sends them in chronological batches. Failed
    plays remain selected. When trimming the local history, the extension
    removes successful plays first. Pending service failures can take the
    history above its usual 1,000 entries, subject to browser storage limits.

## Manual edits and Last.fm recovery

-   When you save an edit after the listening threshold, submission waits for
    the edited metadata. If the original play ends and the video replays while
    processing is still pending, the original play stays in the cache.
-   A temporary Last.fm request failure keeps your session and records the
    failed play in the cache. Later plays can scrobble when the service recovers.
-   Retrying from the cache keeps the original timestamp and updates the entry
    in place. The entry stays visible while the retry is in flight.

## Replay detection in 3.24.0.3

-   A same-track replay starts a fresh listening timer when the player restarts
    near the beginning after finishing or looping from near the end.
-   Seeking backward during playback keeps the original play and its scrobble
    status. YouTube uses the player's seek and end signals to distinguish a seek
    from a replay.
-   Connectors that cannot report a playback position need a track change to
    start a new play.

## Playback and recovery in 3.24.0.2

-   Background playback starts counting when the video actually advances.
    Pausing, buffering, and seeking suspend the listening timer.
-   A metadata correction for the same video preserves its listening time and
    submitted status. Reprocessing metadata or saving a regex edit also
    preserves the status of a play already submitted. A replay after the video
    finishes can scrobble again once it reaches the listening threshold.
-   A late metadata result from an earlier play cannot update the current
    video's metadata or timers.
-   Failed YouTube Music and category lookups retry automatically. After a
    quick retry, the delay starts at 30 seconds and increases to five minutes
    between attempts. The video stays blocked while a required lookup is
    unavailable.
-   If recognition returns and the same play already reached the listening
    threshold, it can recover automatically. If the extension loses the
    background worker's reply to a submission, it keeps the play in the
    scrobble cache for manual recovery. A lost reply can also follow a
    successful submission, so check your listening history before resubmitting.

### Resource use

The blocked-tag check reuses one storage wrapper across tracks. The YouTube
Music and category lookup caches each hold up to 128 video results per tab. A
revisit after eviction starts a fresh lookup.

In the 3.24.0.2 Chromium comparison with mocked network and storage, the
upstream build and this fork both made two requests per new video with both
filters enabled and performed 16 playback state refreshes in eight seconds.
For 200 blocked-tag checks, the fork reduced recurring timers and storage
writes from 200 each to one each.

## Background-tab scrobbling fix in 3.23.2

A YouTube video opened paused in a background tab could appear as **Scrobbling
now** on Last.fm after the tab was activated, but never become a saved scrobble.
The extension could also place that play in **Disallowed Scrobbles**.

YouTube's player can expose its `playing-mode` CSS class before the video
actually plays. The connector previously treated that class as playback, while
separately blocking a video whose playback position was still zero. The listening
timer could therefore expire during the block. Clearing the block sent another
Now Playing update without retrying the missed scrobble.

The fix changes the following behavior:

-   Playback starts counting once the video has advanced beyond zero and is
    neither paused nor ended. Paused time does not count toward the threshold.
-   Captured `timeupdate`, `play`, `pause`, and `ended` events update playback
    detection even when YouTube creates or replaces its video element.
-   If the listening threshold has already been reached, an eligible play can
    recover its missed scrobble when a block clears. Repeated playback updates
    do not submit that recovery more than once while it is in progress.
-   A successful recovery removes the old disallowed cache entry and keeps the
    scrobbled indicator when playback pauses or resumes.

Category, channel, tag, advertisement, and recognition restrictions still apply.
Clearing a block before the listening threshold does not cause an early scrobble.

## Updating a local build in Chrome or Opera

### Unpacked build using the Chrome Web Store ID

The Chromium build includes the published Chrome Web Store public key. Its
extension ID is:

```text
hhinaapppaileiechjoiifaancjggfjm
```

The browser associates local and synced storage, including settings, saved
edits, accounts, and the scrobble cache, with the extension ID. The ID above
applies to the Chrome Web Store build. Other stores and locally packed builds
can use different IDs.

1. Keep the original extension installed. Uninstalling it can delete its stored
   data. If an earlier local build created a second copy with a different ID,
   disable that extra copy while checking the update.
2. Run `npm ci`, then `npm run dist chrome` from the source directory.
3. On the browser's Extensions page, use **Load unpacked** and select
   `build/chrome`, the folder containing the generated `manifest.json`.
4. Confirm that the loaded extension reports the version in the generated
   manifest and the ID above. Check that the settings and scrobble cache are
   visible.
5. Refresh any YouTube tabs that were open during the update so they use the
   updated content script.

**Load unpacked** uses the public identity key in the manifest. See Chrome's documentation on
[consistent extension IDs][ManifestKey] and [loading unpacked extensions][LoadUnpacked].

### Updating an existing packed Opera installation

1. In `opera://extensions`, check the ID of the installed packed copy.
   Versions `3.24.0.8`, `3.25.0.1` and `3.25.0.2` use `nijkgakbgagljabehedhnhgdfebkhoed`.
   If the ID differs, stop and check which build you have. Opera stores
   settings and the scrobble cache separately for each ID.
2. Keep the existing copy installed and open the signed
   `Web-Scrobbler-Fork-3.25.0.2-Opera.crx` as an update.
3. Confirm the ID and new version in Opera. Check that the existing settings
   and scrobble cache are visible, and refresh open YouTube tabs.

### Rebuilding and signing the Opera package

Run `npm ci` and then `npm run dist opera`. If npm blocks the install script
for `canvas` and the build reports a missing `canvas.node`, run
`npm --prefix node_modules/canvas run install` and retry the build.

The build writes the Opera release version to `build/opera/manifest.json`.
The signing key determines the extension ID. The fourth version component in
`operaManifest` in `manifest.config.ts` must increase for successive builds
of the same upstream version. Opera requires an update version to be
[higher than the installed version][ManifestVersion].

In Opera's **Pack Extension** dialog, select `build/opera` and select the
original `.pem` under **Private key file**. Keep the key outside the source
checkout and build directory. Reuse it for each update so Opera associates
the package with the same extension ID and stored data.

If Opera reports **A private key for specified extension already exists**,
select the existing key in the dialog. Store the `.pem` privately and share
only the signed `.crx`.

## Console messages in 3.23.3

Repeated **Cannot find menu item with id** errors mean that a menu update reached
the browser before that menu existed. Version 3.23.3 waits for menu creation to
finish before sending updates. Startup and simultaneous tab events share one
initialization, and a restarted service worker recreates persisted menu IDs
without duplicate creation. Menu failures are handled and reported without
preventing the extension icon and title from updating.

**ListenBrainz: no data** followed by **No data in storage** can occur when the
Accounts page checks a ListenBrainz account that has never been connected.
An absent account record is now treated as signed out without error logging or
unnecessary sign-out writes. This does not sign the account in or restore data
from another extension ID. Actual storage failures still propagate.

### Origin-check messages on YouTube

Opera can report **Unsafe attempt to load URL** followed by **Domains, protocols
and ports must match** for `connectors/youtube.js` or `icons/icon_main_48.png`.
These messages alone do not establish that the connector failed or that a
scrobble was lost.

In an isolated Opera check of version 3.23.3 on a YouTube watch page, both
resources returned HTTP 200. The YouTube connector executed in the extension's
isolated context, and the icon loaded at 48 by 48 pixels. Separate page requests
also succeeded, while Opera still logged the origin-check messages. The installed
manifest already declared both paths as web-accessible resources; see
[Chrome's resource documentation][WebAccessibleResources].

The cause of the extra messages remains unconfirmed. Version 3.23.3 fixes the
menu and ListenBrainz messages described above; it does not include a fix for
these origin-check messages. This resource-loading check did not submit a live
Last.fm scrobble.

If these messages accompany missing scrobbles, check for an actual failed request
in the page's Network panel and confirm whether the extension reaches its
scrobbled indicator. Verify that Last.fm retains the play in listening history
after **Scrobbling now** ends. A failed connector request or missing saved play
needs further investigation, even if similar console messages previously
appeared alongside successful resource loading.

## Verification

### Opera 3.25.0.2 release checks

At commit [fb8e4d95](https://github.com/JMCosta/web-scrobbler/commit/fb8e4d953cbab14e856de063dec0e6f5853916d1),
all 2,405 tests across 20 files passed. TypeScript, lint and the Opera, Chrome
and Firefox distribution builds passed. At release time, `npm audit --omit=dev`
reported no findings.

The CRX3 signatures for `3.25.0.1` and `3.25.0.2` verified against the same
public key. Only the version changed in the manifest. All 568 files in the
signed package matched the Opera build directory and distribution ZIP byte
for byte.

SHA-256 of `Web-Scrobbler-Fork-3.25.0.2-Opera.crx`

```text
16621cab7a544badfc8f6c7c10fbac1cf0d1f788f447a46b2d3b7343d739a88e
```

An isolated Chromium test used the Opera bundle with a simulated YouTube
player. An ad ran past the listening threshold without adding a cache entry.
Select All and direct retry both excluded a previously cached ad. The original
storage records stayed intact.

Before the final ad fix, a live Chromium check confirmed one saved Last.fm
play from an inactive YouTube tab. YouTube interrupted playback several times,
so the test used a temporary 20% threshold for the successful submission.
The test profile was restored to 50%. An uninterrupted live submission at
50% and an in-place Opera upgrade remain unverified.

### Opera 3.25.0.1 release checks

At commit `90a90cfb`, all 2,351 tests across 17 files passed. TypeScript,
lint and the Opera distribution build also passed. At release time,
`npm audit --omit=dev` reported no findings. The full audit reported
16 moderate findings in development dependencies.

The CRX3 signatures for `3.24.0.8` and `3.25.0.1` verified against the same public key.
Only the version changed in the manifest. All 563 files in the signed CRX
matched the Opera build directory and distribution ZIP byte for byte.
The checks did not include an in-place Opera upgrade or live Last.fm playback.

SHA-256 of `Web-Scrobbler-Fork-3.25.0.1-Opera.crx`

```text
a1ad37aba2ddcd12684092921de5f92c01e6500341f45e5dc4dd74d4b81bd522
```

### Running the checks

```sh
npm run test -- --run
npm run checkts
npm run lint
npm run dist opera
npm run dist chrome
npm run dist firefox
```

Regression tests cover starting YouTube playback in a background tab,
switching tabs just after playback starts, buffering and seeking, recovery
from failed lookups, rapid switches, and replays. They also verify listening
time across metadata corrections, caching when a submission reply is lost,
and replay detection across ad breaks.

Storage changes run in a queue without a recurring unlock timer. Tests cover
slow writes, read and write failures, concurrent appends, stale deletions,
partial service failures and retries spanning multiple batches.

Additional tests cover asynchronous menu creation, simultaneous startup and tab
updates, worker restarts, menu API failures, and unconfigured ListenBrainz
accounts. A fresh, isolated Opera profile was also used to load the 3.23.3
Accounts page and update all five menu IDs; none of the reported console errors
occurred in that check.

For a browser check, open a YouTube music video paused in a background tab and
leave it there longer than the normal scrobbling threshold. Activate the tab
and start playback. The extension should wait for the required listening time,
then show its scrobbled indicator; Last.fm should retain the play in listening
history after the Now Playing status ends. Also pause and resume a play to
confirm that paused time is excluded.

The user reported that the original scrobbling issue was resolved in Opera with
the 3.23.2 build. Automated tests use simulated browser and service responses;
they do not submit test plays to a live Last.fm account.

[ManifestKey]: https://developer.chrome.com/docs/extensions/reference/manifest/key
[ManifestVersion]: https://developer.chrome.com/docs/extensions/reference/manifest/version
[LoadUnpacked]: https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked
[WebAccessibleResources]: https://developer.chrome.com/docs/extensions/reference/manifest/web-accessible-resources
