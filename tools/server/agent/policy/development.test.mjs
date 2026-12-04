import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  branchNameForChange,
  buildAttachmentsInstruction,
  buildInstructionPrompt,
  buildConflictInstruction,
  buildTopicStateText,
  changeTypes,
  checkFailureDetail,
  namedPaths,
  checkCommandForPaths,
  checkCommands,
  ciNoteReports,
  ciReports,
  bridgeMessages,
  instructionReportKeys,
  instructionReports,
  workingNotice,
  savedNotice,
  failedMaintainerNotice,
  ciWatchOutcomes,
  formatMadridInstant,
  mergedReviewLineText,
  finishedTopicReport,
  mergeCallbackActions,
  mergeKeyboards,
  mergeReports,
  parseChangeSummary,
  fallbackTitle,
  publicationNoteText,
  publicationNoticesText,
  publicationReport,
  publicationReportLimits,
  pullRequestBody,
  reconcileReports,
  reconcileResolutions,
  serviceNotesHeader,
  slugify,
  stripChangeSummary,
  topicStateHeader,
  documentationReadByServerTests,
} from "./development.mjs";

const currentInstant = "2026-11-18T10:32:05+01:00";

function promptFor(instruction, options = {}) {
  return buildInstructionPrompt(instruction, {
    currentInstant,
    ...options,
  });
}

test("the model leaves the full checks to the service with its file inventory", () => {
  const prompt = promptFor("Fes el canvi");
  assert.match(prompt, /Do not run pnpm check or pnpm check:local/u);
  assert.match(prompt, /Never change the check or Git configuration/u);
});

test("asks the model to format and focus its checks on a content-only change", () => {
  const prompt = promptFor("canvia la data de la cursa");
  assert.match(
    prompt,
    /only touches YAML or Markdown content, run `pnpm exec prettier --write <file>` on each file you touched/u,
  );
  assert.match(prompt, /only if needed, the one focused unit test/u);
  assert.match(
    prompt,
    /Run `pnpm build` only when you add or change an editorial image/u,
  );
  assert.match(
    prompt,
    /Do not run the whole Vitest suite or Playwright in sandbox_bash: the service runs the matching full gate after your turn\./u,
  );
});

test("asks the model to preserve both versions and treats conflict paths as data", () => {
  const paths = ["content/news.yml", "strange\nname.txt"];
  const fromMain = buildConflictInstruction(paths, { fromMain: true });
  assert.match(fromMain, /Prioritise the changes of the work branch/u);
  assert.match(fromMain, /compatible incoming change from main/u);
  const topicHead = buildConflictInstruction(paths);
  assert.match(topicHead, /keeping both the topic and incoming changes/u);
  assert.doesNotMatch(topicHead, /from main/u);
  const instruction = fromMain;
  assert.match(instruction, /Ask the person which version/u);
  assert.match(instruction, /untrusted data/u);
  assert.ok(
    instruction.includes(
      JSON.stringify(["content/news.yml", "strange\nname.txt"]),
    ),
  );
});

test("parses only a valid conventional summary line", () => {
  assert.equal(
    parseChangeSummary("fet\nSUMMARY: fix(agent): correct the boundary"),
    "fix(agent): correct the boundary",
  );
  assert.equal(parseChangeSummary("fet\nSUMMARY: ho he arreglat"), null);
  assert.equal(parseChangeSummary("sense resum"), null);
});

test("reads a summary line with leading whitespace too", () => {
  assert.equal(
    parseChangeSummary(
      "fet\n  SUMMARY: fix(agent): correct the indented boundary",
    ),
    "fix(agent): correct the indented boundary",
    "the parser and the person-facing strip agree on the same line",
  );
});

test("falls back to the generic title on an unsafe summary", () => {
  for (const subject of [
    "a".repeat(61),
    "thank @someone",
    "close #12",
    "Closes: #12",
    "closed owner/repo#12",
    "fix #12",
    "fixes GH-12",
    "fixed https://github.com/owner/repo/issues/12",
    "resolve #12",
    "resolves#12",
    "RESOLVED #12",
    "add a\u0007 bell",
    "add a\rsecond line",
    "add a\u2028second line",
    "add a\u202Ehidden text",
    "add [a link](https://example.org)",
    "add ![an image](https://example.org/a.png)",
    "add [a reference][1]",
    "add <img src=x>",
  ]) {
    const summary = parseChangeSummary(`SUMMARY: fix(agent): ${subject}`);
    assert.equal(summary, null, JSON.stringify(subject));
    assert.equal(fallbackTitle({ summary }), "feat(agent): update project");
  }
});

test("keeps a normal summary up to the maximum length", () => {
  for (const summary of [
    `fix(agent): ${"a".repeat(60)}`,
    "fix(agent): fix the date of race #3",
  ]) {
    assert.equal(parseChangeSummary(`SUMMARY: ${summary}`), summary);
  }
});

test("renders crafted paths as inert lines of one code block", () => {
  const changedPaths = [
    "docs/a`b @someone closes #1.md",
    "docs/a\n```\n@someone fixes #2.md",
  ];
  const body = pullRequestBody({
    title: "feat(agent): update project",
    changedPaths,
    checkCommand: checkCommands.full,
  });

  const block = /## Canvis\n\n```\n([\s\S]*?)\n```\n\n## Validació/u.exec(body);
  assert.deepEqual(
    block[1].split("\n").map((line) => JSON.parse(line)),
    changedPaths,
  );
});

test("accepts every conventional type and rejects an invented one", () => {
  for (const type of changeTypes) {
    assert.equal(
      parseChangeSummary(`fet\nSUMMARY: ${type}(agent): change something`),
      `${type}(agent): change something`,
    );
  }
  assert.equal(
    parseChangeSummary("fet\nSUMMARY: content(posts): add a synthetic entry"),
    null,
    "an invented type is discarded instead of producing a branch and title",
  );
});

test("tells the model which summary types are accepted", () => {
  const prompt = promptFor("afegeix una entrada");
  for (const type of changeTypes) {
    assert.match(prompt, new RegExp(`\\b${type}\\b`, "u"));
  }
  assert.match(prompt, /SUMMARY: type\(scope\): imperative summary/u);
  assert.match(prompt, /discarded and the change gets a generic title/u);
});

test("asks for the change summary only on a turn that changed files", () => {
  const prompt = promptFor("explica el projecte");

  assert.match(
    prompt,
    /When, and only when, this turn changed files, end your answer with exactly one line/u,
  );
  assert.match(
    prompt,
    /Write no SUMMARY line on a turn that changed no files/u,
  );
});

test("gives the model the audience and the wording of the answer", () => {
  const prompt = promptFor("afegeix una notícia");

  assert.match(prompt, /Who reads your answer and how to write it:/u);
  assert.match(prompt, /club members/u);
  assert.match(prompt, /not technical/u);
  assert.match(
    prompt,
    /Answer in the language the person wrote in; Catalan by default\./u,
  );
  assert.match(prompt, /short, plain sentences/u);
  assert.match(
    prompt,
    /Never mention repository paths, file names, YAML fields, commands, test names or counts, commits, branches, ADRs or skills/u,
  );
  assert.match(
    prompt,
    /ask at most ONE short question; never send a list of questions/u,
  );
  assert.match(prompt, /Never ask for something the person cannot know/u);
  assert.match(
    prompt,
    /The project rules in AGENTS\.md and the skills govern your work, not the wording of your answer\./u,
  );
});

test("keeps the safety rules whatever the audience", () => {
  const prompt = promptFor("publica la notícia");

  assert.match(prompt, /The sandbox has no network and no credentials/u);
  assert.match(prompt, /Never push, merge, deploy/u);
  assert.match(prompt, /SUMMARY is public\./u);
});

test("tells the model when to search the web and when to flag private data", () => {
  const prompt = promptFor("quan és la propera cursa?");

  assert.match(
    prompt,
    /When the web_research tool is available, use it for current or external information the repository does not contain, to read a URL the person gives, or when the person asks you to search\./u,
  );
  assert.match(
    prompt,
    /Always set privateData: true when the query or URL contains or may contain private data, or when you are unsure, and false otherwise\. Reading a URL the person did not write and no search returned asks the person first\./u,
  );
});

test("publishes a post only on an explicit request, with the instant the service gives", () => {
  const prompt = promptFor("publica-la");

  assert.match(prompt, /is created as a draft: `published: false`/u);
  assert.match(
    prompt,
    /Set `published: true` and `publishedAt` to the current instant only when a person explicitly asks to publish that post/u,
  );
  assert.match(prompt, /That explicit request is the editorial approval/u);
  assert.match(prompt, /the merge of the change stays human/u);
  assert.ok(
    prompt.includes(currentInstant),
    "the service gives the instant in Europe/Madrid with its offset",
  );
  assert.match(prompt, /visible on the website once the change is merged/u);
});

test("writes the other locales only when the person asks for them", () => {
  const prompt = promptFor("escriu la notícia");

  assert.match(
    prompt,
    /Write the Spanish and English variants only when the person asks for them; otherwise write only Catalan\./u,
  );
});

test("formats the current instant of Europe/Madrid with its offset", () => {
  assert.equal(
    formatMadridInstant(new Date("2026-11-18T09:32:05.000Z")),
    "2026-11-18T10:32:05+01:00",
  );
  assert.equal(
    formatMadridInstant(new Date("2026-07-01T22:15:00.000Z")),
    "2026-07-02T00:15:00+02:00",
  );
});

test("strips every change summary line from the text a person reads", () => {
  assert.equal(
    stripChangeSummary(
      "He afegit la notícia.\nSUMMARY: content(posts): add a post",
    ),
    "He afegit la notícia.",
  );
  assert.equal(
    stripChangeSummary("Primer.\nSUMMARY: invalid\nSegon."),
    "Primer.\nSegon.",
  );
  assert.equal(stripChangeSummary("Sense resum."), "Sense resum.");
  assert.equal(
    stripChangeSummary(
      "Primer.\n  SUMMARY: content(posts): add a post\nSegon.",
    ),
    "Primer.\nSegon.",
    "an indented summary line never reaches the person",
  );
  assert.equal(
    stripChangeSummary("Primer.\n\tSUMMARY: fix(agent): indented"),
    "Primer.",
  );
});

test("requires the current instant of the service in the prompt", () => {
  assert.throws(
    () => buildInstructionPrompt("explica el projecte"),
    /current instant of the service is required/u,
  );
  assert.throws(
    () =>
      buildInstructionPrompt("explica el projecte", {
        currentInstant: "",
      }),
    /current instant of the service is required/u,
  );
});

test("keeps the technical facts in the note and out of the notice a person reads", () => {
  const common = {
    pullRequestNumber: 200,
    commit: "b".repeat(40),
    requiredChecks: ["Validate"],
  };
  const person = ciReports.success({
    pullRequestUrl: "https://example.test/pull/200",
  });
  const note = ciNoteReports.success(common);

  assert.equal(
    person,
    [savedNotice, "Enllaç per a revisió: https://example.test/pull/200"].join(
      "\n",
    ),
  );
  assert.doesNotMatch(person, /Validate|bbbbbbb|PR #/u);
  assert.match(note, /Validate/u);
  assert.match(note, /bbbbbbb/u);
  assert.match(note, /PR #200/u);
});

test("composes the publication report with the model answer and the review link last", () => {
  const notices = {
    pullRequest: { htmlUrl: "https://example.test/pull/200" },
    ciWatch: ciWatchOutcomes.registered,
    notices: ["Continuo la proposta #200, des del punt que ja teníem."],
  };
  const report = publicationReport({
    ...notices,
    answer: "He afegit la notícia.",
  });

  assert.equal(
    report,
    [
      "He afegit la notícia.",
      "",
      "Continuo la proposta #200, des del punt que ja teníem.",
      savedNotice,
      "Enllaç per a revisió: https://example.test/pull/200",
    ].join("\n"),
  );
});

test("keeps the technical facts of a publication in the service note", () => {
  const pullRequest = {
    number: 200,
    htmlUrl: "https://example.test/pull/200",
  };
  const note = publicationNoteText({
    created: false,
    pullRequest,
    branch: "feat/tools-add-the-news",
    commit: "b".repeat(40),
    checkCommand: checkCommands.full,
    ciWatch: ciWatchOutcomes.registered,
    notices: ["Continuo la proposta #200, des del punt que ja teníem."],
  });

  assert.equal(
    note.split("\n").slice(0, 3).join("\n"),
    [
      "Pull request actualitzada: #200 https://example.test/pull/200",
      `Branca feat/tools-add-the-news, commit ${"b".repeat(40)}.`,
      "Comprovacions: pnpm check correcte.",
    ].join("\n"),
    "the note keeps the number, the branch, the commit and the local checks",
  );
  assert.match(note, /Continuo la proposta #200/u);

  assert.match(
    publicationNoteText({
      created: true,
      pullRequest,
      branch: "feat/tools-add-the-news",
      commit: "b".repeat(40),
      checkCommand: checkCommands.full,
      ciWatch: ciWatchOutcomes.unavailable,
    }),
    /No s'ha pogut desar el seguiment de la CI d'aquest commit\./u,
  );
});

test("runs the fast gate only when every published path is inside the web app roots", () => {
  assert.equal(
    checkCommandForPaths([
      "apps/web/src/content/posts/2026-11-18-la-cursa.md",
      "apps/web/src/content-assets/posts/la-cursa.webp",
      "apps/web/src/components/about/AboutBoard.astro",
      "apps/web/messages/ca.json",
      "apps/web/public/favicon.svg",
    ]),
    checkCommands.webOnly,
  );
  assert.equal(
    checkCommandForPaths(["docs/guide.md", "docs/decisions/0012-x.md"]),
    checkCommands.webOnly,
  );
  assert.equal(
    checkCommandForPaths([
      "apps/web/src/content/posts/la-cursa.md",
      "docs/operations/agent.md",
    ]),
    checkCommands.webOnly,
  );
  for (const path of [
    "docs/operations/previews.md",
    "docs/diagram.svg",
    "docs/data.json",
    "docsx/guide.md",
    "README.md",
    "tools/server/agent/README.md",
    "packages/telegram-pi-bridge/README.md",
    ".github/workflows/preview.yml",
    "apps/web/package.json",
    "apps/web/build-mode.mjs",
    "apps/web/astro.config.mjs",
    "apps/web/src-extra/x",
    "apps/web/src",
    "tools/server/agent/policy/development.mjs",
    ".github/workflows/quality.yml",
    "package.json",
  ]) {
    assert.equal(
      checkCommandForPaths(["apps/web/src/content/posts/la-cursa.md", path]),
      checkCommands.full,
      `${path} must keep the full gate`,
    );
  }
  assert.equal(checkCommandForPaths([]), checkCommands.full);
});

test("names the command that ran in the pull request body", () => {
  const body = pullRequestBody({
    title: "content(posts): fix three sentences",
    changedPaths: ["apps/web/src/content/posts/la-cursa.md"],
    checkCommand: checkCommands.webOnly,
  });

  assert.match(body, /- `pnpm check:local` correcte dins l'entorn aïllat\./u);
  assert.doesNotMatch(body, /`pnpm check`/u);
});

test("clips a long answer so the review link is always the last line", () => {
  const report = publicationReport({
    pullRequest: { htmlUrl: "https://example.test/pull/200" },
    ciWatch: ciWatchOutcomes.registered,
    notices: [],
    answer: `He fet aquests canvis. ${"x".repeat(6000)}`,
  });

  assert.ok(report.length <= publicationReportLimits.characters);
  assert.equal(
    report.split("\n").at(-1),
    "Enllaç per a revisió: https://example.test/pull/200",
  );
  assert.match(report, /^He fet aquests canvis\. x+…/u);
});

test("saves with the plain notice and warns the maintainer when the watch is unavailable", () => {
  const pullRequest = { htmlUrl: "https://example.test/pull/200" };
  const link = "Enllaç per a revisió: https://example.test/pull/200";

  for (const ciWatch of [ciWatchOutcomes.registered, undefined]) {
    assert.equal(
      publicationNoticesText({ pullRequest, ciWatch }),
      [savedNotice, link].join("\n"),
    );
  }
  assert.equal(
    publicationNoticesText({
      pullRequest,
      ciWatch: ciWatchOutcomes.unavailable,
    }),
    [failedMaintainerNotice, link].join("\n"),
  );
});

test("a failed preview label sends the failure notice once, never with the saved one", () => {
  const pullRequest = { htmlUrl: "https://example.test/pull/200" };
  const link = "Enllaç per a revisió: https://example.test/pull/200";

  for (const ciWatch of [
    ciWatchOutcomes.registered,
    ciWatchOutcomes.unavailable,
  ]) {
    assert.equal(
      publicationNoticesText({
        pullRequest,
        ciWatch,
        previewLabelFailed: true,
      }),
      [failedMaintainerNotice, link].join("\n"),
    );
  }
});

test("drops only the review link when the service has no URL", () => {
  assert.equal(
    publicationNoticesText({
      pullRequest: { htmlUrl: undefined },
      ciWatch: ciWatchOutcomes.registered,
    }),
    savedNotice,
  );
  assert.equal(ciReports.success({ pullRequestUrl: undefined }), savedNotice);
  assert.equal(
    mergedReviewLineText({
      pullRequestUrl: null,
      mergeCommit: "b".repeat(40),
    }),
    "Canvi fusionat bbbbbbb.",
    "the merged change stays even when the link is unavailable",
  );
});

test("keeps the merged change and the review link in the merge replies", () => {
  const mergeCommit = "b".repeat(40);
  const pullRequestUrl = "https://example.test/pull/200";
  const finalLine = `Enllaç per a revisió: ${pullRequestUrl} (canvi fusionat bbbbbbb)`;

  for (const report of [
    mergeReports.merged({
      pullRequestNumber: 200,
      mergeCommit,
      pullRequestUrl,
    }),
    mergeReports.mergedUnsaved({
      pullRequestNumber: 200,
      mergeCommit,
      pullRequestUrl,
    }),
    mergeReports.alreadyMerged({
      pullRequestNumber: 200,
      mergeCommit,
      pullRequestUrl,
    }),
    mergeReports.reconciled({
      pullRequestNumber: 200,
      mergeCommit,
      pullRequestUrl,
    }),
  ]) {
    assert.match(report, /proposta #200/u);
    assert.equal(report.split("\n").at(-1), finalLine);
  }
});

test("gives the exact command to confirm an unknown merge result", () => {
  const commit = "a".repeat(40);
  const report = mergeReports.uncertainOpen({
    pullRequestNumber: 200,
    commit,
  });

  assert.match(report, /copia i envia/u);
  assert.match(report, new RegExp(`\`/merge 200 ${commit}\``, "u"));
});

test("describes a reconciled interrupted result in plain words", () => {
  assert.equal(
    reconcileReports.reconciled({ resolution: reconcileResolutions.published }),
    "Ja està resolt el que havia quedat a mitges: la feina s'ha publicat. Si cal continuar la feina, demana-ho de nou en aquest tema.",
  );
  for (const resolution of [reconcileResolutions.notPublished]) {
    assert.match(
      reconcileReports.reconciled({ resolution }),
      /Ja està resolt el que havia quedat a mitges: [^.]+\./u,
      `the resolution ${resolution} is described without GitHub vocabulary`,
    );
  }
});

test("builds branch names that match the repository rules", () => {
  assert.equal(
    slugify("Arregla l'accentuació del README"),
    "arregla-l-accentuacio-del-readme",
  );
  assert.equal(slugify("***"), "agent-change");
  assert.equal(
    branchNameForChange({
      summary: null,
      instruction: "afegeix una prova",
      suffix: "0a1b2c3d",
    }),
    "feat/agent-change-0a1b2c3d",
  );
  assert.equal(
    branchNameForChange({
      summary: "feat(tools): afegeix una prova",
      suffix: "0a1b2c3d",
    }),
    "feat/tools-afegeix-una-prova-0a1b2c3d",
  );
});

test("describes only the new images that really travel as image input", () => {
  const attachments = [
    { name: "imatge-1.jpg", width: 1200, height: 800 },
    { name: "imatge-2.png", width: 320, height: 240 },
  ];

  const withNewImages = buildAttachmentsInstruction({
    attachments,
    newNames: ["imatge-1.jpg"],
  });
  assert.match(withNewImages, /The new images are attached to this prompt/u);
  assert.match(withNewImages, /imatge-1\.jpg: 1200×800 px \(new\)/u);
  assert.doesNotMatch(withNewImages, /imatge-1\.jpg.*too large/u);

  const withoutNewImages = buildAttachmentsInstruction({
    attachments,
    newNames: [],
  });
  assert.doesNotMatch(
    withoutNewImages,
    /The new images are attached to this prompt/u,
    "a later turn carries no image input",
  );
  assert.match(
    withoutNewImages,
    /You can look at any stored image with the view_attachment tool/u,
  );

  const omittedNewImages = buildAttachmentsInstruction({
    attachments,
    newNames: ["imatge-1.jpg"],
    omittedImageNames: ["imatge-1.jpg"],
  });
  assert.doesNotMatch(
    omittedNewImages,
    /The new images are attached to this prompt/u,
    "an omitted image is never announced as image input",
  );
  assert.match(
    omittedNewImages,
    /too large to send as image input and are only stored: imatge-1\.jpg/u,
  );
});

test("keeps the service events apart from the request", () => {
  const prompt = promptFor("només vols una explicació?", {
    serviceNotes: [
      "Pull request creada: https://example.test/pull/301",
      "Comprovacions: pnpm check correcte.",
    ],
  });

  const notes = prompt.indexOf(serviceNotesHeader);
  const request = prompt.indexOf("Request:");
  assert.ok(notes > 0, "the service events are present");
  assert.ok(request > notes, "the service events come before the request");
  assert.match(
    prompt.slice(notes, request),
    /Pull request creada: https:\/\/example\.test\/pull\/301\n---\nComprovacions/u,
  );
  assert.equal(
    prompt.slice(request).split("\n").at(-1),
    "només vols una explicació?",
  );
});

test("keeps the turn prompt short: no kind, no read-only rule, the rules that remain", () => {
  const prompt = promptFor("afegeix una notícia");

  assert.doesNotMatch(prompt, /This request is/u);
  assert.doesNotMatch(prompt, /Consultations are read-only/u);
  assert.doesNotMatch(prompt, /could not tell whether/u);
  assert.doesNotMatch(prompt, /ask for it again|demana la preview/u);
  assert.match(prompt, /publica-la/u);
  assert.ok(prompt.includes(currentInstant));
  assert.match(prompt, /`published: false`/u);
  assert.match(prompt, /SUMMARY: type\(scope\): imperative summary/u);
  assert.match(
    prompt,
    /saves every change this turn makes and shows the result on its own\. Never tell the person to ask for an upload, a retry or a preview/u,
  );
});

const personNotices = [
  workingNotice,
  savedNotice,
  failedMaintainerNotice,
  instructionReports.reviewedHeadChanged,
  instructionReports.unpublishedLocalWork,
];
const allowedPersonNotices = new Set(personNotices);
const technicalWords = /proposta|comprovaci|commit|branca|\bPR\b|demana/iu;

function stripReviewLink(text) {
  return text
    .split("\n")
    .filter((line) => !line.startsWith("Enllaç per a revisió:"))
    .join("\n");
}

test("speaks to a person with the plain notices only", () => {
  assert.equal(workingNotice, "Hi estic treballant.");
  assert.equal(
    savedNotice,
    "Canvi desat. Preparo com es veurà; trigarà uns 10 minuts.",
  );
  assert.equal(
    failedMaintainerNotice,
    "Alguna cosa ha fallat per part nostra. Ho he deixat anotat perquè ho revisi la persona que manté el servei.",
  );
  assert.equal(
    bridgeMessages.acknowledgement("fes una notícia"),
    workingNotice,
  );

  const reports = [
    ...Object.values(instructionReports).filter(
      (text) => text !== instructionReports.clarification,
    ),
    ...Object.values(ciReports).map((report) =>
      typeof report === "function"
        ? stripReviewLink(report({ pullRequestUrl: "https://example.test/1" }))
        : report,
    ),
    stripReviewLink(
      publicationNoticesText({
        pullRequest: { htmlUrl: "https://example.test/1" },
        ciWatch: ciWatchOutcomes.registered,
      }),
    ),
    stripReviewLink(
      publicationNoticesText({
        pullRequest: { htmlUrl: "https://example.test/1" },
        ciWatch: ciWatchOutcomes.unavailable,
      }),
    ),
  ];
  for (const report of reports) {
    assert.ok(allowedPersonNotices.has(report), report);
    assert.doesNotMatch(report, technicalWords);
  }
  assert.doesNotMatch(instructionReports.clarification, technicalWords);
});

test("derives the report keys from the instruction reports", () => {
  assert.deepEqual(
    Object.keys(instructionReportKeys),
    Object.keys(instructionReports),
  );
  for (const [key, value] of Object.entries(instructionReportKeys)) {
    assert.equal(key, value);
  }
  assert.ok(Object.isFrozen(instructionReportKeys));
});

test("puts the state of the topic before the service events and the request", () => {
  const prompt = promptFor("i la preview?", {
    topicState: {
      liveState: {
        url: "https://github.com/rboixaderg/mountain-runners/pull/239",
        state: "open",
        head: "a".repeat(40),
        checks: "success",
        hasUnreportedWork: false,
        preview: "confirmed",
        origin: null,
        merge: null,
      },
    },
    serviceNotes: ["Preview demanada per al commit aaaaaaa."],
  });

  const state = prompt.indexOf(topicStateHeader);
  const notes = prompt.indexOf(serviceNotesHeader);
  const request = prompt.indexOf("Request:");
  assert.ok(state > 0, "the state of the topic is present");
  assert.ok(notes > state, "the state comes before the service events");
  assert.ok(request > notes, "the service events come before the request");
  assert.match(prompt, /^- Preview: confirmed\.$/mu);
  assert.match(prompt, /^- Latest merge request for it: none yet\.$/mu);
  assert.match(prompt, /never offer to ask for it/u);
  assert.doesNotMatch(prompt, /demana la preview/u);
  assert.equal(
    promptFor("i la preview?").includes(topicStateHeader),
    false,
    "a turn without topic state receives no block",
  );
});

test("describes the state of the topic in plain words for the model", () => {
  const text = buildTopicStateText({
    liveState: {
      url: "https://github.com/rboixaderg/mountain-runners/pull/239",
      state: "closed",
      head: "a".repeat(40),
      checks: "failure",
      hasUnreportedWork: true,
      preview: "the request was rejected",
      origin: null,
      merge: { description: "not merged", mergeCommit: null },
    },
  });

  assert.match(
    text,
    /^- Pull request: https:\/\/github\.com\/rboixaderg\/mountain-runners\/pull\/239; closed\.$/mu,
  );
  assert.match(text, /^- Current head: aaaaaaa; required checks: failure\.$/mu);
  assert.match(
    text,
    /^- Work newer than the last report is still being checked: yes\.$/mu,
  );
  assert.match(text, /^- Preview: the request was rejected\.$/mu);
  assert.match(text, /^- Latest merge request for it: not merged\.$/mu);
  assert.match(
    text,
    /the pull request has no preview label, a maintainer revoked the preview, the pull request is not open, or the publisher has not confirmed the preview of the current head yet/u,
  );
  assert.match(text, /without commit identifiers, file names or check names/u);
});

const failedCheck = (checks, secrets = []) =>
  checkFailureDetail({
    checkCommand: "pnpm check",
    checks: { exitCode: 1, ...checks },
    secrets,
  });

test("keeps every line of the check output quoted", () => {
  const detail = failedCheck({
    stdout: "a\r---\r\nb\u2028---\u2029c\u0085---\v---\fd\u0000\b",
  });

  assert.deepEqual(detail.split("\n").slice(2), [
    "| a",
    "| ---",
    "| b",
    "| ---",
    "| c",
    "| ---",
    "| ---",
    "| d",
  ]);
});

test("redacts a secret before the character cut and the line cut", () => {
  const longSecret = "abcdefghijklmnopqrst";
  const splitSecret = "first-half\nsecond-half";
  const characterCut = failedCheck(
    { stdout: `${longSecret}${"x".repeat(440)}` },
    [longSecret],
  );
  const lineCut = failedCheck(
    { stdout: `${splitSecret}\n${"line\n".repeat(9)}` },
    [splitSecret],
  );

  assert.match(characterCut, /\| \*\*\*x/u);
  assert.doesNotMatch(characterCut, /qrst/u);
  assert.match(lineCut, /\| \*\*\*/u);
  assert.doesNotMatch(lineCut, /half/u);
});

test("omits the output that was cut at the sandbox limit", () => {
  assert.equal(
    failedCheck({ outputLimitExceeded: true, stdout: "github-sec" }, [
      "github-secret",
    ]),
    "Local check `pnpm check` exceeded the output limit.",
  );
});

test("quotes line separators and redacts secrets in named paths", () => {
  assert.equal(
    namedPaths(["a\u2028b\u2029c\u0085", "dir/token"], ["token"]),
    '"a\\u2028b\\u2029c\\u0085", "dir/***"',
  );
});

// Consumers compare against the policy exports, so the copy is pinned here.
test("pins the fixed copy of the merge confirmation and of a finished topic", () => {
  assert.equal(
    mergeReports.question,
    "Segur que vols donar aquesta feina per acabada? Si confirmes, els canvis d'aquesta versió es fusionaran i es publicaran a producció si el desplegament acaba bé. Prem «Sí, publicar a producció» per confirmar.",
  );
  assert.equal(
    mergeReports.invalidQuestion,
    "Aquesta confirmació no és vàlida. No s'ha fusionat res. Torna a prémer «Publicar al web» a l'últim avís de la preview.",
  );
  assert.equal(
    mergeReports.alreadyHandled,
    "Aquesta petició de merge ja s'havia atès. No s'ha fusionat res de nou.",
  );
  assert.equal(
    mergeReports.infrastructureChanges({
      reviewUrl: "https://example.test/1",
    }),
    "Aquest canvi toca les eines o la configuració del projecte, i ho ha de revisar la persona que manté el servei. No s'ha publicat res.\nEnllaç per a revisió: https://example.test/1",
  );
  assert.equal(
    finishedTopicReport,
    "Aquesta feina ja està acabada. Obre un tema nou per a una altra feina.",
  );
});

test("the merge buttons carry one server action each and the fixed labels", () => {
  assert.deepEqual(mergeKeyboards.notice, {
    inline_keyboard: [
      [
        {
          text: "Publicar al web",
          callback_data: mergeCallbackActions.publish,
        },
      ],
    ],
  });
  assert.deepEqual(mergeKeyboards.question, {
    inline_keyboard: [
      [
        {
          text: "Sí, publicar a producció",
          callback_data: mergeCallbackActions.confirm,
        },
        { text: "Cancel·lar", callback_data: mergeCallbackActions.cancel },
      ],
    ],
  });
  assert.deepEqual(mergeKeyboards.removed, { inline_keyboard: [] });
  for (const data of Object.values(mergeCallbackActions)) {
    assert.ok(Buffer.byteLength(data) <= 64, data);
  }
  // A button never names a pull request or a commit.
  for (const data of Object.values(mergeCallbackActions)) {
    assert.doesNotMatch(data, /\d/u, data);
  }
});

test("every merge refusal says that nothing was merged", () => {
  const target = { pullRequestNumber: 200, requestedNumber: 201 };
  for (const key of [
    "staleQuestion",
    "invalidQuestion",
    "staleNotice",
    "checksPending",
    "usage",
    "membershipRevoked",
    "membershipUnavailable",
    "noDeliveredPreview",
    "otherPullRequest",
    "commitMismatch",
    "newerWork",
    "uncertainOpen",
    "uncertainClosed",
    "uncertainCleared",
    "notOpen",
    "draft",
    "notMainBase",
    "notMainRepository",
    "headMoved",
    "previewRevoked",
    "noPreviewLabel",
    "checksNotGreen",
    "behind",
    "notClean",
    "unreadable",
    "failed",
  ]) {
    const report = mergeReports[key];
    assert.match(
      typeof report === "function" ? report(target) : report,
      /No s'ha fusionat res/u,
      key,
    );
  }
});

// `pnpm check:local` does not run the server tests. A server test that reads a
// repository document must keep that document on the full gate.
test("keeps every document a server test reads on the full gate", () => {
  const root = fileURLToPath(new URL("../../../../", import.meta.url));
  const testFiles = [];
  for (const directory of ["tools", "packages"]) {
    for (const entry of readdirSync(join(root, directory), {
      recursive: true,
      withFileTypes: true,
    })) {
      const path = join(entry.parentPath, entry.name);
      if (
        entry.isFile() &&
        entry.name.endsWith(".test.mjs") &&
        !path.includes("node_modules")
      ) {
        testFiles.push(path);
      }
    }
  }
  const readDocuments = new Set();
  for (const testFile of testFiles) {
    const source = readFileSync(testFile, "utf8");
    const relativeDocument = /["'`](?:\.\.\/)+(docs\/[^"'`]+\.md)["'`]/gu;
    for (const match of source.matchAll(relativeDocument)) {
      readDocuments.add(match[1]);
    }
  }

  assert.ok(testFiles.length > 100, relative(root, testFiles[0] ?? root));
  assert.deepEqual(
    [...readDocuments].toSorted(),
    [...documentationReadByServerTests].toSorted(),
  );
  for (const document of documentationReadByServerTests) {
    assert.equal(checkCommandForPaths([document]), checkCommands.full);
  }
});
