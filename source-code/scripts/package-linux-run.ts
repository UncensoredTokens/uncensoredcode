import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { archTag, buildCliFor, version } from "./build-cli.ts";
import { writeSelfExtractingRun } from "./lib/run-packager.ts";

const root = path.resolve(import.meta.dir, "..");
const arch = process.argv.find((arg) => arg.startsWith("--arch="))?.slice("--arch=".length) ?? "x64";
const platform: NodeJS.Platform = "linux";
const tag = `linux-${archTag(arch)}`;
const buildsDir = path.join(root, "builds");
const staging = path.join(root, "dist", `run-cli-${tag}`);
const archive = path.join(root, "dist", `run-cli-${tag}.tar.gz`);
const output = path.join(buildsDir, `UncensoredCode-CLI-${version}-${tag}.run`);

const sourceDir = buildCliFor({ platform, arch });
mkdirSync(buildsDir, { recursive: true });
rmSync(staging, { recursive: true, force: true });
mkdirSync(staging, { recursive: true });
for (const entry of ["uncensoredcode", "uncensoredcode-daemon", "uc", "install.sh", "README.txt"]) {
  const source = path.join(sourceDir, entry);
  if (!existsSync(source)) throw new Error(`Missing built CLI file: ${source}`);
  copyFileSync(source, path.join(staging, entry));
}

writeSelfExtractingRun({
  stagingDir: staging,
  archivePath: archive,
  outputPath: output,
  displayName: `UncensoredCode CLI ${version} for ${tag}`,
});
rmSync(staging, { recursive: true, force: true });
rmSync(archive, { force: true });
console.log(`Built Linux CLI .run installer: ${output}`);
