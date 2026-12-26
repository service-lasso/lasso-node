import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { chmod, cp, lstat, mkdir, readlink, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nodeVersion = process.env.NODE_VERSION ?? "v24.15.0";
const targetPlatform = process.env.TARGET_PLATFORM ?? process.platform;

const targets = {
  win32: {
    upstreamPlatform: "win-x64",
    upstreamExt: "zip",
    archiveType: "zip",
    binary: "node.exe",
    command: ".\\node.exe",
  },
  linux: {
    upstreamPlatform: "linux-x64",
    upstreamExt: "tar.xz",
    archiveType: "tar.gz",
    binary: "bin/node",
    command: "./bin/node",
  },
  darwin: {
    upstreamPlatform: "darwin-x64",
    upstreamExt: "tar.gz",
    archiveType: "tar.gz",
    binary: "bin/node",
    command: "./bin/node",
  },
};

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    stdio: "inherit",
    shell: false,
    ...options,
  });

  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed with exit code ${result.status}`);
  }
}

function versionedAssetName(version, platform, archiveType) {
  return `lasso-node-${version}-${platform}.${archiveType === "zip" ? "zip" : "tar.gz"}`;
}

function isWithinRoot(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function isAbsoluteLinkTarget(target) {
  return path.posix.isAbsolute(target) || path.win32.isAbsolute(target);
}

export async function verifyPortableSymlinks(packageRoot) {
  const canonicalRoot = await realpath(packageRoot);
  const pending = [canonicalRoot];
  let symlinkCount = 0;

  while (pending.length > 0) {
    const directory = pending.pop();
    const entries = await readdir(directory, { withFileTypes: true });

    for (const entry of entries) {
      const entryPath = path.join(directory, entry.name);
      const stats = await lstat(entryPath);

      if (stats.isSymbolicLink()) {
        symlinkCount += 1;
        const target = await readlink(entryPath);
        if (isAbsoluteLinkTarget(target)) {
          throw new Error(`Package symlink "${path.relative(canonicalRoot, entryPath)}" has an absolute target.`);
        }

        const lexicalTarget = path.resolve(path.dirname(entryPath), target);
        if (!isWithinRoot(canonicalRoot, lexicalTarget)) {
          throw new Error(`Package symlink "${path.relative(canonicalRoot, entryPath)}" escapes the package root.`);
        }

        let resolvedTarget;
        try {
          resolvedTarget = await realpath(entryPath);
        } catch (error) {
          throw new Error(`Package symlink "${path.relative(canonicalRoot, entryPath)}" is broken or cyclic.`, {
            cause: error,
          });
        }

        if (!isWithinRoot(canonicalRoot, resolvedTarget)) {
          throw new Error(`Package symlink "${path.relative(canonicalRoot, entryPath)}" resolves outside the package root.`);
        }
        continue;
      }

      if (stats.isDirectory()) {
        pending.push(entryPath);
      }
    }
  }

  return { symlinkCount };
}

async function download(url, destination) {
  if (existsSync(destination)) {
    return;
  }

  const response = await fetch(url, {
    headers: {
      "user-agent": "service-lasso-lasso-node-packager",
    },
  });

  if (!response.ok || !response.body) {
    throw new Error(`Failed to download ${url}: ${response.status} ${response.statusText}`);
  }

  const bytes = Buffer.from(await response.arrayBuffer());
  await writeFile(destination, bytes);
}

export function verifyUpstreamChecksum(bytes, sums, asset) {
  const entries = sums.split(/\r?\n/).filter((line) => line.trim().split(/\s+/).at(-1)?.replace(/^\*/, "") === asset);
  if (entries.length !== 1 || !/^[a-f0-9]{64}\s+\*?[^\s]+$/.test(entries[0])) {
    throw new Error(`Expected one valid official checksum for ${asset}`);
  }
  const expected = entries[0].slice(0, 64);
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== expected) throw new Error(`Official upstream checksum mismatch for ${asset}`);
  return actual;
}

async function compressPackage(packageRoot, outputPath, archiveType) {
  await mkdir(path.dirname(outputPath), { recursive: true });
  await rm(outputPath, { force: true });

  if (archiveType === "zip") {
    run("powershell", [
      "-NoLogo",
      "-NoProfile",
      "-Command",
      `Compress-Archive -Path ${JSON.stringify(path.join(packageRoot, "*"))} -DestinationPath ${JSON.stringify(outputPath)} -Force`,
    ]);
    return outputPath;
  }

  run("tar", ["-czf", outputPath, "-C", packageRoot, "."]);
  return outputPath;
}

export async function packageNode(platform = targetPlatform, version = nodeVersion, buildProfile = "normal") {
  if (!["normal", "rust-input"].includes(buildProfile)) throw new Error("Unsupported package build profile");
  const target = targets[platform];
  if (!target) {
    throw new Error(`Unsupported target platform: ${platform}`);
  }

  if (!/^v\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`Expected Node.js version like "v24.15.0", got "${version}".`);
  }

  const upstreamRootName = `node-${version}-${target.upstreamPlatform}`;
  const upstreamAsset = `${upstreamRootName}.${target.upstreamExt}`;
  const upstreamUrl = `https://nodejs.org/dist/${version}/${upstreamAsset}`;
  const vendorRoot = path.join(repoRoot, "vendor", version, platform);
  const outputRoot = path.join(repoRoot, "output", buildProfile === "normal" ? "package" : "rust-input", version, platform);
  const extractRoot = path.join(outputRoot, "extract");
  const packageRoot = path.join(outputRoot, "payload");
  const upstreamArchive = path.join(vendorRoot, upstreamAsset);
  const assetName = versionedAssetName(version, platform, target.archiveType);
  const outputPath = buildProfile === "normal" ? path.join(repoRoot, "dist", assetName) : path.join(outputRoot, assetName);

  await mkdir(vendorRoot, { recursive: true });
  await rm(outputRoot, { recursive: true, force: true });
  await mkdir(extractRoot, { recursive: true });
  await mkdir(packageRoot, { recursive: true });

  await download(upstreamUrl, upstreamArchive);
  const checksumUrl = `https://nodejs.org/dist/${version}/SHASUMS256.txt`;
  const checksumResponse = await fetch(checksumUrl);
  if (!checksumResponse.ok) throw new Error(`Failed to download official checksums: ${checksumResponse.status}`);
  const sha256 = verifyUpstreamChecksum(await readFile(upstreamArchive), await checksumResponse.text(), upstreamAsset);
  run("tar", ["-xf", upstreamArchive, "-C", extractRoot]);

  const extractedDistributionRoot = path.join(extractRoot, upstreamRootName);
  const binaryPath = path.join(extractedDistributionRoot, target.binary);
  if (!existsSync(binaryPath)) {
    throw new Error(`Expected Node.js binary was not found at ${binaryPath}`);
  }

  await cp(extractedDistributionRoot, packageRoot, { recursive: true, verbatimSymlinks: true });
  await verifyPortableSymlinks(packageRoot);
  if (target.archiveType !== "zip") {
    await chmod(path.join(packageRoot, target.binary), 0o755);
  }

  await writeFile(
    path.join(packageRoot, "SERVICE-LASSO-PACKAGE.json"),
    `${JSON.stringify(
      {
        serviceId: "@node",
        upstream: {
          repo: "nodejs/node",
          version,
          asset: upstreamAsset,
          url: upstreamUrl,
          sha256,
          checksumUrl,
        },
        packagedBy: "service-lasso/lasso-node",
        platform,
        arch: "x64",
        ...(platform === "darwin" && version.startsWith("v22.") ? { minimumOsVersion: "11.0", compatibilitySource: `https://github.com/nodejs/node/blob/${version}/BUILDING.md` } : {}),
        command: target.command,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  await compressPackage(packageRoot, outputPath, target.archiveType);
  console.log(`[lasso-node] packaged ${outputPath}`);
  return outputPath;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await packageNode();
}
