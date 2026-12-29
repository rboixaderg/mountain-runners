import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { createReleaseServer } from "./daemon.mjs";

function connectTestSocket(server, mock) {
  const socket = Object.assign(new EventEmitter(), {
    destroy: mock.fn(function () {
      this.emit("close");
    }),
    end: mock.fn(),
  });
  server.emit("connection", socket);
  return socket;
}

test("the release daemon limits the time to receive a request line", async ({
  mock,
}) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const server = createReleaseServer();
  const incomplete = connectTestSocket(server, mock);
  const complete = connectTestSocket(server, mock);
  const closed = connectTestSocket(server, mock);
  closed.emit("close");
  complete.emit("data", Buffer.from("not-json\n"));
  await Promise.resolve();
  assert.equal(complete.end.mock.callCount(), 1);

  mock.timers.tick(29_999);
  assert.equal(incomplete.destroy.mock.callCount(), 0);
  mock.timers.tick(1);
  assert.equal(incomplete.destroy.mock.callCount(), 1);
  assert.equal(complete.destroy.mock.callCount(), 0);
  assert.equal(closed.destroy.mock.callCount(), 0);
});
