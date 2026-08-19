import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  pdbAtomsToPdbqt,
  pocketFromPdb,
  vinaMissingMessage,
} from "../../src/services/scientific/vinaRunner.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const crystal = path.resolve(here, "../fixtures/1m17_egfr_crystal.pdb");

test("pdbAtomsToPdbqt writes 8-column coordinates vina can parse", () => {
  const pdb = fs.readFileSync(crystal, "utf8");
  const pdbqt = pdbAtomsToPdbqt(pdb);
  const atom = pdbqt.split(/\r?\n/).find((l) => l.startsWith("ATOM"));
  assert.ok(atom);
  const z = atom.slice(46, 54);
  assert.match(z, /^ *-?\d+\.\d{3}$/);
  assert.equal(z.length, 8);
  assert.match(atom, / (N|OA|C|Mg)\s*$/);
});

test("pocketFromPdb returns a box covering the stub residues", () => {
  const pdb = fs.readFileSync(crystal, "utf8");
  const box = pocketFromPdb(pdb);
  assert.ok(box.size_x >= 20);
  assert.ok(box.center_x > 20 && box.center_x < 40);
});

test("vina missing message tells the operator how to provide a binary", () => {
  const msg = vinaMissingMessage("/tmp/proj");
  assert.match(msg, /VINA_BIN/);
  assert.match(msg, /VINA_ALLOW_DOWNLOAD/);
});
