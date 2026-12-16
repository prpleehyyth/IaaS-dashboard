---
trigger: always_on
description: "Anti Slop (antislop): UI, copywriting, accessibility, mobile layout, and code comment quality filter."
---

<!-- antislop:start -->
## antislop

Apply antislop **only** when the task generates, edits, or reviews UI, web pages, user-facing copy, or code comments. For backend, data, infrastructure, or test-only work without a UI/copy/comment surface, do not load or apply antislop and do not ask the mode question.

Before starting any UI, web, copy, or code comment work:
1. Read the full core specification at `.agent/antislop-core.md` (in full—do not skip Part 2 Hard Gates, Part 3 Liveliness Toolkit, or the Delivery Gate; read in chunks if needed so nothing is truncated).
2. If optional skill folders exist alongside it (`.agent/skills/antislop-*/SKILL.md`), also read the relevant skill for the task (`antislop-ui`, `antislop-copywriting`, `antislop-human`, `antislop-layoutmobile`, `antislop-code`, `antislop-pixel`).
3. Follow the core's **"Two Usage Modes"** section in strict order: explicit session instruction first, then global preference (`~/.config/antislop/settings.json`), then ask (`During` vs `After`). A session instruction always wins.
   - Only an explicit choice of antislop `during` or `after` selects a session mode. A request to review, audit, or avoid file edits does not select a mode; read the global preference in that case.
   - For a resolved mode, announce `antislop active: <mode> (session override).` or `antislop active: <mode> (global preference).` once (at the start of the final answer for read-only tasks; before the first edit for editing tasks).
   - If the mode is unresolved, ask `during` vs `after` and end the response; wait for the answer before any UI review, planning, or edits.
4. Respect the three mandatory steps in both modes: settle direction before building (R-37), ask before creating any asset (R-23), and run the Delivery Gate before delivering.
<!-- antislop:end -->
