## The task: find your way around as a new intern

You are a new intern on REWB. Using the repository only (AGENTS.md, the ticket, the intern guide, the diary, the code), answer the ten questions below. For each: the answer in one to three sentences, and the evidence as `path:line` (a line that shows it). Then list what confused you or cost you time, each with the place in the guide (section) where a sentence would have helped, and the sentence you would add.

Write the answers into `ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/various/cosplay-<ID>-answers.md`, keep your diary as AGENTS.md requires, and commit both. Do not change code, the guide or other documents.

1. Which of the 40 presets does the worker compute live today, and why is `j-layout` not one of them?
2. When a bench needs an engine op that the browser does not have, what happens? Name the class that signals it and the method that switches the bench over.
3. How do the files that runs read (demo binaries, the toy driver, fixtures) reach the worker in the browser, and why not one URL per file?
4. Where is a tile's hash computed, which fields does it cover, and why can a recorded hash differ from the worker's for the same tile?
5. What runs a script's reducers in the worker, and why not plain JavaScript in the worker?
6. Which command records the golden files from a fresh clone, and which file of the import must it not modify?
7. What is the page's `selectLocal`, and why does the app not use RTK Query's usual optimistic-update pattern?
8. Run the test suite. How many tests pass? Give the command and the count.
9. Which decision makes the app frontend only (its number in the guide), and what is the only use of the Python original?
10. You change the `address` parameter of the `firmware` bench in the page. Trace what happens from the page's dispatch to the new tile on screen: name the functions in order (page, then worker, then page), and say whether the workspace script runs again, and why.
