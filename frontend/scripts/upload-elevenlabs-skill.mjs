import OpenAI, { toFile } from "openai";
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdtemp } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Explicit publication only. Does not deploy or alter environment variables.
const name = "elevenlabs-audio";
const root = fileURLToPath(new URL("../../", import.meta.url));
const directory = path.join(root, "skills", name);
const receiptPath = path.join(directory, "openai-publication.json");
const filenames = ["SKILL.md", "sources.json", "CHANGELOG.md", "references/v4-narration.md", "references/voices.md", "references/music.md", "references/integration.md"];
const manifest = {};
for (const filename of filenames) {
  const bytes = await readFile(path.join(directory, filename));
  manifest[filename] = createHash("sha256").update(bytes).digest("hex");
}
const metadata = JSON.parse(await readFile(path.join(directory, "sources.json"), "utf8"));
const skillText = await readFile(path.join(directory, "SKILL.md"), "utf8");
if (!skillText.startsWith(`---\nname: ${name}\n`) || !/^description: .+/m.test(skillText))
  throw new Error("Invalid skill frontmatter");
const sourceIds = metadata.sources.map(source => source.id);
if (new Set(sourceIds).size !== sourceIds.length) throw new Error("Duplicate documentation source IDs");
const contentHash = createHash("sha256").update(JSON.stringify(manifest)).digest("hex");
if (!process.argv.includes("--publish")) {
  console.log(JSON.stringify({ dryRun: true, name, localVersion: metadata.skillVersion, files: filenames, sourceCount: sourceIds.length, contentHash }));
  process.exit(0);
}
if (!process.env.CHATGPT_KEY) throw new Error("Configured CHATGPT_KEY is required");
const client = new OpenAI({ apiKey: process.env.CHATGPT_KEY, maxRetries: 0, timeout: 60000 });
const temporary = await mkdtemp(path.join(tmpdir(), "clipweave-elevenlabs-"));
const archive = path.join(temporary, `${name}.zip`);
function python(code, args, input) {
  const result = spawnSync("python3", ["-c", code, ...args], { encoding: "utf8", input });
  if (result.status !== 0) throw new Error("Skill archive validation failed");
  return result.stdout.trim();
}
python(`import sys,zipfile,pathlib
source=pathlib.Path(sys.argv[1])
with zipfile.ZipFile(sys.argv[2], 'w', zipfile.ZIP_DEFLATED) as archive:
 for filename in sys.argv[3:]: archive.write(source/filename, source.name+'/'+filename)
`, [directory, archive, ...filenames]);

async function readPublished(request) {
  // New versions can briefly return 404 while their content is indexed. Retry
  // only reads; never replay a create/version POST after an ambiguous failure.
  for (let attempt = 0; ; attempt++) {
    try { return await request(); }
    catch (error) {
      if (error.status !== 404 || attempt >= 2) throw error;
      await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
    }
  }
}
async function contentMatches(id, version) {
  const response = await readPublished(() => client.skills.versions.content.retrieve(version, { skill_id: id }));
  const downloaded = path.join(temporary, "downloaded.zip");
  await writeFile(downloaded, Buffer.from(await response.arrayBuffer()));
  return python(`import sys,zipfile,hashlib,json
expected=json.load(sys.stdin)
with zipfile.ZipFile(sys.argv[1]) as archive:
 names=archive.namelist()
 matches=True
 for filename,digest in expected.items():
  found=[name for name in names if name==filename or name.endswith('/'+filename)]
  if len(found)!=1 or hashlib.sha256(archive.read(found[0])).hexdigest()!=digest: matches=False
 print('match' if matches else 'different')
`, [downloaded], JSON.stringify(manifest)) === "match";
}

let stage = "locating-skill";
try {
  let receipt;
  try { receipt = JSON.parse(await readFile(receiptPath, "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  let skill;
  if (receipt?.skillId) {
    skill = await readPublished(() => client.skills.retrieve(receipt.skillId));
    if (skill.name !== name) throw new Error("Saved skill identity does not match");
  } else {
    const matches = [];
    for await (const candidate of client.skills.list({ limit: 100 })) if (candidate.name === name) matches.push(candidate);
    if (matches.length > 1) throw new Error("Multiple matching skills; explicit identity required");
    skill = matches[0];
  }
  let action;
  if (skill && await contentMatches(skill.id, skill.default_version)) action = "already-current";
  else {
    stage = "uploading-bundle";
    const files = await toFile(await readFile(archive), `${name}.zip`, { type: "application/zip" });
    if (skill) {
      await client.skills.versions.create(skill.id, { files, default: true });
      skill = await readPublished(() => client.skills.retrieve(skill.id));
      action = "new-version";
    } else { skill = await client.skills.create({ files }); action = "created"; }
  }
  stage = "verifying-published-content";
  const verified = await readPublished(() => client.skills.retrieve(skill.id));
  if (verified.name !== name || !await contentMatches(verified.id, verified.default_version))
    throw new Error("Published skill content does not match local bundle");
  const publication = { skillId: verified.id, name, apiVersion: verified.default_version,
    localVersion: metadata.skillVersion, contentHash, files: manifest,
    verifiedAt: new Date().toISOString(), projectScope: "Project associated with the configured CHATGPT_KEY", verifiedDownload: true };
  await writeFile(receiptPath, JSON.stringify(publication, null, 2) + "\n");
  if (process.argv.includes("--pin-runtime")) {
    const runtimePath = path.join(root, "frontend/src/lib/server/elevenlabs-skill.ts");
    const runtimeSource = await readFile(runtimePath, "utf8");
    const pattern = /export const publishedElevenSkill = \{[\s\S]*?\} as const;/;
    if (!pattern.test(runtimeSource)) throw new Error("The runtime skill pin could not be located");
    const pin = { id: verified.id, version: String(verified.default_version), contentHash };
    await writeFile(runtimePath, runtimeSource.replace(pattern, `export const publishedElevenSkill = ${JSON.stringify(pin, null, 2)} as const;`));
  }
  console.log(JSON.stringify({ action, skillId: verified.id, name, apiVersion: verified.default_version,
    localVersion: metadata.skillVersion, verifiedDownload: true }));
} catch (error) {
  // Do not expose request headers, credential values or complete response bodies.
  console.error(JSON.stringify({ error: "Skill publication failed", status: error.status ?? null,
    stage, code: error.code ?? null, detail: error.status ? String(error.error?.message ?? "").slice(0, 500) : error.message }));
  process.exitCode = 1;
}
