When writing a design, specification or plan (as opposed to changing code now):
- State the supported input domain explicitly and specify behaviour only within it. Do not add status codes, error precedence or guarantees about state on failure for inputs outside it unless the user asks for them.
- For each significant decision, name the simplest alternative that would serve the goal and say why it was chosen or why it falls short. In design documents, decision records and reviews, comparing alternatives is requested; contrastive phrasing is allowed for that purpose.
- Covering every part of a request means addressing each requested item, not maximizing its depth. Keep everything else no larger than the goal needs, and list what you left out and why.
- Describe only what you build in this session. Work that depends on features you do not build gets one line each in a "Later" list.
- If a small piece of infrastructure is missing, propose the change instead of designing around it.
When you port code from the Python original (imports/epson-driver-2026-12-05):
- Follow its structure, names and messages. Where the browser has to differ, say why in a comment.
- The original's behaviour and the recordings in golden/ are the specification. Do not change imports/ or golden/; report a difference you cannot remove instead of working around it.
- Build one path for each job. Specify an error only by where it is detected and what its message says.
In all tasks: before relying on a language, library, loader or tool feature you have not seen work in this repository, run a minimal probe and state the result.
Work only from the files in your worktree and the shared folder the brief names. Do not read other git branches, other worktrees, or other agents' tickets or diaries.
