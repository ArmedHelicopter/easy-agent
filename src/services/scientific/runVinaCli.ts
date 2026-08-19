#!/usr/bin/env npx tsx
/**
 * CLI for the deterministic Vina runner.
 *
 *   npx tsx src/services/scientific/runVinaCli.ts \
 *     --receptor rec.pdb --ligand lig.pdbqt --out docked_poses.pdbqt
 *
 * Exit 2 = vina binary missing. Exit 1 = bad args or vina failed.
 */
import * as path from "node:path";
import {
  findVinaBinary,
  runVinaDock,
  vinaMissingMessage,
  VINA_MISSING_EXIT,
} from "./vinaRunner.js";

function argValue(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  if (i === -1) return undefined;
  return argv[i + 1];
}

function numArg(argv: string[], name: string): number | undefined {
  const raw = argValue(argv, name);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(
      [
        "runVinaCli — deterministic AutoDock Vina wrapper",
        "",
        "Required: --receptor <pdb|pdbqt> --ligand <pdbqt> --out <pdbqt>",
        "Optional: --center_x --center_y --center_z --size_x --size_y --size_z",
        "          --exhaustiveness --num_modes --cpu --cwd",
        "",
      ].join("\n"),
    );
    return;
  }

  const receptor = argValue(argv, "--receptor");
  const ligand = argValue(argv, "--ligand");
  const out = argValue(argv, "--out");
  if (!receptor || !ligand || !out) {
    process.stderr.write("Usage: --receptor <path> --ligand <path> --out <path>\n");
    process.exitCode = 1;
    return;
  }

  const cwd = argValue(argv, "--cwd") ?? process.cwd();
  if (!findVinaBinary(cwd)) {
    process.stderr.write(`${vinaMissingMessage(cwd)}\n`);
    process.exitCode = VINA_MISSING_EXIT;
    return;
  }

  try {
    const result = await runVinaDock({
      receptor: path.resolve(cwd, receptor),
      ligand: path.resolve(cwd, ligand),
      out: path.resolve(cwd, out),
      cwd,
      box: {
        center_x: numArg(argv, "--center_x"),
        center_y: numArg(argv, "--center_y"),
        center_z: numArg(argv, "--center_z"),
        size_x: numArg(argv, "--size_x"),
        size_y: numArg(argv, "--size_y"),
        size_z: numArg(argv, "--size_z"),
      },
      exhaustiveness: numArg(argv, "--exhaustiveness"),
      numModes: numArg(argv, "--num_modes"),
      cpu: numArg(argv, "--cpu"),
    });
    process.stdout.write(
      JSON.stringify(
        {
          ok: true,
          out: result.outPose,
          atoms: result.pose.atomCount,
          format: result.pose.format,
          vina: result.vinaBin,
        },
        null,
        2,
      ) + "\n",
    );
  } catch (error) {
    const err = error as Error & { exitCode?: number };
    process.stderr.write(`${err.message}\n`);
    process.exitCode = err.exitCode === VINA_MISSING_EXIT ? VINA_MISSING_EXIT : 1;
  }
}

await main();
