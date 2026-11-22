import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  CircleAlert,
  FileText,
  FolderOpen,
  Gamepad2,
  HardDrive,
  LoaderCircle,
  PackageOpen,
  Play,
  RefreshCw,
  Settings as SettingsIcon,
  ShieldCheck,
  User,
  X,
} from "lucide-react";
import type { CatalogPackEntry, GameState, ProgressEvent, Settings } from "@shared/types";

type RunState = "idle" | "checking" | "installing" | "launching" | "running" | "error";

/** States that keep the UI busy (controls disabled). */
const BUSY_STATES: readonly RunState[] = ["checking", "installing", "launching"];

interface StatusLine {
  text: string;
  percent?: number;
  bytes?: string;
  phase?: ProgressEvent["phase"];
}

interface CatalogInfo {
  source: string;
  fetchedAt?: string;
  failure?: { kind: string; message: string };
}

interface Diagnostics {
  appVersion: string;
  electronVersion: string;
  dataDir: string;
  catalogUrl: string;
}

const RAM_CHOICES_MB = [2048, 4096, 6144, 8192, 12288, 16384];

const PHASE_LABEL: Record<ProgressEvent["phase"], string> = {
  prepare: "Подготовка",
  catalog: "Каталог",
  java: "Java",
  minecraft: "Minecraft",
  sync: "Файлы сборки",
  launch: "Запуск",
  done: "Готово",
};

function runStateFromGame(state: GameState): { run: RunState; packId?: string } {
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

/** Deterministic pastel tile per pack id (visual identity, no assets needed). */
const TILE_HUES = [152, 208, 262, 22, 330, 48];
function tileHue(packId: string): number {
  let hash = 0;
  for (const ch of packId) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return TILE_HUES[hash % TILE_HUES.length] ?? 152;
}

export function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [nicknameDraft, setNicknameDraft] = useState("");
  const [nicknameDirty, setNicknameDirty] = useState(false);
  const [packs, setPacks] = useState<CatalogPackEntry[]>([]);
  const [catalogInfo, setCatalogInfo] = useState<CatalogInfo | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogRefreshing, setCatalogRefreshing] = useState(false);
  const [selectedPackId, setSelectedPackId] = useState<string | null>(null);
  const [installedVersions, setInstalledVersions] = useState<Record<string, string | null>>({});
  const [run, setRun] = useState<RunState>("idle");
  const [runningPackId, setRunningPackId] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState<StatusLine | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [diagnostics, setDiagnostics] = useState<Diagnostics | null>(null);

  const refreshCatalog = useCallback(async () => {
    setCatalogRefreshing(true);
    setCatalogError(null);
    try {
      const { catalog, info } = await window.krofn.getCatalog();
      setCatalogInfo({ source: info.source, fetchedAt: info.fetchedAt, failure: info.failure });
      if (!catalog) {
        setPacks([]);
        // Show the *specific* reason (404 / сеть / JSON / валидация), not a generic offline hint.
        setCatalogError(info.failure?.message ?? `Каталог сборок недоступен: ${info.url}.`);
        return;
      }
      setPacks(catalog.packs);
      setCatalogError(null);
      setSelectedPackId((current) => current ?? catalog.packs[0]?.id ?? null);
      // Load install state for each pack (best-effort).
      for (const pack of catalog.packs) {
        void window.krofn
          .getPackStatus(pack.id)
          .then((packStatus) => {
            setInstalledVersions((current) => ({ ...current, [pack.id]: packStatus.installedVersion }));
          })
          .catch(() => undefined);
      }
    } catch (error) {
      // IPC-level failure: surface it instead of leaving the UI silently empty.
      setPacks([]);
      setCatalogError(error instanceof Error ? error.message : String(error));
    } finally {
      setCatalogRefreshing(false);
    }
  }, []);

  const loadDiagnostics = useCallback(async () => {
    try {
      setDiagnostics(await window.krofn.getDiagnostics());
    } catch {
      // Diagnostics is best-effort.
    }
  }, []);

  useEffect(() => {
    void window.krofn.getSettings().then((loaded) => {
      setSettings(loaded);
      setNicknameDraft(loaded.nickname);
      setSelectedPackId((current) => current ?? loaded.selectedPackId);
    });
    void refreshCatalog();
    void loadDiagnostics();

    const offProgress = window.krofn.onProgress((event: ProgressEvent) => {
      setStatus({ text: event.message, percent: event.percent, bytes: event.bytes, phase: event.phase });
    });
    const offGame = window.krofn.onGameEvent((state: GameState) => {
      const next = runStateFromGame(state);
      setRun(next.run);
      setRunningPackId(next.packId);
      if (state.state === "error") {
        setError(state.message);
        setStatus(null);
      }
      if (state.state === "stopped") {
        setStatus(state.crashed ? { text: `Игра завершилась с ошибкой (код ${state.code})` } : { text: "Игра закрыта" });
        setError(null);
      }
      if (state.state === "running") {
        setError(null);
        setStatus({ text: "Minecraft запущен" });
      }
      if (state.state === "running" || state.state === "stopped") {
        void window.krofn.getPackStatus(state.packId).then((packStatus) => {
          setInstalledVersions((current) => ({ ...current, [state.packId]: packStatus.installedVersion }));
        });
      }
    });
    return () => {
      offProgress();
      offGame();
    };
  }, [refreshCatalog, loadDiagnostics]);

  const busy = BUSY_STATES.includes(run);
  const selectedPack = useMemo(() => packs.find((pack) => pack.id === selectedPackId) ?? null, [packs, selectedPackId]);
  const selectedInstalled = selectedPack ? installedVersions[selectedPack.id] ?? null : null;
  const hasUpdate = Boolean(selectedPack && selectedInstalled && selectedPack.latestVersion !== selectedInstalled);
  const selectedRunning = run === "running" && runningPackId === selectedPackId;
  const nicknameValid = /^[A-Za-z0-9_]{3,16}$/.test(nicknameDraft.trim());

  const saveNickname = async (value: string) => {
    const saved = await window.krofn.saveSettings({ nickname: value }).catch((e: Error) => {
      setError(e.message);
      return null;
    });
    if (saved) {
      setSettings(saved);
      setError(null);
    }
    return saved;
  };

  const onSelectPack = async (packId: string) => {
    if (busy) return;
    setSelectedPackId(packId);
    const saved = await window.krofn.saveSettings({ selectedPackId: packId }).catch(() => null);
    if (saved) setSettings(saved);
  };

  const onPlay = async () => {
    if (!selectedPack || busy || run === "running") return;
    const saved = nicknameDirty ? await saveNickname(nicknameDraft) : settings;
    if (!saved || !saved.nickname) {
      setError("Введите корректный ник: 3–16 символов, латиница, цифры и _");
      return;
    }
    setError(null);
    setRun("checking");
    setStatus({ text: "Подготовка…" });
    try {
      await window.krofn.play(selectedPack.id);
    } catch (playError) {
      // Game error event also carries the message; make sure the UI is never
      // stuck in a busy state when the pipeline fails.
      setError(playError instanceof Error ? playError.message : String(playError));
      setStatus(null);
      setRun("idle");
    } finally {
      setNicknameDirty(false);
    }
  };

  const onRepair = async () => {
    if (!selectedPack || busy || run === "running") return;
    setError(null);
    setRun("checking");
    setStatus({ text: "Проверка и восстановление…" });
    try {
      await window.krofn.play(selectedPack.id, { repair: true });
    } catch (playError) {
      setError(playError instanceof Error ? playError.message : String(playError));
      setStatus(null);
      setRun("idle");
    }
  };

  const onCancel = async () => {
    await window.krofn.cancelPlay();
  };

  const onRamChange = async (ramMb: number) => {
    const saved = await window.krofn.saveSettings({ ramMb }).catch((e: Error) => {
      setError(e.message);
      return null;
    });
    if (saved) setSettings(saved);
  };

  const playLabel = useMemo(() => {
    if (run === "running") return selectedRunning ? "ИГРА ЗАПУЩЕНА" : "ИГРА ЗАПУЩЕНА";
    if (run === "launching") return "ЗАПУСК…";
    if (run === "installing") return "УСТАНОВКА…";
    if (run === "checking") return "ПРОВЕРКА…";
    if (!selectedPack) return "ИГРАТЬ";
    if (hasUpdate) return "ОБНОВИТЬ И ИГРАТЬ";
    if (selectedInstalled) return "ИГРАТЬ";
    return "УСТАНОВИТЬ И ИГРАТЬ";
  }, [run, selectedRunning, selectedPack, selectedInstalled, hasUpdate]);

  const catalogDot =
    catalogInfo?.source === "cache" || catalogInfo?.failure
      ? catalogInfo?.source === "cache" && packs.length > 0
        ? "warn"
        : "danger"
      : "ok";

  if (!settings) {
    return (
      <div className="boot">
        <LoaderCircle className="spin" size={22} />
        <span>Загрузка…</span>
      </div>
    );
  }

  const phaseLabel = PHASE_LABEL[status?.phase ?? "prepare"];

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">KROFN</span>
          <span className="brand-sub">LAUNCHER</span>
        </div>
        <div className="topbar-right">
          <span className={`catalog-chip dot-${catalogDot}`} title={settings.catalogUrl}>
            <span className="dot" />
            {catalogInfo?.source === "cache"
              ? "Каталог: сохранённая копия"
              : catalogInfo?.source === "network"
                ? "Каталог: GitHub"
                : "Каталог недоступен"}
          </span>
          <button
            className="ghost-icon"
            title="Настройки"
            onClick={() => {
              setSettingsOpen((v) => !v);
              void loadDiagnostics();
            }}
          >
            <SettingsIcon size={17} />
          </button>
        </div>
      </header>

      <section className="player-row">
        <span className="row-label">Игрок</span>
        <div className={`nickname-box ${nicknameValid ? "" : "invalid"}`}>
          <User size={15} className="nickname-icon" />
          <input
            id="nickname"
            value={nicknameDraft}
            maxLength={16}
            placeholder="Ник 3–16"
            spellCheck={false}
            onChange={(event) => {
              setNicknameDraft(event.target.value);
              setNicknameDirty(true);
            }}
            onBlur={() => {
              if (nicknameDirty && nicknameDraft.trim().length > 0) void saveNickname(nicknameDraft);
            }}
          />
          {nicknameDraft.trim().length > 0 && (nicknameValid ? <Check size={14} className="ok-ico" /> : <CircleAlert size={14} className="warn-ico" />)}
        </div>
        <span className="player-hint">оффлайн-профиль · UUID стабилен по нику</span>
      </section>

      <section className="packs">
        <div className="section-head">
          <span className="row-label">
            Сборки{packs.length > 0 ? ` · ${packs.length}` : ""}
          </span>
          <button
            className="ghost-icon"
            title="Обновить каталог"
            onClick={() => void refreshCatalog()}
            disabled={catalogRefreshing || busy}
          >
            <RefreshCw size={15} className={catalogRefreshing ? "spin" : ""} />
          </button>
        </div>

        {catalogError ? (
          <div className="state-card error-state">
            <CircleAlert size={20} />
            <div className="state-body">
              <div className="state-title">Каталог сборок недоступен</div>
              <div className="state-text">{catalogError}</div>
            </div>
            <button className="small-btn" onClick={() => void refreshCatalog()} disabled={catalogRefreshing}>
              <RefreshCw size={13} className={catalogRefreshing ? "spin" : ""} />
              Повторить
            </button>
          </div>
        ) : packs.length === 0 ? (
          <div className="state-card empty-state">
            <PackageOpen size={20} />
            <div className="state-body">
              <div className="state-title">Пока нет ни одной сборки</div>
              <div className="state-text">
                Добавьте сборку через pack-cli — она появится здесь сразу после публикации каталога.
              </div>
            </div>
          </div>
        ) : (
          <div className="pack-list">
            {packs.map((pack) => {
              const installed = installedVersions[pack.id] ?? null;
              const updateAvailable = Boolean(installed && pack.latestVersion !== installed);
              const isSelected = pack.id === selectedPackId;
              const isRunning = runningPackId === pack.id && run === "running";
              const hue = tileHue(pack.id);
              return (
                <button
                  key={pack.id}
                  className={`pack-card ${isSelected ? "selected" : ""} ${isRunning ? "running" : ""}`}
                  onClick={() => void onSelectPack(pack.id)}
                  disabled={busy}
                >
                  <span
                    className="pack-tile"
                    style={{
                      background: `linear-gradient(145deg, hsl(${hue} 45% 22%), hsl(${hue} 55% 14%))`,
                      color: `hsl(${hue} 65% 62%)`,
                    }}
                  >
                    <Gamepad2 size={20} />
                  </span>
                  <span className="pack-info">
                    <span className="pack-name">
                      {pack.name}
                      {isRunning && <span className="badge running-badge">запущена</span>}
                    </span>
                    <span className="pack-desc">{pack.description}</span>
                    <span className="pack-chips">
                      {pack.minecraftVersion && <span className="chip">Minecraft {pack.minecraftVersion}</span>}
                      {pack.loader && (
                        <span className={`chip loader-${pack.loader.type}`}>
                          {pack.loader.type === "fabric" ? "Fabric" : "Forge"} {pack.loader.version}
                        </span>
                      )}
                    </span>
                  </span>
                  <span className="pack-side">
                    {updateAvailable ? (
                      <span className="badge update-badge">обновление {pack.latestVersion}</span>
                    ) : installed ? (
                      <span className="badge ok-badge">
                        <Check size={11} /> v{installed}
                      </span>
                    ) : (
                      <span className="badge">не установлена</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {catalogInfo?.source === "cache" && packs.length > 0 && catalogInfo.failure && (
          <div className="cache-note">
            Показана сохранённая копия каталога
            {catalogInfo.fetchedAt ? ` от ${new Date(catalogInfo.fetchedAt).toLocaleString("ru-RU")}` : ""}. Обновление не
            удалось: {catalogInfo.failure.kind === "network" ? "нет соединения" : "ошибка сервера"}.
          </div>
        )}
      </section>

      <footer className="dock">
        <div className="dock-line">
          <span className="dock-pack">
            {selectedPack ? (
              <>
                <span className="dock-pack-name">{selectedPack.name}</span>
                <span className="dock-pack-meta">
                  {selectedInstalled ? `v${selectedInstalled}` : `v${selectedPack.latestVersion}`}
                  {hasUpdate ? ` → v${selectedPack.latestVersion}` : ""} · {Math.round(settings.ramMb / 1024)} ГБ
                </span>
              </>
            ) : (
              <span className="dock-pack-meta">Выберите сборку</span>
            )}
          </span>
        </div>

        <div className="dock-actions">
          <button
            className="play-btn"
            onClick={onPlay}
            disabled={busy || run === "running" || !selectedPack || nicknameDraft.trim().length === 0}
          >
            {run === "running" ? <Gamepad2 size={17} /> : <Play size={17} />}
            {playLabel}
          </button>
          {busy && (
            <button className="ghost-icon cancel" title="Отменить" onClick={onCancel}>
              <X size={16} />
            </button>
          )}
        </div>

        {busy && (
          <div className="progress-block">
            <div className="progress-info">
              <span className="progress-phase">{phaseLabel}</span>
              <span className="progress-detail">{status?.text}</span>
              {status?.bytes && <span className="progress-bytes">{status.bytes}</span>}
            </div>
            <div className="progress-track">
              <div
                className={`progress-fill ${status?.percent === undefined ? "indeterminate" : ""}`}
                style={status?.percent !== undefined ? { width: `${Math.max(2, Math.min(100, status.percent))}%` } : undefined}
              />
            </div>
          </div>
        )}

        <div className={`dock-status ${error ? "has-error" : ""}`}>
          {error ? (
            <>
              <CircleAlert size={13} />
              <span className="dock-error-text">{error}</span>
            </>
          ) : (
            (status?.text ?? "Готово к запуску")
          )}
        </div>
      </footer>

      {settingsOpen && (
        <>
          <div className="drawer-backdrop" onClick={() => setSettingsOpen(false)} />
          <aside className="drawer">
            <div className="drawer-head">
              <span className="row-label">Настройки</span>
              <button className="ghost-icon" onClick={() => setSettingsOpen(false)}>
                <X size={15} />
              </button>
            </div>

            <div className="drawer-group">
              <span className="drawer-label">Память для игры</span>
              <div className="ram-grid">
                {RAM_CHOICES_MB.map((ramMb) => (
                  <button
                    key={ramMb}
                    className={`ram-chip ${settings.ramMb === ramMb ? "active" : ""}`}
                    onClick={() => void onRamChange(ramMb)}
                  >
                    {Math.round(ramMb / 1024)} ГБ
                  </button>
                ))}
              </div>
            </div>

            <div className="drawer-group">
              <span className="drawer-label">Обслуживание</span>
              <button className="drawer-btn" onClick={() => void window.krofn.openDataFolder()}>
                <HardDrive size={15} /> Папка данных
              </button>
              <button className="drawer-btn" onClick={() => void window.krofn.openLogs()}>
                <FileText size={15} /> Логи лаунчера
              </button>
              {selectedPack && (
                <button
                  className="drawer-btn"
                  onClick={() => {
                    setSettingsOpen(false);
                    void onRepair();
                  }}
                  disabled={busy || run === "running"}
                >
                  <ShieldCheck size={15} /> Проверить и восстановить «{selectedPack.name}»
                </button>
              )}
            </div>

            {diagnostics && (
              <div className="drawer-group diag">
                <span className="drawer-label">Диагностика</span>
                <div className="diag-row">
                  <span>Версия</span>
                  <span>
                    {diagnostics.appVersion} · Electron {diagnostics.electronVersion}
                  </span>
                </div>
                <div className="diag-row">
                  <span>Данные</span>
                  <span className="diag-path" title={diagnostics.dataDir}>
                    {diagnostics.dataDir}
                  </span>
                </div>
                <div className="diag-row">
                  <span>Каталог</span>
                  <span className="diag-path" title={diagnostics.catalogUrl}>
                    {diagnostics.catalogUrl}
                  </span>
                </div>
                {catalogInfo?.source && (
                  <div className="diag-row">
                    <span>Источник</span>
                    <span>
                      {catalogInfo.source === "network"
                        ? "сеть"
                        : catalogInfo.source === "cache"
                          ? `кэш${catalogInfo.fetchedAt ? ` · ${new Date(catalogInfo.fetchedAt).toLocaleString("ru-RU")}` : ""}`
                          : "нет"}
                    </span>
                  </div>
                )}
              </div>
            )}

            <div className="drawer-foot">Offline-режим · Профиль не требует аккаунт Microsoft</div>
          </aside>
        </>
      )}
    </div>
  );
}
