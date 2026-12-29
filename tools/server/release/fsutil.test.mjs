import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readFileBounded } from "./fsutil.mjs";

test("bounded upload reads reject a symbolic link without resolving it", async () => {
  const directory = await mkdtemp(join(tmpdir(), "release-upload-"));
  try {
    const link = join(directory, "upload.tar.gz");
    await symlink("missing.tar.gz", link);
    assert.throws(() => readFileBounded(link, 4), { code: "ELOOP" });

    const file = join(directory, "regular.tar.gz");
    await writeFile(file, "data");
    assert.deepEqual(readFileBounded(file, 4), Buffer.from("data"));
    assert.throws(
      () => readFileBounded(file, 3),
      /Upload exceeds the input limit/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
