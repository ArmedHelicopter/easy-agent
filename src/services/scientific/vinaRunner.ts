/**
 * Deterministic AutoDock Vina runner. Skills and experts must call this
 * (via runVinaCli) instead of inventing a vina command line.
 *
 * Missing vina is a hard error, not a silent skip. Tests may download a
 * binary into tests/.cache/vina when VINA_ALLOW_DOWNLOAD=1.
 */

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { inspectScientificFile } from "./fileInspector.js";
import type { ArtifactDescriptor } from "../skills/types/scientificTypes.js";

export const VINA_MISSING_EXIT = 2;

export interface VinaBox {
  center_x: number;
  center_y: number;
  center_z: number;
  size_x: number;
  size_y: number;
  size_z: number;
}

export interface RunVinaInput {
  receptor: string;
  ligand: string;
  out: string;
  cwd?: string;
  box?: Partial<VinaBox>;
  exhaustiveness?: number;
  numModes?: number;
  cpu?: number;
  timeoutMs?: number;
  vinaBin?: string;
}

export interface RunVinaResult {
  vinaBin: string;
  receptorPdbqt: string;
  ligandPdbqt: string;
  outPose: string;
  stdout: string;
  stderr: string;
  pose: ArtifactDescriptor;
}

export function findVinaBinary(cwd: string = process.cwd()): string | undefined {
  const explicit = process.env.VINA_BIN;
  if (explicit && fs.existsSync(explicit)) return explicit;
  const pathDirs = (process.env.PATH ?? "").split(path.delimiter);
  for (const dir of pathDirs) {
    for (const name of ["vina.exe", "vina"]) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  const cacheName = process.platform === "win32" ? "vina.exe" : "vina";
  const cached = path.join(cwd, "tests", ".cache", "vina", cacheName);
  if (fs.existsSync(cached)) return cached;
  return undefined;
}

export function vinaMissingMessage(cwd: string = process.cwd()): string {
  return [
    "AutoDock Vina binary not found.",
    "Set VINA_BIN to the executable, add vina to PATH, or place it at tests/.cache/vina/.",
    "For local smokes only: VINA_ALLOW_DOWNLOAD=1 fetches the official 1.2.7 build.",
    `cwd=${cwd}`,
  ].join("\n");
}

function fmtCoord(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`invalid coordinate ${n}`);
  return n.toFixed(3).padStart(8, " ");
}

function putCols(width: number, start: number, text: string, buf: string[]): void {
  for (let i = 0; i < text.length && start + i < width; i++) {
    buf[start + i] = text[i]!;
  }
}

function pdbqtAtomLine(opts: {
  serial: number;
  name: string;
  res: string;
  chain: string;
  resseq: number;
  x: number;
  y: number;
  z: number;
  adType: string;
}): string {
  const buf = Array.from({ length: 79 }, () => " ");
  putCols(79, 0, "ATOM", buf);
  putCols(79, 6, String(opts.serial).padStart(5, " "), buf);
  putCols(79, 12, opts.name.padEnd(4, " ").slice(0, 4), buf);
  putCols(79, 17, opts.res.padEnd(3, " ").slice(0, 3), buf);
  putCols(79, 21, opts.chain.slice(0, 1) || "A", buf);
  putCols(79, 22, String(opts.resseq).padStart(4, " "), buf);
  putCols(79, 30, fmtCoord(opts.x), buf);
  putCols(79, 38, fmtCoord(opts.y), buf);
  putCols(79, 46, fmtCoord(opts.z), buf);
  putCols(79, 54, "  1.00", buf);
  putCols(79, 60, "  0.00", buf);
  putCols(79, 70, " 0.000", buf);
  putCols(79, 77, opts.adType.padEnd(2, " ").slice(0, 2), buf);
  return buf.join("");
}

export function pdbAtomsToPdbqt(pdbText: string): string {
  const out: string[] = [];
  let serial = 1;
  for (const line of pdbText.split(/\r?\n/)) {
    const rec = line.slice(0, 6).trim();
    if (rec !== "ATOM" && rec !== "HETATM") continue;
    const resName = line.slice(17, 20).trim();
    if (resName === "HOH" || resName === "WAT") continue;
    const element = (
      line.slice(76, 78).trim() ||
      line.slice(12, 16).trim()[0] ||
      "C"
    ).toUpperCase();
    const adType = element === "MG" ? "Mg" : element === "O" ? "OA" : element === "N" ? "N" : "C";
    out.push(
      pdbqtAtomLine({
        serial,
        name: line.slice(12, 16),
        res: resName,
        chain: line.slice(21, 22) || "A",
        resseq: parseInt(line.slice(22, 26).trim(), 10) || serial,
        x: parseFloat(line.slice(30, 38)),
        y: parseFloat(line.slice(38, 46)),
        z: parseFloat(line.slice(46, 54)),
        adType,
      }),
    );
    serial += 1;
  }
  if (out.length === 0) throw new Error("no ATOM/HETATM records to convert to PDBQT");
  return out.join("\n") + "\n";
}

export function pocketFromPdb(pdbText: string): VinaBox {
  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  for (const line of pdbText.split(/\r?\n/)) {
    const rec = line.slice(0, 6).trim();
    if (rec !== "ATOM") continue;
    xs.push(parseFloat(line.slice(30, 38)));
    ys.push(parseFloat(line.slice(38, 46)));
    zs.push(parseFloat(line.slice(46, 54)));
  }
  if (xs.length === 0) throw new Error("no ATOM records for pocket box");
  const mid = (arr: number[]) => (Math.min(...arr) + Math.max(...arr)) / 2;
  const span = (arr: number[]) => Math.max(20, Math.max(...arr) - Math.min(...arr) + 10);
  return {
    center_x: mid(xs),
    center_y: mid(ys),
    center_z: mid(zs),
    size_x: span(xs),
    size_y: span(ys),
    size_z: span(zs),
  };
}

function runProcess(
  command: string,
  args: string[],
  opts: { cwd: string; timeoutMs: number },
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: opts.cwd,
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

export function resolveReceptorPdbqt(
  receptorPath: string,
  workdir: string,
): {
  receptorPdbqt: string;
  sourceText: string;
} {
  const ext = path.extname(receptorPath).toLowerCase();
  const sourceText = fs.readFileSync(receptorPath, "utf8");
  if (ext === ".pdbqt") return { receptorPdbqt: receptorPath, sourceText };
  const dest = path.join(workdir, "receptor.pdbqt");
  fs.writeFileSync(dest, pdbAtomsToPdbqt(sourceText));
  return { receptorPdbqt: dest, sourceText };
}

export async function runVinaDock(input: RunVinaInput): Promise<RunVinaResult> {
  const cwd = input.cwd ?? process.cwd();
  const vinaBin = input.vinaBin ?? findVinaBinary(cwd);
  if (!vinaBin) {
    const err = new Error(vinaMissingMessage(cwd));
    (err as Error & { exitCode?: number }).exitCode = VINA_MISSING_EXIT;
    throw err;
  }
  if (!fs.existsSync(input.receptor)) throw new Error(`receptor not found: ${input.receptor}`);
  if (!fs.existsSync(input.ligand)) throw new Error(`ligand not found: ${input.ligand}`);

  const outPose = path.resolve(input.out);
  fs.mkdirSync(path.dirname(outPose), { recursive: true });
  const workdir = path.dirname(outPose);
  const { receptorPdbqt, sourceText } = resolveReceptorPdbqt(path.resolve(input.receptor), workdir);
  const ligandPdbqt = path.resolve(input.ligand);

  const derived =
    path.extname(input.receptor).toLowerCase() === ".pdbqt"
      ? pocketFromPdb(pdbAtomsToPdbqt(sourceText))
      : pocketFromPdb(sourceText);
  const box: VinaBox = {
    center_x: input.box?.center_x ?? derived.center_x,
    center_y: input.box?.center_y ?? derived.center_y,
    center_z: input.box?.center_z ?? derived.center_z,
    size_x: input.box?.size_x ?? derived.size_x,
    size_y: input.box?.size_y ?? derived.size_y,
    size_z: input.box?.size_z ?? derived.size_z,
  };

  const args = [
    "--receptor",
    receptorPdbqt,
    "--ligand",
    ligandPdbqt,
    "--center_x",
    box.center_x.toFixed(3),
    "--center_y",
    box.center_y.toFixed(3),
    "--center_z",
    box.center_z.toFixed(3),
    "--size_x",
    box.size_x.toFixed(3),
    "--size_y",
    box.size_y.toFixed(3),
    "--size_z",
    box.size_z.toFixed(3),
    "--out",
    outPose,
    "--exhaustiveness",
    String(input.exhaustiveness ?? 1),
    "--num_modes",
    String(input.numModes ?? 1),
    "--cpu",
    String(input.cpu ?? 1),
  ];

  const ran = await runProcess(vinaBin, args, {
    cwd: workdir,
    timeoutMs: input.timeoutMs ?? 120_000,
  });
  if (ran.code !== 0) {
    throw new Error(`vina exited ${ran.code}\nstdout:\n${ran.stdout}\nstderr:\n${ran.stderr}`);
  }
  if (!fs.existsSync(outPose)) {
    throw new Error(`vina exited 0 but did not write ${outPose}\nstdout:\n${ran.stdout}`);
  }
  const pose = await inspectScientificFile(outPose, "ligand");
  if (pose.format !== "pdbqt" || (pose.atomCount ?? 0) <= 0) {
    throw new Error(
      `output is not a usable pdbqt pose: format=${pose.format} atoms=${pose.atomCount}`,
    );
  }
  return {
    vinaBin,
    receptorPdbqt,
    ligandPdbqt,
    outPose,
    stdout: ran.stdout,
    stderr: ran.stderr,
    pose,
  };
}
