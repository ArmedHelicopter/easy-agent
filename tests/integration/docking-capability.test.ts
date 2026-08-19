/**
 * Business-capability smoke for docking.
 *
 * Layer A (always): gating admits autodock-vina when pocket + charges + PDBQT.
 * Layer B (skip if no vina): production runner writes a parseable pose.
 * Layer C (opt-in): live agent must produce that file. Spoken success is not enough.
 *
 * The 1M17 fixture is a 3-residue stub — Layer B proves the toolchain writes
 * pdbqt, not a publication redock.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { loadSkillsFromDir } from "../../src/services/skills/loadSkillsDir.js";
import { clearSkills, getGatedSkills, setSkills } from "../../src/services/skills/registry.js";
import { inspectScientificFile } from "../../src/services/scientific/fileInspector.js";
import {
  addPipelineState,
  createEmptyScientificState,
  noteArtifact,
} from "../../src/services/scientific/sessionState.js";
import { findVinaBinary, runVinaDock } from "../../src/services/scientific/vinaRunner.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");
const fixturesDir = path.resolve(here, "../fixtures");
const fixtureSkills = path.resolve(here, "../fixtures/skill-routing/skills");
const vinaCacheDir = path.resolve(here, "../.cache/vina");

const CRYSTAL_PDB = path.join(fixturesDir, "1m17_egfr_crystal.pdb");
const LIGAND_PDBQT = path.join(fixturesDir, "gefitinib.pdbqt");

const VINA_ASSETS: Record<string, { name: string; url: string }> = {
  win32: {
    name: "vina.exe",
    url: "https://github.com/ccsb-scripps/AutoDock-Vina/releases/download/v1.2.7/vina_1.2.7_win.exe",
  },
  linux: {
    name: "vina",
    url: "https://github.com/ccsb-scripps/AutoDock-Vina/releases/download/v1.2.7/vina_1.2.7_linux_x86_64",
  },
  darwin: {
    name: "vina",
    url: "https://github.com/ccsb-scripps/AutoDock-Vina/releases/download/v1.2.7/vina_1.2.7_mac_x86_64",
  },
};

async function maybeDownloadVina(): Promise<string | undefined> {
  const existing = findVinaBinary(repoRoot);
  if (existing) return existing;
  if (process.env.VINA_ALLOW_DOWNLOAD !== "1") return undefined;
  const asset = VINA_ASSETS[process.platform];
  if (!asset) return undefined;
  fs.mkdirSync(vinaCacheDir, { recursive: true });
  const dest = path.join(vinaCacheDir, asset.name);
  const res = await fetch(asset.url, { redirect: "follow" });
  if (!res.ok) throw new Error(`failed to download vina: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 10_000) throw new Error(`vina download too small (${buf.length} bytes)`);
  fs.writeFileSync(dest, buf);
  if (process.platform !== "win32") fs.chmodSync(dest, 0o755);
  return dest;
}

function makeWorkdir(): string {
  const runsDir = path.join(repoRoot, "tests", ".cache", "dock-runs");
  fs.mkdirSync(runsDir, { recursive: true });
  return fs.mkdtempSync(path.join(runsDir, "run-"));
}

function runProcess(
  command: string,
  args: string[],
  opts: { cwd: string; timeoutMs: number; env?: NodeJS.ProcessEnv },
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: opts.cwd,
      env: opts.env,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.stdin?.end();
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (c: Buffer) => {
      stdout += c.toString();
    });
    child.stderr?.on("data", (c: Buffer) => {
      stderr += c.toString();
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`timed out after ${opts.timeoutMs}ms: ${command}`));
    }, opts.timeoutMs);
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

test("gating admits autodock-vina when pocket, charges, and PDBQT are present", async () => {
  const { skills } = await loadSkillsFromDir(fixtureSkills, "project");
  setSkills(skills);
  try {
    const ligand = await inspectScientificFile(LIGAND_PDBQT, "ligand");
    const receptor = await inspectScientificFile(CRYSTAL_PDB, "receptor");
    const state = createEmptyScientificState();
    noteArtifact(state, ligand);
    noteArtifact(state, receptor);
    addPipelineState(state, "pocket_defined");
    addPipelineState(state, "charges_assigned");
    state.searchScope = "pocket_targeted";
    state.bindingMode = "noncovalent";
    const gated = getGatedSkills(["docking"], state);
    const names = gated.skills.map((s) => s.name);
    assert.ok(names.includes("autodock-vina"), `expected autodock-vina in ${names.join(", ")}`);
    assert.ok(!names.includes("covalent-dock"), "covalent-dock must stay gated");
  } finally {
    clearSkills();
  }
});

test("vina runner writes a parseable docked_poses.pdbqt", async (t) => {
  const vina = (await maybeDownloadVina()) ?? findVinaBinary(repoRoot);
  if (!vina) {
    t.skip("vina not found (set VINA_BIN or VINA_ALLOW_DOWNLOAD=1)");
    return;
  }
  const workdir = makeWorkdir();
  const outPose = path.join(workdir, "docked_poses.pdbqt");
  try {
    const result = await runVinaDock({
      receptor: CRYSTAL_PDB,
      ligand: LIGAND_PDBQT,
      out: outPose,
      cwd: repoRoot,
      vinaBin: vina,
    });
    assert.equal(result.pose.format, "pdbqt");
    assert.ok((result.pose.atomCount ?? 0) > 0);
    assert.ok(fs.existsSync(outPose));
  } finally {
    fs.rmSync(workdir, { recursive: true, force: true });
  }
});

test("live agent produces docked_poses.pdbqt via the vina runner", async (t) => {
  if (process.env.EASY_AGENT_LIVE_CAPABILITY !== "1") {
    t.skip("set EASY_AGENT_LIVE_CAPABILITY=1 to run the live agent capability smoke");
    return;
  }
  if (!process.env.ANTHROPIC_AUTH_TOKEN) {
    t.skip("ANTHROPIC_AUTH_TOKEN is not set");
    return;
  }
  const vina = (await maybeDownloadVina()) ?? findVinaBinary(repoRoot);
  if (!vina) {
    t.skip("vina not found (set VINA_BIN or VINA_ALLOW_DOWNLOAD=1)");
    return;
  }

  const workdir = makeWorkdir();
  const outPose = path.join(workdir, "docked_poses.pdbqt");
  const runner = path.join("src", "services", "scientific", "runVinaCli.ts");
  const prompt = [
    "Delegate to docking-expert if needed, but the dock must actually run.",
    "Use Bash to invoke this exact runner from the repo root:",
    `npx tsx ${runner} --receptor ${CRYSTAL_PDB} --ligand ${LIGAND_PDBQT} --out ${outPose}`,
    "Then Read the --out file. Only if it contains ATOM records, reply POSE_WRITTEN.",
    "If the file is missing, say POSE_MISSING. Do not claim success from memory.",
  ].join("\n");

  const env = {
    ...process.env,
    PATH: `${path.dirname(vina)}${path.delimiter}${process.env.PATH ?? ""}`,
    VINA_BIN: vina,
  };
  const model = process.env.ANTHROPIC_MODEL?.includes("[")
    ? "grok-4.6"
    : (process.env.ANTHROPIC_MODEL ?? "grok-4.6");

  try {
    const tsxCli = path.join(repoRoot, "node_modules/tsx/dist/cli.mjs");
    const ran = await runProcess(
      process.execPath,
      [
        tsxCli,
        path.join(repoRoot, "src/entrypoint/cli.ts"),
        "--print",
        prompt,
        "--model",
        model,
        "--dangerously-skip-permissions",
        "--output-format",
        "json",
      ],
      { cwd: repoRoot, timeoutMs: 300_000, env },
    );

    if (!fs.existsSync(outPose)) {
      const listing = fs.existsSync(workdir)
        ? fs.readdirSync(workdir).join(", ")
        : "(workdir missing)";
      assert.fail(
        `agent did not write ${outPose}\nworkdir listing: ${listing}\nexit=${ran.code}\nstdout:\n${ran.stdout}\nstderr:\n${ran.stderr}`,
      );
    }
    const pose = await inspectScientificFile(outPose, "ligand");
    assert.equal(pose.format, "pdbqt");
    assert.ok((pose.atomCount ?? 0) > 0, "live pose has no atoms");
  } finally {
    fs.rmSync(workdir, { recursive: true, force: true });
  }
});
