import { useCallback, useEffect, useMemo, useState } from "react";
import type { CatalogPackEntry, GameState, ProgressEvent, Settings } from "@shared/types";

type RunState = "idle" | "checking" | "installing" | "launching" | "running" | "error";

/** States that keep the UI busy (controls disabled). */
const BUSY_STATES: readonly RunState[] = ["checking", "installing", "launching"];

interface StatusLine {
  text: string;
  percent?: number;
  bytes?: string;
}

const RAM_CHOICES_MB = [2048, 4096, 6144, 8192, 12288, 16384];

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

export function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [nicknameDraft, setNicknameDraft] = useState("");
  const [nicknameDirty, setNicknameDirty] = useState(false);
  const [packs, setPacks] = useState<CatalogPackEntry[]>([]);
  const [catalogInfo, setCatalogInfo] = useState<{
    source: string;
    fetchedAt?: string;
    failure?: { kind: string; message: string };
  } | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogRefreshing, setCatalogRefreshing] = useState(false);
  const [selectedPackId, setSelectedPackId] = useState<string | null>(null);
  const [installedVersions, setInstalledVersions] = useState<Record<string, string | null>>({});
  const [run, setRun] = useState<RunState>("idle");
  const [runningPackId, setRunningPackId] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState<StatusLine | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);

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
      setSelectedPackId((current) => current ?? catalog.packs[0]?.id ?? null);
      // Load install state for each pack (best-effort).
      for (const pack of catalog.packs) {
        void window.krofn
          .getPackStatus(pack.id)
          .then((status) => {
            setInstalledVersions((current) => ({ ...current, [pack.id]: status.installedVersion }));
          })
          .catch(() => undefined);
      }
    } finally {
      setCatalogRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void window.krofn.getSettings().then((loaded) => {
      setSettings(loaded);
      setNicknameDraft(loaded.nickname);
      setSelectedPackId((current) => current ?? loaded.selectedPackId);
    });
    void refreshCatalog();

    const offProgress = window.krofn.onProgress((event: ProgressEvent) => {
      setStatus({ text: event.message, percent: event.percent, bytes: event.bytes });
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
      }
      if (state.state === "running") {
        setError(null);
        setStatus({ text: "Minecraft запущен" });
      }
      if (state.state === "running" || state.state === "stopped") {
        void window.krofn.getPackStatus(state.packId).then((status) => {
          setInstalledVersions((current) => ({ ...current, [state.packId]: status.installedVersion }));
        });
      }
    });
    return () => {
      offProgress();
      offGame();
    };
  }, [refreshCatalog]);

  const busy = BUSY_STATES.includes(run);
  const selectedPack = useMemo(() => packs.find((pack) => pack.id === selectedPackId) ?? null, [packs, selectedPackId]);

  const saveNickname = async (value: string) => {
    const saved = await window.krofn.saveSettings({ nickname: value }).catch((error: Error) => {
      setError(error.message);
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
      setError("Введите корректный ник (3–16 символов: латиница, цифры, _).");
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

  const playLabel = useMemo(() => {
    if (run === "running") return runningPackId === selectedPackId ? "ИГРА ЗАПУЩЕНА" : "ИГРА ЗАПУЩЕНА (ДРУГАЯ СБОРКА)";
    if (run === "launching") return "ЗАПУСК…";
    if (run === "installing") return "УСТАНОВКА…";
    if (run === "checking") return "ПРОВЕРКА…";
    if (selectedPack && installedVersions[selectedPack.id]) return "ИГРАТЬ";
    if (selectedPack) return "УСТАНОВИТЬ И ИГРАТЬ";
    return "ИГРАТЬ";
  }, [run, runningPackId, selectedPack, selectedPackId, installedVersions]);

  const ramLabel = settings ? `${Math.round(settings.ramMb / 1024)} ГБ` : "";

  if (!settings) {
    return <div className="loading">Загрузка…</div>;
  }

  return (
    <div className="app">
      <header className="header">
        <span className="brand">KROFN LAUNCHER</span>
        <button className="icon-button" title="Настройки" onClick={() => setShowSettings((value) => !value)}>
          ⚙
        </button>
      </header>

      {showSettings && (
        <section className="settings-panel">
          <label className="settings-row">
            <span>Память:</span>
            <select
              value={settings.ramMb}
              onChange={async (event) => {
                const ramMb = Number(event.target.value);
                const saved = await window.krofn.saveSettings({ ramMb }).catch((e: Error) => {
                  setError(e.message);
                  return null;
                });
                if (saved) setSettings(saved);
              }}
            >
              {RAM_CHOICES_MB.map((ramMb) => (
                <option key={ramMb} value={ramMb}>
                  {Math.round(ramMb / 1024)} ГБ
                </option>
              ))}
            </select>
          </label>
          <div className="settings-row">
            <button onClick={() => void window.krofn.openLogs()}>Открыть логи</button>
            {selectedPack && (
              <button onClick={() => void window.krofn.openInstanceFolder(selectedPack.id)}>Папка сборки</button>
            )}
            <button onClick={onRepair} disabled={busy || run === "running" || !selectedPack}>
              Проверить и восстановить
            </button>
          </div>
          <div className="settings-note">Каталог: {settings.catalogUrl}</div>
        </section>
      )}

      <section className="nickname-row">
        <label htmlFor="nickname">Никнейм:</label>
        <input
          id="nickname"
          value={nicknameDraft}
          maxLength={16}
          placeholder="Krofne"
          onChange={(event) => {
            setNicknameDraft(event.target.value);
            setNicknameDirty(true);
          }}
          onBlur={() => {
            if (nicknameDirty && nicknameDraft.trim().length > 0) void saveNickname(nicknameDraft);
          }}
        />
      </section>

      <section className="packs">
        <div className="packs-header">
          <h2>Сборка</h2>
          <button
            className="icon-button"
            title="Обновить каталог"
            onClick={() => void refreshCatalog()}
            disabled={catalogRefreshing || busy}
          >
            ⟳
          </button>
        </div>
        {catalogError && (
          <div className="catalog-error">
            <span>{catalogError}</span>
            <button onClick={() => void refreshCatalog()} disabled={catalogRefreshing}>
              Повторить
            </button>
          </div>
        )}
        {packs.length === 0 && !catalogError && <div className="catalog-empty">Сборки не найдены.</div>}
        {catalogInfo?.source === "cache" && packs.length > 0 && (
          <div className="catalog-warning">
            Показана сохранённая копия каталога{catalogInfo.fetchedAt ? ` от ${new Date(catalogInfo.fetchedAt).toLocaleString()}` : ""}
            {catalogInfo.failure ? `. Обновление не удалось: ${catalogInfo.failure.kind === "network" ? "нет соединения" : "ошибка сервера"}` : ""}.
          </div>
        )}
        {packs.map((pack) => {
          const installed = installedVersions[pack.id];
          const isSelected = pack.id === selectedPackId;
          const isRunning = runningPackId === pack.id && run === "running";
          return (
            <button
              key={pack.id}
              className={`pack-card ${isSelected ? "selected" : ""} ${isRunning ? "running" : ""}`}
              onClick={() => void onSelectPack(pack.id)}
              disabled={busy}
            >
              <span className="pack-name">{pack.name}</span>
              <span className="pack-meta">{pack.description}</span>
              <span className="pack-meta">
                {installed ? `v${installed} · установлена` : `v${pack.latestVersion} · не установлена`}
                {catalogInfo?.source === "cache" ? " · кэш" : ""}
              </span>
            </button>
          );
        })}
      </section>

      <section className="play-area">
        <button
          className="play-button"
          onClick={onPlay}
          disabled={busy || run === "running" || !selectedPack || nicknameDraft.trim().length === 0}
        >
          {playLabel}
        </button>
        {busy && (
          <>
            {status?.percent !== undefined && (
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${Math.max(2, Math.min(100, status.percent))}%` }} />
              </div>
            )}
            <button className="cancel-button" onClick={onCancel}>
              Отменить
            </button>
          </>
        )}
        <div className="status-line">
          {status?.text ?? error ?? `Память: ${ramLabel}`}
          {status?.bytes ? ` · ${status.bytes}` : ""}
        </div>
        {error && <div className="error-line">{error}</div>}
      </section>

      <footer className="footer">
        Файлы: {settings.catalogUrl ? "каталог GitHub" : "—"} · Локальный профиль (offline-mode)
      </footer>
    </div>
  );
}
