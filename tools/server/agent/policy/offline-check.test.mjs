import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  checkCommands,
  dependencyMarkerPath,
  sandboxCheckCommand,
  sandboxPrepareCommand,
} from "./development.mjs";

function fixture(context) {
  const directory = mkdtempSync(join(tmpdir(), "mr-offline-check-"));
  const binaries = join(directory, "bin");
  const workspace = join(directory, "work");
  const log = join(directory, "calls");
  mkdirSync(binaries);
  mkdirSync(workspace);
  writeFileSync(
    join(workspace, "package.json"),
    JSON.stringify({ packageManager: "pnpm@10.33.0" }),
  );
  writeFileSync(join(workspace, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
  writeFileSync(join(workspace, "pnpm-workspace.yaml"), "packages: []\n");
  const pnpm = join(binaries, "pnpm");
  writeFileSync(
    pnpm,
    `#!/bin/sh
if [ "$1" = --version ]; then printf '10.33.0\\n'; exit 0; fi
printf '%s\\n' "$*" >> "$TEST_CALLS"
if [ "$1" = install ]; then
  if [ "$TEST_FAIL_INSTALL" = yes ]; then exit 9; fi
  mkdir -p node_modules
elif [ "$1" = check ] || [ "$1" = check:local ]; then
  test -d "$TMPDIR" || exit 8
  printf '%s\\n' "$TMPDIR" "$MR_AGENT_BROWSER_PROFILE" >> "$TEST_CALLS"
fi
`,
  );
  chmodSync(pnpm, 0o755);
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  return { binaries, workspace, log };
}

function runCheck(
  { binaries, workspace, log },
  { failInstall = false, checkCommand = checkCommands.full } = {},
) {
  return execFileSync("bash", ["-c", sandboxCheckCommand(checkCommand)], {
    cwd: workspace,
    encoding: "utf8",
    env: {
      PATH: `${binaries}:${process.env.PATH}`,
      TEST_CALLS: log,
      TEST_FAIL_INSTALL: failInstall ? "yes" : "no",
    },
  });
}

function assertCheckRun(paths, checkArgument) {
  const lines = readFileSync(paths.log, "utf8").trim().split("\n");
  assert.equal(
    lines[0],
    "install --offline --frozen-lockfile --store-dir /opt/mountain-agent/store",
  );
  assert.equal(lines[1], checkArgument);
  assert.match(lines[2], /^.+\/\.agent-check\.[A-Za-z0-9]+$/u);
  assert.equal(lines[3], "chromium");
}

test("installs from the offline store before checking with a private worktree temporary directory", (context) => {
  const paths = fixture(context);
  runCheck(paths);
  assertCheckRun(paths, "check");
});

test("prepares and isolates the fast web checks the same way", (context) => {
  const paths = fixture(context);
  runCheck(paths, { checkCommand: checkCommands.webOnly });
  assertCheckRun(paths, "check:local");
});

test("rejects a package-manager version missing from the image before running pnpm install", (context) => {
  const paths = fixture(context);
  writeFileSync(
    join(paths.workspace, "package.json"),
    JSON.stringify({ packageManager: "pnpm@10.33.1" }),
  );
  assert.throws(() => runCheck(paths));
  assert.equal(existsSync(paths.log), false);
});

test("does not run checks after offline installation fails", (context) => {
  const paths = fixture(context);
  assert.throws(() => runCheck(paths, { failInstall: true }), { status: 9 });
  assert.equal(
    readFileSync(paths.log, "utf8").trim(),
    "install --offline --frozen-lockfile --store-dir /opt/mountain-agent/store",
  );
});

const installLine =
  "install --offline --frozen-lockfile --store-dir /opt/mountain-agent/store";

function runPrepare(
  { binaries, workspace, log },
  { failInstall = false } = {},
) {
  return execFileSync("bash", ["-c", sandboxPrepareCommand], {
    cwd: workspace,
    encoding: "utf8",
    env: {
      PATH: `${binaries}:${process.env.PATH}`,
      TEST_CALLS: log,
      TEST_FAIL_INSTALL: failInstall ? "yes" : "no",
    },
  });
}

function installCount(paths) {
  if (!existsSync(paths.log)) {
    return 0;
  }
  return readFileSync(paths.log, "utf8")
    .split("\n")
    .filter((line) => line === installLine).length;
}

test("skips the offline installation when the dependencies are already prepared for the same manifests", (context) => {
  const paths = fixture(context);
  runPrepare(paths);
  runCheck(paths, { checkCommand: checkCommands.webOnly });
  runPrepare(paths);

  assert.equal(installCount(paths), 1);
  assert.ok(existsSync(join(paths.workspace, dependencyMarkerPath)));
});

for (const [name, change] of [
  ["the lockfile", ["pnpm-lock.yaml", "lockfileVersion: '9.1'\n"]],
  ["the workspace file", ["pnpm-workspace.yaml", "packages: [apps/*]\n"]],
  [
    "the root manifest",
    ["package.json", JSON.stringify({ packageManager: "pnpm@10.33.0", x: 1 })],
  ],
  ["a workspace package manifest", ["apps/web/package.json", "{}"]],
]) {
  test(`installs again when ${name} changes`, (context) => {
    const paths = fixture(context);
    runPrepare(paths);
    const [path, content] = change;
    mkdirSync(join(paths.workspace, path, ".."), { recursive: true });
    writeFileSync(join(paths.workspace, path), content);
    runPrepare(paths);

    assert.equal(installCount(paths), 2);
  });
}

test("installs again when the dependency directory has no marker", (context) => {
  const paths = fixture(context);
  mkdirSync(join(paths.workspace, "node_modules"));
  runPrepare(paths);
  runPrepare(paths);

  assert.equal(installCount(paths), 1);
});

test("keeps no marker after a failed installation, so the next turn installs again", (context) => {
  const paths = fixture(context);
  runPrepare(paths);
  writeFileSync(join(paths.workspace, "pnpm-lock.yaml"), "changed\n");
  assert.throws(() => runPrepare(paths, { failInstall: true }), { status: 9 });
  assert.equal(existsSync(join(paths.workspace, dependencyMarkerPath)), false);
  runPrepare(paths);

  assert.equal(installCount(paths), 3);
});

test("leaves the Git worktree clean after preparing and skipping", (context) => {
  const paths = fixture(context);
  writeFileSync(
    join(paths.workspace, ".gitignore"),
    "node_modules/\n.agent-runtime-tmp/\n",
  );
  const git = (...parameters) =>
    execFileSync("git", parameters, {
      cwd: paths.workspace,
      encoding: "utf8",
      env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" },
    });
  git("init", "--quiet");
  git("add", ".");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "--quiet",
    "-m",
    "fixture",
  );
  runPrepare(paths);
  runPrepare(paths);

  assert.equal(git("status", "--porcelain"), "");
});
