import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePreviewPullRequestNumber } from "./config.mjs";

test("preview pull request numbers are canonical positive safe integers", () => {
  const max = Number.MAX_SAFE_INTEGER;
  for (const number of [1, 99, max]) {
    assert.equal(parsePreviewPullRequestNumber(number), number);
    assert.equal(parsePreviewPullRequestNumber(String(number)), number);
  }
  for (const value of [
    "",
    "01",
    " 1",
    "1\n",
    "1e1",
    "1.0",
    0,
    -1,
    1.5,
    max + 1,
    String(max + 1),
    undefined,
  ]) {
    assert.equal(parsePreviewPullRequestNumber(value), null);
  }
});
