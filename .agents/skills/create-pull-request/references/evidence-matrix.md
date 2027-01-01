# Evidence by change type

Read the whole diff against `main`. Apply **every** matching row, not just the
first. One diagram pair, screenshot set or command output can cover several rows
if it shows every relevant change.

| Change | Show in Evidència |
| --- | --- |
| UI or public page | Before and after screenshots of the same route, locale and content at desktop (1280x720) and mobile (320x720). Include the 404 template when it changes, and a short video only when motion matters. Follow the representative routes in the [quality gate](../../quality-gate/SKILL.md). |
| Editorial content (events, news, blog) | The rendered result before and after for the affected routes and locales, the changed YAML fields and the publication state. Confirm that drafts stay out of the public build and sitemap. Compare old and new content with the same input. |
| Routes, navigation or content model | Before and after route or sitemap lists, canonical, `hreflang` or redirect changes, and the field or relationship diff of the content schema. Use before and after diagrams when a path or dependency changes. |
| SEO, metadata or structured data | The same page before and after with the relevant HTML in code blocks: `title`, canonical, `hreflang`, Open Graph and JSON-LD; include the sitemap and `robots.txt` when affected. |
| Build contracts, `tools/` scripts and edge output | The same command and input before and after, with exit code, stdout, stderr or built files. When validation or authorization changes, add a scenario table with accepted, rejected and default branches and their side effects. |
| Server, preview, release or agent tooling | Before and after operational output for the same request or command, with status or exit code, the observed side effects and their absence on rejection. Use a sequence diagram for call order and a before and after ER diagram or directory layout for stored state. Sanitized fixtures only. |
| Documentation only | The old and new guidance on a concrete example, plus the links, paths and document checks verified. Do not invent runtime results or force an unrelated diagram. |
| Bug fix | Reproduction on the base and the result on the head with the same input: command, URL, request or rendered output, with the observed results on both sides. |
| Performance budgets | Comparable mobile Lighthouse measurements (390x844) over the same routes and build, with units, workload and environment. State the [quality gate](../../quality-gate/SKILL.md) thresholds and the budgets in `tools/lighthouse/budgets.json`, and use the median of several runs when a metric is variable. |

Choose the least costly test level that proves the change in
[docs/testing-strategy.md](../../../../docs/testing-strategy.md). Use sanitized
fixtures; omit credentials, tokens and personal data. If a result is missing,
name the gap, why it is missing and how to verify it. A diagram explains a path;
it does not prove execution.
