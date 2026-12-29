// Safe archive handling (phase 5, task 5.3).
//
// Production only accepts the artifact packaged by tools/release/
// build-artifact.mjs (T5.2), but the server validates the archive defensively
// before anything touches disk: absolute paths, `..` traversal, symlinks,
// hardlinks, devices, FIFOs, unexpected types, duplicate entries and any entry
// exceeding the approved size/count limits are all rejected.
//
// The archive is decompressed once, within a fixed bound, and its headers are
// read here. The files are written from those same validated entries, so what is
// validated is exactly what is extracted. After extraction the tree is walked
// again and every file digest is compared against the manifest, so the
// extracted set must match the manifest set exactly.

import {
  closeSync,
  futimesSync,
  mkdirSync,
  openSync,
  writeFileSync,
} from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { approvedLimits } from "./config.mjs";
import { isSafeRelativePath, sha256OfFile } from "./manifest.mjs";

const entryTypes = Object.freeze({
  regular: "0",
  directory: "5",
});
const blockSize = 512;
// Extended records only carry a long path here, plus attributes that are not
// installed.
const maxExtensionBytes = 64 * 1024;
// Everything a valid archive can hold besides file contents: headers, long
// paths and padding for every entry, and the end-of-archive record.
const maxTarBytes =
  approvedLimits.maxExpandedBytes +
  approvedLimits.maxFileCount * 8 * blockSize +
  20 * blockSize;
const ignoredPaxKeys =
  /^(?:[amc]time|(?:LIBARCHIVE|SCHILY)\.xattr\..+|LIBARCHIVE\.creationtime)$/u;

// Minimum on-disk cost charged per directory entry so that a directory bomb
// cannot bypass the approved expanded-size limit.
const directoryEntryOverhead = 512;

function decompress(archiveBuffer) {
  try {
    return gunzipSync(archiveBuffer, { maxOutputLength: maxTarBytes });
  } catch (error) {
    if (error.code === "ERR_BUFFER_TOO_LARGE") {
      throw new Error(
        `Artifact exceeds the approved expanded size limit: the archive holds more than ${maxTarBytes} bytes.`,
        { cause: error },
      );
    }
    throw new Error(`Cannot decompress the archive: ${error.message}.`, {
      cause: error,
    });
  }
}

// Reads every entry of the archive with its content. Only the formats that GNU
// tar and BSD tar write for an artifact are read; anything else is refused.
export function listArchiveEntries(archiveBuffer) {
  const tar = decompress(archiveBuffer);
  const entries = [];
  let expandedBytes = 0;
  let longName;
  let offset = 0;
  while (true) {
    const header = tar.subarray(offset, offset + blockSize);
    if (header.length < blockSize) {
      throw new Error("The archive has no end-of-archive record.");
    }
    if (isZeroFilled(header)) {
      break;
    }
    const entry = parseHeader(header);
    offset += blockSize;

    const isExtension = entry.rawType === "L" || entry.rawType === "x";
    if (isExtension && entry.size > maxExtensionBytes) {
      throw new Error("The archive has an oversized extended header.");
    }
    if (!isExtension) {
      expandedBytes += entry.size;
      assertWithinApprovedLimits(entries.length + 1, expandedBytes);
    }
    const content = tar.subarray(offset, offset + entry.size);
    if (content.length !== entry.size) {
      throw new Error("The archive is truncated.");
    }
    offset += Math.ceil(entry.size / blockSize) * blockSize;

    if (isExtension) {
      const name =
        entry.rawType === "L" ? readText(content) : readPaxPath(content);
      if (name !== undefined) {
        if (longName !== undefined) {
          throw new Error("The archive names one entry more than once.");
        }
        longName = name;
      }
      continue;
    }
    entries.push({ ...entry, rawName: longName ?? entry.rawName, content });
    longName = undefined;
  }
  if (longName !== undefined || !isZeroFilled(tar.subarray(offset))) {
    throw new Error("The archive has data after its last entry.");
  }
  return entries;
}

function parseHeader(header) {
  // The checksum counts its own field as spaces.
  let checksum = 8 * 0x20;
  for (const [index, byte] of header.entries()) {
    if (index < 148 || index >= 156) {
      checksum += byte;
    }
  }
  if (checksum !== readOctal(header, 148, 8)) {
    throw new Error("The archive has a header with an invalid checksum.");
  }
  const magic = header.toString("latin1", 257, 265);
  if (magic !== "ustar\u000000" && magic !== "ustar  \u0000") {
    throw new Error("The archive has a header in an unsupported format.");
  }
  const name = readText(header.subarray(0, 100));
  // Only the POSIX format keeps a path prefix in this field.
  const prefix = magic.startsWith("ustar\u0000")
    ? readText(header.subarray(345, 500))
    : "";
  return {
    rawType: header[156] === 0 ? "0" : String.fromCharCode(header[156]),
    rawName: prefix === "" ? name : `${prefix}/${name}`,
    mode: readOctal(header, 100, 8) & 0o777,
    size: readOctal(header, 124, 12),
    modifiedAt: readOctal(header, 136, 12),
  };
}

function readOctal(header, start, length) {
  const text = header.toString("latin1", start, start + length);
  const digits = /^([0-7]+)[ \0]*$/u.exec(text);
  if (digits === null) {
    throw new Error("The archive has a header with an invalid number.");
  }
  return Number.parseInt(digits[1], 8);
}

function readText(bytes) {
  const end = bytes.indexOf(0);
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      end === -1 ? bytes : bytes.subarray(0, end),
    );
  } catch (error) {
    throw new Error("The archive has a name that is not valid UTF-8.", {
      cause: error,
    });
  }
}

// Reads the "<length> <key>=<value>\n" records of a pax header. A key that
// changes how an entry is read, other than its path, is refused.
function readPaxPath(content) {
  let path;
  let position = 0;
  while (position < content.length) {
    const prefix = /^([1-9]\d{0,5}) ([^=\n]+)=/u.exec(
      content.toString("latin1", position, position + 512),
    );
    const end = position + Number(prefix?.[1]);
    const valueStart = position + (prefix?.[0].length ?? 0);
    if (
      prefix === null ||
      end > content.length ||
      valueStart >= end ||
      content[end - 1] !== 0x0a
    ) {
      throw new Error("The archive has a malformed extended header.");
    }
    if (prefix[2] === "path") {
      const value = content.subarray(valueStart, end - 1);
      if (path !== undefined || value.includes(0)) {
        throw new Error("The archive has a malformed extended header.");
      }
      path = readText(value);
    } else if (!ignoredPaxKeys.test(prefix[2])) {
      throw new Error(
        `The archive has an unsupported extended header: ${JSON.stringify(prefix[2])}.`,
      );
    }
    position = end;
  }
  return path;
}

function isZeroFilled(bytes) {
  return bytes.every((byte) => byte === 0);
}

export function validateArchiveEntries(entries) {
  const seenNames = new Set();
  const filesByName = new Map();
  let totalEntries = 0;
  let expandedBytes = 0;

  for (const entry of entries) {
    const name = normalizeEntryName(entry.rawName, entry.rawType);
    if (!isSafeRelativePath(name)) {
      throw new Error(
        `Archive contains an unsafe entry name: ${entry.rawName}.`,
      );
    }
    if (seenNames.has(name)) {
      throw new Error(`Archive contains the entry ${name} more than once.`);
    }
    seenNames.add(name);
    totalEntries += 1;

    if (entry.rawType === entryTypes.regular) {
      if (!Number.isInteger(entry.size) || entry.size < 0) {
        throw new Error(`Archive entry ${name} has an invalid size.`);
      }
      filesByName.set(name, entry.size);
      expandedBytes += entry.size;
    } else if (entry.rawType === entryTypes.directory) {
      if (entry.size !== 0) {
        throw new Error(`Archive directory ${name} has a non-zero size.`);
      }
      expandedBytes += directoryEntryOverhead;
    } else {
      throw new Error(
        `Archive entry ${name} has an unsupported type (${JSON.stringify(entry.rawType)}); only regular files and directories are allowed.`,
      );
    }
  }

  // Directories count against the approved limits too: a crafted archive must
  // not be able to exhaust inodes or disk with unlimited empty directories.
  assertWithinApprovedLimits(totalEntries, expandedBytes);
  return { filesByName, expandedBytes };
}

export function assertWithinApprovedLimits(fileCount, expandedBytes, limits) {
  const effectiveLimits = limits ?? approvedLimits;
  if (fileCount > effectiveLimits.maxFileCount) {
    throw new Error(
      `Artifact exceeds the approved file count limit: ${fileCount} > ${effectiveLimits.maxFileCount}.`,
    );
  }
  if (expandedBytes > effectiveLimits.maxExpandedBytes) {
    throw new Error(
      `Artifact exceeds the approved expanded size limit: ${expandedBytes} bytes > ${effectiveLimits.maxExpandedBytes} bytes.`,
    );
  }
}

export function assertManifestMatchesArchive(
  manifestFiles,
  archiveFilesByName,
) {
  const manifestPaths = manifestFiles.map((entry) => entry.path).sort();
  const archivePaths = [...archiveFilesByName.keys()].sort();
  if (JSON.stringify(manifestPaths) !== JSON.stringify(archivePaths)) {
    const missing = manifestPaths.filter(
      (path) => !archiveFilesByName.has(path),
    );
    const unexpected = archivePaths.filter(
      (path) => !manifestPaths.includes(path),
    );
    throw new Error(
      `Archive file set does not match the manifest ` +
        `(missing: ${missing.length}, unexpected: ${unexpected.length}).`,
    );
  }
}

// Writes the entries that validateArchiveEntries accepted. A file is always
// created, never replaced, and keeps the permissions the umask allows and its
// modification time, which Caddy uses for caching.
export function extractArchive(entries, destinationDirectory) {
  for (const entry of entries) {
    const path = join(
      destinationDirectory,
      normalizeEntryName(entry.rawName, entry.rawType),
    );
    if (entry.rawType === entryTypes.directory) {
      mkdirSync(path, { recursive: true });
      continue;
    }
    mkdirSync(dirname(path), { recursive: true });
    const descriptor = openSync(path, "wx", entry.mode);
    try {
      writeFileSync(descriptor, entry.content);
      futimesSync(descriptor, entry.modifiedAt, entry.modifiedAt);
    } finally {
      closeSync(descriptor);
    }
  }
}

// Recursively walks an installed release and returns the normalized relative
// paths of every regular file, rejecting anything that is not a regular file
// or a directory (defense in depth after extraction).
export async function walkReleaseTree(releaseDirectory) {
  const files = [];
  const directories = [releaseDirectory];
  while (directories.length > 0) {
    const currentDirectory = directories.pop();
    const entries = await readdir(currentDirectory, { withFileTypes: true });
    for (const entry of entries) {
      const absolutePath = join(currentDirectory, entry.name);
      const stats = await lstat(absolutePath);
      if (stats.isDirectory()) {
        directories.push(absolutePath);
      } else if (stats.isFile()) {
        files.push(absolutePath.slice(releaseDirectory.length + 1));
      } else {
        throw new Error(
          `Installed release contains a non-regular entry: ${absolutePath}.`,
        );
      }
    }
  }
  return files.sort();
}

export async function verifyReleaseDigests(releaseDirectory, manifestFiles) {
  const manifestByPath = new Map(
    manifestFiles.map((entry) => [entry.path, entry.sha256]),
  );
  const installedPaths = await walkReleaseTree(releaseDirectory);
  if (installedPaths.length !== manifestFiles.length) {
    throw new Error(
      `Installed file count (${installedPaths.length}) does not match the manifest (${manifestFiles.length}).`,
    );
  }
  for (const relativePath of installedPaths) {
    const expectedDigest = manifestByPath.get(relativePath);
    if (expectedDigest === undefined) {
      throw new Error(`Installed file ${relativePath} is not in the manifest.`);
    }
    const actualDigest = await sha256OfFile(
      join(releaseDirectory, relativePath),
    );
    if (actualDigest !== expectedDigest) {
      throw new Error(
        `Digest mismatch for ${relativePath}: expected ${expectedDigest}, got ${actualDigest}.`,
      );
    }
  }
}

// Normalizes a raw tar entry name: strips a leading "./", strips a trailing
// "/" from directories and rejects names that reduce to ".".
function normalizeEntryName(rawName, rawType) {
  let name = rawName;
  if (name.startsWith("./")) {
    name = name.slice(2);
  }
  if (rawType === entryTypes.directory && name.endsWith("/")) {
    name = name.slice(0, -1);
  }
  if (name === "" || name === ".") {
    throw new Error(`Archive contains an empty entry name.`);
  }
  return name;
}
