import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

for (const [script, envName] of [
  ["build-artifact.mjs", "PR_NUMBER"],
  ["publish.mjs", "PREVIEW_PULL_NUMBER"],
]) {
  test(`${script} rejects a non-canonical pull request number before other input`, () => {
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL(script, import.meta.url))],
      {
        env: { [envName]: "077", GITHUB_REPOSITORY: "example/previews" },
        encoding: "utf8",
      },
    );
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(
      result.stderr,
      new RegExp(
        `^Error: ${envName} must be a positive safe integer in canonical decimal form\\.$`,
        "m",
      ),
    );
  });
}
