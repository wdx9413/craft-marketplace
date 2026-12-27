import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve, sep } from "node:path";
import { deflateRawSync } from "node:zlib";

/**
 * Produce a versioned, reviewable marketplace archive.
 *
 * The marketplace is a Git-based distribution surface, so this archive is a
 * convenience artifact, not a second source of truth. It contains only the
 * tracked/releasable files: manifests, plugin payloads, catalogs, tests, docs.
 * Local build caches and node_modules are excluded.
 */
const root = process.cwd();
const release = JSON.parse(readFileSync(join(root, "release.json"), "utf8"));
const version = release.version;
if (!/^\d+\.\d+\.\d+$/u.test(String(version))) throw new Error("release.json version is invalid");
const packages = resolve(root, "dist", "packages");
mkdirSync(packages, { recursive: true });
const archive = join(packages, `craft-marketplace-${version}.zip`);

const included = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" })
  .split("\0").filter(Boolean).filter((path) => !path.startsWith("dist/"))
  // A sync can remove a tracked payload; do not fail the release zip because
  // the index still names a file that is no longer on disk.
  .filter((path) => existsSync(join(root, path)));
// Include all generated resources, including unstaged compilers, analyzers and command assets.
for (const name of release.components) {
  if (!/^craft-[a-z-]+$/u.test(name)) throw Error('Invalid component name');
  const dir = join(root, 'plugins', name);
  const expected = release.cli_plugins?.[name]?.payload_digest;
  if (!expected && release.delivery_mode !== 'tri-host-cli-plugins') continue;
  if (!expected || !existsSync(dir)) throw Error(`Invalid plugin payload: ${name}`);
  const { payloadInfo, validatePluginSource } = await import('./sync-from-capability.mjs');
  const issues = validatePluginSource(dir, name);
  if (issues.length || payloadInfo(dir).payload_digest !== expected) throw Error(`Invalid plugin payload: ${name}`);
  for (const path of readdirSync(dir, { recursive: true })) {
    if (lstatSync(join(dir, path)).isFile()) included.push(`plugins/${name}/${path.split(sep).join('/')}`);
  }
}
const extra = ['docs/v035.md', 'catalog/host-priority.json', 'catalog/recommended-plugins.json',
  "scripts/resolve-plugin-host.mjs", "tests/resolve-plugin-host.test.mjs", "scripts/pack-marketplace.mjs"];
for (const path of extra) if (existsSync(join(root, path))) included.push(path);

const manifest = {
  schema: "craft.marketplace-package.v1",
  version,
  source_commit: release.source_commit,
  source_state: release.source_state,
  components: release.components,
  host_priority: JSON.parse(readFileSync(join(root, "catalog/host-priority.json"), "utf8")).hosts,
  files: [...new Set(included)].sort(),
};
const manifestPath = join(root, "dist", `craft-marketplace-${version}.manifest.json`);
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

/**
 * Write a ZIP archive without depending on a platform `tar` or `zip` binary.
 * Git for Windows ships GNU tar (which reads `C:` as a remote host and does
 * not create ZIPs), while cmd.exe ships bsdtar (which does); relying on PATH
 * made the same packer succeed or fail depending on the shell that launched
 * it. A stored/deflated ZIP is small enough for this release artifact and is
 * byte-identical in structure across platforms.
 */
function writeZip(target, base, files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const relativePath of files) {
    const source = readFileSync(join(base, relativePath));
    const name = Buffer.from(relativePath.split(sep).join("/"), "utf8");
    const deflated = deflateRawSync(source);
    const method = deflated.length < source.length ? 8 : 0;
    const payload = method === 8 ? deflated : source;
    const checksum = crc32(source);
    const { time, date } = dosDateTime();
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(source.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, payload);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(source.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);
    offset += local.length + name.length + payload.length;
  }
  const directorySize = centralParts.reduce((sum, entry) => sum + entry.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  const tmp = `${target}.${crypto.randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, Buffer.concat([...localParts, ...centralParts, end]), { flag: 'wx', flush: true });
    renameSync(tmp, target);
  } finally {
    rmSync(tmp, { force: true });
  }
}

function crc32(buffer) {
  let value = 0xffffffff;
  for (const byte of buffer) value = CRC_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function dosDateTime(value = new Date()) {
  return {
    time: (value.getHours() << 11) | (value.getMinutes() << 5) | Math.floor(value.getSeconds() / 2),
    date: ((value.getFullYear() - 1980) << 9) | ((value.getMonth() + 1) << 5) | value.getDate(),
  };
}

writeZip(archive, root, manifest.files);
writeFileSync(join(root, "dist", "latest.txt"), `${version}\n`, "utf8");
process.stdout.write(`Packed craft-marketplace ${version}: ${manifest.files.length} file(s) -> ${archive}\n`);
