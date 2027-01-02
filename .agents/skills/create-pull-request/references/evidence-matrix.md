# Evidence by change type

Read the whole PR diff. Consider every matching row and use the smallest set of
observations that establishes the outcome. Reuse evidence across rows. When a
route or operation is new, show its absence on the base if relevant, then show
its result on the head. Do not invent a comparable baseline.

| Change | Show in Evidència |
| --- | --- |
| UI or public page | Follow the [quality gate](../../quality-gate/SKILL.md) for routes, viewports and required evidence. For visual or responsive changes, capture the same route, locale and content on desktop and mobile before and after where comparable. For text-only changes, show the rendered text if it establishes the outcome. Use video only when motion matters. |
| Editorial content (events, news, blog) | Show affected content and publication state. Use rendered excerpts for a public change, or evidence that a draft is absent from the public build and sitemap. Include the relevant YAML fields when they explain the result. |
| Routes, navigation or content model | Before and after route or sitemap lists, canonical, `hreflang` or redirect changes, and the field or relationship diff of the content schema. Add a diagram when the change is hard to follow in prose. |
| SEO, metadata or structured data | The same page before and after with the relevant HTML in code blocks: `title`, canonical, `hreflang`, Open Graph and JSON-LD; include the sitemap and `robots.txt` when affected. |
| Build contracts, `tools/` scripts and edge output | The same command and input before and after, with exit code, stdout, stderr or built files. When validation or authorization changes, add a scenario table with accepted, rejected and default branches and their side effects. |
| Server, preview, release or agent tooling | Before and after operational output for the same request or command, with status or exit code, the observed side effects and their absence on rejection. Add a sequence, schema diagram or directory layout only if it clarifies a changed flow or stored state. Sanitized fixtures only. |
| Documentation only | The old and new guidance on a concrete example, plus the links, paths and document checks verified. Do not invent runtime results or force an unrelated diagram. |
| Bug fix | Reproduction on the base and the result on the head with the same input: command, URL, request or rendered output, with the observed results on both sides. |
| Performance budgets | Comparable Lighthouse measurements for base and head. Keep routes, viewport, build settings and environment constant. Link to the [quality gate](../../quality-gate/SKILL.md) and [budgets](../../../../tools/lighthouse/budgets.json). Use the median of several runs when a metric is variable. |

Choose the least costly test level that proves the change in
[docs/testing-strategy.md](../../../../docs/testing-strategy.md). Use sanitized
fixtures; omit credentials, tokens and personal data. If a result is missing,
name the gap, why it is missing and how to verify it. A diagram explains a path;
it does not prove execution.
