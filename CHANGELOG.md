# Changelog

## 3.25.0.2 (Opera) · 2026-12-18

- Merged 15 upstream commits through [767901d0](https://github.com/web-scrobbler/web-scrobbler/commit/767901d098be305548de3f8a1b8dba2508d9fd33),
  including five new connectors and fixes for YouTube, Bandcamp and other sites.
  Octo now falls back to the player when Media Session is unavailable.
- Kept the YouTube background playback fix and added the homepage guard.
  YouTube ads no longer count toward listening time or appear in Disallowed
  Scrobbles. The active mini-player remains supported.
- Serialized cache changes in the background worker and combined simultaneous
  appends. New play IDs cannot be reused after a deletion. Storage failures
  are reported to the caller.
- Retry only pending services for new submissions, process selections larger
  than 50 plays and preserve failed submissions when trimming history.
  See [cache recovery and Opera update instructions](docs/youtube-background-scrobbling.md)
  and the [release checks and signed package checksum](docs/youtube-background-scrobbling.md#opera-32502-release-checks).

## 3.25.0.1 (Opera) · 2026-12-13

- Merged [upstream 3.25.0](https://github.com/web-scrobbler/web-scrobbler/releases/tag/v3.25.0).
  This adds nine connectors, updates existing connectors and prevents
  embedded frames from starting webhook authorization.
- Updated Vite's locked esbuild dependency to 0.28.2 for the
  [Windows development server advisory](https://github.com/advisories/GHSA-g7r4-m6w7-qqqr).
- Started the Opera build at revision 1 for the new upstream version.
  The signed package keeps the extension ID from `3.24.0.8`.

### Compatibility with 3.24.0.8

The fork (`797103af`) and upstream (`3636c747`) shared a common ancestor
at `f7c16c8c`. The only file both sides changed was `package-lock.json`.
Both pinned `cross-spawn` to the same versions, 7.1.2 and 6.0.10.
The shared history also included the fix for missing artist or track
metadata (`a6252f93`).

Upstream changed connector registration and webhook authorization. The
merge (`90a90cfb`) left the fork's YouTube playback, replay detection,
metadata editing, Last.fm recovery, scrobble cache and green toolbar
checkmark code unchanged. See the [Opera release checks](docs/youtube-background-scrobbling.md#opera-32501-release-checks)
for test results and the signed package checksum.

## 3.24.0.8 (Opera) · 2026-12-10

- Added `npm run dist opera` to build a versioned Opera package directory.
  The manifest uses `3.24.0.8`, and Opera derives the extension ID from the
  original signing key. The Chromium store build keeps its published ID.
- Verified that the fork already includes upstream `master` through
  `f7c16c8c`. The seven commits since the `v3.24.0` tag were integrated in
  `1146fea2`. This package carries forward the existing playback, recovery,
  and toolbar fixes from `3.24.0.7`.
- Updated both locked `cross-spawn` versions to address the critical Windows
  command-injection advisory in the development toolchain.
- Gave each connector build its own temporary directory so simultaneous
  browser builds can complete without interfering with one another.

### Upstream commits since v3.24.0

| Commit     | Change                                                                           |
| ---------- | -------------------------------------------------------------------------------- |
| `ac409352` | Updated GRRIF selectors for the site's new theme.                                |
| `78f98487` | Accepted either TIDAL transport button when checking playback.                   |
| `60e5e638` | Updated the `tsx` development dependency to 4.23.15.                             |
| `92d0b8b9` | Resolved the artist for Archive.org items without track artist metadata.         |
| `a6252f93` | Preserved the current song when artist or track metadata is temporarily missing. |
| `ac79bca4` | Updated `@web-scrobbler/metadata-filter` to 3.3.0.                               |
| `f7c16c8c` | Added the ARD Sounds connector.                                                  |

See the [upstream comparison][UpstreamDelta] and the [v3.24.0 release notes][UpstreamRelease].

### Fork fixes carried forward

| Commit     | Change                                                                 |
| ---------- | ---------------------------------------------------------------------- |
| `fc2dde25` | Recovered YouTube scrobbles after playback starts in a background tab. |
| `5dc4c707` | Initialized context menus before handling tab updates.                 |
| `5c0ca8b1` | Retried failed YouTube Music recognition lookups.                      |
| `ed597cfa` | Kept recovered scrobbles tied to the original play.                    |
| `9b5fb472` | Preserved playback and recovery through YouTube metadata changes.      |
| `5be66278` | Fixed replay and manual-edit handling, and improved Last.fm recovery.  |
| `d44fcf87` | Kept Opera's successful-scrobble checkmark green.                      |

See the [fork comparison][ForkDelta] and [playback, recovery, and update notes][ForkNotes].

[UpstreamDelta]: https://github.com/web-scrobbler/web-scrobbler/compare/v3.24.0...f7c16c8c153713a8f77631cd6ca55fc3e8382bc8
[UpstreamRelease]: https://github.com/web-scrobbler/web-scrobbler/releases/tag/v3.24.0
[ForkDelta]: https://github.com/JMCosta/web-scrobbler/compare/f7c16c8c153713a8f77631cd6ca55fc3e8382bc8...d44fcf8793fcbad4d530e41543fff2f292e11a69
[ForkNotes]: docs/youtube-background-scrobbling.md
