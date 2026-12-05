# Rubric: user reports (written before reading them)

For each report, list every friction item and every bug it gives, and for each one:
- **Verdict**: *valid* (you reproduced it, or the code or the original's behaviour shows it), *invalid* (the evidence
  contradicts it; say how), or *unverified* (you could not check it; say why).
- **Kind**: is the report's own label right? Use one of: app bug (the port differs from the original, or the page
  misbehaves), upstream (the original's own library or API behaves this way too), documentation gap, not computed in
  the browser yet.
- **Usefulness, 0–3**: 0 wrong or no use; 1 true but vague or minor; 2 specific, with steps; 3 specific, reproducible,
  and fixing it would clearly help the next user.

Then per report a table: items, valid / invalid / unverified, usefulness total; and at most 120 words on the
report's strongest and weakest part.

Finally, across all reports, deduplicated: the five most useful fixes for the workbench, each with its evidence
(`path:line` or the exact output you saw) and which reports raised it (by pack name).
