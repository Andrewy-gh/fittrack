// Run from client/ after the engine's build and validation have passed.
import { cp, mkdir, readFile, copyFile, access } from "node:fs/promises";
import { resolve } from "node:path";

const source = process.argv[2];
if (!source) throw new Error("Pass the path to the engine's dist directory");
const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));
const catalog = await readJson(
  "../server/internal/exercisecatalog/catalog.json",
);
const mappings = await readJson("src/features/exercises/demonstrations.json");
const runtime = resolve(source, "player");
const pkg = await readJson(resolve(runtime, "package.json"));
if (pkg.name !== "@eae/player" || pkg.version !== "0.3.0")
  throw new Error("Expected the reviewed player v0.3.0");
const clips = "src/features/exercises/clips";
for (const [id, clip] of Object.entries(mappings)) {
  if (!catalog.some((entry) => entry.id === id) || !/^[a-z0-9-]+$/.test(clip))
    throw new Error("Invalid demonstration mapping for " + id);
  await access(resolve(source, "clips", clip + ".eae"));
}
await mkdir(clips, { recursive: true });
const vendor = "src/vendor/eae-player";
await mkdir(vendor, { recursive: true });
for (const item of ["index.js", "package.json", "types"])
  await cp(resolve(runtime, item), resolve(vendor, item), { recursive: true });
for (const clip of Object.values(mappings))
  await copyFile(
    resolve(source, "clips", clip + ".eae"),
    resolve(clips, clip + ".eae"),
  );
console.log(
  `Imported ${Object.keys(mappings).length} of ${catalog.length} catalog entries.`,
);
