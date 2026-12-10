# Changelog

All notable changes to Datara are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.2.4] - 2026-12-10

### Added

- The Historial screen is a list plus a detail card: files, rows, columns, the
  created date, the origin chat and a real preview of the stored messages, so an
  analysis can be judged without opening it. The heading says Historial and the
  section says chat, never conversation.

### Changed

- The shell is responsive. At 1024px and up nothing changes; between 768 and
  1023px the sidebar becomes the 64px icon rail; below 768px navigation is an
  off-canvas drawer under a 56px top bar.
- Chat is full-bleed. The 24px frame that showed as black bands around the chat
  now applies only to Archivos, Historial and Ajustes, and below 1024px the chat
  list is an overlay drawer under the chat header, so opening it never reflows
  the conversation.

### Fixed

- Each drawer closes when its own layout asks: navigating, selecting a session or
  leaving its breakpoint no longer leaves an overlay covering the screen, and
  Escape closes the drawer that owns the focus instead of two layers at once.
- The chat list no longer stays open over the conversation a selected session
  just opened, and the chat header no longer renders an empty heading.

## [0.2.3] - 2026-12-09

### Fixed

- The Archivos session filter is a native dropdown again: `Todas` first and
  selected, then one option per session. Choosing a session shows only that
  group, already expanded, and hides `Ocultar todo`; `Todas` restores every group
  with the most recent one open. The unreviewed text search is gone.
- Clicking the upload destination inside the dropzone no longer opens the OS file
  picker, so the destination is usable again. The rest of the dropzone still opens
  the picker, and the zero-session `Crear un chat` action carries the same guard.

## [0.2.2] - 2026-12-09

### Changed

- Repainted the Files screen onto Dark Cockpit: a fixed table grid, a six-lane
  actions cell with Hojas, Perfil and Renombrar moved into the shared row menu,
  the exposure meter fused to the privacy select, and the format and dropzone
  icons.
- The `Tamaño` cell now measures each file against the upload limit the server
  resolves and writes that limit next to the size; `GET` and `PUT /api/settings`
  expose `max_upload_bytes`. A limit that is absent or non-positive reads as
  unknown, never as the 100 MB default.
- Grouped the file list by chat session behind collapsible headers with an exact
  file count, with its own tool row (`Ver sesión:` search plus a conditional
  `Ocultar todo`) and the upload destination inside the dropzone. Each group
  paginates on its own real `has_more`.

### Fixed

- The `Tamaño` cell stayed a table cell, so a row grown by an open Perfil or
  Hojas panel no longer shows the page background as a black band under it.
- New sessions are named in neutral Spanish (`Chat nuevo`) instead of the English
  `New chat`, including in the new session group headers.

## [0.2.1] - 2026-12-04

### Fixed

- The type scale's `line-height` carries its unit. In CSS a bare number means a
  multiple of the font size, not pixels, so the repainted dialogs rendered one
  line of copy per screen; tests now pin the unit.

## [0.2.0] - 2026-12-04

### Added

- Dark Cockpit design tokens and a motion layer that collapses under
  `prefers-reduced-motion`, the foundation for the repaint.

### Changed

- Repainted the chat: the sessions sidebar, one per-row actions menu
  (rename/delete) instead of always-visible controls, a composer trigger, and a
  labelled streaming status instead of a bare `...`.
- Collapsed the executed-code block behind a toggle and gave table and chart
  artifacts an `Expandir` dialog.
- Repainted the surfaces that open from the chat — the privacy panel,
  save-analysis dialog, sheet picker and crossing panel — and themed the artifact
  table and the Plotly charts.
- Named the app shell's screens and the guided tour in Spanish.

### Fixed

- The streaming status and the assistant message no longer render side by side
  when an artifact arrives before the first token, and the artifact dialog always
  has an accessible name.
- The delete confirmation stays open through a failed request and shows the
  failure inside the dialog.
- The privacy panel no longer asserts a session level — or offers the outgoing
  summary — while its first read is loading, failed or offline.
