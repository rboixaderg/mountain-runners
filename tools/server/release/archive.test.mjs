import assert from "node:assert/strict";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import {
  extractArchive,
  listArchiveEntries,
  validateArchiveEntries,
} from "./archive.mjs";
import { approvedLimits } from "./config.mjs";
import {
  makeNormalArchive,
  writeCraftedArchive,
} from "./adversarial-archive.mjs";

test("decompressed archive size is bounded", () => {
  const size =
    approvedLimits.maxExpandedBytes +
    approvedLimits.maxFileCount * 4096 +
    1024 * 1024;
  assert.throws(
    () => listArchiveEntries(gzipSync(Buffer.alloc(size))),
    /limit/i,
  );
});

test("directory entries cannot declare file content", () => {
  assert.throws(
    () => validateArchiveEntries([{ rawType: "5", rawName: "dir/", size: 1 }]),
    /size/i,
  );
});

async function readCrafted(entries) {
  const directory = await mkdtemp(join(tmpdir(), "archive-test-"));
  try {
    const path = join(directory, "archive.tar.gz");
    await writeCraftedArchive(path, entries);
    return listArchiveEntries(await readFile(path));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function paxRecord(key, value) {
  const body = ` ${key}=${value}\n`;
  const bodyLength = Buffer.byteLength(body);
  let length = bodyLength;
  while (String(length).length + bodyLength !== length) {
    length = String(length).length + bodyLength;
  }
  return `${length}${body}`;
}

test("a system tar archive keeps its names, contents, permissions and dates", async () => {
  const directory = await mkdtemp(join(tmpdir(), "archive-test-"));
  try {
    const files = [
      { path: "index.html", content: "home" },
      { path: "empty.txt", content: "" },
      { path: "_astro/ç.js", content: "accented" },
      { path: `${"d".repeat(60)}/${"e".repeat(60)}/x.html`, content: "long" },
      { path: `${"f".repeat(180)}/x.html`, content: "very long" },
    ];
    const archivePath = join(directory, "archive.tar.gz");
    await makeNormalArchive(archivePath, files);
    const entries = listArchiveEntries(await readFile(archivePath));
    const { filesByName } = validateArchiveEntries(entries);
    assert.deepEqual(
      [...filesByName.keys()].sort(),
      files.map(({ path }) => path).sort(),
    );

    const destination = join(directory, "release");
    await mkdir(destination);
    extractArchive(entries, destination);
    for (const { path, content } of files) {
      assert.equal(await readFile(join(destination, path), "utf8"), content);
      const stats = await lstat(join(destination, path));
      const entry = entries.find(({ rawName }) => rawName === path);
      assert.equal(stats.mode & 0o777, entry.mode & ~process.umask());
      assert.equal(stats.mtimeMs, entry.modifiedAt * 1000);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("an extended header can only rename the entry that follows it", async () => {
  const file = { name: "short", content: "x" };
  for (const extension of [
    { type: "x", content: paxRecord("path", "long/name") },
    { type: "L", content: "long/name\0" },
  ]) {
    const entries = await readCrafted([{ name: "ext", ...extension }, file]);
    assert.deepEqual(
      entries.map(({ rawName }) => rawName),
      ["long/name"],
    );
  }
  for (const extensions of [
    [{ type: "x", content: paxRecord("size", "1") }],
    [{ type: "x", content: "99 path=name\n" }],
    [{ type: "x", content: "path=name\n" }],
    [{ type: "x", content: "x".repeat(64 * 1024 + 1) }],
    [
      { type: "L", content: "first" },
      { type: "x", content: paxRecord("path", "second") },
    ],
  ]) {
    await assert.rejects(
      readCrafted([
        ...extensions.map((extension) => ({ name: "ext", ...extension })),
        file,
      ]),
      /extended header|more than once/,
    );
  }
  await assert.rejects(
    readCrafted([file, { name: "ext", type: "L", content: "orphan" }]),
    /after its last entry/,
  );
  // A global header applies to every entry, so it is not a supported type.
  const global = await readCrafted([
    { name: "g", type: "g", content: paxRecord("path", "all") },
    file,
  ]);
  assert.throws(() => validateArchiveEntries(global), /unsupported type/);
});

test("a damaged archive is refused", async () => {
  const header = Buffer.alloc(512);
  header.write("index.html");
  for (const [tar, expected] of [
    [header, /invalid number|invalid checksum/],
    [Buffer.alloc(0), /no end-of-archive/],
    [Buffer.concat([Buffer.alloc(1024), header]), /after its last entry/],
  ]) {
    assert.throws(() => listArchiveEntries(gzipSync(tar)), expected);
  }
  assert.throws(
    () => listArchiveEntries(Buffer.from("not gzip")),
    /Cannot decompress/,
  );
  await assert.rejects(
    readCrafted([{ name: "index.html", content: "x", size: 100_000 }]),
    /truncated/,
  );
});

test("extraction never replaces a file or uses one as a directory", async () => {
  const directory = await mkdtemp(join(tmpdir(), "archive-test-"));
  try {
    await writeFile(join(directory, "taken"), "original");
    for (const name of ["taken", "taken/child"]) {
      const entries = await readCrafted([{ name, content: "new" }]);
      assert.throws(() => extractArchive(entries, directory), {
        code: /EEXIST|ENOTDIR/,
      });
    }
    assert.equal(await readFile(join(directory, "taken"), "utf8"), "original");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
