#!/usr/bin/env tsx
/**
 * Test: AI4S Marketplace Validation & Plugin Loading Integrity.
 *
 * Validates:
 * 1. `readMarketplaceManifest` correctly parses `marketplaces/ai4s`.
 * 2. Every registered plugin in the catalog resolves to a valid directory.
 * 3. `loadPlugin` loads each domain plugin without errors, verifying skills and expert agents.
 */

import { test } from "node:test";
import * as path from "node:path";
import { readMarketplaceManifest } from "../../src/plugins/marketplace.js";
import { loadPlugin } from "../../src/plugins/loader.js";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`  ❌ FAIL: ${message}`);
    throw new Error("test assertion failed");
  }
  console.log(`  ✓ ${message}`);
}

async function main(): Promise<void> {
  console.log("==========================================================================");
  console.log(" 🏪 Test Suite: AI4S Plugin Marketplace Catalog Validation");
  console.log("==========================================================================\n");

  const marketplaceDir = path.resolve(process.cwd(), "marketplaces/ai4s");

  console.log("[1] Reading Marketplace Manifest from marketplaces/ai4s...");
  const { manifest, root } = await readMarketplaceManifest(marketplaceDir);

  console.log(`  ➔ Marketplace name: ${manifest.name}`);
  console.log(`  ➔ Total registered plugins: ${manifest.plugins.length}`);

  assert(manifest.name === "ai4s", "Marketplace name is 'ai4s'");
  assert(manifest.plugins.length >= 9, "Marketplace contains at least 9 domain plugins");

  console.log("\n[2] Validating and Loading Each Marketplace Plugin...");
  for (const entry of manifest.plugins) {
    const pluginDir = path.resolve(root, entry.source);
    const pluginId = `${entry.name}@ai4s`;

    const loaded = await loadPlugin({
      root: pluginDir,
      pluginId,
      strict: true,
    });

    console.log(
      `  ✓ Loaded ${entry.name.padEnd(28)} [${loaded.skills.length} skills, ${loaded.agents.length} agents] errors: ${loaded.errors.length}`,
    );

    assert(loaded.errors.length === 0, `Plugin '${entry.name}' has 0 loader errors`);
    assert(loaded.skills.length > 0, `Plugin '${entry.name}' has discovered skills`);
    assert(loaded.agents.length > 0, `Plugin '${entry.name}' has domain expert agents`);
  }

  console.log("\n==========================================================================");
  console.log(" ✅ All AI4S Marketplace Plugins PASSED Integrity & Loading Checks!");
  console.log("==========================================================================\n");
}

test("marketplace ai4s", async () => {
  await main();
});
