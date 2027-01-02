import assert from "node:assert/strict";
import test from "node:test";
import { confirmedPreviewOrigin } from "../server/agent/repository/preview-comment.mjs";
import { markPreviewRetired } from "./preview-comment.mjs";

const marker = "<!-- mountain-runners-preview -->";
const base = "https://api.github.com/repos/rboixaderg/mountain-runners";
const publishedBody = `${marker}\nPreview publicada: https://pr-5.preview.mountainrunners.cat\nCommit: \`${"a".repeat(40)}\`.`;

function fakeFetch(comments) {
  const writes = [];
  async function fetchImpl(url, options) {
    if (options.method) {
      writes.push({ url, ...options });
      return { ok: true };
    }
    return { ok: true, json: async () => comments };
  }
  return { fetchImpl, writes };
}

async function retire(comments) {
  const { fetchImpl, writes } = fakeFetch(comments);
  await markPreviewRetired({ base, headers: {}, pullNumber: 5, fetchImpl });
  return writes;
}

test("retiring edits the bot comment to a body no confirmation can read", async () => {
  const writes = await retire([
    { id: 3, user: { login: "github-actions[bot]" }, body: publishedBody },
  ]);

  assert.equal(writes.length, 1);
  assert.equal(writes[0].method, "PATCH");
  assert.match(writes[0].url, /\/issues\/comments\/3$/u);
  const { body } = JSON.parse(writes[0].body);
  assert.equal(body, `${marker}\nPreview retirada.`);
  assert.equal(
    confirmedPreviewOrigin({
      comments: [{ user: { login: "github-actions[bot]" }, body }],
      pullRequestNumber: 5,
      commit: "a".repeat(40),
    }),
    null,
  );
});

test("retiring ignores a human comment that carries the marker", async () => {
  const writes = await retire([
    { id: 4, user: { login: "someone" }, body: publishedBody },
  ]);

  assert.deepEqual(writes, []);
});

test("retiring a pull request without a preview comment writes nothing", async () => {
  assert.deepEqual(await retire([]), []);
});

/** A pull request whose comments fill pages of one hundred, oldest first. */
function pagedFetch(comments) {
  const pages = [];
  const writes = [];
  async function fetchImpl(url, options) {
    if (options.method) {
      writes.push(url);
      return { ok: true };
    }
    const page = Number(new URL(url).searchParams.get("page"));
    assert.ok(page <= 50, "the search must end");
    pages.push(page);
    return {
      ok: true,
      json: async () => comments.slice((page - 1) * 100, page * 100),
    };
  }
  return { fetchImpl, pages, writes };
}

const humanComments = (count) =>
  Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    user: { login: "someone" },
    body: "Un comentari.",
  }));
const botComment = {
  id: 9001,
  user: { login: "github-actions[bot]" },
  body: publishedBody,
};

test("finds the bot comment on the last page it may read", async () => {
  const { fetchImpl, pages, writes } = pagedFetch([
    ...humanComments(999),
    botComment,
  ]);

  await markPreviewRetired({ base, headers: {}, pullNumber: 5, fetchImpl });

  assert.equal(pages.length, 10);
  assert.deepEqual(writes, [`${base}/issues/comments/9001`]);
});

test("stops with an error instead of reading every comment of a flooded pull request", async () => {
  const { fetchImpl, pages, writes } = pagedFetch(humanComments(6000));

  await assert.rejects(
    markPreviewRetired({ base, headers: {}, pullNumber: 5, fetchImpl }),
    /^Error: Preview comments pagination limit exceeded\.$/u,
  );

  assert.equal(pages.length, 10);
  assert.deepEqual(writes, []);
});
