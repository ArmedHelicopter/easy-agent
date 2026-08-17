import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { killProcessTree } from "../../src/utils/processTree.js";
import { substitutePluginVars } from "../../src/plugins/paths.js";

test("killProcessTree: safely handles invalid or missing PIDs", async () => {
  await assert.doesNotReject(async () => {
    await killProcessTree(undefined);
    await killProcessTree(0);
    await killProcessTree(-1);
    await killProcessTree(99999999);
  });
});

test("killProcessTree: terminates a running process hierarchy (DEF-24)", async () => {
  // Spawn a parent process that spawns a child process
  const child = spawn(
    process.execPath,
    [
      "-e",
      `const { spawn } = require("child_process");
       const sub = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
       setInterval(() => {}, 1000);`,
    ],
    { stdio: "ignore" },
  );

  assert.ok(child.pid && child.pid > 0);

  const exitPromise = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
    (resolve) => {
      child.on("exit", (code, signal) => {
        resolve({ code, signal });
      });
    },
  );

  await killProcessTree(child.pid);

  const exitResult = await Promise.race([
    exitPromise,
    new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((_, reject) =>
      setTimeout(() => reject(new Error("Process kill timed out")), 5000),
    ),
  ]);

  assert.ok(exitResult !== undefined);
});

test("PLUGINS-02: substitutePluginVars normalizes Windows backslashes into forward slashes", () => {
  const template = "node ${EASY_AGENT_PLUGIN_ROOT}/scripts/start.js --data=${EASY_AGENT_PLUGIN_DATA}";
  const vars = {
    root: "C:\\Users\\alice\\.easy-agent\\plugins\\demo",
    data: "C:\\Users\\alice\\.easy-agent\\data\\demo",
  };

  const substituted = substitutePluginVars(template, vars);

  assert.equal(
    substituted,
    "node C:/Users/alice/.easy-agent/plugins/demo/scripts/start.js --data=C:/Users/alice/.easy-agent/data/demo",
  );
  // Ensure no backslashes remain in the substituted path
  assert.ok(!substituted.includes("C:\\"));
});

test("PLUGINS-02: substitutePluginVars leaves non-plugin variables untouched", () => {
  const template = "export FOO=${MY_ENV_VAR} && node ${EASY_AGENT_PLUGIN_ROOT}/index.js";
  const vars = {
    root: "/home/user/plugins/demo",
    data: "/home/user/data/demo",
  };

  const substituted = substitutePluginVars(template, vars);
  assert.equal(
    substituted,
    "export FOO=${MY_ENV_VAR} && node /home/user/plugins/demo/index.js",
  );
});
