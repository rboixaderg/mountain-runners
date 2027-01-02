// Deterministic merge on request (T8.4) and with two buttons.
//
// A verified person asks with the literal command `/merge`, `/merge <PR>` or
// `/merge <PR> <SHA>` to merge the pull request and commit of the newest
// confirmed and delivered preview notice of the topic. The same person may press
// «Publicar al web» on that notice: the service then asks its fixed question with
// «Sí, publicar a producció» and «Cancel·lar», and only that person's click on
// that question authorizes the same merge. A button carries one server action and
// nothing else: the pull request and the commit always come from the records the
// service wrote. Free text authorizes neither step, and the model never sees a
// click. Prose is never a merge. A green CI result is not delivery. The service
// pins the request to the notice, verifies the person's membership again, re-reads
// the pull request, its preview label and its required checks and only then asks
// GitHub for a squash merge of exactly that commit, with its own credential.
//
// The request is durable before the merge call. A result that is not known is
// never repeated: the next request, or the next start, reads the pull request
// first and closes the request as merged only if GitHub shows it merged. A
// request that clears an unknown result never merges: the person asks again.

import { parseSessionKey } from "telegram-pi-bridge/sessions";
import {
  isDefiniteRejection,
  readLivePullRequest,
  statusClass,
} from "../repository/github.mjs";
import { mergeBeginResults } from "../repository/merge-request-store.mjs";
import { isNoticeMessageIdentifier } from "../repository/publication-store.mjs";
import {
  defaultRequestTimeoutMilliseconds,
  requestSignal,
  sleep,
} from "../repository/request-signal.mjs";
import {
  changesNoInfrastructure,
  mergeCallbackActions,
  mergeCallbackAnswers,
  mergeKeyboards,
  mergeReports,
  mergeSynchronizationRequestedAction,
  pullRequestReviewUrl,
  shortCommit,
  turnOutcomes,
} from "../policy/development.mjs";

const mergeCommandPrefix = "/merge";
const mergeCommandPattern =
  /^\/merge(?:[ \t]+#?(\d+)(?:[ \t]+([a-f0-9]{40}))?)?$/u;
const mergeMethod = "squash";
// The topic merges no symbolic link, submodule or executable file.
const regularFileMode = "100644";
// The outcome of an instruction that is a button click, never a merge of its own:
// a click authorizes nothing by itself and never counts as newer work.
export const mergeCallbackOutcome = "merge_context";
const quietCallback = { outcome: mergeCallbackOutcome };
// A question older than this authorizes nothing.
export const mergeQuestionLifetimeMilliseconds = 24 * 60 * 60 * 1000;

function isExpiredQuestion(question) {
  const age = Date.now() - Date.parse(question.created_at);
  // An unreadable date has no age, so it counts as expired.
  return !(age < mergeQuestionLifetimeMilliseconds);
}

const mergeableStates = {
  clean: "clean",
  behind: "behind",
  dirty: "dirty",
  unknown: "unknown",
};
// GitHub computes mergeability lazily: `unknown` is read again a bounded number
// of times before the request is refused as unreadable.
const mergeabilityAttempts = 3;

const refusals = {
  usage: "usage",
  membershipRevoked: "membership_revoked",
  membershipUnavailable: "membership_unavailable",
  noDeliveredPreview: "no_delivered_preview",
  predatesPreview: "predates_preview",
  otherPullRequest: "other_pull_request",
  commitMismatch: "commit_mismatch",
  newerWork: "newer_work",
  alreadyHandled: "already_handled",
  invalidQuestion: "invalid_question",
  questionSendFailed: "question_send_failed",
  staleNotice: "stale_notice",
  checksPending: "checks_pending",
  alreadyInProgress: "already_in_progress",
  uncertainPending: "uncertain_pending",
  uncertainClosed: "uncertain_closed",
  alreadyMerged: "already_merged",
  notOpen: "not_open",
  draft: "draft",
  notMainBase: "not_main_base",
  notMainRepository: "not_main_repository",
  headMoved: "head_moved",
  previewRevoked: "preview_revoked",
  noPreviewLabel: "no_preview_label",
  checksNotGreen: "checks_not_green",
  behind: "behind",
  notClean: "not_clean",
  infrastructureChanges: "infrastructure_changes",
  unreadable: "unreadable",
};

/**
 * Recognise the merge command in the whole instruction text. Returns null when
 * the text is not a merge command, `{ valid: false }` for anything that starts
 * with `/merge` but is not one of the three accepted forms, and the optional
 * pull request number and full commit otherwise.
 */
export function parseMergeCommand(text) {
  const trimmed = text.trim();
  if (!trimmed.startsWith(mergeCommandPrefix)) {
    return null;
  }
  const parsed = mergeCommandPattern.exec(trimmed);
  if (parsed === null) {
    return { valid: false };
  }
  const [, number, commit] = parsed;
  if (number === undefined) {
    return { valid: true };
  }
  const pullRequestNumber = Number(number);
  if (!Number.isSafeInteger(pullRequestNumber) || pullRequestNumber < 1) {
    return { valid: false };
  }
  return { valid: true, pullRequestNumber, commit };
}

function describeTarget({ pullRequestNumber, commit }) {
  return `#${pullRequestNumber} ${shortCommit(commit)}`;
}

function rowTarget(row) {
  return {
    pullRequestNumber: row.pull_request_number,
    commit: row.commit_sha,
  };
}

/**
 * Whether the delivered preview is still exactly the one a question pins: the
 * same publication and notice, pull request and commit.
 */
function isPinnedDelivery(delivered, pin) {
  return (
    delivered?.update_identifier === pin.publicationUpdateIdentifier &&
    delivered.notice_message_identifier === pin.noticeMessageIdentifier &&
    delivered.pull_request_number === pin.pullRequestNumber &&
    delivered.commit_sha === pin.commit
  );
}

export function createMergeRequests({
  store,
  findDeliveredPreview,
  hasNewerWork,
  hasInterveningInstructions,
  verifyMembership,
  // Prepares a branch that is behind main. Called with the request, the trusted
  // pin `{ pullRequestNumber, commit, branch }` and `{ signal }`; it
  // returns the result the request ends with.
  synchronizeBehind,
  github,
  repository,
  requiredChecks,
  telegram,
  retryDelayMilliseconds = 2000,
  requestTimeoutMilliseconds = defaultRequestTimeoutMilliseconds,
  recordTrace = () => {},
  // The text of a report is an effect the next turn of the topic must know.
  recordServiceNote,
  logger = () => {},
}) {
  function safeTrace(entry) {
    try {
      recordTrace(entry);
    } catch (error) {
      logger(
        "merge_trace_failed",
        error instanceof Error ? error.name : "unknown",
      );
    }
  }

  function traceRequest(request, action, detail) {
    safeTrace({
      updateIdentifier: request.updateIdentifier,
      authorIdentifier: request.authorIdentifier,
      sessionKey: request.sessionKey,
      action,
      detail,
    });
  }

  function refuse(request, reason, text, target) {
    traceRequest(
      request,
      "merge_refused",
      target ? `${reason} ${describeTarget(target)}` : reason,
    );
    return { outcome: turnOutcomes.answered, report: text };
  }

  const refusalTexts = {
    [refusals.notOpen]: mergeReports.notOpen,
    [refusals.draft]: mergeReports.draft,
    [refusals.notMainBase]: mergeReports.notMainBase,
    [refusals.notMainRepository]: mergeReports.notMainRepository,
    [refusals.headMoved]: mergeReports.headMoved,
    [refusals.previewRevoked]: mergeReports.previewRevoked,
    [refusals.noPreviewLabel]: mergeReports.noPreviewLabel,
    [refusals.checksNotGreen]: mergeReports.checksNotGreen,
    [refusals.behind]: mergeReports.behind,
    [refusals.notClean]: mergeReports.notClean,
    [refusals.infrastructureChanges]: ({ pullRequestNumber }) =>
      mergeReports.infrastructureChanges({
        reviewUrl: pullRequestReviewUrl({ repository, pullRequestNumber }),
      }),
    [refusals.unreadable]: mergeReports.unreadable,
  };

  function alreadyMergedAnswer(request, target, pullRequest) {
    return refuse(
      request,
      refusals.alreadyMerged,
      mergeReports.alreadyMerged({
        pullRequestNumber: target.pullRequestNumber,
        mergeCommit: pullRequest.mergeCommitSha,
        pullRequestUrl: pullRequest.htmlUrl,
      }),
      target,
    );
  }

  /** Read the pull request, reading again while GitHub still computes it. */
  async function readPullRequest(number, signal) {
    let pullRequest;
    for (let attempt = 1; attempt <= mergeabilityAttempts; attempt += 1) {
      pullRequest = await github.getPullRequest({
        number,
        signal: requestSignal(signal, requestTimeoutMilliseconds),
      });
      if (pullRequest.mergeableState !== mergeableStates.unknown) {
        return pullRequest;
      }
      if (attempt < mergeabilityAttempts) {
        await sleep(retryDelayMilliseconds, signal);
        signal?.throwIfAborted();
      }
    }
    return pullRequest;
  }

  /**
   * The refusal of a live pull request that is not clearly mergeable, or null.
   * Unknown mergeability after the retries is unreadable.
   */
  function refusalFor(pullRequest, target, classification) {
    // A merged pull request is not simply "not open": the person must learn that
    // the change is already in the project, not that it can never be merged.
    if (pullRequest.merged === true) return refusals.alreadyMerged;
    if (pullRequest.state !== "open") return refusals.notOpen;
    if (pullRequest.draft) return refusals.draft;
    if (pullRequest.baseRef !== "main") return refusals.notMainBase;
    if (
      pullRequest.headRepository?.toLowerCase() !== repository.toLowerCase()
    ) {
      return refusals.notMainRepository;
    }
    if (pullRequest.headSha !== target.commit) return refusals.headMoved;
    // A maintainer's revocation wins over the label in the final live read.
    if (pullRequest.previewRevoked) return refusals.previewRevoked;
    if (!pullRequest.previewLabeled) return refusals.noPreviewLabel;
    // An unreadable mergeability makes the check reads pointless.
    if (pullRequest.mergeableState === mergeableStates.unknown) {
      return refusals.unreadable;
    }
    if (classification.state !== "success") return refusals.checksNotGreen;
    switch (pullRequest.mergeableState) {
      case mergeableStates.clean:
        return null;
      case mergeableStates.behind:
        return refusals.behind;
      case mergeableStates.dirty:
        // GitHub reports conflicts with main as dirty, not behind. The
        // synchronizer verifies ancestry before changing the worktree.
        return refusals.behind;
      default:
        return refusals.notClean;
    }
  }

  /** Whether the topic may merge what the pinned commit changes. */
  async function readTopicMergeable(commit, signal) {
    const { paths, presentPaths } = await github.getChangedPaths({
      commit,
      signal: requestSignal(signal, requestTimeoutMilliseconds),
    });
    if (!changesNoInfrastructure(paths)) return false;
    const modes = await github.getTreeModes({
      commit,
      signal: requestSignal(signal, requestTimeoutMilliseconds),
    });
    return presentPaths.every((path) => modes.get(path) === regularFileMode);
  }

  /**
   * Re-read the live state of the pinned commit. The pull request is returned
   * with its refusal so the reply can use its review URL without a second read,
   * and with the classification so a click can say whether the checks are still
   * running or have ended another way.
   */
  async function readMergeState(target, signal) {
    const initial = await readPullRequest(target.pullRequestNumber, signal);
    // GitHub reports unknown mergeability for merged and closed pull requests.
    if (initial.merged === true) {
      return { pullRequest: initial, refusal: refusals.alreadyMerged };
    }
    if (initial.state !== "open") {
      return { pullRequest: initial, refusal: refusals.notOpen };
    }
    if (initial.mergeableState === mergeableStates.unknown) {
      return { pullRequest: initial, refusal: refusals.unreadable };
    }
    // Keep the mergeability retries, then check a consistent live head and its checks.
    const live = await readLivePullRequest({
      github,
      number: target.pullRequestNumber,
      requiredChecks,
      signal: requestSignal(signal, requestTimeoutMilliseconds),
    });
    const pullRequest = live.pullRequest;
    const refusal = refusalFor(pullRequest, target, live.classification);
    // A branch that would be synchronised is checked too: a change the topic
    // cannot merge never gets a synchronisation or a new preview.
    if (refusal !== null && refusal !== refusals.behind) {
      return { pullRequest, refusal, classification: live.classification };
    }
    if (!(await readTopicMergeable(target.commit, signal))) {
      return {
        pullRequest,
        refusal: refusals.infrastructureChanges,
        classification: live.classification,
      };
    }
    return { pullRequest, refusal, classification: live.classification };
  }

  function readPullRequestOf(pullRequestNumber, signal) {
    return github.getPullRequest({
      number: pullRequestNumber,
      signal: requestSignal(signal, requestTimeoutMilliseconds),
    });
  }

  function closeAsReconciled(row, mergeCommit) {
    if (!store.markMerged(row.update_identifier, mergeCommit)) {
      return false;
    }
    safeTrace({
      updateIdentifier: row.update_identifier,
      authorIdentifier: row.author_identifier,
      sessionKey: row.session_key,
      action: "merge_reconciled",
      detail: `${describeTarget(rowTarget(row))} ${mergeCommit}`,
    });
    return true;
  }

  /**
   * The pull request and commit a person confirms to clear an unknown result.
   * The unknown PUT was pinned to the row's commit with `sha`, so once the head
   * has moved and GitHub shows the pull request unmerged, that merge can no
   * longer happen. The explicit SHA of the current head, from a verified member,
   * is then the decision ADR 0013 requires to reconcile, not to merge.
   */
  function confirmationTarget(row, pullRequest) {
    if (pullRequest.headSha === row.commit_sha) {
      return rowTarget(row);
    }
    return { ...rowTarget(row), commit: pullRequest.headSha };
  }

  /**
   * The request this one must settle before anything else: an earlier merge of
   * the same pull request, in this topic, with an unknown result. Reading the
   * pull request decides: merged closes the row; closed without merging closes
   * it for good; an open one waits for the person, who clears it with the strict
   * `/merge <PR> <SHA>` of the row's commit, or of the current head once it has
   * moved. A short form only reads that result and never clears it.
   *
   * Returns `{ answer }` when the request ends here, `{ cleared }` with the
   * confirmed target when the row was cleared, or null when this topic has no
   * unknown result for the pull request. A cleared row never merges from the
   * same request.
   */
  async function settleUncertain(
    request,
    pullRequestNumber,
    command,
    { signal } = {},
  ) {
    const row = store
      .uncertain()
      .find(
        (candidate) =>
          candidate.pull_request_number === pullRequestNumber &&
          candidate.session_key === request.sessionKey,
      );
    if (row === undefined) {
      return null;
    }
    const target = rowTarget(row);
    let pullRequest;
    try {
      pullRequest = await readPullRequestOf(row.pull_request_number, signal);
    } catch (error) {
      signal?.throwIfAborted();
      logger(
        "merge_read_failed",
        error instanceof Error ? error.name : "unknown",
      );
      return {
        answer: refuse(
          request,
          refusals.unreadable,
          mergeReports.unreadable(target),
          target,
        ),
      };
    }
    if (pullRequest.merged) {
      tryRecord(() => closeAsReconciled(row, pullRequest.mergeCommitSha));
      return {
        answer: {
          outcome: turnOutcomes.answered,
          report: mergeReports.reconciled({
            pullRequestNumber: row.pull_request_number,
            mergeCommit: pullRequest.mergeCommitSha,
            pullRequestUrl: pullRequest.htmlUrl,
          }),
        },
      };
    }
    if (pullRequest.state !== "open") {
      // The pull request is closed without merging: that merge can never happen,
      // so it never waits for a person again on every start.
      tryRecord(() => store.markNotMerged(row.update_identifier));
      return {
        answer: refuse(
          request,
          refusals.uncertainClosed,
          mergeReports.uncertainClosed(target),
          target,
        ),
      };
    }
    const confirmation = confirmationTarget(row, pullRequest);
    // A short form names no commit, so it can never confirm and clear the row.
    if (command.commit !== confirmation.commit) {
      return {
        answer: refuse(
          request,
          refusals.uncertainPending,
          mergeReports.uncertainOpen(confirmation),
          target,
        ),
      };
    }
    // The person confirmed the commit: GitHub does not show the unknown result
    // merged, so the row ends. A row that cannot be closed still blocks the
    // request: it must never be passed with the unknown result still open.
    if (!tryRecord(() => store.markNotMerged(row.update_identifier))) {
      return {
        answer: refuse(
          request,
          refusals.uncertainPending,
          mergeReports.uncertainOpen(confirmation),
          target,
        ),
      };
    }
    traceRequest(
      request,
      "merge_uncertain_cleared",
      describeTarget(confirmation),
    );
    return { cleared: confirmation };
  }

  /** Resolve the pull request and commit of the newest delivered preview. */
  function resolveDelivered(request, command, delivered) {
    if (delivered === undefined) {
      return {
        answer: refuse(
          request,
          refusals.noDeliveredPreview,
          mergeReports.noDeliveredPreview,
        ),
      };
    }
    const target = {
      pullRequestNumber: delivered.pull_request_number,
      commit: delivered.commit_sha,
    };
    if (
      command.pullRequestNumber !== undefined &&
      command.pullRequestNumber !== target.pullRequestNumber
    ) {
      return {
        answer: refuse(
          request,
          refusals.otherPullRequest,
          mergeReports.otherPullRequest({
            requestedNumber: command.pullRequestNumber,
            pullRequestNumber: target.pullRequestNumber,
          }),
          target,
        ),
      };
    }
    if (command.commit !== undefined && command.commit !== target.commit) {
      return {
        answer: refuse(
          request,
          refusals.commitMismatch,
          mergeReports.commitMismatch(target),
          target,
        ),
      };
    }
    if (
      hasNewerWork({
        sessionKey: request.sessionKey,
        updateIdentifier: request.updateIdentifier,
      })
    ) {
      return {
        answer: refuse(
          request,
          refusals.newerWork,
          mergeReports.newerWork(target),
          target,
        ),
      };
    }
    return { target };
  }

  /** Record the end of a merge whose result is known; the answer never depends on it. */
  function tryRecord(recordEnd) {
    try {
      return recordEnd() !== false;
    } catch (error) {
      logger(
        "merge_state_failed",
        error instanceof Error ? error.name : "unknown",
      );
      return false;
    }
  }

  function answerRejectedOrUnknown(request, target, error) {
    if (isDefiniteRejection(error)) {
      logger("merge_failed", error.name);
      traceRequest(
        request,
        "merge_failed",
        `${describeTarget(target)} HTTP ${statusClass(error.status)}`,
      );
      // If the end cannot be saved the row stays `merging` and the restart reads
      // the pull request, so the answer is the unknown-result one.
      if (tryRecord(() => store.markFailed(request.updateIdentifier))) {
        return {
          outcome: turnOutcomes.answered,
          report: mergeReports.failed(target),
        };
      }
      return {
        outcome: turnOutcomes.answered,
        report: mergeReports.uncertain(target),
      };
    }
    // The merge may or may not have happened: it is never requested again
    // blindly, and the next request reads the pull request first.
    logger("merge_uncertain", error instanceof Error ? error.name : "unknown");
    traceRequest(request, "merge_uncertain", describeTarget(target));
    tryRecord(() => store.markUncertain(request.updateIdentifier));
    return {
      outcome: turnOutcomes.answered,
      report: mergeReports.uncertain(target),
    };
  }

  async function requestMerge(request, target, signal, pullRequestUrl) {
    traceRequest(request, "merge_requested", describeTarget(target));
    let merged;
    try {
      merged = await github.mergePullRequest({
        number: target.pullRequestNumber,
        sha: target.commit,
        signal: requestSignal(signal, requestTimeoutMilliseconds),
      });
    } catch (error) {
      return answerRejectedOrUnknown(request, target, error);
    }
    traceRequest(
      request,
      "merge_completed",
      `#${target.pullRequestNumber} ${target.commit} ${mergeMethod} ${merged.mergeCommitSha}`,
    );
    const report = {
      pullRequestNumber: target.pullRequestNumber,
      mergeCommit: merged.mergeCommitSha,
      pullRequestUrl,
    };
    // The merge happened. If the end cannot be saved the row stays `merging` and
    // the restart reads the pull request and closes it as merged.
    const saved = tryRecord(() =>
      store.markMerged(request.updateIdentifier, merged.mergeCommitSha),
    );
    return {
      outcome: turnOutcomes.answered,
      report: saved
        ? mergeReports.merged(report)
        : mergeReports.mergedUnsaved(report),
    };
  }

  async function membershipRefusal(request, signal) {
    // The membership is verified before GitHub is asked anything: a person who
    // left the group can neither merge nor make the service read a pull request
    // for them.
    const membership = await verifyMembership(request.authorIdentifier, signal);
    // A service stop is an abort, not a refusal; a read that ran out of its own
    // deadline is a failed check below and asks the person to try again.
    signal?.throwIfAborted();
    if (!membership.verified) {
      if (membership.reason === "membership_check_failed") {
        return refuse(
          request,
          refusals.membershipUnavailable,
          mergeReports.membershipUnavailable,
        );
      }
      return refuse(
        request,
        refusals.membershipRevoked,
        mergeReports.membershipRevoked,
      );
    }
    return null;
  }

  /** The instruction runner calls this for a recognised merge command. */
  async function handle(request, command, { signal } = {}) {
    if (!command.valid) {
      return refuse(request, refusals.usage, mergeReports.usage);
    }
    const denied = await membershipRefusal(request, signal);
    if (denied !== null) return denied;

    const delivered = findDeliveredPreview(request.sessionKey) ?? undefined;
    // The unknown result of this topic's pull request is settled first: a short
    // form only reads it, and only the full form clears it. Neither clears and
    // merges in the same request.
    const pullRequestNumber =
      command.pullRequestNumber ?? delivered?.pull_request_number;
    if (pullRequestNumber !== undefined) {
      const settled = await settleUncertain(
        request,
        pullRequestNumber,
        command,
        { signal },
      );
      if (settled?.answer) return settled.answer;
      if (settled?.cleared) {
        return {
          outcome: turnOutcomes.answered,
          report: mergeReports.uncertainCleared(settled.cleared),
        };
      }
    }
    return mergeDelivered(request, command, delivered, signal, {
      requireAfterNotice: true,
    });
  }

  /** Hand the pinned pull request to the injected synchronisation, never merging. */
  async function synchronize(request, target, pullRequest, signal) {
    try {
      recordTrace({
        updateIdentifier: request.updateIdentifier,
        authorIdentifier: request.authorIdentifier,
        sessionKey: request.sessionKey,
        action: mergeSynchronizationRequestedAction,
        detail: describeTarget(target),
      });
      return await synchronizeBehind(
        request,
        {
          ...target,
          branch: pullRequest.headRef,
        },
        { signal },
      );
    } catch (error) {
      signal?.throwIfAborted();
      logger(
        "merge_sync_failed",
        error instanceof Error ? error.name : "unknown",
      );
      return refuse(
        request,
        refusals.behind,
        refusalTexts[refusals.behind](target),
        target,
      );
    }
  }

  /**
   * A queued `/merge` written before the delivered notice cannot have seen it.
   * Telegram message identifiers grow within a chat, so the request must be
   * newer than the notice; a missing identifier fails closed.
   */
  function predatesNotice(request, delivered) {
    return !(
      Number.isSafeInteger(request.messageIdentifier) &&
      request.messageIdentifier > delivered.notice_message_identifier
    );
  }

  function refusePredating(request, target) {
    return refuse(
      request,
      refusals.predatesPreview,
      mergeReports.noDeliveredPreview,
      target,
    );
  }

  function isCurrentNotice(request, delivered) {
    return delivered?.notice_message_identifier === request.messageIdentifier;
  }

  function refuseStaleNotice(request) {
    return refuse(request, refusals.staleNotice, mergeReports.staleNotice);
  }

  function openRequestRefusal(request, target) {
    if (!store.hasOpenRequest(target.pullRequestNumber)) return null;
    return refuse(
      request,
      refusals.alreadyInProgress,
      mergeReports.alreadyInProgress(target),
      target,
    );
  }

  /**
   * The live reads awaited GitHub, so the delivered preview and the work of the
   * topic are read again before acting: a newer notice, another pull request or
   * commit, or newer work refuses instead of acting on a state the person no
   * longer confirmed. Returns the refusal, or null when nothing changed.
   */
  function recheckDelivered(
    request,
    command,
    delivered,
    target,
    { requireAfterNotice = false } = {},
  ) {
    const current = findDeliveredPreview(request.sessionKey) ?? undefined;
    const rechecked = resolveDelivered(request, command, current);
    if (rechecked.answer) {
      return rechecked.answer;
    }
    if (requireAfterNotice && predatesNotice(request, current)) {
      return refusePredating(request, rechecked.target);
    }
    if (
      current.notice_message_identifier !==
        delivered.notice_message_identifier ||
      rechecked.target.pullRequestNumber !== target.pullRequestNumber ||
      rechecked.target.commit !== target.commit
    ) {
      return refuse(
        request,
        refusals.noDeliveredPreview,
        mergeReports.noDeliveredPreview,
      );
    }
    return null;
  }

  async function mergeDelivered(
    request,
    command,
    delivered,
    signal,
    { requireAfterNotice = false } = {},
  ) {
    const { target, answer } = resolveDelivered(request, command, delivered);
    if (answer) {
      return answer;
    }
    if (requireAfterNotice && predatesNotice(request, delivered)) {
      return refusePredating(request, target);
    }
    traceRequest(request, "merge_membership_verified", describeTarget(target));

    let mergeState;
    try {
      mergeState = await readMergeState(target, signal);
    } catch (error) {
      signal?.throwIfAborted();
      logger(
        "merge_read_failed",
        error instanceof Error ? error.name : "unknown",
      );
      mergeState = { pullRequest: null, refusal: refusals.unreadable };
    }
    if (mergeState.refusal === refusals.alreadyMerged) {
      return alreadyMergedAnswer(request, target, mergeState.pullRequest);
    }
    const behind = mergeState.refusal === refusals.behind;
    if (mergeState.refusal !== null && !behind) {
      return refuse(
        request,
        mergeState.refusal,
        refusalTexts[mergeState.refusal](target),
        target,
      );
    }

    // Immediately before the durable request and the PUT.
    const changed = recheckDelivered(request, command, delivered, target, {
      requireAfterNotice,
    });
    if (changed !== null) return changed;
    // A behind branch never merges from this request: it is prepared and the
    // person asks again after the new preview.
    if (behind) {
      const inProgress = openRequestRefusal(request, target);
      if (inProgress !== null) return inProgress;
      return synchronize(request, target, mergeState.pullRequest, signal);
    }

    const begun = store.begin({
      updateIdentifier: request.updateIdentifier,
      sessionKey: request.sessionKey,
      authorIdentifier: request.authorIdentifier,
      pullRequestNumber: target.pullRequestNumber,
      commitSha: target.commit,
    });
    if (begun === mergeBeginResults.duplicate) {
      return refuse(
        request,
        refusals.alreadyHandled,
        mergeReports.alreadyHandled,
        target,
      );
    }
    if (begun === mergeBeginResults.open) {
      return refuse(
        request,
        refusals.alreadyInProgress,
        mergeReports.alreadyInProgress(target),
        target,
      );
    }
    return requestMerge(
      request,
      target,
      signal,
      mergeState.pullRequest.htmlUrl,
    );
  }

  /**
   * The private answer of a click the service does not admit, or undefined when
   * the click may become an instruction. It runs before the queue, so an
   * unusable button, another member or a question that already ended consumes
   * nothing and never reaches the model. Every check is repeated when the click
   * runs, because the state can change between admission and execution.
   */
  function callbackRefusal(callback) {
    const { callbackData, sessionKey, messageIdentifier, authorIdentifier } =
      callback;
    if (callbackData === mergeCallbackActions.publish) {
      const delivered = findDeliveredPreview(sessionKey) ?? undefined;
      return delivered?.notice_message_identifier === messageIdentifier
        ? undefined
        : mergeCallbackAnswers.staleNotice;
    }
    if (
      callbackData !== mergeCallbackActions.confirm &&
      callbackData !== mergeCallbackActions.cancel
    ) {
      return mergeCallbackAnswers.unknownAction;
    }
    const question = store.question({
      sessionKey,
      questionMessageIdentifier: messageIdentifier,
    });
    if (question === undefined) return mergeCallbackAnswers.invalidQuestion;
    // Only the person who started the validation uses its buttons.
    if (question.author_identifier !== authorIdentifier) {
      return mergeCallbackAnswers.otherMember;
    }
    if (question.consumed_at) return mergeCallbackAnswers.usedQuestion;
    if (isExpiredQuestion(question))
      return mergeCallbackAnswers.expiredQuestion;
    return undefined;
  }

  /**
   * Remove the buttons of a question that ended. Telegram can refuse the edit,
   * and that never changes the result of the action the person already took.
   */
  async function clearKeyboard(sessionKey, messageIdentifier, signal) {
    const { chatIdentifier } = parseSessionKey(sessionKey);
    try {
      await telegram.editMessageReplyMarkup({
        chatIdentifier,
        messageIdentifier,
        replyMarkup: mergeKeyboards.removed,
        signal,
      });
    } catch (error) {
      logger(
        "merge_keyboard_clear_failed",
        error instanceof Error ? error.name : "unknown",
      );
    }
  }

  /**
   * Send the fixed question of a pinned preview and store it only after Telegram
   * confirmed the message: a failed or unknown send leaves no valid question. The
   * question carries the two buttons of the closed decision.
   */
  async function askQuestion(request, delivered, target, { signal } = {}) {
    const key = {
      sessionKey: request.sessionKey,
      noticeMessageIdentifier: delivered.notice_message_identifier,
      authorIdentifier: request.authorIdentifier,
    };
    // Each click asks again: the unanswered question it replaces, expired or
    // not, stops being valid.
    store.retireQuestion(key);
    const pin = {
      ...target,
      publicationUpdateIdentifier: delivered.update_identifier,
      noticeMessageIdentifier: delivered.notice_message_identifier,
    };
    const stillCurrent = () =>
      isPinnedDelivery(findDeliveredPreview(request.sessionKey), pin) &&
      !hasNewerWork(request) &&
      !store.hasOpenRequest(target.pullRequestNumber);
    const { chatIdentifier, threadIdentifier } = parseSessionKey(
      request.sessionKey,
    );
    const sent = await telegram.sendMessage({
      chatIdentifier,
      messageThreadIdentifier: threadIdentifier,
      text: mergeReports.question,
      replyMarkup: mergeKeyboards.question,
      signal: requestSignal(signal, requestTimeoutMilliseconds),
    });
    if (isNoticeMessageIdentifier(sent?.message_id) && stillCurrent()) {
      const saved = store.saveQuestion({
        ...key,
        questionMessageIdentifier: sent.message_id,
        publicationUpdateIdentifier: delivered.update_identifier,
        validationUpdateIdentifier: request.updateIdentifier,
        pullRequestNumber: target.pullRequestNumber,
        commitSha: target.commit,
      });
      if (saved) {
        traceRequest(
          request,
          "merge_question_asked",
          `#${target.pullRequestNumber} ${target.commit}`,
        );
      }
    }
    return quietCallback;
  }

  /**
   * «Publicar al web» on the current notice: the only path to the question. The
   * click authorizes nothing by itself, and every value comes from the records
   * the service wrote.
   */
  async function publishFromNotice(request, signal) {
    const delivered = findDeliveredPreview(request.sessionKey) ?? undefined;
    if (!isCurrentNotice(request, delivered)) return refuseStaleNotice(request);
    const denied = await membershipRefusal(request, signal);
    if (denied !== null) return denied;
    // The topic-wide work guard includes this publication's unreported CI.
    // Give the specific retry message without letting this click do any work.
    if (delivered.ci_state === "pending") {
      return refuse(
        request,
        refusals.checksPending,
        mergeReports.checksPending,
      );
    }
    const { target, answer } = resolveDelivered(request, {}, delivered);
    if (answer) return answer;
    const inProgress = openRequestRefusal(request, target);
    if (inProgress !== null) return inProgress;
    let live;
    try {
      live = await readMergeState(target, signal);
    } catch (error) {
      signal?.throwIfAborted();
      logger(
        "merge_question_failed",
        error instanceof Error ? error.name : "unknown",
      );
      return refuse(
        request,
        refusals.unreadable,
        mergeReports.unreadable(target),
        target,
      );
    }
    if (live.refusal === refusals.alreadyMerged) {
      return alreadyMergedAnswer(request, target, live.pullRequest);
    }
    if (live.refusal === refusals.checksNotGreen) {
      // A check that is still running asks the person to press again. One that
      // ended another way is a refusal.
      const pending = live.classification?.state === "pending";
      return refuse(
        request,
        pending ? refusals.checksPending : refusals.checksNotGreen,
        pending
          ? mergeReports.checksPending
          : refusalTexts[refusals.checksNotGreen](target),
        target,
      );
    }
    const behind = live.refusal === refusals.behind;
    if (live.refusal !== null && !behind) {
      return refuse(
        request,
        live.refusal,
        refusalTexts[live.refusal](target),
        target,
      );
    }
    // Immediately before the synchronisation or the question.
    if (!isCurrentNotice(request, findDeliveredPreview(request.sessionKey))) {
      return refuseStaleNotice(request);
    }
    const changed =
      recheckDelivered(request, {}, delivered, target) ??
      openRequestRefusal(request, target);
    if (changed !== null) return changed;
    if (behind) {
      return synchronize(request, target, live.pullRequest, signal);
    }
    try {
      return await askQuestion(request, delivered, target, { signal });
    } catch (error) {
      signal?.throwIfAborted();
      logger(
        "merge_question_failed",
        error instanceof Error ? error.name : "unknown",
      );
      return refuse(
        request,
        refusals.questionSendFailed,
        mergeReports.questionSendFailed,
        target,
      );
    }
  }

  /**
   * «Sí, publicar a producció» on a stored question: the only click that
   * authorizes a merge. A question that cannot merge any more is answered here,
   * so a click never reaches a model turn.
   */
  async function confirmQuestion(request, signal) {
    const key = {
      sessionKey: request.sessionKey,
      questionMessageIdentifier: request.messageIdentifier,
      authorIdentifier: request.authorIdentifier,
    };
    const question = store.question(key);
    const answerWithoutMerge = (reason, text) => refuse(request, reason, text);
    const answerAlreadyHandled = () =>
      answerWithoutMerge(refusals.alreadyHandled, mergeReports.alreadyHandled);
    if (question === undefined) {
      return answerWithoutMerge(
        refusals.invalidQuestion,
        mergeReports.invalidQuestion,
      );
    }
    // The question belongs to the person who asked it: another member's click
    // leaves it usable and is answered privately.
    if (question.author_identifier !== request.authorIdentifier) {
      return quietCallback;
    }
    if (question.consumed_at) return answerAlreadyHandled();
    if (isExpiredQuestion(question)) {
      return answerWithoutMerge(
        refusals.invalidQuestion,
        mergeReports.invalidQuestion,
      );
    }
    const denied = await membershipRefusal(request, signal);
    if (denied !== null) return denied;
    if (!store.consumeQuestion(key)) return answerAlreadyHandled();

    const target = rowTarget(question);
    await clearKeyboard(
      request.sessionKey,
      key.questionMessageIdentifier,
      signal,
    );
    const delivered = findDeliveredPreview(request.sessionKey);
    const pin = {
      ...target,
      publicationUpdateIdentifier: question.publication_update_identifier,
      noticeMessageIdentifier: question.notice_message_identifier,
    };
    if (
      !isPinnedDelivery(delivered, pin) ||
      hasInterveningInstructions({
        sessionKey: request.sessionKey,
        afterUpdateIdentifier: question.validation_update_identifier,
        updateIdentifier: request.updateIdentifier,
      })
    ) {
      return refuse(
        request,
        refusals.newerWork,
        mergeReports.staleQuestion,
        target,
      );
    }
    if (store.hasOpenRequest(target.pullRequestNumber)) {
      const settled = await settleUncertain(
        request,
        target.pullRequestNumber,
        {},
        { signal },
      );
      return (
        settled?.answer ??
        refuse(
          request,
          refusals.alreadyInProgress,
          mergeReports.alreadyInProgress(target),
          target,
        )
      );
    }
    traceRequest(
      request,
      "merge_confirmation_used",
      `#${target.pullRequestNumber} ${target.commit} ${mergeMethod}`,
    );
    return mergeDelivered(request, target, delivered, signal);
  }

  /** «Cancel·lar» on a stored question: it ends the question and merges nothing. */
  async function cancelQuestion(request, signal) {
    const key = {
      sessionKey: request.sessionKey,
      questionMessageIdentifier: request.messageIdentifier,
      authorIdentifier: request.authorIdentifier,
    };
    const question = store.question(key);
    if (
      question === undefined ||
      question.author_identifier !== request.authorIdentifier ||
      isExpiredQuestion(question)
    ) {
      return quietCallback;
    }
    if (!store.consumeQuestion(key)) return quietCallback;
    await clearKeyboard(
      request.sessionKey,
      key.questionMessageIdentifier,
      signal,
    );
    traceRequest(
      request,
      "merge_cancelled",
      `#${question.pull_request_number} ${question.commit_sha}`,
    );
    return { outcome: turnOutcomes.answered, report: mergeReports.cancelled };
  }

  /**
   * The instruction runner calls this for a button click, before it considers a
   * model turn. The data selects one server action; an unknown one is answered
   * here and never becomes work.
   */
  async function handleCallback(request, { signal } = {}) {
    const answered = (result) =>
      result.outcome === turnOutcomes.uncertain
        ? result
        : { ...result, outcome: mergeCallbackOutcome };
    switch (request.callbackData) {
      case mergeCallbackActions.publish:
        return answered(await publishFromNotice(request, signal));
      case mergeCallbackActions.confirm:
        return answered(await confirmQuestion(request, signal));
      case mergeCallbackActions.cancel:
        return answered(await cancelQuestion(request, signal));
      default:
        traceRequest(request, "merge_callback_refused", "unknown_action");
        return quietCallback;
    }
  }
  /**
   * Tell the topic an unknown result it must decide on. A failed send is retried
   * on the next start, so the note carries the identity of the effect: the
   * session receives it once, whatever the number of attempts.
   */
  async function sendToTopic(row, text, { signal, state }) {
    const { chatIdentifier, threadIdentifier } = parseSessionKey(
      row.session_key,
    );
    recordServiceNote({
      sessionKey: row.session_key,
      text,
      effectKey: `merge:${row.update_identifier}:${state}`,
    });
    await telegram.sendMessage({
      chatIdentifier,
      messageThreadIdentifier: threadIdentifier,
      text,
      signal: requestSignal(signal, requestTimeoutMilliseconds),
    });
  }

  /**
   * At startup, read every request with an unknown result. A pull request that
   * GitHub shows merged closes the request and is reported. Otherwise the topic
   * is told once, with the strict command that lets a person decide. A read or a
   * send that fails leaves the request as it was for the next start or request.
   */
  async function reconcileUncertain({ signal } = {}) {
    for (const row of store.uncertain()) {
      if (signal?.aborted) return;
      try {
        const pullRequest = await readPullRequestOf(
          row.pull_request_number,
          signal,
        );
        if (pullRequest.merged) {
          await sendToTopic(
            row,
            mergeReports.reconciled({
              pullRequestNumber: row.pull_request_number,
              mergeCommit: pullRequest.mergeCommitSha,
              pullRequestUrl: pullRequest.htmlUrl,
            }),
            { signal, state: "reconciled" },
          );
          tryRecord(() => closeAsReconciled(row, pullRequest.mergeCommitSha));
          continue;
        }
        if (pullRequest.state !== "open") {
          // Closed without merging: that merge can never happen, so the row ends
          // instead of staying uncertain on every start.
          if (row.notified_at === null) {
            await sendToTopic(
              row,
              mergeReports.uncertainClosed(rowTarget(row)),
              { signal, state: "uncertain" },
            );
            store.markNotified(row.update_identifier);
          }
          tryRecord(() => store.markNotMerged(row.update_identifier));
          continue;
        }
        if (row.notified_at !== null) continue;
        await sendToTopic(
          row,
          mergeReports.uncertainOpen(confirmationTarget(row, pullRequest)),
          { signal, state: "uncertain" },
        );
        store.markNotified(row.update_identifier);
      } catch (error) {
        logger(
          "merge_reconcile_failed",
          error instanceof Error ? error.name : "unknown",
        );
      }
    }
  }

  return {
    handle,
    handleCallback,
    callbackRefusal,
    reconcileUncertain,
  };
}
