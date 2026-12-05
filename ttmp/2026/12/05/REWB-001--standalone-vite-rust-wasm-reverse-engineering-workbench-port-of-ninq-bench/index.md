---
Title: Standalone Vite + Rust/WASM reverse-engineering workbench (port of ninq bench)
Ticket: REWB-001
Status: active
Topics:
    - frontend
    - wasm
    - rust
    - reverse-engineering
    - binary-formats
    - architecture
    - vite
DocType: index
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://imports/README.md
      Note: What was imported from the zip and why
    - Path: repo://ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/design-doc/01-intern-guide-architecture-analysis-and-implementation-plan-for-the-standalone-vite-rust-wasm-workbench.md
      Note: The intern guide (main deliverable)
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-05T14:03:04.783240918-05:00
WhatFor: ""
WhenToUse: ""
---

# Standalone Vite + Rust/WASM reverse-engineering workbench (port of ninq bench)

## Overview

Turn the `ninq` reverse-engineering bench (a browser page served by a Python server that runs
QuickJS scripts over a Python binary-analysis engine) into a frontend-only Vite-built web app with
no backend (decision D12): the server's role moves into a Web Worker, scripts keep running in QuickJS (compiled to WASM), and
object-format parsing, disassembly and the analysis core move to Rust compiled to WebAssembly.

Status: the guide is written; P0 is done and P1 is in progress (Section 20 of the guide states each phase; `tasks.md` lists what is open).

- Guide: [design-doc/01-intern-guide-…](./design-doc/01-intern-guide-architecture-analysis-and-implementation-plan-for-the-standalone-vite-rust-wasm-workbench.md)
- Diary: [diary/01-investigation-diary.md](./diary/01-investigation-diary.md)
- Probes: `scripts/01-wasm-feasibility/`, `scripts/02-reducer-purity/`
- Imported sources: `imports/epson-driver-2026-12-05/` (see `imports/README.md`)

## Key Links

- **Related Files**: See frontmatter RelatedFiles field
- **External Sources**: See frontmatter ExternalSources field

## Status

Current status: **active**

## Topics

- frontend
- wasm
- rust
- reverse-engineering
- binary-formats
- architecture
- vite

## Tasks

See [tasks.md](./tasks.md) for the current task list.

## Changelog

See [changelog.md](./changelog.md) for recent changes and decisions.

## Structure

- design/ - Architecture and design documents
- reference/ - Prompt packs, API contracts, context summaries
- playbooks/ - Command sequences and test procedures
- scripts/ - Temporary code and tooling
- various/ - Working notes and research
- archive/ - Deprecated or reference-only artifacts
