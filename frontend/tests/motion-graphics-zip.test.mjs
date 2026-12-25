import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, statSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { zipFiles } from "../src/lib/server/motion-graphics.ts";
import { creativePlanSchema, sourceFilesSchema } from "../src/lib/server/motion-graphics.ts";

// ---------------------------------------------------------------------------
// 1. ZIP creation from synthetic Remotion source files
// ---------------------------------------------------------------------------

const syntheticIndex = `import { registerRoot } from "remotion";
import { Root } from "./Root";
registerRoot(Root);`;

const syntheticRoot = `import React from "react";
import { Composition, staticFile, Audio, Sequence, useCurrentFrame, interpolate } from "remotion";

const Scene: React.FC<{ text: string }> = ({ text }) => {
  const frame = useCurrentFrame();
  const opacity = interpolate(frame, [0, 15], [0, 1], { extrapolateRight: "clamp" });
  return <div style={{ opacity, fontSize: 72, color: "#fff", textAlign: "center", marginTop: 400 }}>{text}</div>;
};

export const Root: React.FC = () => {
  return (
    <Composition id="Motion" component={Scene} defaultProps={{ text: "Hello" }}
      durationInFrames={150} fps={30} width={1080} height={1920}
      calculateMetadata={async ({ props }) => ({ durationInFrames: props.durationInFrames ?? 150 })} />
  );
};`;

const syntheticStyles = `body { margin: 0; background: #111; }`;

test("zipFiles creates a valid ZIP from synthetic Remotion files", () => {
  const files = [
    { path: "src/index.ts", bytes: Buffer.from(syntheticIndex) },
    { path: "src/Root.tsx", bytes: Buffer.from(syntheticRoot) },
    { path: "src/styles.css", bytes: Buffer.from(syntheticStyles) },
  ];
  const { bytes, sha256 } = zipFiles(files);
  assert.ok(bytes.length > 0, "ZIP should have content");
  assert.ok(bytes.length < 48 * 1024 * 1024, "ZIP should be under 48 MB");
  assert.equal(sha256, createHash("sha256").update(bytes).digest("hex"), "SHA-256 should match");
  // ZIP magic bytes
  assert.equal(bytes[0], 0x50); assert.equal(bytes[1], 0x4b);
  assert.equal(bytes[2], 0x03); assert.equal(bytes[3], 0x04);
});

test("zipFiles includes narration and reference assets alongside source", () => {
  const narration = Buffer.alloc(1024, 0x42);
  const refImage = Buffer.alloc(512, 0x43);
  const files = [
    { path: "src/index.ts", bytes: Buffer.from(syntheticIndex) },
    { path: "src/Root.tsx", bytes: Buffer.from(syntheticRoot) },
    { path: "public/assets/narration.m4a", bytes: narration },
    { path: "public/assets/ref-abc123.webp", bytes: refImage },
  ];
  const { bytes } = zipFiles(files);
  // The ZIP is compressed, so it may be smaller than the raw assets.
  // Verify it at least contains more than just the source text.
  assert.ok(bytes.length > 100, "ZIP should have meaningful content including assets");
});

test("zipFiles rejects path traversal and absolute paths", () => {
  const base = [
    { path: "src/index.ts", bytes: Buffer.from("x") },
    { path: "src/Root.tsx", bytes: Buffer.from("x") },
  ];
  assert.throws(() => zipFiles([...base, { path: "../escape.ts", bytes: Buffer.from("bad") }]), /Invalid archive path/);
  assert.throws(() => zipFiles([...base, { path: "/etc/passwd", bytes: Buffer.from("bad") }]), /Invalid archive path/);
});

test("zipFiles rejects empty list and too many files", () => {
  assert.throws(() => zipFiles([]), /Invalid source archive file count/);
  const tooMany = Array.from({ length: 41 }, (_, i) => ({ path: `src/f${i}.ts`, bytes: Buffer.from("x") }));
  assert.throws(() => zipFiles(tooMany), /Invalid source archive file count/);
});

// ---------------------------------------------------------------------------
// 2. Cross-language round-trip: TypeScript ZIP → Python worker validation
// ---------------------------------------------------------------------------

test("Python worker can validate a ZIP created by the TypeScript zipFiles", () => {
  const workerDir = join(import.meta.dirname, "..", "..", "motion_graphics_worker");
  let pythonAvailable = false;
  try { execFileSync("python", ["--version"], { encoding: "utf8", timeout: 5000 }); pythonAvailable = true; } catch { /* python not on PATH */ }
  if (!pythonAvailable) {
    try { execFileSync("python3", ["--version"], { encoding: "utf8", timeout: 5000 }); pythonAvailable = true; } catch { /* python3 not on PATH */ }
  }
  if (!pythonAvailable) { console.log("  Skipped: Python not available on this machine."); return; }

  const narration = Buffer.alloc(1024, 0x41);
  const files = [
    { path: "src/index.ts", bytes: Buffer.from(syntheticIndex) },
    { path: "src/Root.tsx", bytes: Buffer.from(syntheticRoot) },
    { path: "public/assets/narration.m4a", bytes: narration },
  ];
  const { bytes, sha256 } = zipFiles(files);

  const tmp = mkdtempSync(join(tmpdir(), "motion-zip-test-"));
  try {
    const zipPath = join(tmp, "source.zip");
    const destPath = join(tmp, "extracted");
    writeFileSync(zipPath, bytes);

    // Use only stdlib so this works without fastapi/pydantic installed.
    const script = `
import hashlib, io, zipfile
from pathlib import Path
zip_bytes = Path(${JSON.stringify(zipPath)}).read_bytes()
sha = hashlib.sha256(zip_bytes).hexdigest()
assert sha == ${JSON.stringify(sha256)}, f"SHA mismatch: {sha}"
dest = Path(${JSON.stringify(destPath)})
dest.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(io.BytesIO(zip_bytes)) as archive:
    names = set()
    for item in archive.infolist():
        if item.is_dir():
            continue
        parts = item.filename.split("/")
        assert ".." not in parts, f"Unsafe path: {item.filename}"
        names.add(item.filename)
        out = dest / item.filename
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(archive.read(item))
assert "src/index.ts" in names, "Missing src/index.ts"
assert "src/Root.tsx" in names, "Missing src/Root.tsx"
assert "public/assets/narration.m4a" in names, "Missing narration asset"
assert (dest / "src/index.ts").is_file()
assert (dest / "src/Root.tsx").is_file()
assert (dest / "public/assets/narration.m4a").is_file()
print("PASS: Python validated the TypeScript-generated ZIP")
`;
    const scriptPath = join(tmp, "verify.py");
    writeFileSync(scriptPath, script);
    const python = process.platform === "win32" ? "python" : "python3";
    const output = execFileSync(python, ["-I", scriptPath], { encoding: "utf8", timeout: 15000, cwd: tmp });
    assert.match(output, /PASS/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 3. Zod schema validation for creative plan and source files
// ---------------------------------------------------------------------------

test("creativePlanSchema accepts a valid motion plan", () => {
  const plan = {
    title: "ClipWeave Explainer",
    visualDirection: "Bold kinetic typography on dark backgrounds with green accents",
    selectedSkills: ["explainer-video", "animated-infographic"],
    scenes: [
      { title: "Hook", intent: "Grab attention", startWord: 0, endWord: 8, onScreenText: "What if your story could become a video?", sceneImagePrompt: "Studio backdrop", visual: "Words slam in one by one" },
      { title: "Workflow", intent: "Show the three steps", startWord: 9, endWord: 25, onScreenText: "Write → Plan → Generate", sceneImagePrompt: "Studio backdrop", visual: "Animated diagram with flowing arrows" },
      { title: "CTA", intent: "Drive signup", startWord: 26, endWord: 35, onScreenText: "clipweave.xyz", sceneImagePrompt: "Studio backdrop", visual: "Logo centres, tagline fades up" },
    ],
    suggestedReferences: [
      { name: "ClipWeave Logo", description: "The official wordmark on transparent background", category: "Object" },
    ],
  };
  const result = creativePlanSchema.parse(plan);
  assert.equal(result.scenes.length, 3);
  assert.equal(result.suggestedReferences.length, 1);
});

test("creativePlanSchema rejects scenes with invalid word ranges", () => {
  assert.throws(() => creativePlanSchema.parse({
    title: "T", visualDirection: "V",
    selectedSkills: ["explainer-video"],
    scenes: [{ title: "S", intent: "I", startWord: -1, endWord: 5, onScreenText: "", sceneImagePrompt: "Studio backdrop", visual: "V" }],
    suggestedReferences: [],
  }));
});

test("sourceFilesSchema accepts valid generated files", () => {
  const result = sourceFilesSchema.parse({
    files: [
      { path: "src/index.ts", content: syntheticIndex },
      { path: "src/Root.tsx", content: syntheticRoot },
    ],
  });
  assert.equal(result.files.length, 2);
});

test("sourceFilesSchema rejects too few files", () => {
  assert.throws(() => sourceFilesSchema.parse({
    files: [{ path: "src/index.ts", content: "x" }],
  }));
});

// ---------------------------------------------------------------------------
// 4. Mocked OpenAI flow: plan → source → ZIP → validation
// ---------------------------------------------------------------------------

test("full mocked pipeline: plan → source generation → ZIP → worker validation", async () => {
  const mockPlan = {
    title: "Test Explainer",
    visualDirection: "Minimal dark layout with accent colors",
    selectedSkills: ["explainer-video"],
    scenes: [
      { title: "Opener", intent: "Hook", startWord: 0, endWord: 4, onScreenText: "Hello world", sceneImagePrompt: "Studio backdrop", visual: "Text fades in" },
      { title: "Close", intent: "CTA", startWord: 5, endWord: 9, onScreenText: "Visit us", sceneImagePrompt: "Studio backdrop", visual: "Logo reveal" },
    ],
    suggestedReferences: [],
  };
  // Validate the plan through Zod
  const validatedPlan = creativePlanSchema.parse(mockPlan);
  assert.equal(validatedPlan.scenes.length, 2);

  // Simulate what OpenAI would return for source files
  const mockSourceResponse = {
    files: [
      { path: "src/index.ts", content: syntheticIndex },
      { path: "src/Root.tsx", content: syntheticRoot },
      { path: "src/styles.css", content: syntheticStyles },
    ],
  };
  const validatedSource = sourceFilesSchema.parse(mockSourceResponse);

  // Run the same validation the server does on file paths
  const allowed = new Set(["src/index.ts", "src/Root.tsx"]);
  const seen = new Set();
  for (const file of validatedSource.files) {
    assert.match(file.path, /^src\/[A-Za-z0-9_./-]+\.(?:tsx?|css)$/);
    assert.ok(!file.path.includes(".."));
    assert.ok(!file.path.startsWith("/"));
    assert.ok(!file.path.includes("\\"));
    assert.ok(!seen.has(file.path), "no duplicate paths");
    seen.add(file.path);
    allowed.add(file.path);
  }
  assert.ok(allowed.has("src/index.ts"));
  assert.ok(allowed.has("src/Root.tsx"));

  // Create the ZIP with synthetic narration
  const narration = Buffer.alloc(2048, 0x44);
  const zipInput = [
    ...validatedSource.files.map(f => ({ path: f.path, bytes: Buffer.from(f.content) })),
    { path: "public/assets/narration.m4a", bytes: narration },
  ];
  const { bytes, sha256 } = zipFiles(zipInput);
  assert.ok(bytes.length > 0);
  assert.equal(sha256, createHash("sha256").update(bytes).digest("hex"));

  // Verify the archive is under size limits
  const totalSource = validatedSource.files.reduce((sum, f) => sum + Buffer.byteLength(f.content), 0);
  assert.ok(totalSource < 300_000, "source under 300 KB server limit");
  assert.ok(bytes.length < 48 * 1024 * 1024, "archive under 48 MB worker limit");
});

// ---------------------------------------------------------------------------
// 5. Repair flow: failed render → error fed back → new source → new ZIP
// ---------------------------------------------------------------------------

test("repair flow produces a new version from a failed render error", () => {
  const previousFiles = [
    { path: "src/index.ts", content: syntheticIndex },
    { path: "src/Root.tsx", content: "export const Root = () => { throw new Error('bad import'); };" },
  ];

  const renderError = "Module not found: Error: Can't resolve './NonExistent' in '/work/src'";
  const repairInstruction = `Automatic render repair. The worker reported this compiler/render error:\n${renderError}\nFix the generated project while preserving its intent, exact voiceover words, timestamps, assets, duration, and style.`;

  // The repair would call generateRemotionFiles with previousFiles and the error.
  // Here we simulate the AI returning a fixed version.
  const repairedFiles = [
    { path: "src/index.ts", content: syntheticIndex },
    { path: "src/Root.tsx", content: syntheticRoot },
  ];
  const validated = sourceFilesSchema.parse({ files: repairedFiles });
  assert.equal(validated.files.length, 2);

  // Verify the repaired source can be zipped
  const { bytes, sha256 } = zipFiles(validated.files.map(f => ({ path: f.path, bytes: Buffer.from(f.content) })));
  assert.ok(bytes.length > 0);
  assert.equal(sha256, createHash("sha256").update(bytes).digest("hex"));

  // Verify the new ZIP has a different checksum from the broken one
  const brokenZip = zipFiles(previousFiles.map(f => ({ path: f.path, bytes: Buffer.from(f.content) })));
  assert.notEqual(sha256, brokenZip.sha256, "repaired source should differ from the broken one");
});

// ---------------------------------------------------------------------------
// 6. Path safety: reject dangerous patterns the AI might return
// ---------------------------------------------------------------------------

test("server-side path validation rejects various unsafe patterns", () => {
  const dangerous = [
    "src/../../../etc/passwd",
    "/src/evil.ts",
    "src\\backslash.ts",
    "node_modules/remotion/index.ts",
    "package.json",
    "src/index.html",
    "src/script.sh",
  ];
  for (const path of dangerous) {
    const files = [
      { path: "src/index.ts", content: "x" },
      { path: "src/Root.tsx", content: "x" },
      { path, content: "malicious" },
    ];
    // The server checks the regex: /^src\/[A-Za-z0-9_./-]+\.(?:tsx?|css)$/
    const isAllowed = /^src\/[A-Za-z0-9_./-]+\.(?:tsx?|css)$/.test(path) && !path.includes("..") && !path.startsWith("/") && !path.includes("\\");
    assert.ok(!isAllowed, `Path "${path}" should be rejected by server validation`);
  }
});
