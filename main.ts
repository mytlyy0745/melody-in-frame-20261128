// Melody in Frame entry runner.
//
// The finished 1024x1024 display image ships in this repository as
// entry.png. This program's only job is to place an exact copy of that
// file at <output>/entry.png, where <output> is $MAKEFUN_OUTPUT_DIR
// (or /output when the variable is unset). It does no drawing, fetches
// nothing from the network, and writes the same bytes on every run.
//
// The output folder itself is never removed: the grading sandbox mounts
// an empty directory there, and deleting the mount point would fail.
// Only the files already inside it are cleared away first.

import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_BYTES = 1_048_576;
const WANT_WIDTH = 1024;
const WANT_HEIGHT = 1024;

function die(message: string): never {
  console.error(`error: ${message}`);
  process.exit(1);
}

function sha256(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

// The PNG chunk checksum: CRC-32 (IEEE) over the chunk type plus its
// data, the same algorithm every PNG writer uses. Node's zlib exposes
// it, so there is no need for a hand-rolled table.
function walkChunks(data: Buffer): void {
  let offset = 8;
  let sawIend = false;
  while (offset + 8 <= data.length) {
    const length = data.readUInt32BE(offset);
    const type = data.subarray(offset + 4, offset + 8).toString("latin1");
    const end = offset + 8 + length + 4;
    if (end > data.length) die(`PNG chunk ${type} at offset ${offset} is truncated`);
    const stored = data.readUInt32BE(end - 4);
    const actual = crc32(data.subarray(offset + 4, end - 4)) >>> 0;
    if (stored !== actual) die(`PNG chunk ${type} at offset ${offset} fails its CRC`);
    if (type === "IHDR") {
      if (length !== 13) die("IHDR chunk has the wrong length");
      const width = data.readUInt32BE(offset + 8);
      const height = data.readUInt32BE(offset + 12);
      if (width !== WANT_WIDTH || height !== WANT_HEIGHT) {
        die(`entry.png is ${width}x${height}, expected 1024x1024`);
      }
    }
    if (type === "IEND") {
      sawIend = true;
      if (end !== data.length) die("trailing bytes after the PNG IEND chunk");
      break;
    }
    offset = end;
  }
  if (!sawIend) die("PNG has no IEND chunk");
}

// Read the bundled image and confirm it is the PNG the gate expects:
// right size, right dimensions, every chunk intact, IEND last.
function loadBundledImage(): Buffer {
  const here = dirname(fileURLToPath(import.meta.url));
  const source = join(here, "entry.png");
  if (!existsSync(source)) die(`bundled entry.png not found next to main.ts (${source})`);
  const data = readFileSync(source);
  if (data.length > MAX_BYTES) {
    die(`entry.png is ${data.length} bytes, over the 1 MiB limit`);
  }
  if (data.length < 8 || !data.subarray(0, 8).equals(PNG_SIGNATURE)) {
    die("entry.png is not a PNG file");
  }
  walkChunks(data);
  return data;
}

// Empty a directory's contents while leaving the directory itself in
// place (it may be a bind mount in the grading sandbox).
function emptyDirectory(dir: string): void {
  for (const name of readdirSync(dir)) {
    rmSync(join(dir, name), { recursive: true, force: true });
  }
}

function main(): void {
  const image = loadBundledImage();
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  if (!statSync(outDir).isDirectory()) die(`${outDir} is not a directory`);
  emptyDirectory(outDir);
  const target = join(outDir, "entry.png");
  writeFileSync(target, image);
  // Read the file back and prove the copy on disk matches the bundle
  // byte for byte; a silent short write must never pass as success.
  const written = readFileSync(target);
  if (!written.equals(image)) die(`${target} does not match the bundled entry.png`);
  console.log(
    `wrote ${target} (${image.length} bytes, sha256 ${sha256(image)}, verified)`,
  );
}

main();
