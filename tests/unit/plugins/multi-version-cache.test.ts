import { describe, it, before, after } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";

describe("PLUGINS-01: Multi-Version Plugin Caching & Reference-Counted Cleanup", () => {
  let sandbox: string;
  let prevHome: string | undefined;
  let prevUserProfile: string | undefined;

  before(async () => {
    sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "ea-multiversion-test-"));
    prevHome = process.env.HOME;
    prevUserProfile = process.env.USERPROFILE;
    process.env.HOME = sandbox;
    process.env.USERPROFILE = sandbox;
  });

  after(async () => {
    process.env.HOME = prevHome;
    process.env.USERPROFILE = prevUserProfile;
    await fs.rm(sandbox, { recursive: true, force: true }).catch(() => {});
  });

  it("formatPluginKey and parsePluginKey correctly round-trip multi-version identifiers", async () => {
    const { formatPluginKey, parsePluginKey } = await import("../../../src/plugins/state.js");

    const key = formatPluginKey("my-tool@community", "1.2.3");
    assert.equal(key, "my-tool@community@1.2.3");

    const parsed = parsePluginKey(key);
    assert.equal(parsed.pluginId, "my-tool@community");
    assert.equal(parsed.version, "1.2.3");

    const fallback = parsePluginKey("legacy-plugin");
    assert.equal(fallback.pluginId, "legacy-plugin");
    assert.equal(fallback.version, "unknown");
  });

  it("readInstalledPlugins migrates legacy unversioned state keys without data loss", async () => {
    const { getInstalledPluginsPath, getPluginsRoot } = await import("../../../src/plugins/paths.js");
    const { readInstalledPlugins } = await import("../../../src/plugins/state.js");

    await fs.mkdir(getPluginsRoot(), { recursive: true });
    const legacyState = {
      version: 1,
      plugins: {
        "legacy@market": {
          pluginId: "legacy@market",
          name: "legacy",
          marketplace: "market",
          version: "0.9.0",
          installPath: path.join(sandbox, "cache", "market", "legacy", "0.9.0"),
          installedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      },
    };
    await fs.writeFile(getInstalledPluginsPath(), JSON.stringify(legacyState, null, 2), "utf-8");

    const loaded = await readInstalledPlugins();
    assert.ok(loaded.plugins["legacy@market@0.9.0"]);
    assert.equal(loaded.plugins["legacy@market@0.9.0"].version, "0.9.0");
    assert.equal(loaded.plugins["legacy@market@0.9.0"].name, "legacy");
  });

  it("installing different versions in different projects preserves both cache directories on disk", async () => {
    const { addMarketplace } = await import("../../../src/plugins/marketplace.js");
    const { installPlugin, uninstallPlugin } = await import("../../../src/plugins/install.js");
    const { readInstalledPlugins } = await import("../../../src/plugins/state.js");
    const { resolvePluginRecordForScope } = await import("../../../src/plugins/runtime.js");

    const marketDir = path.join(sandbox, "test-market");
    const pluginDir = path.join(marketDir, "plugins", "toolset");
    const projectA = path.join(sandbox, "project-a");
    const projectB = path.join(sandbox, "project-b");

    await fs.mkdir(projectA, { recursive: true });
    await fs.mkdir(projectB, { recursive: true });

    // Build marketplace manifest
    await fs.mkdir(path.join(marketDir, ".easy-agent-plugin"), { recursive: true });
    await fs.writeFile(
      path.join(marketDir, ".easy-agent-plugin", "marketplace.json"),
      JSON.stringify({
        name: "testmarket",
        plugins: [{ name: "toolset", source: "./plugins/toolset" }],
      }),
      "utf-8",
    );

    // Write Version 1.0.0 of plugin
    await fs.mkdir(path.join(pluginDir, ".easy-agent-plugin"), { recursive: true });
    await fs.writeFile(
      path.join(pluginDir, ".easy-agent-plugin", "plugin.json"),
      JSON.stringify({ name: "toolset", version: "1.0.0", description: "Toolset v1" }),
      "utf-8",
    );
    await fs.mkdir(path.join(pluginDir, "skills", "hello"), { recursive: true });
    await fs.writeFile(
      path.join(pluginDir, "skills", "hello", "SKILL.md"),
      "---\nname: hello\ndescription: Hello v1\n---\nHello from v1\n",
      "utf-8",
    );

    await addMarketplace({ kind: "local", path: marketDir });

    // 1. Install v1.0.0 for Project A
    const installA = await installPlugin("toolset@testmarket", "project", projectA);
    const pathV1 = installA.record.installPath;
    assert.equal(installA.record.version, "1.0.0");
    assert.equal(await fs.stat(pathV1).then(() => true).catch(() => false), true);

    // 2. Update plugin source in marketplace to Version 2.0.0
    await fs.writeFile(
      path.join(pluginDir, ".easy-agent-plugin", "plugin.json"),
      JSON.stringify({ name: "toolset", version: "2.0.0", description: "Toolset v2" }),
      "utf-8",
    );
    await fs.writeFile(
      path.join(pluginDir, "skills", "hello", "SKILL.md"),
      "---\nname: hello\ndescription: Hello v2\n---\nHello from v2\n",
      "utf-8",
    );

    // 3. Install v2.0.0 for Project B
    const installB = await installPlugin("toolset@testmarket", "project", projectB);
    const pathV2 = installB.record.installPath;
    assert.equal(installB.record.version, "2.0.0");
    assert.notEqual(pathV1, pathV2);
    assert.equal(await fs.stat(pathV2).then(() => true).catch(() => false), true);

    // 4. CRUCIAL: Verify v1.0.0 cache directory was NOT wiped by installing v2.0.0
    const v1StillExists = await fs.stat(pathV1).then(() => true).catch(() => false);
    assert.equal(
      v1StillExists,
      true,
      "v1.0.0 cache dir must not be deleted when installing v2.0.0 in another project",
    );

    // 5. Verify state holds both version records
    const state = await readInstalledPlugins();
    assert.ok(state.plugins["toolset@testmarket@1.0.0"]);
    assert.ok(state.plugins["toolset@testmarket@2.0.0"]);

    // 6. Test runtime scope resolution
    const allRecords = Object.values(state.plugins);
    const resolvedForA = resolvePluginRecordForScope(allRecords, "toolset@testmarket", projectA, "project");
    const resolvedForB = resolvePluginRecordForScope(allRecords, "toolset@testmarket", projectB, "project");
    assert.equal(resolvedForA?.version, "1.0.0");
    assert.equal(resolvedForB?.version, "2.0.0");

    // 7. Reference-counted uninstall: uninstall from Project A
    await uninstallPlugin("toolset@testmarket", { scope: "project", cwd: projectA });

    // v1.0.0 cache is cleaned up since no scopes reference v1.0.0 anymore
    const v1AfterUninstall = await fs.stat(pathV1).then(() => true).catch(() => false);
    assert.equal(v1AfterUninstall, false, "v1.0.0 cache removed after its last scope uninstalled");

    // v2.0.0 cache still remains intact for Project B
    const v2StillExists = await fs.stat(pathV2).then(() => true).catch(() => false);
    assert.equal(v2StillExists, true, "v2.0.0 cache must remain intact for Project B");

    // 8. Clean up Project B
    await uninstallPlugin("toolset@testmarket", { scope: "project", cwd: projectB });
    const v2AfterUninstall = await fs.stat(pathV2).then(() => true).catch(() => false);
    assert.equal(v2AfterUninstall, false, "v2.0.0 cache removed after all projects uninstalled");
  });
});
