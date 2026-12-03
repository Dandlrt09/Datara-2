# Signing policy

Datara uses the [SignPath Foundation](https://signpath.org/) for code signing:
its Windows releases are signed through SignPath.io, with the signing key held in
SignPath's HSM and never on a build machine or in this repository, under
per-release approval. The SignPath Foundation issues free code signing
certificates to open-source projects.

**Acceptance is still pending, so the Windows build is unsigned today.** Until
then, the only guarantee attached to a download is its published SHA-256;
Windows SmartScreen warns on first run, and this page explains why that warning
is expected and how to check the file you downloaded.

- Releases: <https://github.com/Dandlrt09/Datara-2/releases>
- Repository: <https://github.com/Dandlrt09/Datara-2>
- Build and acceptance recipe: [docs/desktop-build.md](desktop-build.md)

## What a release publishes

| Asset | What it is |
| --- | --- |
| `datara-X.Y.Z-windows-x64.zip` | The Windows onedir build — the contents of `dist/datara/` (the `datara/` folder itself is not in the archive). |
| `SHA256SUMS.txt` | The SHA-256 of that zip, in the GNU coreutils format (`<hex>  <filename>`). |

Nothing else is published, and there is no installer: the zip is a folder you
extract into an empty directory.

## How the build is produced

Every release is built by GitHub Actions from this repository, never on a
maintainer's machine:

1. The tag `vX.Y.Z` is pushed; the `Release` workflow
   (`.github/workflows/release.yml`) starts on `windows-latest`.
2. It runs the test suites first (`Tests`, a reusable workflow in
   `.github/workflows/tests.yml` — the same one every branch push and pull request
   runs), and the build waits on them: a red suite stops the release before anything
   is built.
3. It builds the frontend, syncs the Python environment, and re-checks the tag
   against `server/version.py` — the single authority for the version.
4. It freezes the onedir bundle with PyInstaller, zips it, and writes
   `SHA256SUMS.txt`.
5. It publishes the GitHub Release for that tag.

The published binary is therefore the one CI produced from the tagged commit; no
locally built artifact is a release of record. The same workflow can be run by
hand (`workflow_dispatch`) as a dry run, which builds the artifact and skips
publishing.

## How to verify a download

Compare the digest computed on your machine with the line for the zip in
`SHA256SUMS.txt` from the same release page.

**Windows** — `certutil` computes the digest; it does not read `SHA256SUMS.txt`:

```powershell
certutil -hashfile datara-X.Y.Z-windows-x64.zip SHA256
```

The printed digest must equal the line for the zip in `SHA256SUMS.txt`.

**Linux / macOS** — `sha256sum` reads the file directly:

```bash
sha256sum -c SHA256SUMS.txt
```

A match proves the file is the one the workflow built and hashed. A mismatch
means the download is corrupted or was altered: delete it and download again.

## Why Windows SmartScreen warns

SmartScreen warns on a binary that has no code signature and no download
reputation. That is the current state, and the warning is expected:

1. Download and extract the zip.
2. Run `datara.exe`; SmartScreen shows *Windows protected your PC*.
3. Choose *More information*, then *Run anyway* — after verifying the SHA-256
   above, which is what makes that choice informed.

The warning disappears once releases are signed. Until then, the published
SHA-256 is the honest interim guarantee.

## The intended signing route

Once **SignPath Foundation** accepts the project, releases are signed through
**SignPath.io**:

- the signing key is held in SignPath's **HSM** and never on a build machine or
  in this repository;
- every signed release is **approved individually** by the maintainer before it
  is signed;
- the release workflow gains a signing step that signs `datara.exe` before the
  zip is created, so the published SHA-256 covers the signed binary (F8/T6).

SignPath Foundation acceptance is discretionary and still pending: nothing is
signed yet. This page, linked from the README, is the signing policy SignPath
requires on the home and download pages, and the release page carries the same
instructions (see [docs/release-notes.md](release-notes.md)).

## Status at a glance

| SignPath Foundation requirement | Status |
| --- | --- |
| OSI-approved license, no commercial dual-licensing | Met — the repository is MIT (`LICENSE`). |
| Published releases with visibly active development | Met — `v0.1.0` through `v0.1.3` published by the `Release` workflow. |
| Automated, verifiable builds | Met — GitHub Actions builds from this repository. |
| Two-factor authentication on the GitHub and SignPath accounts | Required by SignPath; enforced at acceptance. |
| Signing policy on the home and download/release pages | Present — this page, linked from the README and the release notes. SignPath judges it at acceptance. |
| Manual approval for every signed release | Intended — see the signing route above. |
| Acceptance | Pending and discretionary. |

## What this policy does not claim

- It does not claim the binary is signed. It is not.
- It does not claim SignPath acceptance. It is pending.
- It does not promise an auto-updater. The application only *checks* GitHub
  Releases and shows a notice; it never downloads, installs or runs anything by
  itself.
