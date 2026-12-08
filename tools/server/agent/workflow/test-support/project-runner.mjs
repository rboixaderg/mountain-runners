import assert from "node:assert/strict";
import { join } from "node:path";
import { createResearchReview } from "../../repository/research-review.mjs";
import { createProjectRunner } from "../project-runner.mjs";

/**
 * The project runner with inert doubles for the dependencies the service always
 * provides: no publication, binding, merge, note or preview exists unless the
 * test passes the real or a recording one.
 */
export function createTestProjectRunner(options) {
  return createProjectRunner({
    publications: { topicPullRequestNumber: () => null, record() {} },
    mergeRequests: { latest: () => undefined },
    topicJobs: { bindingOf: () => null, bind() {} },
    sessionNotes: { claim: () => [], deliver() {}, release() {}, addNote() {} },
    requestMerge: () => assert.fail("no merge is expected"),
    requestMergeConfirmation: {
      callbackRefusal: () => undefined,
      handleCallback: () => assert.fail("no button click is expected"),
    },
    researchReview: createResearchReview({
      directory: join(options.config.paths.state, "research-review"),
    }),
    ...options,
  });
}
