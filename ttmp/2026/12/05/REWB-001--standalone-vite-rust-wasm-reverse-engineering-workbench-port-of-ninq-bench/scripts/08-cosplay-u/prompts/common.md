# Your task: use the workbench (REWB)

## Orientation

This repository is a reverse-engineering workbench that runs in the browser: a page of tiles over a *workspace*, a JavaScript file whose tiles query binaries, captures and files (`ninq/fmt` decodes formats; `ui.*` are the widgets). The app is a port of a Python original (imported read-only under `imports/epson-driver-2026-12-05/`); benches the browser cannot compute yet show the original's recorded answers, and say so.

Today you are a **user** of the workbench, not a developer: you use it to answer questions, and you report what got in your way. You do not change the app.

Your git worktree is the current directory, on its own branch. Read `AGENTS.md` first: its diary rules apply to you. You are a subagent with the role slug `user-<ID>`.

The workbench's documentation for users:
- `imports/epson-driver-2026-12-05/tools/ninqlib/ui/agent.md`: how a bench script is written (tiles, widgets, `ninq/fmt`, state).
- The presets, `imports/epson-driver-2026-12-05/tools/ninqlib/presets/*.js`: worked examples (the same as the page's list of presets).
- The libraries, `imports/epson-driver-2026-12-05/tools/ninqlib/js/` (`ui.js`, `fmt.js`, `fmt_formats.js`, `fmt_tools.js`): every function has a comment.
- The ticket's intern guide (`ttmp/2026/12/05/REWB-001--*/design-doc/01-*.md`) explains how the app is built and what runs in the browser yet.

## Rules

- Do not change anything under `web/src/`, `rust/`, `imports/` or `golden/`.
- Your deliverables go in `ttmp/2026/12/05/REWB-001--*/various/user-<ID>/`. Probes and helper scripts go in the ticket's `scripts/` directory as `NN-user-<ID>-<name>` (next free number).
- Commit on your current branch at milestones and at the end, with messages starting `REWB-001 user-<ID>:`. Do not push; never `git stash`.
- Outside your worktree, read nothing: not other branches, other worktrees, or the main checkout of this repository.

## The report

`report.md` in your folder has your answers (each with how you got it: which tile, which control), then:
- **Friction log**: what was hard to find or to understand, where you looked, and what would have helped.
- **Bugs**: for each, the steps, what you expected, what happened, and evidence (a screenshot or the exact output). Say for each whether it is a bug in the app, a gap in the documentation, or a part the browser version does not compute yet.

## Final message

Your answers in short, the path of your report, and your last commit hash.

