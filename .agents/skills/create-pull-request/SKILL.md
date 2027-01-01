---
name: create-pull-request
description: Use when opening or updating a pull request of the Mountain Runners repository. Catalan cues include "obre el pull request", "obre la PR", "redacta la PR", "redacta la descripció" and "actualitza la descripció de la PR".
metadata:
  version: "1.0.0"
---

# Create a pull request

Open or update one pull request with a Catalan title and a review description
that is accurate and easy to understand without reading the code: the problem,
what changed, the evidence that proves it, the checks actually run and what
remains unverified. Link the rules owned by other documents instead of copying
them: [docs/specs/README.md](../../../docs/specs/README.md),
[docs/testing-strategy.md](../../../docs/testing-strategy.md), the
[quality gate](../quality-gate/SKILL.md) and
[docs/operations/](../../../docs/operations/README.md).

## Before writing

1. Follow the Git rules in
   [AGENTS.md](../../../AGENTS.md#git-and-review): make the change in a
   dedicated worktree under `.worktrees/<name>/` created from the latest `main`,
   never stage files from `.worktrees/`, and leave the primary worktree clean.
   Do not create commits unless the user asked for them. Never merge, never
   enable auto-merge and never deploy: the merge and the pipeline stay
   human-owned.
2. Confirm that the pull request targets `main`.
3. Choose the title format from
   [docs/specs/README.md](../../../docs/specs/README.md#seguiment-i-actualització).
   It identifies exactly one work unit and uses the Conventional Commit types
   allowed by `commitlint.config.mjs` and `.github/workflows/pr-title.yml`:
   `feat`, `fix`, `docs`, `refactor`, `test`, `build`, `ci`, `chore` and
   `security`.
   - Phase task `TN.M`: `type(phase-N-tN.M): resum breu`.
   - Standalone specification task `TM`: `type(<spec>-tM): resum breu`, where
     `<spec>` is the file name without `.md` or the short prefix declared by the
     specification. A grouped scope such as `t1-t5` is allowed.
   - Defining or updating only a specification: `docs(specs-phase-N): resum breu`
     or `docs(specs-<spec>): resum breu`.
   - Changes that need no specification: `type(scope): resum breu`, where
     `scope` names the affected area.
   Write the summary in lowercase Catalan as a concise imperative (`afegeix`,
   `corregeix`, `documenta`, `actualitza`) and describe only the work in this
   pull request.

## Build the description

Write the body in Catalan in `"$TMPDIR/pr-body.md"`, a temporary file outside
the repository. Never add a body file to the repository.

Start with the specification line:

- When the work belongs to a phase or feature specification, link it and state
  the covered criteria, for example
  `Especificació: docs/specs/<file>.md — tasques ... · criteris coberts: S1, S3`.
  Use a relative link that resolves in the worktree. List the tasks and
  acceptance criteria (`S#` or the criterion identifiers the specification uses)
  that this pull request covers, and name any criterion it leaves open.
- When no specification applies, say why in one line using the categories in
  [Quan Cal Especificació](../../../docs/specs/README.md#quan-cal-especificació),
  for example `No requereix especificació: és una entrada editorial dins del
  model vigent.` or `No requereix especificació: corregeix un comportament ja
  especificat.`

Then use these ordered sections and delete the ones that do not apply:

1. **Motivació** — the problem or need, not the solution.
2. **Canvis** — what changed, the decisions taken and the non-obvious effects.
   Include the operational impact notes required by
   [CONTRIBUTING.md](../../../CONTRIBUTING.md#pull-requests) when applicable:
   public content, data models, security, deployment and the future chat
   service. State explicitly when an area is unaffected if the change touches a
   related boundary.
3. **Evidència** — the proof produced by the evidence matrix below.
4. **Verificació** — the checks actually run and how, with exact commands and
   observed results, for example `pnpm check:local`, `pnpm test:e2e`,
   `pnpm test:server`, `pnpm test:a11y` and `pnpm lighthouse`, plus any focused
   test. Include failures, skipped parts and checks not run. Keep commands here,
   not in Evidència.
5. **Complexitat de revisió** — one line with size and the number or area of
   files, for example `Petita: 5 fitxers a apps/web/src`. When the change closes
   with an ODD risk line, append it as `Risk: item N (reason)` or `Risk: none`.
6. **Rollback** — how to undo the change: revert the commit or pull request, and
   for released artifacts follow the rollback procedure in
   [docs/operations/web-and-releases.md](../../../docs/operations/web-and-releases.md#reversió-rutinària-interna).
7. **Revisió** — what the
   [spec-implementation-review](../spec-implementation-review/SKILL.md) review
   checked and what remains open, with its verdict and findings; name
   `code-verify` if that was the review used. When no review was done, say so
   plainly.
8. **Desplegament manual** — include only when the change needs manual steps on
   a maintainer-controlled machine, such as updating the private agent or the
   release and preview tooling, linking to
   [docs/operations/](../../../docs/operations/README.md). The web deploys
   through the pipeline after merge, so normally delete this section.

## Evidence

Apply **every** matching row of the
[evidence matrix](references/evidence-matrix.md). One piece of evidence can
cover several rows, and overlapping evidence is combined, not repeated. For
public pages, follow the representative routes, viewports, thresholds and
required evidence in the [quality gate](../quality-gate/SKILL.md).

- Lead with the observable result. Show the same input before and after, and
  separate observed results from examples.
- Keep commands in Verificació and collapse long supporting details with
  `<details>`.
- Use the [Mermaid patterns](references/mermaid-patterns.md) for paths and
  flows. A diagram explains a path; it does not prove execution.
- Use sanitized fixtures only. Never include credentials, tokens, real secrets
  or personal data.
- When part of the change could not be verified, say which part, why and what
  would verify it. Never claim a check that was not run.

The [Catalan examples](references/evidence-examples.md) show the expected
wording; they are illustrative and never real test output.

## Preview before publishing

Preview the rendered Markdown and diagrams when possible, for example with
`gh markdown` or a local Markdown preview. Check that a reviewer can understand
each functional change without reading the code, compare the before and after,
and identify what remains unverified. Fix broken diagrams, tables and
attachments, and make sure every diagram fill carries an explicit text `color`
with at least 4.5:1 contrast. Keep every relative Markdown link valid against
the worktree. If preview is unavailable, say so and check the published body
instead.

## Publish or update

This repository uses the `rboixaderg` GitHub account (any folder outside
`DevelopStradivariusAi`). Verify the account before publishing:

```sh
GH_TOKEN="$(gh auth token --user rboixaderg)" gh api user --jq .login
```

Pass `GH_TOKEN` per command, never run `gh auth switch`, and never print or
store the token.

Create or update the pull request with `--body-file "$TMPDIR/pr-body.md"`:

```sh
GH_TOKEN="$(gh auth token --user rboixaderg)" gh pr create --base main --title "<títol>" --body-file "$TMPDIR/pr-body.md"
GH_TOKEN="$(gh auth token --user rboixaderg)" gh pr edit <number> --body-file "$TMPDIR/pr-body.md"
```

Attach images with `--attach "<file>"`, repeated per file: it needs gh v2.99.0
or later and works on GitHub.com only. gh uploads the referenced local file and
rewrites the reference to its URL. Re-read the body after the command
(`gh pr view <number> --json body --jq .body`) and confirm that no local path
remains (`/var/folders/…`, `$TMPDIR/…`). If an upload failed, re-run
`gh pr edit` with the missing `--attach`.

After each push, refresh the description with `gh pr edit --body-file` so it
describes the current state of the whole pull request. Do not add a commit log
or a «canvis des de l'última revisió» list.
