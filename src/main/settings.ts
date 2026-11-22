// settings.json persistence + nickname validation + offline profile (stable UUID).

import { mkdir, readFile, writeFile } from "node:fs/promises";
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

export async function loadSettings(settingsPath: string): Promise<Settings> {
  try {
    const raw = await readFile(settingsPath, "utf8");
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return normalizeSettings(parsed);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(settingsPath: string, patch: Partial<Settings>): Promise<Settings> {
  const current = await loadSettings(settingsPath);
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
