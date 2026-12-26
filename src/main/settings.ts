// settings.json persistence + nickname validation + offline profile (stable UUID).

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { getOfflineUUID } from "@xmcl/user";
import { DEFAULT_CATALOG_URL, DEFAULT_RAM_MB, MAX_RAM_MB, MIN_RAM_MB, isValidNickname, type Settings } from "@shared/types";

export class SettingsError extends Error {
  constructor(message: string, public readonly kind: "invalid_nickname" | "invalid_ram" | "invalid_catalog_url") {
    super(message);
    this.name = "SettingsError";
  }
}

export const DEFAULT_SETTINGS: Settings = {
  nickname: "",
  selectedPackId: null,
  ramMb: DEFAULT_RAM_MB,
  catalogUrl: DEFAULT_CATALOG_URL,
};

export interface LoadSettingsOptions {
  /** Called when settings.json was corrupt and has been backed up + reset. */
  onCorrupt?: (message: string) => void;
}

export async function loadSettings(settingsPath: string, options: LoadSettingsOptions = {}): Promise<Settings> {
  let raw: string;
  try {
    raw = await readFile(settingsPath, "utf8");
  } catch (error) {
    if (isNotFound(error)) return { ...DEFAULT_SETTINGS };
    return handleCorruptSettings(settingsPath, `не удалось прочитать файл (${describeError(error)})`, options);
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error("ожидался JSON-объект");
    }
    return normalizeSettings(parsed as Partial<Settings>);
  } catch (error) {
    return handleCorruptSettings(settingsPath, `повреждённый JSON (${describeError(error)})`, options);
  }
}

async function handleCorruptSettings(settingsPath: string, reason: string, options: LoadSettingsOptions): Promise<Settings> {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = `${settingsPath}.corrupt-${stamp}.bak`;
  let backupNote = backupPath;
  try {
    await rename(settingsPath, backupPath);
  } catch {
    backupNote = "(не удалось сохранить копию)";
  }
  options.onCorrupt?.(
    `settings.json повреждён: ${reason}. Сброшены настройки по умолчанию; резервная копия: ${backupNote}`,
  );
  return { ...DEFAULT_SETTINGS };
}

export async function saveSettings(
  settingsPath: string,
  patch: Partial<Settings>,
  options: LoadSettingsOptions = {},
): Promise<Settings> {
  const current = await loadSettings(settingsPath, options);
  const merged = normalizeSettings({ ...current, ...patch });
  if (patch.nickname !== undefined && patch.nickname !== "" && !isValidNickname(patch.nickname)) {
    throw new SettingsError("Никнейм должен быть 3–16 символов: латиница, цифры и подчёркивание.", "invalid_nickname");
  }
  if (merged.ramMb < MIN_RAM_MB || merged.ramMb > MAX_RAM_MB) {
    throw new SettingsError(`Память должна быть от ${MIN_RAM_MB / 1024} до ${MAX_RAM_MB / 1024} ГБ.`, "invalid_ram");
  }
  if (patch.catalogUrl !== undefined && patch.catalogUrl !== "" && !/^https:\/\//.test(patch.catalogUrl)) {
    throw new SettingsError("Адрес каталога должен быть https://", "invalid_catalog_url");
  }
  await mkdir(path.dirname(settingsPath), { recursive: true });
  await writeFile(settingsPath, `${JSON.stringify(merged, null, 2)}\n`, "utf8");
  return merged;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isNotFound(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "ENOENT";
}

function normalizeSettings(parsed: Partial<Settings>): Settings {
  const ramMb =
    typeof parsed.ramMb === "number" && Number.isFinite(parsed.ramMb)
      ? Math.min(MAX_RAM_MB, Math.max(MIN_RAM_MB, Math.round(parsed.ramMb)))
      : DEFAULT_RAM_MB;
  return {
    nickname: typeof parsed.nickname === "string" ? parsed.nickname : "",
    selectedPackId: typeof parsed.selectedPackId === "string" && parsed.selectedPackId.length > 0 ? parsed.selectedPackId : null,
    ramMb,
    catalogUrl: typeof parsed.catalogUrl === "string" && parsed.catalogUrl.length > 0 ? parsed.catalogUrl : DEFAULT_CATALOG_URL,
  };
}

/**
 * Offline profile with a stable UUID per nickname. Uses Minecraft's
 * nameUUIDFromBytes("OfflinePlayer:<name>") scheme via @xmcl/user's
 * getOfflineUUID, so the same nickname always yields the same id
 * (consistent with offline-mode servers).
 */
export function buildOfflineProfile(nickname: string): { name: string; id: string } {
  const name = nickname.trim();
  if (!isValidNickname(name)) {
    throw new SettingsError("Никнейм должен быть 3–16 символов: латиница, цифры и подчёркивание.", "invalid_nickname");
  }
  return { name, id: getOfflineUUID(name) };
}
