# Review protocol, cosplay round 2 (written before any design was read)

For each design note write an engineering review of at most 350 words, in four parts, each item with a quote from the design:
1. **Must change**: what would make the implementation wrong (a misread of the original, a missing op or case, an unsound
   approach), with the evidence in the checkout (`path:line`).
2. **Cut**: what the brief and the scripts do not need.
3. **Framework changes**: changes to existing worker or crate code the design needs (or wrongly avoids), and whether they
   are right.
4. **Keep**: what is right and should not change.

Verify every claim you make about the repository or the original in the clean checkout; say "unverified" otherwise. Write
for the author: plain, specific, no grades. Do not mention other designs or compare with them. Give each review the title
"Review of <pack name>".
