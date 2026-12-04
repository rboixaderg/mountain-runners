import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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
import { buildModelCommand } from "./arguments.mjs";

function fixture(context) {
  const root = mkdtempSync(join(tmpdir(), "mr-lazy-"));
  const work = join(root, "work");
  const bin = join(root, "bin");
  const log = join(root, "calls");
  mkdirSync(work);
  mkdirSync(bin);
  writeFileSync(
    join(work, "package.json"),
    '{"packageManager":"pnpm@10.33.0"}',
  );
  writeFileSync(join(work, "pnpm-lock.yaml"), "lock\n");
  writeFileSync(join(work, "pnpm-workspace.yaml"), "packages: []\n");
  writeFileSync(
    join(bin, "pnpm"),
    `#!/bin/sh
printf '%s\n' "$*" >> "$TEST_CALLS"
if [ "$1" = --version ]; then echo 10.33.0; exit 0; fi
if [ "$1" = install ]; then
  if [ "$TEST_FAIL_INSTALL" = yes ]; then echo install-failed >&2; exit 9; fi
  mkdir -p node_modules
fi
`,
  );
  chmodSync(join(bin, "pnpm"), 0o755);
  writeFileSync(
    join(bin, "npx"),
    `#!/bin/sh\nprintf 'npx %s\\n' "$*" >> "$TEST_CALLS"\n`,
  );
  chmodSync(join(bin, "npx"), 0o755);
  mkdirSync(join(work, "apps"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  return { work, bin, log };
}

function run(paths, command, fail = false) {
  const args = buildModelCommand(
    `export PATH='${paths.bin}':"$PATH"; ${command}`,
  );
  args[3] = `TMPDIR=${join(paths.work, ".agent-runtime-tmp")}`;
  return spawnSync(args[0], args.slice(1), {
    cwd: paths.work,
    env: {
      ...process.env,
      TEST_CALLS: paths.log,
      TEST_FAIL_INSTALL: fail ? "yes" : "no",
    },
    encoding: "utf8",
    timeout: 10000,
  });
}

const install =
  "install --offline --frozen-lockfile --store-dir /opt/mountain-agent/store";
const calls = (paths) =>
  existsSync(paths.log)
    ? readFileSync(paths.log, "utf8").trim().split("\n")
    : [];

test("read-only model commands create temporary directory without installing", (context) => {
  const paths = fixture(context);
  const result = run(paths, "cat package.json");
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '{"packageManager":"pnpm@10.33.0"}');
  assert.equal(result.stderr, "");
  assert.deepEqual(calls(paths), []);
  assert.ok(existsSync(join(paths.work, ".agent-runtime-tmp")));
});

test("model pnpm commands install once per digest before executing", (context) => {
  const paths = fixture(context);
  const first = run(paths, "pnpm exec x");
  assert.equal(first.status, 0);
  assert.equal(first.stdout, "");
  assert.equal(first.stderr, "");
  assert.deepEqual(calls(paths), ["--version", install, "exec x"]);
  const second = run(paths, "pnpm exec x");
  assert.equal(second.status, 0);
  assert.equal(second.stdout, "");
  assert.equal(second.stderr, "");
  assert.deepEqual(calls(paths), [
    "--version",
    install,
    "exec x",
    "--version",
    "exec x",
  ]);
});

test("failed installation returns its status and does not execute target", (context) => {
  const paths = fixture(context);
  const result = run(paths, "pnpm exec x", true);
  assert.equal(result.status, 9);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "install-failed\n");
  assert.deepEqual(calls(paths), ["--version", install]);
  assert.equal(
    existsSync(join(paths.work, "node_modules/.mountain-agent-install-digest")),
    false,
  );
});

for (const [label, command, expected] of [
  ["node", "node -e 'process.stdout.write(\"ran\")'", []],
  ["npx", "npx tool", ["npx tool"]],
]) {
  test(`model ${label} commands install before executing`, (context) => {
    const paths = fixture(context);
    const result = run(paths, command);
    assert.equal(result.status, 0);
    assert.equal(result.stderr, "");
    assert.equal(result.stdout, label === "node" ? "ran" : "");
    assert.deepEqual(calls(paths), ["--version", install, ...expected]);
  });
}

test("prepares in the worktree root after the model changes directory", (context) => {
  const paths = fixture(context);
  const result = run(paths, "cd apps && pnpm exec x && pnpm exec y");
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.deepEqual(calls(paths), ["--version", install, "exec x", "exec y"]);
  assert.equal(
    existsSync(join(paths.work, "node_modules/.mountain-agent-install-digest")),
    true,
  );
  assert.equal(existsSync(join(paths.work, "apps/node_modules")), false);
});
