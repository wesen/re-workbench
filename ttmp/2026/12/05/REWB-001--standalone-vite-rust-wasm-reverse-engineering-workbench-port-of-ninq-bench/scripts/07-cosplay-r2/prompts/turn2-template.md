## Turn 2: revise, then implement

A reviewer read your design note in a clean checkout of your base commit and wrote the review below. Reviewers can be wrong: before you act on a "must change" item, check it against the original (or record what the original does), then follow it or say why not.

---

{{REVIEW}}

---

Now:
1. **Revise.** Add a section "Revision after review" to your design note (at most 300 words): what you accept, what you reject and why, and what changes in the plan.
2. **Implement** the revised design. Keep diary steps as you go, as AGENTS.md says: one per milestone, written when you reach it (in turn 1 every cell's diary was written only at the end). Record failures with the exact command and error text.
3. **Test** against answers recorded from the original: commit the recorder and its recordings with the tests that read them.
4. **Validate** before your last commit: `npx tsc -b` clean, the whole suite (`npx vitest run`) passing{{RUST}}.
5. **Commit** on your branch at coherent boundaries (`REWB-001 cosplay-<ID>: …`). Do not push; never `git stash`.

Final message: what you built, the files, your checks with their results, what you left out, and your last commit hash.
