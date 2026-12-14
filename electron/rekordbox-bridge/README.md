# Native Rekordbox bridge

This local Electron adapter adds tracks and playlist memberships to Rekordbox's
`master.db`; `Rekordbox XML` remains a separate file export. It only runs from
the desktop app. It refuses to write while Rekordbox is running, backs up
`master.db`, `masterPlaylists6.xml`, and present SQLite sidecar files under
`Documents/Sound It DJ Backups/Rekordbox/`, and restores the backup if the
bridge reports an error. Existing playlist contents are retained and matching
is additive. Tracks are matched by their absolute media path.

Build a self-contained native bridge binary for the current OS and CPU with:

```sh
python3 electron/rekordbox-bridge/build.py
```

This creates `electron/rekordbox-bridge/bin/sounditdj-rekordbox-bridge`. To
build the complete desktop app for the current machine, run `npm run pack`
from `electron/`; it builds the frontend, bridge, and unpacked app together.
The build creates a local virtual environment; Python 3.9+ is required to
build. Build the binary on each target OS and architecture. Do not copy a
macOS binary into a Windows/Linux build.

The adapter uses pyrekordbox 0.4.4 for compatibility with the system Python on
this Mac. Its maintainers list tested Rekordbox versions through 7.0.9, not
7.3.0. A database-level read/write smoke test against a disposable copy of the
user's 7.3.0 backup passed, but the result has not yet been reopened in the
Rekordbox UI. The adapter backs up before writes and verifies
the committed collection and playlist membership after reopening the database.
It is not affiliated with or certified by Pioneer.

The current macOS x64 bridge was exercised against a disposable copy of the
local Rekordbox backup: it opened the encrypted DB, added a track and nested
playlist, verified the saved entry, and repeated the sync without duplicating
that entry. The production route also preflights all selected media paths and
playlist references, and stops before writing if either is unresolved. The
live library was not modified during this check.
