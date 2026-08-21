import assert from "node:assert/strict";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { VALIDATED_ARTIFACT_PATHS, validatePage } from "./validate-page.mjs";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "praxis-page-validation-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));

  for (const relativePath of VALIDATED_ARTIFACT_PATHS) {
    const target = join(root, relativePath);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(repositoryRoot, relativePath), target);
  }

  return root;
}

test("accepts the current authored page tree", () => {
  const report = validatePage(repositoryRoot);
  assert.equal(report.artifactCount, 7);
  assert.equal(report.image.sha256, "9ad1e873cdfbcddd1eec61fecf38a36463a781d4db69960a8ad9b9c7ffc2379e");
});

test("rejects image substitution", (t) => {
  const root = fixture(t);
  const imagePath = join(root, "assets/la-palma-landscape-1967.jpg");
  const image = readFileSync(imagePath);
  image[image.length - 1] ^= 0x01;
  writeFileSync(imagePath, image);
  assert.throws(() => validatePage(root), /image SHA-256/);
});

test("rejects missing creator attribution", (t) => {
  const root = fixture(t);
  const htmlPath = join(root, "index.html");
  const html = readFileSync(htmlPath, "utf8").replace("Carlquist, Sherwin John, 1930–2021", "Unknown creator");
  writeFileSync(htmlPath, html);
  assert.throws(() => validatePage(root), /figcaption creator/);
});

test("rejects forbidden rendered process language", (t) => {
  const root = fixture(t);
  const htmlPath = join(root, "index.html");
  const html = readFileSync(htmlPath, "utf8").replace("</main>", "<p>External Reset</p></main>");
  writeFileSync(htmlPath, html);
  assert.throws(() => validatePage(root), /forbidden process phrase: External Reset/);
});

test("rejects provenance mismatch", (t) => {
  const root = fixture(t);
  const provenancePath = join(root, "provenance/asset.json");
  const provenance = JSON.parse(readFileSync(provenancePath, "utf8"));
  provenance.integrity.sha256 = "0".repeat(64);
  writeFileSync(provenancePath, `${JSON.stringify(provenance, null, 2)}\n`);
  assert.throws(() => validatePage(root), /provenance SHA-256 is inconsistent/);
});
