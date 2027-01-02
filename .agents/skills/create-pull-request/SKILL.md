---
name: create-pull-request
description: "Use to draft, open, or update a Mountain Runners pull request. Catalan cues: redacta la PR, redacta la descripció, obre la PR, obre el pull request, actualitza la descripció de la PR."
metadata:
  version: "1.1.0"
---

# Create a pull request

## Activation Contract

Draft a Catalan title and description for one Mountain Runners work unit. Use the
[description template](references/description-template.md) to give reviewers
observed evidence, actual check results and remaining gaps.

## Hard Rules

- Follow [AGENTS.md](../../../AGENTS.md#git-and-review) for worktrees, commits
  and approval. Target `main`. Never merge, enable auto-merge or deploy.
- Publish only with explicit approval in the current conversation for the
  operation and target. Do not treat permission to draft, commit or push as
  permission to open or edit a PR, or permission to open a PR as permission to push.
- Use sanitized fixtures and attachments only. Never publish secrets, personal
  data or local file paths. Never claim a check that was not run.

## Decision Gates

| Request | Action |
| --- | --- |
| Draft or revise wording only | Prepare the text locally. Do not create or edit a PR, upload attachments, commit or push. |
| Open a PR | Verify that the remote head branch points to the intended commit. If not, do not create the PR. Push only if separately authorized, then check the remote head again. |
| Update a PR | Verify the repository, PR number and head. Start from the current published body. Preserve unrelated edits and uploaded asset URLs. |
| Push only | Do not edit the PR. If its body needs refreshing, prepare the draft and report it. |

## Execution Steps

1. Inspect the work unit and the base-to-head diff. For an existing PR, use
   GitHub's PR diff rather than comparing against a possibly stale local `main`.
   Create a unique local file with `mktemp "${TMPDIR:-/tmp}/mountain-runners-pr.XXXXXXXX"`
   and use its returned path as `body_file`. Never add it to the repository.
2. Write the title and body using the [description template](references/description-template.md).
   Use the [evidence matrix](references/evidence-matrix.md) for all applicable
   change types. Keep enough evidence to establish each result, without duplication.
3. Preview in a Markdown viewer. Check links as the reviewer will see them on
   GitHub, not relative to the worktree. If the body uses Mermaid, use a viewer
   that renders Mermaid and check light and dark themes. If you cannot preview,
   report that limitation and check the rendered body after authorized publication.
4. If authorized to publish, verify the `rboixaderg` account and the target. Stop
   if the account differs. Set `head_branch` to the verified remote branch, or
   `pr_number` to the verified number. Use the account per command; never run
   `gh auth switch` or print or store the token.

   ```sh
   GH_TOKEN="$(gh auth token --user rboixaderg)" gh api user --jq .login
   ```

   Run only the authorized alternative:

   - **Create**: `GH_TOKEN="$(gh auth token --user rboixaderg)" gh pr create --repo rboixaderg/mountain-runners --base main --head "$head_branch" --title "$title" --body-file "$body_file"`
   - **Edit**: `GH_TOKEN="$(gh auth token --user rboixaderg)" gh pr edit "$pr_number" --repo rboixaderg/mountain-runners --body-file "$body_file"`. Add `--title "$title"` only if a title change is authorized.

5. For media, use `--attach "$file"` once per file on GitHub.com with gh v2.99.0
   or later. An image reference to a temporary file is only for the upload;
   GitHub CLI rewrites matched references in the published body, not in the local
   body file. For a `--body-file`, relative attachment references resolve from
   its directory first, then the working directory. Check screenshots and videos
   before attaching them.
6. Re-read the remote body with `gh pr view "$pr_number" --repo
   rboixaderg/mountain-runners --json body --jq .body` using the same account.
   Check the current content, asset URLs and absence of local paths. A nonzero
   upload result can still leave a created or edited PR. Before any authorized
   retry, find the existing PR and re-read its body. If a failed attachment left
   a local path, remove or replace it with an authorized edit. Report any path
   you cannot remove. Use the remote body as the starting point, keep successful
   URLs and attach only the missing files.

## Output Contract

- For a draft, return the title and body or the local draft path. Say that
  nothing was published.
- For a published change, return the PR URL and report any unchecked rendering
  or missing attachments. Describe the whole PR after each authorized edit, not
  a commit log or a list of changes since the last review.

## References

- [Description template and title rules](references/description-template.md)
- [Evidence matrix](references/evidence-matrix.md)
- [Mermaid patterns](references/mermaid-patterns.md)
- [Illustrative Catalan evidence](references/evidence-examples.md)
