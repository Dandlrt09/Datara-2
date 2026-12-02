# Privacy

Datara is a **local-first** desktop application. It analyzes your data on your
machine and reaches the network only to do the two things you ask it to. This
policy describes the desktop build, which runs in local mode (no sign-in).

## What stays on your machine

- **Your data.** Uploaded files and everything Datara stores about them live in a
  local SQLite database and on local disk — the OS application-data directory
  (`~/.datara` if a database already lives there). See
  [docs/desktop-build.md](desktop-build.md) and `server/db_path.py`.
- **Your profile.** The desktop build has no email account and no server-side
  profile. Your profile is local.
- **No telemetry.** There is no analytics, no crash reporting, no usage tracking
  and no advertising SDK. Nothing is sent to Datara's authors.

## What leaves your machine

Two outbound calls, and only these two.

### 1. The LLM provider you configure

When you ask a question, Datara sends it to the provider you set up — OpenRouter,
Groq, a local Ollama or LM Studio server, or a custom endpoint.

What is sent: your question and the conversation, plus a **structured profile**
of the data the question touches — column names, their types, per-column
statistics (counts, min, max, mean) and, at the level you choose, sample values
and rows. Computed tables and their values are sent in follow-up calls.

**The raw uploaded file is never sent.** The provider receives the profile, not
the file.

You decide how much of that profile goes out, per session and with a per-file
override:

| Level | What the provider sees |
| --- | --- |
| **Full** | The column profile with real sample values and rows. |
| **Aggregates** | Per-column statistics (counts, min, max, mean); no sample values or rows. |
| **Schema only** | Column names and types; no statistics and no samples. |
| **Masked** | Sample values and rows with their shape kept but their content hidden (e.g. `Xxx Xxxxx`); per-column min/max/mean are dropped because they would leak what the mask hides. |

A session has a default level; any file can override it. The **"what gets sent"**
viewer shows you the exact payload before it leaves.

> Known limitation: the uploaded file's **name** still reaches the provider even
> at the stricter levels. It is on the list to fix.

If you point Datara at a **local** provider (Ollama, LM Studio), nothing leaves
your machine at all — the model runs on the same computer.

### 2. The update check

On startup, and no more often than roughly every ten minutes, Datara asks GitHub
for the latest release of the public repository (`api.github.com`). This is how
the in-app "a newer version is available" notice works. The request carries no
information about your datasets or your usage — it only asks for the latest
release, and the application identifies itself with a simple `Datara` user agent. It is
**fail-soft**: if it times out or fails, the app works normally and shows nothing.

There is **no auto-updater**. Datara never downloads, installs or runs an update
by itself; the notice only links you to the release page.

## What Datara does not do

- It does not send your data anywhere except the provider you configured.
- It does not phone home, check a license server, or report crashes.
- It does not run in the background uploading anything.

## Your data is yours

Everything Datara stores is local, in files you own and can delete. Removing the
database and the upload directory removes everything Datara knows about your
data. Nothing is kept on a server, because there is no server.

## Contact

Questions about this policy: open an issue or a discussion on
[the repository](https://github.com/Dandlrt09/Datara-2).
