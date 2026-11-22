#!/usr/bin/env node
// KROFN pack CLI — сборка манифеста v2 и публикация сборок в GitHub Releases.
//
// Используется ТОЛЬКО на машине автора сборок (нужен установленный gh CLI и
// выполненный `gh auth login`). У игроков токенов нет.
//
// Команды:
//   manifest  — просканировать папку сборки и сгенерировать manifest.json
//   publish   — manifest + создать GitHub Release и залить файлы через gh
//   verify    — проверить существующий manifest.json
//
// Примеры:
//   node pack-cli/pack-cli.mjs manifest --id winter-cozy --dir ./winter-cozy --version 1.0.3 \
//        --minecraft 1.21.1 --loader fabric:0.16.9 --java 21 --ram 4096 \
//        --url-base https://github.com/KROFN/krofn-packs/releases/download/winter-cozy-v1.0.3 \
//        --out manifest.json
//
//   node pack-cli/pack-cli.mjs publish --id winter-cozy --dir ./winter-cozy --version 1.0.3 \
//        --repo KROFN/krofn-packs --minecraft 1.21.1 --loader fabric:0.16.9 --java 21 --ram 4096
//        [--execute]

import { createHash } from "node:crypto";
import { copyFile, mkdtemp, readdir, readFile, writeFile, rm, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const MANAGED_SCOPES = ["mods", "config", "resourcepacks", "shaderpacks"];

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) {
        args[key] = true;
      } else {
        args[key] = next;
        i += 1;
      }
    } else {
      args._.push(token);
    }
  }
  return args;
}

function usage() {
  console.log(`Использование:
  pack-cli manifest --id <packId> --dir <folder> --version <v> --minecraft <mc> --loader fabric:<v>|forge:<v>
                    --java <major> --ram <mb> [--url-base <https://.../releases/download/<tag>>] [--out <file>]
  pack-cli publish  --id <packId> --dir <folder> --version <v> --repo OWNER/REPO --minecraft <mc>
                    --loader fabric:<v>|forge:<v> --java <major> --ram <mb> [--execute] [--prev <manifest.json>]
  pack-cli verify   --manifest <file>`);
}

function fail(message) {
  console.error(`Ошибка: ${message}`);
  process.exit(1);
}

function sha512(buffer) {
  return createHash("sha512").update(buffer).digest("hex");
}

/** Asset slug: GitHub release assets cannot contain "/", so we flatten with "__". */
function assetSlug(relativePath) {
  return relativePath.split("/").join("__");
}

async function collectFiles(packDir) {
  const results = [];
  for (const scope of MANAGED_SCOPES) {
    const scopeDir = path.join(packDir, scope);
    if (!existsSync(scopeDir)) continue;
    await walk(scopeDir, scope);
  }
  async function walk(dir, prefix) {
    for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(absolute, `${prefix}/${entry.name}`);
      } else if (entry.isFile()) {
        const relativePath = `${prefix}/${entry.name}`;
        if (relativePath.toLowerCase().startsWith("mods/") && !entry.name.toLowerCase().endsWith(".jar")) {
          console.warn(`Пропуск (в mods/ только .jar): ${relativePath}`);
          continue;
        }
        results.push({ relativePath, absolutePath: absolute });
      }
    }
  }
  return results;
}

function loaderSpec(loaderArg) {
  const [type, version] = String(loaderArg).split(":");
  if (type !== "fabric" && type !== "forge") fail(`--loader должен быть fabric:<версия> или forge:<версия>, получено "${loaderArg}"`);
  if (!version || /latest/i.test(version)) fail("Версия загрузчика должна быть точной (без latest).");
  return { type, version };
}

function requireArgs(args, keys) {
  for (const key of keys) {
    if (args[key] === undefined || args[key] === true) fail(`Не указан обязательный аргумент --${key}`);
  }
}

function buildManifest({ id, dir, version, minecraft, loader, javaMajor, ram, files, urlBase }) {
  return {
    schemaVersion: 2,
    pack: {
      id,
      name: path.basename(path.resolve(dir)) || id,
      version,
      minecraftVersion: minecraft,
      loader,
      javaMajor,
      recommendedRamMb: ram,
    },
    files: files.map((file) => ({
      path: file.relativePath,
      sha512: file.sha512,
      sizeBytes: file.sizeBytes,
      url: `${urlBase}/${assetSlug(file.relativePath)}`,
      policy: file.relativePath.startsWith("config/") ? "seed-if-missing" : "enforce",
    })),
  };
}

async function cmdManifest(args) {
  requireArgs(args, ["id", "dir", "version", "minecraft", "loader", "java", "ram"]);
  if (!existsSync(args.dir)) fail(`Папка сборки не найдена: ${args.dir}`);
  const loader = loaderSpec(args.loader);
  const files = [];
  for (const file of await collectFiles(args.dir)) {
    const content = await readFile(file.absolutePath);
    files.push({
      relativePath: file.relativePath,
      sha512: sha512(content),
      sizeBytes: content.length,
    });
  }
  const urlBase = args["url-base"]
    ? String(args["url-base"]).replace(/\/+$/, "")
    : `https://github.com/OWNER/krofn-packs/releases/download/${args.id}-v${args.version}`;
  const manifest = buildManifest({
    id: args.id,
    dir: args.dir,
    version: args.version,
    minecraft: args.minecraft,
    loader,
    javaMajor: Number(args.java),
    ram: Number(args.ram),
    files,
    urlBase,
  });

  const out = args.out ?? path.join(path.resolve(args.dir), "..", `${args.id}-manifest-v${args.version}.json`);
  await writeFile(out, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(`Манифест сохранён: ${out}`);
  console.log(`Файлов: ${manifest.files.length}`);
  console.log(`Итоговый размер: ${manifest.files.reduce((sum, f) => sum + f.sizeBytes, 0)} байт`);
  if (!args["url-base"]) {
    console.log("ВНИМАНИЕ: --url-base не задан, URL-адреса содержат OWNER-плейсхолдер и должны быть заменены публикацией.");
  }
}

async function gh(args, options = {}) {
  const { stdout } = await execFileAsync("gh", args, options);
  return stdout.trim();
}

async function cmdPublish(args) {
  requireArgs(args, ["id", "dir", "version", "repo", "minecraft", "loader", "java", "ram"]);
  if (!existsSync(args.dir)) fail(`Папка сборки не найдена: ${args.dir}`);
  if (!args.execute) {
    console.log("Режим проверки (dry-run). Добавьте --execute для реальной публикации.");
  }
  const loader = loaderSpec(args.loader);
  const tag = `${args.id}-v${args.version}`;
  const files = [];
  for (const file of await collectFiles(args.dir)) {
    const content = await readFile(file.absolutePath);
    files.push({
      relativePath: file.relativePath,
      slug: assetSlug(file.relativePath),
      absolutePath: file.absolutePath,
      sha512: sha512(content),
      sizeBytes: content.length,
    });
  }

  const urlBase = `https://github.com/${args.repo}/releases/download/${tag}`;
  const manifest = buildManifest({
    id: args.id,
    dir: args.dir,
    version: args.version,
    minecraft: args.minecraft,
    loader,
    javaMajor: Number(args.java),
    ram: Number(args.ram),
    files: files.map(({ relativePath, sha512: hash, sizeBytes }) => ({ relativePath, sha512: hash, sizeBytes })),
    urlBase,
  });

  const manifestPath = path.join(path.resolve(args.dir), "..", `${args.id}-manifest-v${args.version}.json`);
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  const manifestAssetSlug = assetSlug(`${args.id}-manifest-v${args.version}.json`);

  console.log(`Релиз: ${tag}`);
  console.log(`Файлы к загрузке (${files.length} + manifest):`);
  for (const file of files) {
    console.log(`  ${file.slug}  (${file.sizeBytes} байт)`);
  }
  console.log(`  ${manifestAssetSlug}`);

  if (!args.execute) {
    console.log(`Манифест записан локально: ${manifestPath}`);
    return;
  }

  // Ensure gh is authenticated.
  try {
    await gh(["auth", "status"]);
  } catch {
    fail("gh CLI не авторизован. Выполните `gh auth login` на машине автора сборок.");
  }

  const releaseTitle = `${args.id} ${args.version}`;
  const releaseNotes = `Сборка ${args.id} версии ${args.version} (Minecraft ${args.minecraft}, ${loader.type} ${loader.version}).`;

  // Create (or reuse) the release.
  try {
    await gh(["release", "view", tag, "--repo", args.repo]);
    console.log(`Релиз ${tag} уже существует — используем его.`);
  } catch {
    await gh(["release", "create", tag, "--repo", args.repo, "--title", releaseTitle, "--notes", releaseNotes]);
    console.log(`Создан релиз ${tag}.`);
  }

  // gh release upload names an asset after the file's basename, so stage each
  // file under its flat slug (e.g. "mods__a.jar") in a temp dir first —
  // otherwise the manifest URLs would point at assets that do not exist.
  const staging = await mkdtemp(path.join(tmpdir(), "krofn-pack-"));
  try {
    for (const file of files) {
      await copyFile(file.absolutePath, path.join(staging, file.slug));
    }
    for (const file of files) {
      await uploadWithRetry(["release", "upload", tag, path.join(staging, file.slug), "--repo", args.repo, "--clobber"], file.slug);
    }
    await uploadWithRetry(["release", "upload", tag, manifestPath, "--repo", args.repo, "--clobber"], manifestAssetSlug);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }

  // Manifest URLs use the final uploaded asset names.
  console.log("\nГотово. Запись для catalog.json:");
  console.log(
    JSON.stringify(
      {
        id: args.id,
        name: manifest.pack.name,
        description: `${loader.type === "fabric" ? "Fabric" : "Forge"} ${args.minecraft} · друзья`,
        latestVersion: args.version,
        manifestUrl: `${urlBase}/${manifestAssetSlug}`,
        minecraftVersion: args.minecraft,
        loader: { type: loader.type, version: loader.version },
      },
      null,
      2,
    ),
  );
}

async function uploadWithRetry(ghArgs, label, attempts = 3) {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await gh(ghArgs);
      console.log(`Загружено: ${label}`);
      return;
    } catch (error) {
      if (attempt === attempts) fail(`Не удалось загрузить ${label}: ${error.message}`);
      console.warn(`Повтор ${attempt}/${attempts} для ${label}...`);
      await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
    }
  }
}

async function cmdVerify(args) {
  requireArgs(args, ["manifest"]);
  const raw = await readFile(args.manifest, "utf8");
  const manifest = JSON.parse(raw);
  if (manifest.schemaVersion !== 2) fail("schemaVersion должен быть 2.");
  if (!Array.isArray(manifest.files)) fail("files должен быть массивом.");
  let ok = true;
  for (const [index, file] of manifest.files.entries()) {
    if (!/^[a-f0-9]{128}$/i.test(file.sha512 ?? "")) {
      console.error(`files[${index}] (${file.path}): некорректный sha512`);
      ok = false;
    }
    if (typeof file.url !== "string" || !file.url.startsWith("https://")) {
      console.error(`files[${index}] (${file.path}): url должен быть https`);
      ok = false;
    }
    if (file.path.includes("..") || file.path.includes("\\") || file.path.startsWith("/")) {
      console.error(`files[${index}]: небезопасный путь ${file.path}`);
      ok = false;
    }
  }
  for (const [index, file] of manifest.files.entries()) {
    // Optional deep check: local file matches hash if present next to the manifest.
    const localCandidates = [
      path.join(path.dirname(path.resolve(args.manifest)), path.basename(file.path)),
    ];
    for (const candidate of localCandidates) {
      if (existsSync(candidate)) {
        const content = await readFile(candidate);
        const actual = sha512(content);
        if (actual !== file.sha512.toLowerCase()) {
          console.error(`files[${index}]: локальный файл ${candidate} не совпадает по SHA-512`);
          ok = false;
        }
      }
    }
  }
  if (!ok) {
    fail("Манифест содержит ошибки.");
  }
  console.log(`Манифест валиден. Файлов: ${manifest.files.length}.`);
}

const args = parseArgs(process.argv.slice(2));
const command = args._[0];
switch (command) {
  case "manifest":
    await cmdManifest(args);
    break;
  case "publish":
    await cmdPublish(args);
    break;
  case "verify":
    await cmdVerify(args);
    break;
  default:
    usage();
    process.exit(command === undefined ? 0 : 1);
}
