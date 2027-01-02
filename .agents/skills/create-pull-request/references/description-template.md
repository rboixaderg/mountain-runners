# Pull request title and description

## Title

Use the [specification convention](../../../../docs/specs/README.md#seguiment-i-actualització)
to identify one work unit. Use a concise, lowercase Catalan imperative. Use a
Conventional Commit type accepted by `commitlint.config.mjs` and
`.github/workflows/pr-title.yml`.

Use a range such as `t1-t5` only if the specification groups those tasks in one
PR. Keep the specification's task identifier in the body even if the scope uses
a different number format. For example, `MS-01` uses `member-services-t1` in the
title. When no specification is required, use `type(scope): resum breu`.

## Description

Start with the specification. List the tasks and acceptance criteria covered,
using their identifiers in the specification, and name any criteria left open.
Use an absolute GitHub Markdown link. Link to `main` for an unchanged
specification; if it changes in the PR, link to the **full head commit SHA** that
contains the reviewed version. In a local draft, mark that link as pending if
the commit is not available on GitHub yet. Verify it before publishing.
Illustrative Markdown for an unchanged specification:

```md
Especificació: [Serveis de socis](https://github.com/rboixaderg/mountain-runners/blob/main/docs/specs/member-services.md) · Tasca: MS-01 · Criteris coberts: 1 i 2; pendents: 3–6
```

If no specification applies, explain why in one line using the
[specification rules](../../../../docs/specs/README.md#quan-cal-especificació).
For example: `No requereix especificació: és una entrada editorial dins del model vigent.`

Use these sections in order. Omit only sections that do not apply.

1. **Motivació**: state the problem or need.
2. **Canvis**: describe what changed, decisions and non-obvious effects. State
   whether each area listed in [CONTRIBUTING.md](../../../../CONTRIBUTING.md#pull-requests)
   is affected: public content, data models, security, deployment and the future
   chat service. A single sentence can cover all unaffected areas.
3. **Evidència**: show the observable result. Compare the same input where possible.
   Use the [matrix](evidence-matrix.md) and collapse long details with `<details>`.
   Use [Mermaid](mermaid-patterns.md) if a flow is hard to follow in prose. A diagram
   explains the flow; it does not prove execution.
4. **Verificació**: record the exact commands, observed results, failing or skipped
   checks and any remaining gap. Say why a check is missing and how to verify it.
5. **Complexitat de revisió**: name the area and approximate size in one line.
   Include the ODD risk line when used for the work.
6. **Rollback**: state how to undo the change. For released artifacts, link the
   [release rollback procedure](../../../../docs/operations/web-and-releases.md#reversió-rutinària-interna).
7. **Revisió**: name the review performed, its verdict and open findings. If no
   review was done, say so plainly.
8. **Desplegament manual**: include only if maintainers need manual steps. Link
   the component procedure in [operations](../../../../docs/operations/README.md).
   The approved pipeline deploys the web after merge.
