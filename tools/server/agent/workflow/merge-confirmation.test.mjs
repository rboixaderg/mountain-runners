import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { InspectableMergeRequestStore } from "../repository/test-support/merge-request-state.mjs";
import { openDatabase } from "../repository/sqlite.mjs";
import {
  mergeCallbackAnswers,
  mergeCallbackActions,
  mergeKeyboards,
  mergeReports,
} from "../policy/development.mjs";
import {
  createMergeRequests,
  mergeQuestionLifetimeMilliseconds,
} from "./merge-request.mjs";
import {
  deliveredPreviews,
  mergedPullRequest,
  mergeGithub,
  openPullRequest,
} from "./test-support/github.mjs";

const repository = "rboixaderg/mountain-runners";
const groupIdentifier = "-1001234567890";
const sessionKey = `${groupIdentifier}:7`;
const memberIdentifier = 555;
const otherMemberIdentifier = 556;
const pullRequestNumber = 200;
const commit = "a".repeat(40);
const mergeCommit = "b".repeat(40);
const target = { pullRequestNumber, commit };
const reviewUrl = `https://github.com/${repository}/pull/${pullRequestNumber}`;
const mergedTarget = {
  pullRequestNumber,
  mergeCommit,
  pullRequestUrl: reviewUrl,
};
const publicationUpdateIdentifier = 12;
const noticeMessageIdentifier = 800;
const questionMessageIdentifier = 900;

function deliveredPreviewRow({
  publicationUpdate = publicationUpdateIdentifier,
  pullRequest = pullRequestNumber,
  commitSha = commit,
  notice = noticeMessageIdentifier,
} = {}) {
  return {
    update_identifier: publicationUpdate,
    pull_request_number: pullRequest,
    commit_sha: commitSha,
    notice_message_identifier: notice,
  };
}

function setup(context, { github = mergeGithub() } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "mr-merge-confirmation-"));
  context.after(() =>
    rmSync(directory, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    }),
  );
  const storePath = join(directory, "merge.sqlite");
  const stores = [];
  const openStore = () => {
    const store = new InspectableMergeRequestStore(storePath);
    stores.push(store);
    return store;
  };
  context.after(() => {
    for (const store of stores) {
      try {
        store.close();
      } catch {
        // The connection is already released.
      }
    }
  });

  const previews = deliveredPreviews();
  const attempts = [];
  const membership = {
    result: { verified: true, status: "member" },
    calls: [],
  };
  const newerWork = { value: false, calls: [] };
  const intervening = { value: false, calls: [] };
  const telegram = {
    sendError: null,
    editError: null,
    messageIdentifier: questionMessageIdentifier,
    onSend: null,
    async sendMessage(message) {
      attempts.push(message);
      telegram.onSend?.(message);
      if (telegram.sendError) throw telegram.sendError;
      if (telegram.messageIdentifier === undefined) return {};
      return { message_id: telegram.messageIdentifier };
    },
    edits: [],
    async editMessageReplyMarkup(edit) {
      telegram.edits.push(edit);
      if (telegram.editError) throw telegram.editError;
      return true;
    },
  };
  const traces = [];
  const notes = [];
  const synchronization = {
    calls: [],
    result: { outcome: "answered", report: "Preparant la branca." },
  };

  function buildHandler(store) {
    return createMergeRequests({
      store,
      findDeliveredPreview: (topicSessionKey) => previews.find(topicSessionKey),
      hasNewerWork: (query) => {
        newerWork.calls.push(query);
        return newerWork.value;
      },
      synchronizeBehind: async (requestArgument, target, options) => {
        synchronization.calls.push({ requestArgument, target, options });
        return synchronization.result;
      },
      hasInterveningInstructions: (range) => {
        intervening.calls.push(range);
        return intervening.value;
      },
      verifyMembership: async (authorIdentifier) => {
        membership.calls.push(authorIdentifier);
        return membership.result;
      },
      github,
      repository,
      requiredChecks: ["Validate"],
      telegram,
      retryDelayMilliseconds: 0,
      recordTrace: (entry) => traces.push(entry),
      recordServiceNote: (note) => notes.push(note),
    });
  }

  const scenario = {
    storePath,
    github,
    previews,
    attempts,
    membership,
    newerWork,
    intervening,
    telegram,
    traces,
    notes,
    synchronization,
    deliverPreview: (row = deliveredPreviewRow()) =>
      previews.deliver(sessionKey, row),
    clearPreview: () => previews.clear(sessionKey),
    reopen() {
      scenario.store = openStore();
      scenario.handler = buildHandler(scenario.store);
      return scenario.handler;
    },
  };
  scenario.store = openStore();
  scenario.handler = buildHandler(scenario.store);
  return scenario;
}

function buttonEdits(scenario) {
  return scenario.telegram.edits.map(
    ({ chatIdentifier, messageIdentifier, replyMarkup }) => ({
      chatIdentifier,
      messageIdentifier,
      replyMarkup,
    }),
  );
}

function noticeClick({
  updateIdentifier = 20,
  messageIdentifier: message = noticeMessageIdentifier,
  authorIdentifier: member = memberIdentifier,
} = {}) {
  return {
    updateIdentifier,
    sessionKey,
    authorIdentifier: member,
    instruction: "",
    messageIdentifier: message,
    callbackData: mergeCallbackActions.publish,
  };
}

function questionClick({
  updateIdentifier = 21,
  messageIdentifier: message = questionMessageIdentifier,
  authorIdentifier: member = memberIdentifier,
  callbackData = mergeCallbackActions.confirm,
} = {}) {
  return {
    updateIdentifier,
    sessionKey,
    authorIdentifier: member,
    instruction: "",
    messageIdentifier: message,
    callbackData,
  };
}

function publish(scenario, options = {}) {
  return scenario.handler.handleCallback(noticeClick(options));
}

function confirm(scenario, options = {}) {
  return scenario.handler.handleCallback(questionClick(options));
}

function cancel(scenario, options = {}) {
  return scenario.handler.handleCallback(
    questionClick({ ...options, callbackData: mergeCallbackActions.cancel }),
  );
}

function assertQuiet(result) {
  assert.deepEqual(result, { outcome: "merge_context" });
}

function assertInvalidQuestion(result) {
  assert.deepEqual(result, {
    outcome: "merge_context",
    report: mergeReports.invalidQuestion,
  });
}

function assertAlreadyHandled(result) {
  assert.deepEqual(result, {
    outcome: "merge_context",
    report: mergeReports.alreadyHandled,
  });
}

function storedQuestion(scenario, identifier = questionMessageIdentifier) {
  return scenario.store.question({
    sessionKey,
    questionMessageIdentifier: identifier,
  });
}

test("a button carries only one of the server actions", async (context) => {
  const scenario = setup(context);
  scenario.deliverPreview();

  for (const data of [
    "merge:publish:200:a",
    "publish",
    "",
    "merge:",
    "merge:confirm ",
    `merge:confirm:${pullRequestNumber}:${commit}`,
  ]) {
    const result = await scenario.handler.handleCallback({
      ...questionClick({ callbackData: data }),
    });
    assertQuiet(result);
  }

  assert.equal(scenario.attempts.length, 0);
  assert.deepEqual(scenario.github.merges, []);
  assert.deepEqual(
    scenario.traces.map((entry) => entry.detail),
    Array.from({ length: 6 }, () => "unknown_action"),
  );
});

test("pressing Publicar al web on the current notice asks the fixed question with its two buttons", async (context) => {
  const scenario = setup(context);
  scenario.deliverPreview();

  const result = await publish(scenario);

  assertQuiet(result);
  assert.equal(scenario.attempts.length, 1);
  assert.equal(scenario.attempts[0].text, mergeReports.question);
  assert.deepEqual(scenario.attempts[0].replyMarkup, mergeKeyboards.question);
  assert.equal(scenario.attempts[0].chatIdentifier, Number(groupIdentifier));
  assert.equal(scenario.attempts[0].messageThreadIdentifier, 7);
  const question = storedQuestion(scenario);
  assert.equal(question.notice_message_identifier, noticeMessageIdentifier);
  assert.equal(
    question.publication_update_identifier,
    publicationUpdateIdentifier,
  );
  assert.equal(question.validation_update_identifier, 20);
  assert.equal(question.author_identifier, memberIdentifier);
  assert.equal(question.pull_request_number, pullRequestNumber);
  assert.equal(question.commit_sha, commit);
  assert.equal(question.consumed_at, null);
  assert.deepEqual(scenario.github.merges, []);
});

for (const [name, options, expected] of [
  [
    "a click on another message",
    { messageIdentifier: 801 },
    mergeReports.staleNotice,
  ],
  [
    "a click without a message identifier",
    { messageIdentifier: null },
    mergeReports.staleNotice,
  ],
  [
    "a click on message zero",
    { messageIdentifier: 0 },
    mergeReports.staleNotice,
  ],
]) {
  test(`does not ask the question for ${name}`, async (context) => {
    const scenario = setup(context);
    scenario.deliverPreview();

    const result = await publish(scenario, options);

    assert.equal(result.outcome, "merge_context");
    assert.equal(result.report, expected);
    assert.equal(scenario.attempts.length, 0);
    assert.equal(storedQuestion(scenario), undefined);
    assert.deepEqual(scenario.github.merges, []);
  });
}

for (const [name, prepare] of [
  ["no delivered notice", (scenario) => scenario.clearPreview()],
  [
    "a substituted delivered notice",
    (scenario) =>
      scenario.deliverPreview(
        deliveredPreviewRow({ notice: 801, publicationUpdate: 13 }),
      ),
  ],
]) {
  test(`does not ask the question for ${name}`, async (context) => {
    const scenario = setup(context);
    prepare(scenario);

    const result = await publish(scenario);

    assert.equal(result.outcome, "merge_context");
    assert.equal(result.report, mergeReports.staleNotice);
    assert.equal(scenario.attempts.length, 0);
    assert.equal(storedQuestion(scenario), undefined);
    assert.deepEqual(scenario.github.merges, []);
  });
}

for (const [name, prepare, expected] of [
  [
    "a pull request that is not mergeable",
    (scenario) => {
      scenario.github.pullRequest = openPullRequest({
        mergeableState: "blocked",
      });
    },
    mergeReports.notClean(target),
  ],
  [
    "a pull request without the preview label",
    (scenario) => {
      scenario.github.pullRequest = openPullRequest({ previewLabeled: false });
    },
    mergeReports.noPreviewLabel(target),
  ],
  [
    "a revoked preview",
    (scenario) => {
      scenario.github.pullRequest = openPullRequest({ previewRevoked: true });
    },
    mergeReports.previewRevoked(target),
  ],
  [
    "a moved head",
    (scenario) => {
      scenario.github.pullRequest = openPullRequest({
        headSha: "c".repeat(40),
      });
    },
    mergeReports.headMoved(target),
  ],
  [
    "checks that are not green",
    (scenario) => {
      scenario.github.checkRuns = [
        { name: "Validate", status: "completed", conclusion: "failure" },
      ];
    },
    mergeReports.checksNotGreen(target),
  ],
  [
    "a pending CI publication even when live checks are green",
    (scenario) => {
      scenario.deliverPreview({
        ...deliveredPreviewRow(),
        ci_state: "pending",
      });
    },
    mergeReports.checksPending,
  ],
  [
    "checks that are still running",
    (scenario) => {
      scenario.github.checkRuns = [{ name: "Validate", status: "in_progress" }];
    },
    mergeReports.checksPending,
  ],
  [
    "newer work in the topic",
    (scenario) => {
      scenario.newerWork.value = true;
    },
    mergeReports.newerWork(target),
  ],
  [
    "an open merge of the pull request",
    (scenario) => {
      scenario.store.begin({
        updateIdentifier: 40,
        sessionKey,
        authorIdentifier: memberIdentifier,
        pullRequestNumber,
        commitSha: commit,
      });
    },
    mergeReports.alreadyInProgress(target),
  ],
  [
    "a person who is no longer a member",
    (scenario) => {
      scenario.membership.result = {
        verified: false,
        reason: "not_a_group_member",
      };
    },
    mergeReports.membershipRevoked,
  ],
]) {
  test(`does not ask the question for ${name}`, async (context) => {
    const scenario = setup(context);
    scenario.deliverPreview();
    prepare(scenario);

    const result = await publish(scenario);

    assert.equal(result.outcome, "merge_context");
    assert.equal(result.report, expected);
    assert.equal(scenario.attempts.length, 0);
    assert.equal(storedQuestion(scenario), undefined);
    assert.deepEqual(scenario.github.merges, []);
  });
}

test("pressing Publicar al web on a pull request that changes infrastructure refuses instead of asking", async (context) => {
  const scenario = setup(context);
  scenario.deliverPreview();
  scenario.github.changedPaths = ["apps/web/package.json"];

  const result = await publish(scenario);

  assert.equal(result.outcome, "merge_context");
  assert.equal(
    result.report,
    mergeReports.infrastructureChanges({ reviewUrl }),
  );
  assert.equal(scenario.attempts.length, 0);
  assert.equal(storedQuestion(scenario), undefined);
  assert.equal(scenario.traces.at(-1).action, "merge_refused");
  assert.equal(
    scenario.traces.at(-1).detail,
    "infrastructure_changes #200 aaaaaaa",
  );
});

test("a failed question send reports that the member can retry without authorizing a merge", async (context) => {
  const scenario = setup(context);
  scenario.deliverPreview();
  scenario.telegram.sendError = new Error("network");

  const result = await publish(scenario);

  assert.equal(scenario.attempts.length, 1);
  assert.equal(storedQuestion(scenario), undefined);
  assert.deepEqual(scenario.github.merges, []);
  assert.equal(
    result.report,
    "No he pogut enviar la pregunta de confirmació. No s'ha fusionat res. Torna a prémer «Publicar al web».",
  );
  assert.equal(scenario.traces.at(-1)?.action, "merge_refused");
  assert.equal(
    scenario.traces.at(-1)?.detail,
    "question_send_failed #200 aaaaaaa",
  );
  assertInvalidQuestion(await confirm(scenario));
  assert.deepEqual(scenario.github.merges, []);
});

for (const [name, configureSend] of [
  [
    "a send without an identifier",
    (telegram) => {
      telegram.messageIdentifier = undefined;
    },
  ],
  [
    "a send with a zero identifier",
    (telegram) => {
      telegram.messageIdentifier = 0;
    },
  ],
  [
    "a send with a negative identifier",
    (telegram) => {
      telegram.messageIdentifier = -1;
    },
  ],
  [
    "a send with a textual identifier",
    (telegram) => {
      telegram.messageIdentifier = String(questionMessageIdentifier);
    },
  ],
]) {
  test(`a question with ${name} never authorizes a merge`, async (context) => {
    const scenario = setup(context);
    scenario.deliverPreview();
    configureSend(scenario.telegram);

    await publish(scenario);

    assert.equal(scenario.attempts.length, 1);
    assert.equal(storedQuestion(scenario), undefined);

    const result = await confirm(scenario);

    assertInvalidQuestion(result);
    assert.deepEqual(scenario.github.merges, []);
  });
}

test("a notice replaced while the question is sent is not stored", async (context) => {
  const scenario = setup(context);
  scenario.deliverPreview();
  scenario.telegram.onSend = () => {
    scenario.deliverPreview(
      deliveredPreviewRow({ notice: 801, publicationUpdate: 13 }),
    );
  };

  await publish(scenario);

  assert.equal(scenario.attempts.length, 1);
  assert.equal(storedQuestion(scenario), undefined);
  assertInvalidQuestion(await confirm(scenario));
  assert.deepEqual(scenario.github.merges, []);
});

test("the matching click from the same member merges the pinned preview once and removes the buttons", async (context) => {
  const scenario = setup(context);
  scenario.deliverPreview();
  await publish(scenario);

  const result = await confirm(scenario);

  assert.equal(result.outcome, "merge_context");
  assert.equal(result.report, mergeReports.merged(mergedTarget));
  assert.deepEqual(scenario.github.merges, [
    { number: pullRequestNumber, sha: commit },
  ]);
  assert.equal(scenario.store.state(21), "merged");
  assert.notEqual(storedQuestion(scenario).consumed_at, null);
  assert.deepEqual(buttonEdits(scenario), [
    {
      chatIdentifier: Number(groupIdentifier),
      messageIdentifier: questionMessageIdentifier,
      replyMarkup: mergeKeyboards.removed,
    },
  ]);

  const repeated = await confirm(scenario, { updateIdentifier: 22 });

  assertAlreadyHandled(repeated);
  assert.deepEqual(scenario.github.merges, [
    { number: pullRequestNumber, sha: commit },
  ]);
  assert.equal(scenario.store.state(22), undefined);
  assert.equal(scenario.telegram.edits.length, 1);
});

test("a keyboard that cannot be removed does not change the merge result", async (context) => {
  const scenario = setup(context);
  scenario.deliverPreview();
  await publish(scenario);
  scenario.telegram.editError = new Error("message can't be edited");

  const result = await confirm(scenario);

  assert.equal(result.report, mergeReports.merged(mergedTarget));
  assert.deepEqual(scenario.github.merges, [
    { number: pullRequestNumber, sha: commit },
  ]);
  assert.equal(scenario.telegram.edits.length, 1);
});

test("cancelling merges nothing and ends the question", async (context) => {
  const scenario = setup(context);
  scenario.deliverPreview();
  await publish(scenario);

  const result = await cancel(scenario);

  assert.deepEqual(result, {
    outcome: "merge_context",
    report: mergeReports.cancelled,
  });
  assert.deepEqual(scenario.github.merges, []);
  assert.notEqual(storedQuestion(scenario).consumed_at, null);
  assert.deepEqual(buttonEdits(scenario), [
    {
      chatIdentifier: Number(groupIdentifier),
      messageIdentifier: questionMessageIdentifier,
      replyMarkup: mergeKeyboards.removed,
    },
  ]);

  assertAlreadyHandled(await confirm(scenario, { updateIdentifier: 22 }));
  assert.deepEqual(scenario.github.merges, []);
});

for (const [name, options, assertResult] of [
  [
    "an unknown question identifier",
    { messageIdentifier: 901 },
    assertInvalidQuestion,
  ],
  [
    "a click on the notice instead of the question",
    { messageIdentifier: noticeMessageIdentifier },
    assertInvalidQuestion,
  ],
  [
    "a click without a message identifier",
    { messageIdentifier: null },
    assertInvalidQuestion,
  ],
  ["another member", { authorIdentifier: otherMemberIdentifier }, assertQuiet],
  [
    "another member cancelling",
    { authorIdentifier: otherMemberIdentifier, callbackData: "merge:cancel" },
    assertQuiet,
  ],
]) {
  test(`does not merge from ${name}`, async (context) => {
    const scenario = setup(context);
    scenario.deliverPreview();
    await publish(scenario);

    const result = await scenario.handler.handleCallback(
      questionClick(options),
    );

    assertResult(result);
    assert.deepEqual(scenario.github.merges, []);
    assert.equal(storedQuestion(scenario).consumed_at, null);
    assert.deepEqual(buttonEdits(scenario), []);
  });
}

for (const [name, age, expectedMerges] of [
  ["just before it expires", mergeQuestionLifetimeMilliseconds - 1, 1],
  ["once it expires", mergeQuestionLifetimeMilliseconds, 0],
]) {
  test(`a confirmation ${name}`, async (context) => {
    context.mock.timers.enable({ apis: ["Date"], now: 0 });
    const scenario = setup(context);
    scenario.deliverPreview();
    await publish(scenario);
    context.mock.timers.setTime(age);

    const result = await confirm(scenario);

    assert.equal(scenario.github.merges.length, expectedMerges);
    if (expectedMerges === 0) assertInvalidQuestion(result);
  });
}

for (const [name, age] of [
  ["while the question is valid", mergeQuestionLifetimeMilliseconds - 1],
  ["after expiry", mergeQuestionLifetimeMilliseconds],
]) {
  test(`pressing the button again ${name} asks a new question and retires the old one`, async (context) => {
    context.mock.timers.enable({ apis: ["Date"], now: 0 });
    const scenario = setup(context);
    scenario.deliverPreview();
    await publish(scenario);
    context.mock.timers.setTime(age);
    scenario.telegram.messageIdentifier = 901;

    await publish(scenario, { updateIdentifier: 22 });

    assert.equal(scenario.attempts.length, 2);
    assertInvalidQuestion(await confirm(scenario, { updateIdentifier: 23 }));
    assert.deepEqual(scenario.github.merges, []);
    await confirm(scenario, {
      updateIdentifier: 24,
      messageIdentifier: 901,
    });
    assert.deepEqual(scenario.github.merges, [
      { number: pullRequestNumber, sha: commit },
    ]);
  });
}

test("a used confirmation repeated after the lifetime was already handled", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: 0 });
  const scenario = setup(context);
  scenario.deliverPreview();
  await publish(scenario);
  await confirm(scenario);
  context.mock.timers.setTime(mergeQuestionLifetimeMilliseconds);

  assertAlreadyHandled(await confirm(scenario, { updateIdentifier: 22 }));
  assert.equal(scenario.github.merges.length, 1);
});

test("a question with an unreadable date never merges", async (context) => {
  const scenario = setup(context);
  scenario.deliverPreview();
  await publish(scenario);
  const database = openDatabase(scenario.storePath);
  database.exec("UPDATE merge_questions SET created_at = 'unreadable'");
  database.close();

  assertInvalidQuestion(await confirm(scenario));
  assert.deepEqual(scenario.github.merges, []);
});

test("another member's click leaves the question for the member it was fixed to", async (context) => {
  const scenario = setup(context);
  scenario.deliverPreview();
  await publish(scenario);

  await confirm(scenario, {
    authorIdentifier: otherMemberIdentifier,
    updateIdentifier: 22,
  });
  assert.deepEqual(scenario.github.merges, []);
  assert.equal(storedQuestion(scenario).consumed_at, null);

  const result = await confirm(scenario);

  assert.equal(result.report, mergeReports.merged(mergedTarget));
  assert.deepEqual(scenario.github.merges, [
    { number: pullRequestNumber, sha: commit },
  ]);
});

for (const [name, prepare, expected] of [
  [
    "the notice is replaced",
    (scenario) =>
      scenario.deliverPreview(
        deliveredPreviewRow({ notice: 801, publicationUpdate: 13 }),
      ),
    mergeReports.staleQuestion,
  ],
  [
    "the delivered commit changes",
    (scenario) =>
      scenario.deliverPreview(
        deliveredPreviewRow({ commitSha: "c".repeat(40) }),
      ),
    mergeReports.staleQuestion,
  ],
  [
    "instructions arrive after the question",
    (scenario) => {
      scenario.intervening.value = true;
    },
    mergeReports.staleQuestion,
  ],
  [
    "the pull request changes infrastructure",
    (scenario) => {
      scenario.github.changedPaths = ["apps/web/package.json"];
    },
    mergeReports.infrastructureChanges({ reviewUrl }),
  ],
  [
    "the changed files cannot be read",
    (scenario) => {
      scenario.github.changedPathsError = new Error("network");
    },
    mergeReports.unreadable(target),
  ],
  [
    "the preview label is removed",
    (scenario) => {
      scenario.github.pullRequest = openPullRequest({ previewLabeled: false });
    },
    mergeReports.noPreviewLabel(target),
  ],
  [
    "the preview is revoked",
    (scenario) => {
      scenario.github.pullRequest = openPullRequest({ previewRevoked: true });
    },
    mergeReports.previewRevoked(target),
  ],
  [
    "the checks stop being green",
    (scenario) => {
      scenario.github.checkRuns = [
        { name: "Validate", status: "completed", conclusion: "failure" },
      ];
    },
    mergeReports.checksNotGreen(target),
  ],
  [
    "the head moves",
    (scenario) => {
      scenario.github.pullRequest = openPullRequest({
        headSha: "c".repeat(40),
      });
    },
    mergeReports.headMoved(target),
  ],
  [
    "newer work appears",
    (scenario) => {
      scenario.newerWork.value = true;
    },
    mergeReports.newerWork(target),
  ],
]) {
  test(`a confirmation is refused when ${name}`, async (context) => {
    const scenario = setup(context);
    scenario.deliverPreview();
    await publish(scenario);
    prepare(scenario);

    const result = await confirm(scenario);

    assert.equal(result.outcome, "merge_context");
    assert.equal(result.report, expected);
    assert.deepEqual(scenario.github.merges, []);
    assert.notEqual(storedQuestion(scenario).consumed_at, null);
  });
}

test("a confirmation with intervening instructions names the exact range", async (context) => {
  const scenario = setup(context);
  scenario.deliverPreview();
  await publish(scenario);
  scenario.intervening.value = true;

  await confirm(scenario);

  assert.deepEqual(scenario.intervening.calls, [
    {
      sessionKey,
      afterUpdateIdentifier: 20,
      updateIdentifier: 21,
    },
  ]);
});

for (const [
  name,
  seedPrevious,
  expectedReport,
  expectedState,
  expectedDetail,
] of [
  [
    "a previous uncertain merge GitHub shows merged",
    (scenario) => {
      scenario.store.begin({
        updateIdentifier: 40,
        sessionKey,
        authorIdentifier: memberIdentifier,
        pullRequestNumber,
        commitSha: commit,
      });
      scenario.store.markUncertain(40);
      scenario.github.pullRequest = mergedPullRequest();
    },
    mergeReports.reconciled(mergedTarget),
    "merged",
  ],
  [
    "a previous uncertain merge GitHub shows open",
    (scenario) => {
      scenario.store.begin({
        updateIdentifier: 40,
        sessionKey,
        authorIdentifier: memberIdentifier,
        pullRequestNumber,
        commitSha: commit,
      });
      scenario.store.markUncertain(40);
    },
    mergeReports.uncertainOpen(target),
    "uncertain",
    new RegExp(`/merge ${pullRequestNumber} ${commit}`, "u"),
  ],
  [
    "a merge that is still running",
    (scenario) => {
      scenario.store.begin({
        updateIdentifier: 40,
        sessionKey,
        authorIdentifier: memberIdentifier,
        pullRequestNumber,
        commitSha: commit,
      });
    },
    mergeReports.alreadyInProgress(target),
    "merging",
  ],
]) {
  test(`the confirmation handles ${name} without merging again`, async (context) => {
    const scenario = setup(context);
    scenario.deliverPreview();
    await publish(scenario);
    seedPrevious(scenario);

    const result = await confirm(scenario);

    assert.equal(result.outcome, "merge_context");
    assert.equal(result.report, expectedReport);
    if (expectedDetail !== undefined) {
      assert.match(result.report, expectedDetail);
    }
    assert.equal(scenario.store.state(40), expectedState);
    assert.deepEqual(scenario.github.merges, []);
    assert.notEqual(storedQuestion(scenario).consumed_at, null);
  });
}

test("a restart keeps the question usable and never consumes it twice", async (context) => {
  const scenario = setup(context);
  scenario.deliverPreview();
  await publish(scenario);
  assert.equal(storedQuestion(scenario).consumed_at, null);

  scenario.reopen();

  const result = await confirm(scenario);
  assert.equal(result.report, mergeReports.merged(mergedTarget));
  assert.deepEqual(scenario.github.merges, [
    { number: pullRequestNumber, sha: commit },
  ]);

  scenario.reopen();
  const repeated = await confirm(scenario, { updateIdentifier: 22 });

  assertAlreadyHandled(repeated);
  assert.deepEqual(scenario.github.merges, [
    { number: pullRequestNumber, sha: commit },
  ]);
  assert.notEqual(storedQuestion(scenario).consumed_at, null);
});

test("re-verifies membership at confirmation and leaves the question unconsumed when denied", async (context) => {
  const scenario = setup(context);
  scenario.deliverPreview();
  await publish(scenario);
  const readsAfterPublish = scenario.github.reads;

  scenario.membership.result = {
    verified: false,
    reason: "not_a_group_member",
  };
  const revoked = await confirm(scenario, { updateIdentifier: 21 });
  assert.equal(revoked.outcome, "merge_context");
  assert.equal(revoked.report, mergeReports.membershipRevoked);
  assert.equal(scenario.github.reads, readsAfterPublish);
  assert.deepEqual(scenario.github.merges, []);
  assert.equal(storedQuestion(scenario).consumed_at, null);

  scenario.membership.result = {
    verified: false,
    reason: "membership_check_failed",
  };
  const unavailable = await confirm(scenario, { updateIdentifier: 22 });
  assert.equal(unavailable.outcome, "merge_context");
  assert.equal(unavailable.report, mergeReports.membershipUnavailable);
  assert.equal(scenario.github.reads, readsAfterPublish);
  assert.deepEqual(scenario.github.merges, []);
  assert.equal(storedQuestion(scenario).consumed_at, null);

  scenario.membership.result = { verified: true, status: "member" };
  const retried = await confirm(scenario, { updateIdentifier: 23 });
  assert.equal(retried.outcome, "merge_context");
  assert.equal(retried.report, mergeReports.merged(mergedTarget));
  assert.deepEqual(scenario.github.merges, [
    { number: pullRequestNumber, sha: commit },
  ]);
  assert.notEqual(storedQuestion(scenario).consumed_at, null);
});

test("refuses cleanly on GitHub read errors when asking and confirming", async (context) => {
  const publishScenario = setup(context);
  publishScenario.deliverPreview();
  publishScenario.github.readError = new Error("network");

  const publishResult = await publish(publishScenario);
  assert.equal(publishResult.outcome, "merge_context");
  assert.equal(publishResult.report, mergeReports.unreadable(target));
  assert.equal(publishScenario.attempts.length, 0);
  assert.equal(storedQuestion(publishScenario), undefined);

  const confirmScenario = setup(context);
  confirmScenario.deliverPreview();
  await publish(confirmScenario);
  confirmScenario.github.readError = new Error("network");

  const confirmResult = await confirm(confirmScenario);
  assert.equal(confirmResult.outcome, "merge_context");
  assert.equal(confirmResult.report, mergeReports.unreadable(target));
  assert.deepEqual(confirmScenario.github.merges, []);
  assert.notEqual(storedQuestion(confirmScenario).consumed_at, null);
});

test("refuses confirmation when the pull request is already merged", async (context) => {
  const scenario = setup(context);
  scenario.deliverPreview();
  await publish(scenario);
  scenario.github.pullRequest = mergedPullRequest();

  const result = await confirm(scenario);

  assert.equal(result.outcome, "merge_context");
  assert.equal(result.report, mergeReports.alreadyMerged(mergedTarget));
  assert.deepEqual(scenario.github.merges, []);
  assert.notEqual(storedQuestion(scenario).consumed_at, null);
});

test("records private trace actions without the text of the conversation", async (context) => {
  const scenario = setup(context);
  scenario.deliverPreview();

  await publish(scenario);
  await confirm(scenario);

  assert.deepEqual(
    scenario.traces.map((entry) => entry.action),
    [
      "merge_question_asked",
      "merge_confirmation_used",
      "merge_membership_verified",
      "merge_requested",
      "merge_completed",
    ],
  );
  for (const entry of scenario.traces) {
    assert.equal(
      entry.detail.toLowerCase().includes("validada"),
      false,
      entry.detail,
    );
    assert.equal(
      entry.detail.toLowerCase().includes("produccio"),
      false,
      entry.detail,
    );
  }
});

test("pressing the button on a behind branch synchronises without the old question", async (context) => {
  const scenario = setup(context, {
    github: mergeGithub({
      pullRequest: openPullRequest({
        mergeableState: "behind",
        headRef: "work",
      }),
    }),
  });
  scenario.deliverPreview();

  const result = await publish(scenario);

  assert.deepEqual(result, {
    ...scenario.synchronization.result,
    outcome: "merge_context",
  });
  assert.equal(scenario.attempts.length, 0);
  assert.equal(storedQuestion(scenario), undefined);
  assert.deepEqual(scenario.github.merges, []);
  assert.deepEqual(
    scenario.synchronization.calls.map((call) => call.target),
    [{ pullRequestNumber, commit, branch: "work" }],
  );
});

for (const [name, prepare, options] of [
  [
    "a non-member",
    (scenario) => {
      scenario.membership.result = { verified: false, reason: "not_member" };
    },
    {},
  ],
  [
    "newer work",
    (scenario) => {
      scenario.newerWork.value = true;
    },
    {},
  ],
  ["a click on another notice", () => {}, { messageIdentifier: 801 }],
]) {
  test(`pressing the button on a behind branch as ${name} never synchronises`, async (context) => {
    const scenario = setup(context, {
      github: mergeGithub({
        pullRequest: openPullRequest({ mergeableState: "behind" }),
      }),
    });
    scenario.deliverPreview();
    prepare(scenario);

    await publish(scenario, options);

    assert.deepEqual(scenario.synchronization.calls, []);
  });
}

for (const mergeableState of ["behind", "clean"]) {
  for (const [name, change, expected] of [
    [
      "newer work arrives",
      (scenario) => {
        scenario.newerWork.value = true;
      },
      mergeReports.newerWork(target),
    ],
    [
      "a newer notice is delivered",
      (scenario) => {
        scenario.deliverPreview(
          deliveredPreviewRow({ commitSha: "c".repeat(40), notice: 801 }),
        );
      },
      mergeReports.staleNotice,
    ],
    [
      "the preview is withdrawn",
      (scenario) => scenario.clearPreview(),
      mergeReports.staleNotice,
    ],
    [
      "the notice points to another commit",
      (scenario) => {
        scenario.deliverPreview(
          deliveredPreviewRow({ commitSha: "c".repeat(40) }),
        );
      },
      mergeReports.noDeliveredPreview,
    ],
    [
      "another merge of the pull request starts",
      (scenario) => {
        scenario.store.begin({
          updateIdentifier: 40,
          sessionKey,
          authorIdentifier: memberIdentifier,
          pullRequestNumber,
          commitSha: commit,
        });
      },
      mergeReports.alreadyInProgress(target),
    ],
  ]) {
    test(`pressing the button on a ${mergeableState} branch does nothing when ${name} during the GitHub read`, async (context) => {
      const github = mergeGithub({
        pullRequest: openPullRequest({ mergeableState }),
      });
      const scenario = setup(context, { github });
      scenario.deliverPreview();
      const { getPullRequest } = github;
      github.getPullRequest = async (...parameters) => {
        const pullRequest = await getPullRequest.apply(github, parameters);
        change(scenario);
        return pullRequest;
      };

      const result = await publish(scenario);

      assert.deepEqual(result, { outcome: "merge_context", report: expected });
      assert.deepEqual(scenario.synchronization.calls, []);
      assert.deepEqual(scenario.attempts, []);
      assert.equal(storedQuestion(scenario), undefined);
      assert.deepEqual(scenario.github.merges, []);
    });
  }
}

test("pressing the button on an up to date branch asks the question and never synchronises", async (context) => {
  const scenario = setup(context);
  scenario.deliverPreview();

  await publish(scenario);

  assert.equal(scenario.attempts.length, 1);
  assert.deepEqual(scenario.synchronization.calls, []);
});

test("confirming after the branch fell behind synchronises instead of merging", async (context) => {
  const scenario = setup(context);
  scenario.deliverPreview();
  await publish(scenario);
  scenario.github.pullRequest = openPullRequest({
    mergeableState: "behind",
    headRef: "work",
  });

  const result = await confirm(scenario);

  assert.equal(result.outcome, "merge_context");
  assert.equal(result.report, scenario.synchronization.result.report);
  assert.equal(scenario.synchronization.calls.length, 1);
  assert.deepEqual(scenario.github.merges, []);
  assert.notEqual(storedQuestion(scenario).consumed_at, null);
});

for (const step of ["publish", "confirm"]) {
  test(`${step} preserves the unknown result of a synchronization push`, async (context) => {
    const scenario = setup(context);
    scenario.deliverPreview();
    if (step === "confirm") await publish(scenario);
    scenario.github.pullRequest = openPullRequest({ mergeableState: "behind" });
    scenario.synchronization.result = {
      outcome: "uncertain",
      report: "Push no confirmat.",
    };

    const response = await (step === "publish"
      ? publish(scenario)
      : confirm(scenario));

    assert.deepEqual(response, scenario.synchronization.result);
    assert.deepEqual(scenario.github.merges, []);
  });
}

// The bridge asks the service before it admits a click, so an unusable button is
// answered privately and never becomes an instruction.
for (const [name, prepare, authorIdentifier, expected] of [
  [
    "the current notice of a verified member",
    () => {},
    memberIdentifier,
    undefined,
  ],
  [
    "a notice the service no longer has",
    (scenario) => scenario.clearPreview(),
    memberIdentifier,
    mergeCallbackAnswers.staleNotice,
  ],
  [
    "a notice another publication replaced",
    (scenario) =>
      scenario.deliverPreview(
        deliveredPreviewRow({ notice: 801, publicationUpdate: 13 }),
      ),
    memberIdentifier,
    mergeCallbackAnswers.staleNotice,
  ],
]) {
  test(`the publish button is refused before admission for ${name}`, async (context) => {
    const scenario = setup(context);
    scenario.deliverPreview();
    prepare(scenario);

    assert.equal(
      scenario.handler.callbackRefusal({
        updateIdentifier: 30,
        messageIdentifier: noticeMessageIdentifier,
        sessionKey,
        authorIdentifier,
        callbackData: mergeCallbackActions.publish,
      }),
      expected,
    );
    assert.equal(scenario.attempts.length, 0);
  });
}

for (const [name, prepare, authorIdentifier, message, expected] of [
  [
    "the author of the question",
    () => {},
    memberIdentifier,
    questionMessageIdentifier,
    undefined,
  ],
  [
    "the author cancelling",
    () => {},
    memberIdentifier,
    questionMessageIdentifier,
    undefined,
  ],
  [
    "another member",
    () => {},
    otherMemberIdentifier,
    questionMessageIdentifier,
    mergeCallbackAnswers.otherMember,
  ],
  [
    "a message that is not a question",
    () => {},
    memberIdentifier,
    901,
    mergeCallbackAnswers.invalidQuestion,
  ],
  [
    "a question that was already used",
    (scenario) => {
      scenario.store.consumeQuestion({
        sessionKey,
        questionMessageIdentifier,
        authorIdentifier: memberIdentifier,
      });
    },
    memberIdentifier,
    questionMessageIdentifier,
    mergeCallbackAnswers.usedQuestion,
  ],
]) {
  test(`the confirm button is refused before admission for ${name}`, async (context) => {
    const scenario = setup(context);
    scenario.deliverPreview();
    await publish(scenario);
    prepare(scenario);

    assert.equal(
      scenario.handler.callbackRefusal({
        updateIdentifier: 31,
        messageIdentifier: message,
        sessionKey,
        authorIdentifier,
        callbackData:
          name === "the author cancelling"
            ? mergeCallbackActions.cancel
            : mergeCallbackActions.confirm,
      }),
      expected,
    );
    assert.equal(scenario.attempts.length, 1);
  });
}

test("the confirm button is refused before admission once the question expired", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: 0 });
  const scenario = setup(context);
  scenario.deliverPreview();
  await publish(scenario);
  context.mock.timers.setTime(mergeQuestionLifetimeMilliseconds);

  assert.equal(
    scenario.handler.callbackRefusal({
      updateIdentifier: 31,
      messageIdentifier: questionMessageIdentifier,
      sessionKey,
      authorIdentifier: memberIdentifier,
      callbackData: mergeCallbackActions.confirm,
    }),
    mergeCallbackAnswers.expiredQuestion,
  );
});

test("an unknown button is refused before admission and never reaches the queue", async (context) => {
  const scenario = setup(context);
  scenario.deliverPreview();

  assert.equal(
    scenario.handler.callbackRefusal({
      updateIdentifier: 32,
      messageIdentifier: questionMessageIdentifier,
      sessionKey,
      authorIdentifier: memberIdentifier,
      callbackData: `merge:publish:${pullRequestNumber}`,
    }),
    mergeCallbackAnswers.unknownAction,
  );
  assert.equal(scenario.attempts.length, 0);
});
