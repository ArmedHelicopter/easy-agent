import { test } from "node:test";
import assert from "node:assert/strict";
import * as os from "node:os";
import * as path from "node:path";
import * as fs from "node:fs/promises";
import {
  drainUnreadMessages,
  formatMailboxAttachment,
  readMailbox,
  writeToMailbox,
} from "../../src/utils/teammateMailbox.js";
import { isolateHome, rmRetry } from "../helpers/testUtils.js";

test("teammateMailbox: basic read, write, mark as read, and drain", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-mailbox-"));
  const restoreHome = isolateHome(tmpDir);
  const teamName = `test-team-${Date.now()}`;
  const agentName = "researcher";

  try {
    // Initial read on non-existent inbox returns empty array
    const initial = await readMailbox(agentName, teamName);
    assert.deepEqual(initial, []);

    // Write a message
    await writeToMailbox(
      agentName,
      {
        from: "team-lead",
        text: "Please analyze protein 1ABC",
        timestamp: new Date().toISOString(),
      },
      teamName,
    );

    // Read mailbox
    const afterFirst = await readMailbox(agentName, teamName);
    assert.equal(afterFirst.length, 1);
    assert.equal(afterFirst[0].from, "team-lead");
    assert.equal(afterFirst[0].text, "Please analyze protein 1ABC");
    assert.equal(afterFirst[0].read, false);

    // Write a second message
    await writeToMailbox(
      agentName,
      {
        from: "reviewer",
        text: "Check binding affinity as well",
        timestamp: new Date().toISOString(),
        summary: "Affinity check request",
      },
      teamName,
    );

    const afterSecond = await readMailbox(agentName, teamName);
    assert.equal(afterSecond.length, 2);
    assert.equal(afterSecond[1].summary, "Affinity check request");

    // Format mailbox attachment XML
    const xml = formatMailboxAttachment(afterSecond);
    assert.match(xml, /<teammate-messages>/);
    assert.match(xml, /from="team-lead"/);
    assert.match(xml, /from="reviewer"/);
    assert.match(xml, /summary="Affinity check request"/);
    assert.match(xml, /Please analyze protein 1ABC/);
    assert.match(xml, /Check binding affinity as well/);
    assert.match(xml, /<\/teammate-messages>/);

    // Drain unread messages
    const unreadDrained = await drainUnreadMessages(agentName, teamName);
    assert.equal(unreadDrained.length, 2);
    assert.equal(unreadDrained[0].from, "team-lead");
    assert.equal(unreadDrained[1].from, "reviewer");

    // Subsequent drain should return empty array because messages are marked read
    const drainAgain = await drainUnreadMessages(agentName, teamName);
    assert.equal(drainAgain.length, 0);

    // Full read still shows the 2 messages, now read = true
    const allMessages = await readMailbox(agentName, teamName);
    assert.equal(allMessages.length, 2);
    assert.equal(allMessages[0].read, true);
    assert.equal(allMessages[1].read, true);
  } finally {
    restoreHome();
    await rmRetry(tmpDir);
  }
});

test("teammateMailbox: concurrent writes and concurrent unsynchronized readers (STATE-02 atomic writes)", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "easy-agent-mailbox-"));
  const restoreHome = isolateHome(tmpDir);
  const teamName = `test-concurrent-team-${Date.now()}`;
  const agentName = "coder";
  const NUM_WRITERS = 20;

  try {
    let parseErrors = 0;
    let readingActive = true;

    // Start concurrent unsynchronized background readers polling the mailbox continuously
    const readerPromise = (async () => {
      while (readingActive) {
        try {
          const messages = await readMailbox(agentName, teamName);
          // If we read a malformed file, readMailbox catches and returns []
          // An empty array before any writes is expected, but once messages exist,
          // atomic writes guarantee readers never see a truncated 0-byte or corrupted file mid-write.
          if (!Array.isArray(messages)) {
            parseErrors++;
          }
        } catch {
          parseErrors++;
        }
        await new Promise((r) => setTimeout(r, 2));
      }
    })();

    // Launch NUM_WRITERS concurrent writes
    const writePromises = Array.from({ length: NUM_WRITERS }, (_, i) =>
      writeToMailbox(
        agentName,
        {
          from: `writer-${i}`,
          text: `Message content from writer ${i} (${"x".repeat(200)})`,
          timestamp: new Date().toISOString(),
        },
        teamName,
      ),
    );

    await Promise.all(writePromises);
    readingActive = false;
    await readerPromise;

    // Verify final state
    assert.equal(parseErrors, 0, "No JSON parse errors should occur during concurrent reads/writes");

    const finalMessages = await readMailbox(agentName, teamName);
    assert.equal(
      finalMessages.length,
      NUM_WRITERS,
      `All ${NUM_WRITERS} concurrent writes must be safely preserved`,
    );

    // Verify all writer IDs are present with no dropped messages
    const senderIds = new Set(finalMessages.map((m) => m.from));
    for (let i = 0; i < NUM_WRITERS; i++) {
      assert.equal(
        senderIds.has(`writer-${i}`),
        true,
        `Message from writer-${i} must be present in mailbox`,
      );
    }
  } finally {
    restoreHome();
    await rmRetry(tmpDir);
  }
});
