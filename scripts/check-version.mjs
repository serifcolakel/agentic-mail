import fs from "node:fs";

function readVersion(path) {
  const raw = fs.readFileSync(path, "utf8");
  const match = raw.match(/^\s*"?version"?\s*[:=]\s*"([^"]+)"/m);
  if (!match) throw new Error(`Could not find version in ${path}`);
  return match[1];
}

const versions = {
  "package.json": JSON.parse(fs.readFileSync("package.json", "utf8")).version,
  "src-tauri/tauri.conf.json": JSON.parse(
    fs.readFileSync("src-tauri/tauri.conf.json", "utf8"),
  ).version,
  "Cargo.toml": readVersion("Cargo.toml"),
};

const unique = new Set(Object.values(versions));
if (unique.size !== 1) {
  console.error("Version mismatch across release files:");
  for (const [file, version] of Object.entries(versions)) {
    console.error(`  ${file}: ${version}`);
  }
  process.exit(1);
}

console.log(`Version OK: ${[...unique][0]}`);
