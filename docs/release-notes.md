<!-- The version numbers in this template are filled in when a release is published; do not hardcode them here. -->

Datara for Windows, built and published by GitHub Actions from
[Dandlrt09/Datara-2](https://github.com/Dandlrt09/Datara-2). The release tag is `vX.Y.Z`.

## Downloads

| Asset | What it is |
| --- | --- |
| `datara-X.Y.Z-windows-x64.zip` | The Windows onedir build. Extract it into an empty folder. |
| `SHA256SUMS.txt` | The SHA-256 of the zip, in GNU coreutils format. |

## Verify the download

**Windows** — `certutil` computes the digest; it does not read `SHA256SUMS.txt`:

```powershell
certutil -hashfile datara-X.Y.Z-windows-x64.zip SHA256
```

The printed digest must equal the line for the zip in `SHA256SUMS.txt`.

**Linux / macOS** — `sha256sum` reads the file directly:

```bash
sha256sum -c SHA256SUMS.txt
```

## Signing status

**The Windows build is unsigned today.** SignPath Foundation acceptance is still
pending (F8/T6), so SmartScreen warns on first run: verify the SHA-256 above,
then choose *More information → Run anyway*.

Once SignPath Foundation accepts the project, releases are signed through
SignPath.io with the key held in SignPath's HSM, under per-release approval.

Full policy: [docs/signing-policy.md](https://github.com/Dandlrt09/Datara-2/blob/main/docs/signing-policy.md).
