# Datara

**Turn your data into insights through natural language.**

![License](https://img.shields.io/badge/License-MIT-green)
![Python](https://img.shields.io/badge/Python-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React-20232A?logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Platform](https://img.shields.io/badge/Platform-Windows-blue)
![Tests](https://github.com/Dandlrt09/Datara-2/actions/workflows/tests.yml/badge.svg)

Datara is an open-source, local-first desktop application that combines artificial intelligence with data analysis.

Import datasets, ask questions in natural language, and generate actionable insights through Python code, interactive charts, and structured tables.

Designed for data analysts, researchers, and professionals who want to explore their data without writing every query manually.

[Download Datara](https://github.com/Dandlrt09/Datara-2/releases) · [Report an issue](https://github.com/Dandlrt09/Datara-2/issues)

## Application Preview

### AI-powered data analysis

Ask questions about your datasets and receive structured answers, generated Python code, and downloadable tables.

![AI-powered data analysis](docs/screenshots/ai-data-analysis.webp)

### Interactive visualizations

Explore generated charts, expand visualizations, and export results.

![Interactive charts](docs/screenshots/interactive-charts.webp)

### Dataset management

Import and organize datasets across analysis sessions.

![Dataset management](docs/screenshots/data-management.webp)

### Analysis history

Revisit previous conversations and their analytical results.

![Analysis history](docs/screenshots/analysis-history.webp)

### Multiple AI providers

Connect to cloud-based or local language models according to your needs.

![LLM providers](docs/screenshots/llm-providers.webp)

## Key Features

- **Natural Language Analysis:** Query datasets using everyday language.
- **Python Code Generation:** Generate, execute, inspect, and copy Python code.
- **Interactive Visualizations:** Explore charts and export them as PNG files.
- **Structured Results:** Generate analytical tables and export them as CSV files.
- **Dataset Management:** Import CSV, XLSX, JSON, and TSV files.
- **Multi-Provider AI Integration:** Support for OpenRouter, Groq, Ollama, LM Studio, and custom endpoints.
- **Analysis History:** Preserve and revisit previous analysis sessions.
- **Token and Cost Tracking:** Monitor AI token consumption and estimated costs.
- **Sandboxed Execution:** Run generated code within a restricted execution environment.
- **Local-First Experience:** Run Datara as a desktop application on Windows.

## Tech Stack

| Layer | Technologies |
| --- | --- |
| Frontend | React, TypeScript |
| Backend | Python, FastAPI |
| Data Analysis | Pandas |
| Data Visualization | Plotly |
| AI Integration | OpenRouter, Groq, Ollama, LM Studio |
| Automated Testing | pytest, Vitest |
| Continuous Integration | GitHub Actions |
| Version Control | Git, GitHub |

## Development Approach

Datara is developed with Organic Driven Development (ODD), an AI-assisted
workflow in which every change starts from an explicit specification and is
validated by automated checks before it ships. The practices this repository
enforces are written down in [AGENTS.md](AGENTS.md):

- Modular architecture and separation of concerns.
- Explicit requirements and acceptance criteria.
- Automated testing and regression prevention.
- Iterative implementation and validation.
- Maintainability and extensibility.

## Architecture

Datara follows a modular, three-layer architecture designed to separate domain
logic, backend services, and user interface components.

```mermaid
flowchart TD
    A["Presentation Layer<br/>React · TypeScript · Vite"]
    B["Application Layer<br/>Python · FastAPI"]
    C["Domain Layer<br/>Core Models · Protocols"]
    D["SQLite Storage"]
    E["LLM Providers"]
    F["Execution Sandbox"]

    A --> B
    B --> C
    B --> D
    B --> E
    B --> F
```

### Project Structure

| Directory | Responsibility |
| --- | --- |
| `core/` | Domain models, protocols, data parsing and profiling. |
| `server/` | REST API, persistence, LLM integration and sandboxed execution. |
| `web/` | User interface and interactive data visualization. |
| `tests/` | Automated unit and integration tests. |
| `docs/` | Technical documentation. |
| `scripts/` | Development and build utilities. |

This separation promotes maintainability, testability, and independent
evolution of application components.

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

## Development and Testing

Datara uses pytest to validate application behavior through automated unit and
integration tests, and Vitest for the React frontend. The Python suite alone
collects more than 1,500 tests. Both suites run on every push through GitHub
Actions.

The testing strategy focuses on:

- Domain logic validation.
- Backend and API behavior.
- Integration between application components.
- Regression prevention.

### Install development dependencies

```bash
uv sync --group dev
```

### Run the test suite

```bash
uv run pytest
```

### Run the frontend test suite

```bash
cd web && npm install && npm test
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

## Releases

Windows builds are published on the
[Releases page](https://github.com/Dandlrt09/Datara-2/releases). Each release
ships the zip plus a `SHA256SUMS.txt` digest, so you can verify the download
with its SHA-256 before running it. The exact commands, why Windows SmartScreen
warns today, and the [SignPath Foundation](https://signpath.org/) code signing
Datara uses are in the [signing policy](docs/signing-policy.md).

The application also checks GitHub Releases for a newer version and shows an
in-app notice with the new version, a link and, when it can read it, the digest.
That check is an outbound call to `api.github.com` from your machine; the
application never downloads, installs or runs anything by itself.

## Privacy

Datara is local-first: your data and your profile stay on your machine, and the
only outbound calls are to the LLM provider you configure and a fail-soft update
check against GitHub. What is sent, what is never sent, and the per-session and
per-file privacy levels are documented in the
[privacy policy](docs/privacy.md).

## Author

**Daniel De los Ríos**

Multimedia Engineer & Full Stack Developer focused on software engineering, AI
integration, and data-driven applications.

- [LinkedIn](https://www.linkedin.com/in/daniel-rios-dev)
- [Portfolio](https://portafolio-personal-sage.vercel.app)
- [GitHub](https://github.com/Dandlrt09)

## License

Datara is open source under the [MIT License](LICENSE).

You may use, copy, modify, and redistribute it, including commercially, as long
as the copyright notice and this permission notice stay with the software. It is
provided without warranty of any kind.

Until 1 December 2026 the source was distributed under the Functional Source
License 1.1, MIT Future License (FSL-1.1-MIT); those versions remain available in
the history under that license. This version, and every one after it, is MIT.