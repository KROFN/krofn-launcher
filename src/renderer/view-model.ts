// View-layer types and small helpers shared by the renderer components.
// Pure functions only — no IPC, no Node APIs.

import type { GameState, ProgressEvent } from "@shared/types";

export type RunState = "idle" | "checking" | "installing" | "launching" | "running" | "error";

/** States that keep the UI busy (controls disabled). */
export const BUSY_STATES: readonly RunState[] = ["checking", "installing", "launching"];

export function isBusy(run: RunState): boolean {
  return BUSY_STATES.includes(run);
}

/** The five visual states of the bottom action component. */
export type DockState = "install" | "update" | "play" | "progress" | "running";

export interface StatusLine {
  text: string;
  percent?: number;
  bytes?: string;
  phase?: ProgressEvent["phase"];
}

export interface CatalogInfo {
  source: string;
  fetchedAt?: string;
  failure?: { kind: string; message: string };
}

export interface Diagnostics {
  appVersion: string;
  electronVersion: string;
  dataDir: string;
  catalogUrl: string;
}

export const PHASE_LABEL: Record<ProgressEvent["phase"], string> = {
  prepare: "Подготовка",
  catalog: "Каталог",
  java: "Java",
  minecraft: "Minecraft",
  sync: "Файлы сборки",
  launch: "Запуск",
  done: "Готово",
};

export function runStateFromGame(state: GameState): { run: RunState; packId?: string } {
  switch (state.state) {
    case "idle":
      return { run: "idle" };
    case "checking":
      return { run: "checking" };
    case "installing":
      return { run: "installing", packId: state.packId };
    case "ready":
      return { run: "idle", packId: state.packId };
    case "launching":
      return { run: "launching", packId: state.packId };
    case "running":
      return { run: "running", packId: state.packId };
    case "stopped":
      return { run: "idle", packId: state.packId };
    case "error":
      return { run: "error" };
  }
}

export interface PackBadge {
  kind: "ok" | "update" | "none" | "running";
  label: string;
}

export function packBadge(pack: {
  latestVersion: string;
}, installed: string | null, running: boolean): PackBadge {
  if (running) return { kind: "running", label: "Запущена" };
  if (installed && installed !== pack.latestVersion) {
    return { kind: "update", label: `Обновление · v${pack.latestVersion}` };
  }
  if (installed) return { kind: "ok", label: `Установлено · v${installed}` };
  return { kind: "none", label: "Не установлена" };
}

/** Stable, dependency-free hue-ish hash used to pick a cover image per pack id. */
export function hashString(value: string): number {
  let hash = 0;
  for (const ch of value) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return hash;
}
