# Building the Datara desktop application

Datara ships as a desktop application: one executable that opens its own window,
runs the API on a loopback port inside the same process and needs no Python
installed on the machine. This document is the build and acceptance recipe.

PyInstaller does not cross-compile: the bundle carries an interpreter for the
platform it was built on, so **the Windows executable is built on Windows**. The
frozen build can be produced and exercised on Linux or macOS in exactly the same
way, which is how the resource resolution and the sandbox worker mode are
verified during development.

## What "frozen" requires of the code

Three things break when an application is packaged, and each has one answer in
this repository:

| What breaks | Why | Where it is handled |
| --- | --- | --- |
| Paths relative to `__file__` | Inside a bundle `__file__` points into the unpacked archive, not into the checkout | `server/resources.py` — one resolver, `sys.frozen`/`sys._MEIPASS` |
| Uploads written next to the executable | An installed app usually cannot write beside itself | `server/resources.py` — frozen, uploads move to the data directory |
| Spawning `python script.py` | Frozen, `sys.executable` *is* the application | `server/desktop.py` — `--sandbox-runner` worker mode |

The read-only data files (`web/dist`, `server/migrations`) are declared in
`datara.spec`, which refuses to build if they are missing rather than producing
an application that boots to a blank window.

## Prerequisites

- **Python 3.12 or newer** on the build machine. 3.14 is supported from
  PyInstaller 6.21 onwards; the repository pins `pyinstaller>=6.21` for that
  reason.
- **Node.js** to build the frontend (it is not committed; `web/dist` is a build
  artifact).
- **WebView2 runtime** on the machine that *runs* the Windows build. It ships
  with Windows 10/11 by default; without it the window cannot be created.

## Build

```bash
# 1. Frontend: the spec refuses to build without a built SPA
cd web && npm ci && npm run build && cd ..

# 2. Python environment, including the desktop extras and the build tool
uv sync --all-extras

# 3. Freeze
uv run pyinstaller datara.spec --noconfirm
```

The result is the onedir layout in `dist/datara/` — the executable plus its
libraries beside it. Onedir is the default because it starts immediately;
`--onefile` unpacks the whole bundle on every launch and is only worth it when a
single file matters more than launch time.

### Building on a machine that already has the repository

A Windows build must **not** reuse a virtualenv created elsewhere. When the same
checkout is also used from WSL, `.venv/` holds a Linux interpreter, and syncing
into it would replace that environment and break the Linux setup. Point the
build at its own directory instead:

```powershell
$env:UV_PROJECT_ENVIRONMENT="$HOME\datara-win-venv"
uv sync --all-extras
uv run pyinstaller datara.spec --noconfirm
```

Keeping it outside the repository also means the build environment never turns
up as an untracked directory inside the checkout.

### When `uv sync` fails while building on Windows

Two different failures appear on a machine whose profile is watched by cloud
storage (OneDrive "files on demand") or by an antivirus scanning new files, and
the second one survives every retry:

- `os error 396` — *the cloud operation is not supported on a file with
  incompatible hard links*: `uv` installs by **hardlinking** from its cache,
  which the Cloud Files filter refuses.
- `os error 32` — *the file is being used by another process*: a run interrupted
  by the first failure leaves hardlinked files behind, and every later attempt
  then dies on the **same** file however many times it is retried.

The fix is both halves, in this order:

```powershell
$env:UV_LINK_MODE="copy"                                # copy instead of hardlinking
Remove-Item -Recurse -Force "$HOME\datara-win-venv"     # discard the dirty environment
uv sync --all-extras                                    # rebuild it from scratch
```

Re-running the sync alone does **not** clear the second failure: the environment
has to be recreated. To confirm the result, `uv sync --check --all-extras` must
report no changes — `uv` audits its own install records, so files that sit on
disk but are unregistered (which is what an interrupted run leaves) still count
as missing, and a build made from such an environment is not reproducible.



To debug a frozen build, build it with a console instead of hunting for a log
file:

```bash
DATARA_BUILD_CONSOLE=1 uv run pyinstaller datara.spec --noconfirm
```

## Releasing

A release is a tag whose name matches the version in `server/version.py`, the single
authority for the application version. To cut one:

1. Set `APP_VERSION` in `server/version.py` to `X.Y.Z`, and update the two copies
   packaging metadata cannot read at runtime — `pyproject.toml` and
   `web/package.json`. `tests/unit/test_version.py` fails if the three drift apart,
   and the preflight below refuses a tag that does not match the authority.
2. Commit and merge to `main`, then push the tag:

   ```bash
   git tag vX.Y.Z
   git push origin vX.Y.Z
   ```

The `Release` workflow (`.github/workflows/release.yml`) runs on `windows-latest`:
it builds the frontend, syncs the Python environment, re-checks the tag against
`server/version.py` (`scripts/check_release_version.py` exits non-zero on a missing
`v`, a different number, a suffix and an empty argument), freezes the onedir build,
and publishes a GitHub Release for the tag containing:

- `datara-X.Y.Z-windows-x64.zip` — the contents of the `dist/datara/` onedir build. The
  `datara/` folder itself is not inside the archive, so extract it into an empty folder;
  `Compress-Archive` also writes backslash separators, so extract it with Windows' own
  extractor (the digest check below is unaffected);
- `SHA256SUMS.txt` — the SHA-256 of the zip, in the GNU coreutils format
  (`<hex>  <filename>`) that `sha256sum -c SHA256SUMS.txt` verifies.

Before anything is built, `Release` runs the `Tests` workflow
(`.github/workflows/tests.yml`) — the backend suite, and the web suite plus a frontend
build. The build job `needs` those tests, so a red suite stops the release before the
freeze starts. The suite a tagged commit must pass is the same one every branch push and
pull request runs, defined in that single file.

The same workflow can be run by hand (`workflow_dispatch`): it builds the artifact
from the version currently in `server/version.py` and skips the publish step, which
only runs for a real tag.

### Verifying a download on Windows

`certutil` does not read `SHA256SUMS.txt`; it computes the digest, which you compare
against the one published in the release:

```powershell
certutil -hashfile datara-X.Y.Z-windows-x64.zip SHA256
```

The printed digest must equal the line for the zip in `SHA256SUMS.txt`. On Linux or
macOS the same check is `sha256sum -c SHA256SUMS.txt`.

The binary is **unsigned** today: SignPath Foundation acceptance is still pending
(F8/T6), so SmartScreen warns on first run — choose *More information → Run
anyway*. Publishing the SHA-256 above is the honest interim guarantee: you can prove
the file you downloaded is the file the workflow built. The full policy — what is
published, how it is built, how to verify it, and the signing route once SignPath
accepts the project — is [docs/signing-policy.md](signing-policy.md).

## Command-line modes

The same executable wears three hats. The second one exists so that a frozen
build can be exercised where there is no display at all:

| Invocation | Behaviour |
| --- | --- |
| `datara` | The application: API on a free loopback port, its own window, and the server dies with the window. |
| `datara --serve-only` | Serves with no window until interrupted. This is how the packaging is verified on a machine with no display, and what a hosted deployment would run. |
| `datara --sandbox-runner` | The sandbox child. Not meant to be typed by hand: the parent re-enters the executable with this flag to run the code the model wrote. |

## Where the application writes

| Path | Contents |
| --- | --- |
| `<data dir>/datara.db` | SQLite database |
| `<data dir>/.secret_key` | Fernet key for stored provider credentials. **Losing it loses the credentials, not the data.** |
| `<data dir>/uploads/` | Uploaded datasets (frozen builds only; from source they stay in the checkout) |
| `<data dir>/datara.log` | Application log — the only place to look in a windowed build, which has no console |

`<data dir>` is the directory holding the database, chosen by operating system:
`%LOCALAPPDATA%\Datara` on Windows, `~/Library/Application Support/Datara` on
macOS, `$XDG_DATA_HOME/Datara` (or `~/.local/share/Datara`) on Linux. An install
that already keeps its database in the pre-F3 `~/.datara` goes on using it:
nothing is moved and nothing is copied.

`DATARA_DB_PATH` moves all of it (the log and the uploads directory follow the
database), which is how a test run is isolated from a real install.

**Never place the data directory inside a synchronised folder** (OneDrive,
Dropbox, Google Drive). The privacy promise of the application — the raw file
never leaves the machine — is undone the moment an upload is synced to somebody
else's server.

## Acceptance test: nine points on a clean machine

Run this on a machine (or VM) that has **never had Python or this repository**:
install only the built `dist/datara/` folder and the WebView2 runtime. Record the
result of each point, plus the answers to point 9.

1. **Starts without a console and opens its own window.** No terminal flashes; a
   window appears on its own.
2. **Creates the data directory outside any synchronised folder.**
3. **Applies migrations into a brand-new database.** A fresh `datara.db` gets the
   schema; check `<data dir>/datara.log` if it does not.
4. **The frontend loads.** The window shows the application, not a blank page or
   a JSON document.
5. **Upload a CSV and profile it.** Columns, types and null counts appear.
6. **Execute code in the sandbox.** Ask a question whose answer requires
   computation; a table or a chart must come back. *This is the point the whole
   packaging exercise exists to protect: inside a frozen binary the sandbox child
   is the executable itself, spawned with `--sandbox-runner`.*
7. **A real question with the LLM returns a table plus a narrative.** Configure a
   provider and key first.
8. **Closing the window kills the process.** Check the task manager: no orphan
   `datara.exe` may survive. (On a graceful uvicorn shutdown hanging on the
   webview's keep-alive connections, the app forces the exit — an orphan here
   means that path broke.)
9. **Record the numbers:** size of `dist/datara/` on disk, and cold-start time
   from double-click to a usable window.

## Known limitations of this build

- **No file-write-size cap on Windows.** The Linux sandbox caps how large a file
  the generated code may write (`RLIMIT_FSIZE`). Windows has no per-process
  equivalent, so that one protection is absent; the Python-level `open` jail
  inside the sandbox runner still applies. The memory cap and the
  no-child-processes limit are enforced by a Job Object
  (`server/services/sandbox_win_job.py`), which is also what makes a sandbox
  child unable to outlive the application.
- **Unsigned binary.** Windows SmartScreen warns on first run until the build is
  code-signed; SignPath Foundation acceptance is still pending (F8/T6). The
  published SHA-256 and the "More information → Run anyway" instruction are the
  interim path — see [docs/signing-policy.md](signing-policy.md).
- **No auto-updater.** The application only *checks* GitHub Releases and shows an
  in-app notice with the new version, a link and the digest; it never downloads,
  installs or runs anything by itself, so updating means downloading the new
  build by hand.
