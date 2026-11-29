import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { InspectableQueue as AdmissionQueue } from "../inspectable-queue.mjs";
import { TelegramApi } from "../../src/telegram/api.mjs";
import {
  AgentBridge,
  defaultBridgeMessages,
  instructionExcerpt,
  maximumAcknowledgementExcerptLength,
} from "../../src/telegram/bridge.mjs";
import { telegramStub } from "../telegram-stub.mjs";

const groupIdentifier = "-1001234567890";
const botUsername = "example_agent_bot";
const botIdentifier = 999;

function context(t, { maxPending = 10 } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "telegram-pi-bridge-"));
  t.after(() =>
    rmSync(directory, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    }),
  );
  const queue = new AdmissionQueue(join(directory, "admission.sqlite"), {
    maxPending,
  });
  t.after(() => queue.close());
  return { directory, queue };
}

function instructionUpdate(updateIdentifier, threadIdentifier, overrides = {}) {
  return {
    update_id: updateIdentifier,
    message: {
      message_id: updateIdentifier + 1000,
      chat: { id: -1001234567890, type: "supergroup" },
      from: { id: 42, is_bot: false },
      is_topic_message: true,
      message_thread_id: threadIdentifier,
      text: `@${botUsername} fes una tasca ${updateIdentifier}`,
      entities: [
        { type: "mention", offset: 0, length: botUsername.length + 1 },
      ],
      ...overrides,
    },
  };
}

/** A real client whose long poll and membership answer, and whose send hangs. */
function telegramApiWithHangingSend({ batches }) {
  const pendingBatches = [...batches];
  const requestedMethods = [];
  const fetchImpl = async (url, init) => {
    const method = url.slice(url.lastIndexOf("/") + 1);
    requestedMethods.push(method);
    if (method === "getUpdates") {
      return {
        status: 200,
        async json() {
          return { ok: true, result: pendingBatches.shift() ?? [] };
        },
      };
    }
    if (method === "getChatMember") {
      return {
        status: 200,
        async json() {
          return { ok: true, result: { status: "member" } };
        },
      };
    }
    // The acknowledgement never answers: only the client deadline ends it.
    return new Promise((resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(init.signal.reason), {
        once: true,
      });
    });
  };
  return {
    requestedMethods,
    api: new TelegramApi({
      botToken: "123:synthetic-token",
      fetchImpl,
      requestTimeoutMilliseconds: 100,
    }),
  };
}

function bridgeFor({
  queue,
  telegram,
  runInstruction = async () => ({}),
  runWhenIdle,
  messages,
  onServiceReport,
  shouldAcknowledge,
  logger = () => {},
  membershipTimeoutMilliseconds,
  disableLinkPreview,
  albumWaitMilliseconds,
  now,
  sleepImpl,
}) {
  return new AgentBridge({
    groupIdentifier,
    botUsername,
    messages,
    telegram,
    queue,
    runInstruction,
    runWhenIdle,
    onServiceReport,
    shouldAcknowledge,
    botIdentifier,
    logger,
    pollTimeoutSeconds: 1,
    membershipTimeoutMilliseconds,
    disableLinkPreview,
    albumWaitMilliseconds,
    now,
    sleepImpl,
  });
}

/** A membership read that only ends when its bounded signal aborts. */
function hangingMembershipTelegram({ batches }) {
  const telegram = telegramStub({ batches });
  telegram.membershipSignals = [];
  telegram.getChatMember = ({ signal }) => {
    telegram.membershipSignals.push(signal);
    return new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      });
    });
  };
  return telegram;
}

test("executes an admitted instruction once and reports in its topic", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({ batches: [[instructionUpdate(10, 7)]] });
  const executed = [];
  const bridge = bridgeFor({
    queue,
    telegram,
    runInstruction: async (request) => {
      executed.push(request);
      return { outcome: "answered", report: "Resposta al fil." };
    },
  });

  assert.equal(await bridge.pollOnce(), 1);
  assert.equal((await bridge.executeNext()) !== null, true);

  assert.equal(executed.length, 1);
  assert.equal(executed[0].sessionKey, "-1001234567890:7");
  assert.equal(executed[0].instruction, "fes una tasca 10");
  assert.deepEqual(telegram.sent, [
    {
      chatIdentifier: -1001234567890,
      messageThreadIdentifier: 7,
      text: defaultBridgeMessages.acknowledgement("fes una tasca 10"),
    },
    {
      chatIdentifier: -1001234567890,
      messageThreadIdentifier: 7,
      text: "Resposta al fil.",
    },
  ]);
  assert.equal(queue.status(10), "done");
  assert.equal(queue.readOffset(), 11);
});

test("optionally disables link previews on acknowledgements and reports", async (t) => {
  for (const disableLinkPreview of [undefined, true]) {
    const { queue } = context(t);
    const telegram = telegramStub({ batches: [[instructionUpdate(10, 7)]] });
    const sent = [];
    telegram.sendMessage = async (message) => sent.push(message);
    const bridge = bridgeFor({
      queue,
      telegram,
      disableLinkPreview,
      runInstruction: async () => ({
        outcome: "answered",
        report: "https://example.test/?signed=synthetic",
      }),
    });
    await bridge.pollOnce();
    await bridge.executeNext();
    assert.equal(sent.length, 2);
    for (const message of sent) {
      assert.equal(
        Object.hasOwn(message, "disableLinkPreview"),
        disableLinkPreview === true,
      );
      if (disableLinkPreview) assert.equal(message.disableLinkPreview, true);
    }
  }
});

test("executes a redelivered update only once", async (t) => {
  const { queue } = context(t);
  const update = instructionUpdate(10, 7);
  const telegram = telegramStub({ batches: [[update], [update]] });
  let executions = 0;
  const bridge = bridgeFor({
    queue,
    telegram,
    runInstruction: async () => {
      executions += 1;
      return { outcome: "answered", report: "un cop" };
    },
  });

  await bridge.pollOnce();
  await bridge.executeNext();
  await bridge.pollOnce();
  await bridge.executeNext();

  assert.equal(executions, 1);
  assert.equal(
    telegram.sent.filter((message) =>
      message.text.startsWith("Instruction received"),
    ).length,
    1,
    "a redelivered update is acknowledged once",
  );
  assert.equal(telegram.sent.length, 2);
});

test("acknowledges an admitted instruction before running it", async (t) => {
  const { queue } = context(t);
  const order = [];
  const telegram = telegramStub({ batches: [[instructionUpdate(10, 7)]] });
  const sendMessage = telegram.sendMessage.bind(telegram);
  telegram.sendMessage = async (message) => {
    order.push(`send:${message.text}`);
    await sendMessage(message);
  };
  const bridge = bridgeFor({
    queue,
    telegram,
    runInstruction: async () => {
      order.push("run");
      return { outcome: "answered", report: "fet" };
    },
  });

  await bridge.pollOnce();
  await bridge.executeNext();

  assert.equal(
    order[0],
    `send:${defaultBridgeMessages.acknowledgement("fes una tasca 10")}`,
  );
  assert.equal(order[1], "run");
});

test("suppresses the acknowledgement without stopping the admitted instruction", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({ batches: [[instructionUpdate(10, 7)]] });
  const classifications = [];
  const bridge = bridgeFor({
    queue,
    telegram,
    shouldAcknowledge: (classification) => {
      classifications.push(classification.updateIdentifier);
      return false;
    },
    runInstruction: async () => ({ outcome: "answered", report: "fet" }),
  });

  await bridge.pollOnce();
  assert.equal((await bridge.executeNext()) !== null, true);

  assert.deepEqual(classifications, [10]);
  assert.deepEqual(
    telegram.sent.map((message) => message.text),
    ["fet"],
  );
  assert.equal(queue.status(10), "done");
});

test("carries a verified reply identifier to the executed instruction", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({
    batches: [
      [
        instructionUpdate(10, 7, {
          text: "Sí, a producció",
          entities: [],
          reply_to_message: {
            message_id: 49,
            chat: { id: -1001234567890, type: "supergroup" },
            message_thread_id: 7,
            from: { id: botIdentifier, is_bot: true },
          },
        }),
      ],
    ],
  });
  const executed = [];
  const bridge = bridgeFor({
    queue,
    telegram,
    runInstruction: async (request) => {
      executed.push(request);
      return { outcome: "answered", report: "fet" };
    },
  });

  await bridge.pollOnce();
  assert.equal((await bridge.executeNext()) !== null, true);

  assert.equal(executed[0].instruction, "Sí, a producció");
  assert.equal(executed[0].replyMessageIdentifier, 49);
  assert.equal(executed[0].exactDirectReply, true);
});

test("keeps normalized whitespace from becoming an exact direct reply after admission", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({
    batches: [
      [
        instructionUpdate(10, 7, {
          text: " Sí, envia-ho ",
          entities: [],
          reply_to_message: {
            message_id: 49,
            chat: { id: -1001234567890 },
            message_thread_id: 7,
            from: { id: botIdentifier },
          },
        }),
      ],
    ],
  });
  const executed = [];
  const bridge = bridgeFor({
    queue,
    telegram,
    runInstruction: async (request) => {
      executed.push(request);
      return { outcome: "answered" };
    },
  });
  await bridge.pollOnce();
  await bridge.executeNext();
  assert.equal(executed[0].instruction, "Sí, envia-ho");
  assert.equal(executed[0].replyMessageIdentifier, 49);
  assert.equal(executed[0].exactDirectReply, false);
});

test("runs the instruction when the acknowledgement cannot be sent", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({ batches: [[instructionUpdate(10, 7)]] });
  const events = [];
  telegram.sendMessage = async () => {
    events.push("send_failed");
    throw new Error("Synthetic transport failure");
  };
  const bridge = bridgeFor({
    queue,
    telegram,
    logger: (event) => events.push(event),
    runInstruction: async () => ({ outcome: "answered", report: "fet" }),
  });

  await bridge.pollOnce();
  await bridge.executeNext();

  assert.equal(queue.status(10), "done");
  assert.ok(events.includes("reply_failed"));
});

test("advances the offset after an acknowledgement that reaches its deadline", async (t) => {
  const { queue } = context(t);
  const { api, requestedMethods } = telegramApiWithHangingSend({
    batches: [[instructionUpdate(10, 7)]],
  });
  const events = [];
  const bridge = bridgeFor({
    queue,
    telegram: api,
    logger: (event) => events.push(event),
    runInstruction: async () => ({ outcome: "answered", report: "fet" }),
  });

  assert.equal(await bridge.pollOnce(), 1);

  // The instruction is durable even though its acknowledgement timed out, so
  // the offset moves on and the next read continues from it.
  assert.equal(queue.status(10), "pending");
  assert.equal(queue.readOffset(), 11);
  assert.deepEqual(events, ["reply_failed"]);
  assert.equal(await bridge.pollOnce(), 0);
  assert.deepEqual(requestedMethods, [
    "getUpdates",
    "getChatMember",
    "sendMessage",
    "getUpdates",
  ]);
});

test("keeps the acknowledgement to one short line", () => {
  assert.equal(
    instructionExcerpt("  primera\nsegona\tlinia "),
    "primera segona linia",
  );
  const longExcerpt = instructionExcerpt("x".repeat(300));
  assert.equal(longExcerpt.length, maximumAcknowledgementExcerptLength);
  assert.match(longExcerpt, /…$/u);
  assert.equal(instructionExcerpt("abc😀 final", 5), "abc…");
});

test("denies an instruction from a person outside the group", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({
    batches: [[instructionUpdate(10, 7)]],
    members: { 42: "left" },
  });
  let executions = 0;
  const bridge = bridgeFor({
    queue,
    telegram,
    runInstruction: async () => {
      executions += 1;
      return {};
    },
  });

  await bridge.pollOnce();
  await bridge.executeNext();

  assert.equal(executions, 0);
  assert.equal(queue.pendingCount(), 0);
  assert.equal(queue.readOffset(), 11);
  assert.deepEqual(telegram.sent, []);
  assert.equal(queue.traceEntries()[0].action, "instruction_denied");
  assert.equal(queue.traceEntries()[0].detail, "not_a_group_member");
});

test("ignores another group, a private chat and a message that does not address the bot", async (t) => {
  const { queue } = context(t);
  const otherGroup = instructionUpdate(10, 7, {
    chat: { id: -1005555555555, type: "supergroup" },
  });
  const privateChat = instructionUpdate(11, 7, {
    chat: { id: 42, type: "private" },
  });
  const notAddressed = instructionUpdate(12, 7, {
    text: "només parlem entre nosaltres",
    entities: [],
  });
  const telegram = telegramStub({
    batches: [[otherGroup, privateChat, notAddressed]],
  });
  let executions = 0;
  const bridge = bridgeFor({
    queue,
    telegram,
    runInstruction: async () => {
      executions += 1;
      return {};
    },
  });

  await bridge.pollOnce();
  await bridge.executeNext();

  assert.equal(executions, 0);
  assert.equal(queue.pendingCount(), 0);
  assert.equal(queue.readOffset(), 13);
  assert.deepEqual(telegram.sent, []);
});

test("rejects an instruction when the pending queue is full", async (t) => {
  const { queue } = context(t, { maxPending: 1 });
  const telegram = telegramStub({
    batches: [[instructionUpdate(10, 7), instructionUpdate(11, 8)]],
  });
  const bridge = bridgeFor({ queue, telegram });

  await bridge.pollOnce();

  assert.equal(queue.status(10), "pending");
  assert.equal(queue.status(11), "rejected");
  assert.deepEqual(
    telegram.sent.map((message) => message.text),
    [
      defaultBridgeMessages.acknowledgement("fes una tasca 10"),
      defaultBridgeMessages.queueFull,
    ],
  );
});

test("stops new work when the run throws and reports the unknown result", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({
    batches: [[instructionUpdate(10, 7), instructionUpdate(11, 8)]],
  });
  const bridge = bridgeFor({
    queue,
    telegram,
    runInstruction: async () => {
      throw new Error("sandbox crashed with synthetic output");
    },
  });

  await bridge.pollOnce();
  await bridge.executeNext();
  await bridge.executeNext();

  assert.equal(queue.status(10), "uncertain");
  assert.equal(queue.status(11), "pending");
  assert.equal(telegram.sent[2].text, defaultBridgeMessages.unknownResult);
  assert.equal(
    telegram.sent[2].text.includes("synthetic output"),
    false,
    "internal failure details are not published to the topic",
  );
});

test("continues with the next instruction after a known local failure", async (contextObject) => {
  const { queue } = context(contextObject);
  const telegram = telegramStub({
    batches: [[instructionUpdate(10, 7), instructionUpdate(11, 8)]],
  });
  const bridge = bridgeFor({
    queue,
    telegram,
    runInstruction: async (request) =>
      request.updateIdentifier === 10
        ? { outcome: "failed", report: "Local failure; no publication" }
        : { outcome: "answered", report: "Next task completed" },
  });
  await bridge.pollOnce();
  await bridge.executeNext();
  await bridge.executeNext();
  assert.equal(queue.status(10), "done");
  assert.equal(queue.status(11), "done");
  assert.equal(telegram.sent[3].text, "Next task completed");
});

test("rejects and reports new instructions while an uncertain run blocks the queue", async (contextObject) => {
  const { queue } = context(contextObject);
  const telegram = telegramStub({
    batches: [[instructionUpdate(10, 7)], [instructionUpdate(11, 8)]],
  });
  const bridge = bridgeFor({
    queue,
    telegram,
    runInstruction: async () => ({ outcome: "uncertain" }),
  });
  await bridge.pollOnce();
  await bridge.executeNext();
  await bridge.pollOnce();
  assert.equal(queue.status(11), "rejected");
  assert.equal(queue.pendingCount(), 0);
  assert.equal(queue.readOffset(), 12);
  assert.equal(telegram.sent[2].text, defaultBridgeMessages.queueBlocked);
});

test("tells the author to retry when Telegram cannot verify membership", async (contextObject) => {
  const { queue } = context(contextObject);
  const telegram = telegramStub({
    batches: [[instructionUpdate(10, 7)]],
    members: {},
  });
  const bridge = bridgeFor({ queue, telegram });
  await bridge.pollOnce();
  assert.equal(queue.pendingCount(), 0);
  assert.equal(queue.readOffset(), 11);
  assert.equal(telegram.sent.length, 1);
  assert.equal(
    telegram.sent[0].text,
    defaultBridgeMessages.membershipUnavailable,
  );
});

test("denies an instruction when the membership read runs out of its deadline", async (t) => {
  const { queue } = context(t);
  const telegram = hangingMembershipTelegram({
    batches: [[instructionUpdate(10, 7)]],
  });
  const bridge = bridgeFor({
    queue,
    telegram,
    membershipTimeoutMilliseconds: 10,
  });

  assert.equal(await bridge.pollOnce(), 1);

  assert.equal(telegram.membershipSignals.length, 1);
  assert.ok(telegram.membershipSignals[0] instanceof AbortSignal);
  assert.equal(queue.pendingCount(), 0);
  assert.equal(queue.readOffset(), 11);
  assert.equal(telegram.sent.length, 1);
  assert.equal(
    telegram.sent[0].text,
    defaultBridgeMessages.membershipUnavailable,
  );
});

test("keeps the update unread when the service stops during the membership read", async (t) => {
  const { queue } = context(t);
  const telegram = hangingMembershipTelegram({
    batches: [[instructionUpdate(10, 7)]],
  });
  const controller = new AbortController();
  const bridge = bridgeFor({ queue, telegram });

  const pending = bridge.pollOnce({ signal: controller.signal });
  await new Promise((resolve) => setImmediate(resolve));
  controller.abort();

  assert.equal(await pending, 0);
  assert.equal(queue.pendingCount(), 0);
  assert.equal(queue.readOffset(), 0);
  assert.deepEqual(telegram.sent, []);
});

test("processes two topics in arrival order", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({
    batches: [
      [
        instructionUpdate(10, 7, { text: `@${botUsername} primera` }),
        instructionUpdate(11, 8, { text: `@${botUsername} segona` }),
      ],
    ],
  });
  const order = [];
  const bridge = bridgeFor({
    queue,
    telegram,
    runInstruction: async (request) => {
      order.push(request.sessionKey);
      return { outcome: "answered", report: `fet ${request.sessionKey}` };
    },
  });

  await bridge.pollOnce();
  while (await bridge.executeNext()) {
    // drain the queue
  }

  assert.deepEqual(order, ["-1001234567890:7", "-1001234567890:8"]);
  assert.equal(telegram.sent.length, 4);
});

test("limits a long answer to the Telegram message budget", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({ batches: [[instructionUpdate(10, 7)]] });
  const bridge = bridgeFor({
    queue,
    telegram,
    runInstruction: async () => ({
      outcome: "answered",
      report: "x".repeat(5000),
    }),
  });

  await bridge.pollOnce();
  await bridge.executeNext();

  assert.equal(telegram.sent.length, 2);
  assert.equal(telegram.sent[1].text.length, 4000);
  assert.match(telegram.sent[1].text, /…$/u);
});

test("uses application messages and forwards cancellation to the instruction callback", async (contextObject) => {
  const { queue } = context(contextObject, { maxPending: 1 });
  const telegram = telegramStub({
    batches: [[instructionUpdate(10, 7), instructionUpdate(11, 7)]],
  });
  const controller = new AbortController();
  const messages = {
    queueFull: "Custom queue message",
    unknownResult: "Custom uncertainty message",
  };
  const bridge = bridgeFor({
    queue,
    telegram,
    messages,
    runInstruction: async (_request, { signal }) => {
      assert.equal(signal, controller.signal);
      throw new Error("Synthetic interruption");
    },
  });
  await bridge.pollOnce();
  await bridge.executeNext({ signal: controller.signal });
  assert.deepEqual(
    telegram.sent.map((message) => message.text),
    [
      defaultBridgeMessages.acknowledgement("fes una tasca 10"),
      messages.queueFull,
      messages.unknownResult,
    ],
  );
});

test("uses the fallback message and blocks the queue for an uncertain result without a report", async (contextObject) => {
  const { queue } = context(contextObject);
  const telegram = telegramStub({
    batches: [[instructionUpdate(10, 7), instructionUpdate(11, 7)]],
  });
  const bridge = bridgeFor({
    queue,
    telegram,
    runInstruction: async () => ({ outcome: "uncertain" }),
  });
  await bridge.pollOnce();
  await bridge.executeNext();
  assert.equal(queue.status(10), "uncertain");
  assert.equal(await bridge.executeNext(), null);
  assert.equal(telegram.sent[2].text, defaultBridgeMessages.unknownResult);
});

test("runs the service background work only when no instruction is executing", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({ batches: [[instructionUpdate(10, 7)]] });
  // Yield to the timers of this test between polls: the bridge loop never
  // blocks, so an empty long poll would starve them.
  const pollForUpdates = telegram.getUpdates.bind(telegram);
  telegram.getUpdates = async (options) => {
    await new Promise((resolve) => setImmediate(resolve));
    return pollForUpdates(options);
  };
  const controller = new AbortController();
  const order = [];
  let instructionRunning = false;
  const bridge = bridgeFor({
    queue,
    telegram,
    async runInstruction() {
      instructionRunning = true;
      order.push("instruction");
      instructionRunning = false;
      return { outcome: "answered", report: "fet" };
    },
    async runWhenIdle() {
      assert.equal(instructionRunning, false);
      assert.equal(queue.pendingCount(), 0);
      order.push("idle");
      if (order.length === 3) {
        controller.abort();
      }
      return order.length === 2;
    },
  });

  const running = bridge.run({ signal: controller.signal });
  for (let waited = 0; waited < 100 && !order.includes("idle"); waited += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.ok(order.includes("idle"), "the idle work never ran");
  controller.abort();
  await running;

  // The second idle call does nothing, so the loop returns to polling.
  assert.deepEqual(order, ["instruction", "idle", "idle"]);
});

test("reports a defect of the background work without stopping the bridge", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({ batches: [[]] });
  const controller = new AbortController();
  const events = [];
  const bridge = bridgeFor({
    queue,
    telegram,
    logger: (event) => events.push(event),
    runWhenIdle: async () => {
      controller.abort();
      throw new Error("state volume full");
    },
  });

  await bridge.run({ signal: controller.signal });

  assert.deepEqual(events, ["idle_work_failed"]);
});

function documentUpdate(updateIdentifier, threadIdentifier, overrides = {}) {
  return instructionUpdate(updateIdentifier, threadIdentifier, {
    text: undefined,
    entities: undefined,
    caption: `@${botUsername} usa aquesta imatge`,
    caption_entities: [
      { type: "mention", offset: 0, length: botUsername.length + 1 },
    ],
    document: {
      file_id: "telegram-file",
      file_unique_id: "telegram-unique-file",
      file_name: "portada.png",
      mime_type: "image/png",
      file_size: 1200000,
    },
    ...overrides,
  });
}

test("admits an image document and hands it to the execution", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({ batches: [[documentUpdate(10, 7)]] });
  const executed = [];
  const bridge = bridgeFor({
    queue,
    telegram,
    runInstruction: async (request) => {
      executed.push(request);
      return { outcome: "answered", report: "Resposta al fil." };
    },
  });

  assert.equal(await bridge.pollOnce(), 1);
  assert.equal((await bridge.executeNext()) !== null, true);

  assert.equal(executed[0].instruction, "usa aquesta imatge");
  assert.deepEqual(executed[0].attachments, [
    {
      fileIdentifier: "telegram-file",
      fileUniqueIdentifier: "telegram-unique-file",
      fileName: "portada.png",
      mimeType: "image/png",
      fileSize: 1200000,
      origin: "message",
    },
  ]);
  assert.equal(
    telegram.sent[0].text,
    defaultBridgeMessages.acknowledgement("usa aquesta imatge"),
  );
  assert.equal(queue.status(10), "done");
});

test("admits a compressed photo with its largest size", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({
    batches: [
      [
        instructionUpdate(10, 7, {
          text: undefined,
          entities: undefined,
          caption: `@${botUsername} usa aquesta foto`,
          caption_entities: [
            { type: "mention", offset: 0, length: botUsername.length + 1 },
          ],
          photo: [
            {
              file_id: "small",
              file_unique_id: "small-unique",
              width: 90,
              height: 90,
              file_size: 1000,
            },
            {
              file_id: "large",
              file_unique_id: "large-unique",
              width: 1280,
              height: 960,
              file_size: 200000,
            },
          ],
        }),
      ],
    ],
  });
  const executed = [];
  const bridge = bridgeFor({
    queue,
    telegram,
    runInstruction: async (request) => {
      executed.push(request);
      return { outcome: "answered", report: "Resposta al fil." };
    },
  });

  assert.equal(await bridge.pollOnce(), 1);
  assert.equal((await bridge.executeNext()) !== null, true);

  assert.equal(queue.pendingCount(), 0);
  assert.equal(queue.readOffset(), 11);
  assert.deepEqual(executed[0].attachments, [
    {
      fileIdentifier: "large",
      fileUniqueIdentifier: "large-unique",
      fileName: "foto.jpg",
      mimeType: "image/jpeg",
      fileSize: 200000,
      origin: "message",
      width: 1280,
      height: 960,
    },
  ]);
  assert.equal(
    telegram.sent[0].text,
    defaultBridgeMessages.acknowledgement("usa aquesta foto"),
  );
});

test("reports the refusal of an attachment to the owner of the topic", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({
    batches: [
      [
        documentUpdate(10, 7, {
          document: {
            file_id: "file",
            file_unique_id: "unique",
            file_name: "photo.gif",
            mime_type: "image/gif",
            file_size: 1024,
          },
        }),
      ],
    ],
  });
  const reports = [];
  const bridge = bridgeFor({
    queue,
    telegram,
    onServiceReport: ({ sessionKey, text, effectKey }) =>
      reports.push({ sessionKey, text, effectKey }),
  });

  assert.equal(await bridge.pollOnce(), 1);

  assert.deepEqual(reports, [
    {
      sessionKey: "-1001234567890:7",
      text: telegram.sent[0].text,
      effectKey: "attachment-refusal:10",
    },
  ]);
});

test("refuses an oversized document with the real size", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({
    batches: [
      [
        documentUpdate(10, 7, {
          document: {
            file_id: "telegram-file",
            file_unique_id: "telegram-unique-file",
            file_name: "portada.png",
            mime_type: "image/png",
            file_size: 21 * 1024 * 1024,
          },
        }),
      ],
    ],
  });
  const bridge = bridgeFor({
    queue,
    telegram,
    runInstruction: async () => ({}),
  });

  assert.equal(await bridge.pollOnce(), 1);

  assert.equal(queue.pendingCount(), 0);
  assert.equal(
    telegram.sent[0].text,
    defaultBridgeMessages.attachmentTooLarge("21,0"),
  );
  const [refusal] = queue
    .traceEntries()
    .filter((entry) => entry.action === "attachment_refused");
  assert.equal(
    refusal.detail,
    `reason=declared_too_large type=png bytes=${21 * 1024 * 1024}`,
  );
});

test("traces the declared type of an unsupported document", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({
    batches: [
      [
        documentUpdate(10, 7, {
          document: {
            file_id: "telegram-file",
            file_unique_id: "telegram-unique-file",
            file_name: "informe.pdf",
            mime_type: "application/pdf",
            file_size: 1000,
          },
        }),
      ],
    ],
  });
  const bridge = bridgeFor({
    queue,
    telegram,
    runInstruction: async () => ({}),
  });

  assert.equal(await bridge.pollOnce(), 1);

  assert.equal(queue.pendingCount(), 0);
  assert.equal(
    telegram.sent[0].text,
    defaultBridgeMessages.attachmentUnsupported,
  );
  const [refusal] = queue
    .traceEntries()
    .filter((entry) => entry.action === "attachment_refused");
  assert.equal(
    refusal.detail,
    "reason=unsupported_document type=application/pdf",
  );
});

function albumUpdate(updateIdentifier, threadIdentifier, overrides = {}) {
  return instructionUpdate(updateIdentifier, threadIdentifier, {
    text: undefined,
    entities: undefined,
    media_group_id: "album-1",
    photo: [
      {
        file_id: `photo-${updateIdentifier}`,
        file_unique_id: `unique-${updateIdentifier}`,
        width: 1280,
        height: 960,
        file_size: 200000,
      },
    ],
    ...overrides,
  });
}

function captionFor(text) {
  return {
    caption: `@${botUsername} ${text}`,
    caption_entities: [
      { type: "mention", offset: 0, length: botUsername.length + 1 },
    ],
  };
}

test("groups three album photos into one instruction with the caption of any of them", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({
    batches: [
      [
        albumUpdate(10, 7),
        albumUpdate(11, 7, captionFor("usa aquestes fotos")),
        albumUpdate(12, 7),
      ],
    ],
  });
  const executed = [];
  const bridge = bridgeFor({
    queue,
    telegram,
    albumWaitMilliseconds: 0,
    sleepImpl: async () => {},
    runInstruction: async (request) => {
      executed.push(request);
      return { outcome: "answered", report: "Resposta al fil." };
    },
  });

  await bridge.pollOnce();

  assert.equal(queue.pendingCount(), 1);
  assert.equal(queue.readOffset(), 13);
  assert.equal((await bridge.executeNext()) !== null, true);
  assert.equal(executed[0].instruction, "usa aquestes fotos");
  assert.equal(executed[0].updateIdentifier, 10, "the album key is stable");
  assert.deepEqual(
    executed[0].attachments.map((attachment) => attachment.fileIdentifier),
    ["photo-10", "photo-11", "photo-12"],
  );
  assert.equal(telegram.sent.length, 2);
});

test("refuses an album of six photos as one instruction", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({
    batches: [
      [
        albumUpdate(10, 7),
        albumUpdate(11, 7),
        albumUpdate(12, 7, captionFor("sis fotos")),
        albumUpdate(13, 7),
        albumUpdate(14, 7),
        albumUpdate(15, 7),
      ],
    ],
  });
  const bridge = bridgeFor({
    queue,
    telegram,
    albumWaitMilliseconds: 0,
    sleepImpl: async () => {},
  });

  await bridge.pollOnce();

  assert.equal(queue.pendingCount(), 0);
  assert.equal(await bridge.executeNext(), null);
  assert.equal(
    telegram.sent[0].text,
    defaultBridgeMessages.attachmentTooManyImages(6),
  );
  const [refusal] = queue
    .traceEntries()
    .filter((entry) => entry.action === "attachment_refused");
  assert.equal(refusal.detail, "reason=too_many_images");
});

test("does not delay another session behind an album", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({
    batches: [
      [
        albumUpdate(10, 7),
        instructionUpdate(11, 8, {
          text: `@${botUsername} fes una altra cosa`,
          entities: [
            { type: "mention", offset: 0, length: botUsername.length + 1 },
          ],
        }),
      ],
    ],
  });
  const executed = [];
  const bridge = bridgeFor({
    queue,
    telegram,
    albumWaitMilliseconds: 60_000,
    sleepImpl: async () => {},
    runInstruction: async (request) => {
      executed.push(request);
      return { outcome: "answered", report: "fet" };
    },
  });

  assert.equal(await bridge.pollOnce(), 1);
  assert.equal((await bridge.executeNext()) !== null, true);
  assert.equal(executed[0].instruction, "fes una altra cosa");
  // The offset waits for the album, so the whole group is read again on restart.
  assert.equal(queue.readOffset(), 10);
});

test("keeps a later message of the album session behind the album", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({
    batches: [
      [
        albumUpdate(10, 7, captionFor("aquí tens la foto")),
        instructionUpdate(11, 7, {
          text: `@${botUsername} posa-la a la portada`,
          entities: [
            { type: "mention", offset: 0, length: botUsername.length + 1 },
          ],
        }),
      ],
    ],
  });
  const executed = [];
  const bridge = bridgeFor({
    queue,
    telegram,
    albumWaitMilliseconds: 0,
    sleepImpl: async () => {},
    runInstruction: async (request) => {
      executed.push(request);
      return { outcome: "answered", report: "fet" };
    },
  });

  await bridge.pollOnce();
  assert.equal(queue.pendingCount(), 2);
  await bridge.executeNext();
  await bridge.executeNext();

  assert.deepEqual(
    executed.map((request) => request.updateIdentifier),
    [10, 11],
    "the album is admitted before the message that arrived after it",
  );
});

test("admits an album once its bounded wait ends across polls", async (t) => {
  const { queue } = context(t);
  let clock = 0;
  const telegram = telegramStub({
    batches: [[albumUpdate(10, 7, captionFor("una foto"))], [], []],
  });
  const bridge = bridgeFor({
    queue,
    telegram,
    albumWaitMilliseconds: 1000,
    now: () => clock,
    sleepImpl: async () => {},
  });

  await bridge.pollOnce();
  assert.equal(queue.pendingCount(), 0);
  assert.equal(queue.readOffset(), 10);

  clock = 1001;
  await bridge.pollOnce();
  assert.equal(queue.pendingCount(), 1);
  assert.equal(queue.readOffset(), 11);
});

/** The real Bot API returns every update with an identifier at or above the offset. */
function redeliveringTelegram(updates) {
  return {
    sent: [],
    requestedOffsets: [],
    async getUpdates({ offset }) {
      this.requestedOffsets.push(offset);
      return updates.filter((update) => update.update_id >= offset);
    },
    async getChatMember() {
      return { status: "member" };
    },
    async sendMessage({ chatIdentifier, messageThreadIdentifier, text }) {
      this.sent.push({ chatIdentifier, messageThreadIdentifier, text });
    },
  };
}

test("admits an album even though Telegram re-delivers the same updates", async (t) => {
  const { queue } = context(t);
  const updates = [
    albumUpdate(10, 7),
    albumUpdate(11, 7, captionFor("usa aquestes fotos")),
    albumUpdate(12, 7),
  ];
  const telegram = redeliveringTelegram(updates);
  let clock = 0;
  const bridge = bridgeFor({
    queue,
    telegram,
    albumWaitMilliseconds: 1000,
    now: () => clock,
    sleepImpl: async (milliseconds) => {
      clock += Math.max(milliseconds, 250);
    },
  });

  for (let poll = 0; poll < 20 && queue.readOffset() < 13; poll += 1) {
    await bridge.pollOnce();
  }

  assert.equal(queue.pendingCount(), 1);
  assert.equal(queue.readOffset(), 13);
  assert.equal(telegram.sent.length, 1);
  assert.equal(
    telegram.sent[0].text,
    defaultBridgeMessages.acknowledgement("usa aquestes fotos"),
  );
});

test("ignores an album that does not address the bot without a refusal", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({
    batches: [
      [
        albumUpdate(10, 7, { caption: "no adreçat al bot" }),
        albumUpdate(11, 7),
        albumUpdate(12, 7),
        albumUpdate(13, 7),
        albumUpdate(14, 7),
        albumUpdate(15, 7),
      ],
    ],
  });
  const bridge = bridgeFor({
    queue,
    telegram,
    albumWaitMilliseconds: 0,
    sleepImpl: async () => {},
  });

  await bridge.pollOnce();

  assert.equal(queue.pendingCount(), 0);
  assert.deepEqual(telegram.sent, []);
  assert.deepEqual(
    queue
      .traceEntries()
      .filter((entry) => entry.action === "attachment_refused"),
    [],
  );
});

test("refuses a compressed photo above the 20 MB limit", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({
    batches: [
      [
        instructionUpdate(10, 7, {
          text: undefined,
          entities: undefined,
          ...captionFor("usa aquesta foto"),
          photo: [
            {
              file_id: "large",
              file_unique_id: "large-unique",
              width: 4096,
              height: 3072,
              file_size: 21 * 1024 * 1024,
            },
          ],
        }),
      ],
    ],
  });
  const bridge = bridgeFor({ queue, telegram });

  await bridge.pollOnce();

  assert.equal(queue.pendingCount(), 0);
  assert.equal(
    telegram.sent[0].text,
    defaultBridgeMessages.attachmentTooLarge("21,0"),
  );
  const [refusal] = queue
    .traceEntries()
    .filter((entry) => entry.action === "attachment_refused");
  assert.equal(
    refusal.detail,
    `reason=declared_too_large type=jpeg bytes=${21 * 1024 * 1024}`,
  );
});

test("does not send the same refusal again after a restart", async (t) => {
  const { queue } = context(t);
  const updates = [
    albumUpdate(10, 7, captionFor("aquí tens les fotos")),
    documentUpdate(11, 8, {
      document: {
        file_id: "bad",
        file_unique_id: "bad-unique",
        file_name: "cartell.gif",
        mime_type: "image/gif",
        file_size: 1000,
      },
    }),
  ];
  const telegram = redeliveringTelegram(updates);
  let clock = 0;
  const bridgeOptions = {
    queue,
    telegram,
    albumWaitMilliseconds: 1000,
    now: () => clock,
    sleepImpl: async (milliseconds) => {
      clock += Math.max(milliseconds, 250);
    },
  };

  const first = bridgeFor(bridgeOptions);
  await first.pollOnce();
  assert.equal(
    telegram.sent.filter(
      (message) => message.text === defaultBridgeMessages.attachmentUnsupported,
    ).length,
    1,
  );
  assert.equal(queue.readOffset(), 10);

  const second = bridgeFor(bridgeOptions);
  for (let poll = 0; poll < 20 && queue.readOffset() < 12; poll += 1) {
    await second.pollOnce();
  }
  assert.equal(
    telegram.sent.filter(
      (message) => message.text === defaultBridgeMessages.attachmentUnsupported,
    ).length,
    1,
    "the durable trace prevents the repeated refusal",
  );
  assert.equal(queue.readOffset(), 12);
});

test("does not send the same membership notice again after a restart", async (t) => {
  const { queue } = context(t);
  const updates = [
    albumUpdate(10, 7, captionFor("aquí tens les fotos")),
    instructionUpdate(11, 8, {
      from: { id: 43, is_bot: false },
      text: `@${botUsername} fes una altra cosa`,
      entities: [
        { type: "mention", offset: 0, length: botUsername.length + 1 },
      ],
    }),
  ];
  const telegram = redeliveringTelegram(updates);
  telegram.getChatMember = async ({ userIdentifier }) => {
    if (userIdentifier === 43) {
      throw new Error("unverifiable");
    }
    return { status: "member" };
  };
  let clock = 0;
  const bridgeOptions = {
    queue,
    telegram,
    albumWaitMilliseconds: 1000,
    now: () => clock,
    sleepImpl: async (milliseconds) => {
      clock += Math.max(milliseconds, 250);
    },
  };

  const first = bridgeFor(bridgeOptions);
  await first.pollOnce();
  assert.equal(
    telegram.sent.filter(
      (message) => message.text === defaultBridgeMessages.membershipUnavailable,
    ).length,
    1,
  );

  const second = bridgeFor(bridgeOptions);
  for (let poll = 0; poll < 20 && queue.readOffset() < 12; poll += 1) {
    await second.pollOnce();
  }
  assert.equal(
    telegram.sent.filter(
      (message) => message.text === defaultBridgeMessages.membershipUnavailable,
    ).length,
    1,
    "the durable denial prevents the repeated notice",
  );
});

test("refuses a photo whose largest size cannot be read", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({
    batches: [
      [
        instructionUpdate(10, 7, {
          text: undefined,
          entities: undefined,
          ...captionFor("usa aquesta foto"),
          photo: [{}],
        }),
      ],
    ],
  });
  const bridge = bridgeFor({ queue, telegram });

  await bridge.pollOnce();

  assert.equal(queue.pendingCount(), 0);
  assert.equal(
    telegram.sent[0].text,
    defaultBridgeMessages.attachmentInvalidPhoto,
  );
  const [refusal] = queue
    .traceEntries()
    .filter((entry) => entry.action === "attachment_refused");
  assert.equal(refusal.detail, "reason=invalid_photo");
});

test("keeps arrival order with two albums and a message of one session", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({
    batches: [
      [
        albumUpdate(10, 7, captionFor("primer album")),
        instructionUpdate(11, 7, {
          text: `@${botUsername} i després això`,
          entities: [
            { type: "mention", offset: 0, length: botUsername.length + 1 },
          ],
        }),
        albumUpdate(12, 7, {
          media_group_id: "album-2",
          ...captionFor("segon album"),
        }),
      ],
    ],
  });
  const executed = [];
  const bridge = bridgeFor({
    queue,
    telegram,
    albumWaitMilliseconds: 0,
    sleepImpl: async () => {},
    runInstruction: async (request) => {
      executed.push(request);
      return { outcome: "answered", report: "fet" };
    },
  });

  await bridge.pollOnce();
  while (await bridge.executeNext()) {
    // drain the queue
  }

  assert.deepEqual(
    executed.map((request) => request.updateIdentifier),
    [10, 11, 12],
  );
});

test("does not keep an abort listener on the service signal after an album wait", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({ batches: [[albumUpdate(10, 7)], []] });
  const controller = new AbortController();
  const bridge = bridgeFor({
    queue,
    telegram,
    albumWaitMilliseconds: 60_000,
  });

  assert.equal(await bridge.pollOnce({ signal: controller.signal }), 0);
  assert.deepEqual(getEventListeners(controller.signal, "abort"), []);
});

test("marks an instruction uncertain when the execution returns no result", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({ batches: [[instructionUpdate(10, 7)]] });
  const bridge = bridgeFor({
    queue,
    telegram,
    runInstruction: async () => null,
  });

  await bridge.pollOnce();
  await bridge.executeNext();

  assert.equal(queue.status(10), "uncertain");
  const [uncertain] = queue
    .traceEntries()
    .filter((entry) => entry.action === "instruction_uncertain");
  assert.equal(uncertain.detail, "unexpected_result");
  assert.equal(telegram.sent[1].text, defaultBridgeMessages.unknownResult);
});

test("traces an uncertain result so a person can reconcile it", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({ batches: [[instructionUpdate(10, 7)]] });
  const bridge = bridgeFor({
    queue,
    telegram,
    runInstruction: async () => ({ outcome: "uncertain", report: "unknown" }),
  });

  await bridge.pollOnce();
  await bridge.executeNext();

  assert.equal(queue.status(10), "uncertain");
  const [uncertain] = queue
    .traceEntries()
    .filter((entry) => entry.action === "instruction_uncertain");
  assert.equal(uncertain.update_identifier, 10);
  assert.equal(uncertain.detail, "uncertain");
});

test("a re-delivered album never becomes a second instruction while the offset waits", async (t) => {
  const { queue } = context(t);
  let clock = 0;
  const firstAlbum = [albumUpdate(10, 7, captionFor("primer album"))];
  const firstAlbumWithSecondPhoto = [
    albumUpdate(10, 7, captionFor("primer album")),
    albumUpdate(12, 7),
  ];
  const secondAlbum = [
    albumUpdate(11, 8, {
      media_group_id: "album-2",
      ...captionFor("segon album"),
    }),
  ];
  const telegram = telegramStub({
    batches: [
      firstAlbum,
      secondAlbum,
      [albumUpdate(12, 7)],
      [...firstAlbumWithSecondPhoto, ...secondAlbum],
      [...firstAlbumWithSecondPhoto, ...secondAlbum],
      [],
    ],
  });
  const bridge = bridgeFor({
    queue,
    telegram,
    albumWaitMilliseconds: 1000,
    now: () => clock,
    sleepImpl: async () => {},
  });

  // The first album waits while the second one is admitted behind it.
  await bridge.pollOnce();
  clock = 800;
  await bridge.pollOnce();
  clock = 900;
  await bridge.pollOnce();
  clock = 1800;
  await bridge.pollOnce();
  clock = 1900;
  await bridge.pollOnce();
  clock = 2800;
  await bridge.pollOnce();

  assert.equal(queue.pendingCount(), 2);
  assert.equal(queue.readOffset(), 13);
  assert.equal(telegram.sent.length, 2);
  assert.deepEqual(
    queue
      .traceEntries()
      .filter((entry) => entry.action === "instruction_duplicate"),
    [],
    "the re-delivered album was not collected again",
  );
});

test("a newer album of the same session waits for the older one", async (t) => {
  const { queue } = context(t);
  let clock = 0;
  const telegram = telegramStub({
    batches: [
      [albumUpdate(10, 7, captionFor("primer album"))],
      [
        albumUpdate(11, 7, {
          media_group_id: "album-2",
          ...captionFor("segon album"),
        }),
      ],
      [albumUpdate(12, 7)],
      [],
      [],
    ],
  });
  const executed = [];
  const bridge = bridgeFor({
    queue,
    telegram,
    albumWaitMilliseconds: 1000,
    now: () => clock,
    sleepImpl: async () => {},
    runInstruction: async (request) => {
      executed.push(request.updateIdentifier);
      return { outcome: "answered", report: "fet" };
    },
  });

  await bridge.pollOnce();
  clock = 800;
  await bridge.pollOnce();
  clock = 900;
  await bridge.pollOnce();
  clock = 1800;
  await bridge.pollOnce();

  assert.equal(
    queue.pendingCount(),
    0,
    "the newer album did not overtake the older one",
  );

  clock = 1900;
  await bridge.pollOnce();
  while (await bridge.executeNext()) {
    // drain the queue
  }

  assert.deepEqual(executed, [10, 11]);
  assert.equal(queue.readOffset(), 13);
});

test("keeps the deferred updates of a session across the pagination boundary", async (t) => {
  const { queue } = context(t, { maxPending: 1000 });
  let clock = 0;
  const instructions = Array.from({ length: 500 }, (unused, index) =>
    instructionUpdate(11 + index, 7),
  );
  const telegram = telegramStub({
    batches: [
      [albumUpdate(10, 7, captionFor("primer album")), ...instructions],
      [instructionUpdate(11, 7)],
      [],
    ],
  });
  const bridge = bridgeFor({
    queue,
    telegram,
    albumWaitMilliseconds: 1000,
    now: () => clock,
    sleepImpl: async () => {},
  });

  await bridge.pollOnce();
  // A re-delivered deferred update never evicts an older one.
  await bridge.pollOnce();
  clock = 1001;
  await bridge.pollOnce();

  assert.equal(queue.pendingCount(), 501);
  assert.equal(queue.readOffset(), 511);
  for (
    let updateIdentifier = 11;
    updateIdentifier <= 510;
    updateIdentifier += 1
  ) {
    assert.equal(
      queue.status(updateIdentifier),
      "pending",
      String(updateIdentifier),
    );
  }
});

test("advances the overflow offset page by page without skipping updates", async (t) => {
  const { queue } = context(t, { maxPending: 1000 });
  let clock = 0;
  // More than the deferred cap: the evicted range spans several pages.
  const instructions = Array.from({ length: 550 }, (unused, index) =>
    instructionUpdate(100 + index, 7),
  );
  const telegram = telegramStub({
    batches: [
      [albumUpdate(10, 7, captionFor("primer album")), ...instructions],
      // Another session moves the consumed identifier far ahead of the pages.
      [instructionUpdate(750, 8)],
      instructions.slice(0, 100),
      instructions.slice(100),
      [],
    ],
  });
  const bridge = bridgeFor({
    queue,
    telegram,
    albumWaitMilliseconds: 1000,
    now: () => clock,
    sleepImpl: async () => {},
  });

  await bridge.pollOnce();
  clock = 1001;
  await bridge.pollOnce();

  assert.equal(queue.readOffset(), 100);
  assert.equal(queue.pendingCount(), 2);

  // The first page advances the held offset only to the next page.
  await bridge.pollOnce();
  assert.equal(queue.readOffset(), 200);
  assert.equal(queue.pendingCount(), 102);

  // The last page releases the offset, which is already ahead from the other
  // session, and every update was admitted exactly once.
  await bridge.pollOnce();
  assert.equal(queue.readOffset(), 751);
  assert.equal(queue.pendingCount(), 552);
  for (const updateIdentifier of [100, 199, 200, 649]) {
    assert.equal(queue.status(updateIdentifier), "pending");
  }
  assert.deepEqual(
    queue
      .traceEntries()
      .filter((entry) => entry.action === "instruction_duplicate"),
    [],
  );
});

test("reads the later images before admitting an album that expired during slow work", async (t) => {
  const { queue } = context(t);
  let clock = 0;
  const updates = [albumUpdate(10, 7, captionFor("dues fotos"))];
  const telegram = redeliveringTelegram(updates);
  const bridge = bridgeFor({
    queue,
    telegram,
    albumWaitMilliseconds: 1000,
    now: () => clock,
    sleepImpl: async () => {},
  });

  await bridge.pollOnce();
  // A long turn: the second image arrives while nobody reads Telegram.
  updates.push(albumUpdate(11, 7));
  clock = 60_000;
  await bridge.pollOnce();

  assert.deepEqual(
    queue.next().attachments.map((attachment) => attachment.fileIdentifier),
    ["photo-10", "photo-11"],
  );
  assert.equal(queue.readOffset(), 12);
});

/** The next admission fails like a locked database. */
function failNextAdmission(queue, failingUpdateIdentifier) {
  const admit = queue.admit.bind(queue);
  let failed = false;
  queue.admit = (instruction) => {
    if (!failed && instruction.updateIdentifier === failingUpdateIdentifier) {
      failed = true;
      throw new Error("SQLITE_BUSY");
    }
    return admit(instruction);
  };
}

test("reads an update again when its admission fails", async (t) => {
  const { queue } = context(t);
  const telegram = redeliveringTelegram([instructionUpdate(10, 7)]);
  const bridge = bridgeFor({ queue, telegram });
  failNextAdmission(queue, 10);

  await assert.rejects(bridge.pollOnce(), /SQLITE_BUSY/u);
  await bridge.pollOnce();

  assert.equal(queue.status(10), "pending");
  assert.equal(queue.readOffset(), 11);
});

test("keeps an album whose admission fails", async (t) => {
  const { queue } = context(t);
  // The other session is consumed first, past the album's identifier.
  const telegram = redeliveringTelegram([
    albumUpdate(10, 7, captionFor("una foto")),
    instructionUpdate(11, 8),
  ]);
  const bridge = bridgeFor({
    queue,
    telegram,
    albumWaitMilliseconds: 0,
    sleepImpl: async () => {},
  });
  failNextAdmission(queue, 10);

  await assert.rejects(bridge.pollOnce(), /SQLITE_BUSY/u);
  await bridge.pollOnce();

  assert.equal(queue.status(10), "pending");
  assert.equal(queue.readOffset(), 12);
});

test("holds the offset for a deferred update whose admission fails", async (t) => {
  const { queue } = context(t);
  const telegram = redeliveringTelegram([
    albumUpdate(10, 7, captionFor("una foto")),
    instructionUpdate(11, 7),
    instructionUpdate(12, 8),
  ]);
  const bridge = bridgeFor({
    queue,
    telegram,
    albumWaitMilliseconds: 0,
    sleepImpl: async () => {},
  });
  failNextAdmission(queue, 11);

  await assert.rejects(bridge.pollOnce(), /SQLITE_BUSY/u);
  await bridge.pollOnce();

  assert.equal(queue.status(11), "pending");
  assert.equal(queue.readOffset(), 13);
});

test("never splits a surrogate pair when it cuts a long answer", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({ batches: [[instructionUpdate(10, 7)]] });
  const bridge = bridgeFor({
    queue,
    telegram,
    runInstruction: async () => ({
      outcome: "answered",
      report: `${"a".repeat(3998)}😀 final`,
    }),
  });

  await bridge.pollOnce();
  await bridge.executeNext();

  assert.equal(telegram.sent.at(-1).text, `${"a".repeat(3998)}…`);
});

test("does not deadlock behind a newer album when a deferred admission fails", async (t) => {
  const { queue } = context(t);
  let clock = 0;
  const updates = [
    albumUpdate(10, 7, captionFor("primer album")),
    instructionUpdate(11, 7),
  ];
  const telegram = redeliveringTelegram(updates);
  const bridge = bridgeFor({
    queue,
    telegram,
    albumWaitMilliseconds: 1000,
    now: () => clock,
    sleepImpl: async () => {},
  });
  failNextAdmission(queue, 11);

  await bridge.pollOnce();
  clock = 800;
  updates.push(
    albumUpdate(13, 7, {
      media_group_id: "album-2",
      ...captionFor("segon album"),
    }),
  );
  await bridge.pollOnce();
  clock = 1100;
  await assert.rejects(bridge.pollOnce(), /SQLITE_BUSY/u);
  await bridge.pollOnce();
  clock = 10_000;
  await bridge.pollOnce();

  assert.equal(queue.status(11), "pending");
  assert.equal(queue.status(13), "pending");
  assert.equal(queue.readOffset(), 14);
});

test("acknowledges and queues new messages while an instruction is still running", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({
    batches: [
      [instructionUpdate(10, 7)],
      [instructionUpdate(11, 7), instructionUpdate(12, 8)],
    ],
  });
  const pollForUpdates = telegram.getUpdates.bind(telegram);
  telegram.getUpdates = async (options) => {
    await new Promise((resolve) => setImmediate(resolve));
    return pollForUpdates(options);
  };
  const controller = new AbortController();
  const executed = [];
  let running = 0;
  let maximumRunning = 0;
  let releaseFirst;
  const firstReleased = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  const bridge = bridgeFor({
    queue,
    telegram,
    async runInstruction(request) {
      running += 1;
      maximumRunning = Math.max(maximumRunning, running);
      executed.push(request);
      if (request.updateIdentifier === 10) {
        await firstReleased;
      }
      running -= 1;
      if (executed.length === 3) {
        controller.abort();
      }
      return { outcome: "answered", report: `fet ${request.updateIdentifier}` };
    },
  });

  const service = bridge.run({ signal: controller.signal });
  const acknowledgements = () =>
    telegram.sent.filter((message) =>
      message.text.startsWith("Instruction received."),
    );
  for (
    let waited = 0;
    waited < 200 && acknowledgements().length < 3;
    waited += 1
  ) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }

  // The first instruction is still running, yet the later messages were
  // admitted and acknowledged.
  assert.equal(acknowledgements().length, 3);
  assert.equal(queue.status(10), "running");
  assert.equal(queue.status(11), "pending");
  assert.equal(queue.status(12), "pending");
  const firstTopic = executed[0].sessionKey;
  assert.equal(queue.hasOtherInstructions(firstTopic, 10), true);
  assert.equal(queue.hasUnsettledInstructions(firstTopic, 10), true);
  assert.equal(queue.hasOtherInstructions(firstTopic, 11), true);
  assert.equal(queue.isBlocked(), true);
  assert.equal(queue.next(), null);

  releaseFirst();
  await service;

  assert.deepEqual(
    executed.map((request) => request.updateIdentifier),
    [10, 11, 12],
  );
  assert.equal(maximumRunning, 1);
  assert.equal(queue.hasOtherInstructions(firstTopic, 10), false);
  assert.deepEqual(telegram.sent.map((message) => message.text).slice(-3), [
    "fet 10",
    "fet 11",
    "fet 12",
  ]);
});

test("stops both the polling and the execution loops on abort", async (t) => {
  const { queue } = context(t);
  const telegram = telegramStub({ batches: [] });
  telegram.getUpdates = ({ signal }) =>
    new Promise((resolve) => {
      signal.addEventListener("abort", () => resolve([]), { once: true });
    });
  const controller = new AbortController();
  const bridge = bridgeFor({ queue, telegram });

  const service = bridge.run({ signal: controller.signal });
  await new Promise((resolve) => setTimeout(resolve, 10));
  controller.abort();
  await service;

  assert.deepEqual(getEventListeners(controller.signal, "abort"), []);
});

test("verifies callback actors, answers rejected clicks and durably deduplicates admitted clicks", async (t) => {
  const { queue, directory } = context(t);
  const base = instructionUpdate(41, 7, {
    from: { id: botIdentifier, is_bot: true },
  }).message;
  const click = (updateIdentifier, authorIdentifier, message = base) => ({
    update_id: updateIdentifier,
    callback_query: {
      id: `click-${updateIdentifier}`,
      from: { id: authorIdentifier, is_bot: false },
      message,
      data: "publish",
    },
  });
  const batches = [
    [
      click(40, 77),
      click(41, 42),
      click(42, 42, { ...base, from: { id: 998, is_bot: true } }),
      click(43, 42, { ...base, chat: { id: -1009999999999 } }),
      click(44, 42, {
        ...base,
        is_topic_message: false,
        message_thread_id: undefined,
      }),
    ],
    [click(41, 42)],
  ];
  const answers = [];
  const membershipReads = [];
  const telegram = {
    getUpdates: async () => batches.shift(),
    getChatMember: async ({ chatIdentifier, userIdentifier }) => {
      membershipReads.push([chatIdentifier, userIdentifier]);
      return { status: userIdentifier === 42 ? "member" : "left" };
    },
    answerCallbackQuery: async ({ callbackIdentifier, text }) =>
      answers.push([callbackIdentifier, text]),
  };
  const options = {
    groupIdentifier,
    botUsername,
    botIdentifier,
    telegram,
    runInstruction: async () => ({ outcome: "done" }),
  };
  const bridge = new AgentBridge({ ...options, queue });
  assert.equal(await bridge.pollOnce(), 5);
  const reopened = new AdmissionQueue(join(directory, "admission.sqlite"), {
    maxPending: 10,
  });
  t.after(() => reopened.close());
  const secondBridge = new AgentBridge({ ...options, queue: reopened });
  assert.equal(await secondBridge.pollOnce(), 1);
  const request = await secondBridge.executeNext();
  assert.deepEqual(
    [
      request.updateIdentifier,
      request.messageIdentifier,
      request.sessionKey,
      request.authorIdentifier,
      request.callbackData,
    ],
    [41, base.message_id, `${groupIdentifier}:7`, 42, "publish"],
  );
  assert.equal(await secondBridge.executeNext(), null);
  assert.deepEqual(membershipReads, [
    [groupIdentifier, 77],
    [groupIdentifier, 42],
    [groupIdentifier, 42],
  ]);
  assert.deepEqual(answers, [
    ["click-40", defaultBridgeMessages.callbackDenied],
    ["click-41", undefined],
    ["click-42", defaultBridgeMessages.callbackDenied],
    ["click-43", defaultBridgeMessages.callbackDenied],
    ["click-44", defaultBridgeMessages.callbackDenied],
    ["click-41", undefined],
  ]);
});
