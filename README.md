# Datara

Source-available data analysis tool with AI-powered chat. Upload datasets, ask questions in natural language, and get structured analysis with code, charts, and tables — all from your browser.

## Architecture

```
datara/
├── core/          # Pure domain models, protocols, parser/profiler
├── server/        # FastAPI app, SQLite store, sandbox, LLM providers
├── web/           # React + Vite + TypeScript SPA
└── tests/         # Unit and integration tests
```

## Quick Start

```bash
# Install with server extras
uv sync --extra server

# Run the server (API + built frontend, if web/dist exists)
# Local DB: OS data dir (see server/db_path.py); ~/.datara if a DB already lives there
uv run uvicorn server.api.main:app

# For frontend development with hot reload
cd web && npm install && npm run dev   # proxies /api to localhost:8000
```

## Development

```bash
uv sync --group dev
uv run pytest
```

## Desktop application

Datara runs as a desktop application: one executable, its own window, no Python
on the user's machine. From the source tree the desktop entry point can be run
directly, without packaging anything:

```bash
uv sync --all-extras
uv run datara          # API on a free loopback port + its own window
```

Frozen builds, where the application writes its data, and the acceptance test a
release has to pass are documented in [docs/desktop-build.md](docs/desktop-build.md).

## License

Datara is open source under the [MIT License](LICENSE).

You may use, copy, modify, and redistribute it, including commercially, as long
as the copyright notice and this permission notice stay with the software. It is
provided without warranty of any kind.

Until 1 December 2026 the source was distributed under the Functional Source
License 1.1, MIT Future License (FSL-1.1-MIT); those versions remain available in
the history under that license. This version, and every one after it, is MIT.