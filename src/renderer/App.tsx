import { useCallback, useEffect, useMemo, useState } from "react";
import { LoaderCircle } from "lucide-react";
import type {
  CatalogPackEntry,
  CrashEvent,
  DiagnosticsResult,
  GameState,
  ProgressEvent,
  Settings,
  UpdateEvent,
} from "@shared/types";
import { isValidNickname } from "@shared/types";
import { BackgroundScene } from "./components/BackgroundScene";
import { TopBar, type CatalogStatusChip } from "./components/TopBar";
import { NicknameField } from "./components/NicknameField";
import { PackCarousel } from "./components/PackCarousel";
import { ActionDock } from "./components/ActionDock";
import { CatalogStateCard } from "./components/CatalogStateCard";
import { SettingsDrawer } from "./components/SettingsDrawer";
import { CrashBanner } from "./components/CrashBanner";
import { UpdateBanner } from "./components/UpdateBanner";
import {
  isBusy,
  PHASE_LABEL,
  runStateFromGame,
  type CatalogInfo,
  type Diagnostics,
  type DockState,
  type RunState,
  type StatusLine,
} from "./view-model";

const NICKNAME_HINT = "Ник: 3–16 символов, латиница, цифры и _";
const NICKNAME_REQUIRED = "Сначала введите никнейм";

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
  const [attemptedPlayWithEmptyNick, setAttemptedPlayWithEmptyNick] = useState(false);
  const [crash, setCrash] = useState<CrashEvent | null>(null);
  const [crashLogsBusy, setCrashLogsBusy] = useState(false);
  const [crashLogsResult, setCrashLogsResult] = useState<DiagnosticsResult | null>(null);
  const [collectingLogs, setCollectingLogs] = useState(false);
  const [logsNotice, setLogsNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [updateEvent, setUpdateEvent] = useState<UpdateEvent | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);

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
    } catch (ipcError) {
      // IPC-level failure: surface it instead of leaving the UI silently empty.
      setPacks([]);
      setCatalogError(ipcError instanceof Error ? ipcError.message : String(ipcError));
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

  const collectLogs = useCallback(async (packId: string | undefined, source: "crash" | "top") => {
    if (source === "crash") setCrashLogsBusy(true);
    else setCollectingLogs(true);
    try {
      const result = await window.krofn.collectLogs(packId);
      if (source === "crash") {
        setCrashLogsResult(result);
      } else {
        setLogsNotice({
          ok: result.ok,
          text: result.ok
            ? `Ссылка на логи скопирована: ${result.url}`
            : `Не удалось отправить онлайн (${result.error}). Отчёт сохранён: ${result.filePath}`,
        });
      }
    } catch (collectError) {
      const message = collectError instanceof Error ? collectError.message : String(collectError);
      if (source === "crash") {
        setCrashLogsResult({ ok: false, filePath: "", error: message });
      } else {
        setLogsNotice({ ok: false, text: `Не удалось собрать логи: ${message}` });
      }
    } finally {
      if (source === "crash") setCrashLogsBusy(false);
      else setCollectingLogs(false);
    }
  }, []);

  useEffect(() => {
    if (!logsNotice) return;
    const timer = window.setTimeout(() => setLogsNotice(null), 10_000);
    return () => window.clearTimeout(timer);
  }, [logsNotice]);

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
    const offCrash = window.krofn.onCrash((event: CrashEvent) => {
      setCrash(event);
      setCrashLogsResult(null);
      setCrashLogsBusy(false);
    });
    const offUpdate = window.krofn.onUpdateEvent((event: UpdateEvent) => {
      setUpdateEvent(event);
      setUpdateDismissed(false);
    });
    return () => {
      offProgress();
      offGame();
      offCrash();
      offUpdate();
    };
  }, [refreshCatalog, loadDiagnostics]);

  const busy = isBusy(run);

  // Arrow-key carousel navigation — skipped while typing in an input or when
  // the settings drawer is open.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && settingsOpen) {
        setSettingsOpen(false);
        return;
      }
      if (settingsOpen || busy || packs.length < 2) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const active = document.activeElement as HTMLElement | null;
      if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)) return;
      const index = packs.findIndex((pack) => pack.id === selectedPackId);
      const next = packs[index + (event.key === "ArrowLeft" ? -1 : 1)];
      if (next) {
        event.preventDefault();
        void onSelectPack(next.id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsOpen, busy, packs, selectedPackId]);

  const selectedPack = useMemo(() => packs.find((pack) => pack.id === selectedPackId) ?? null, [packs, selectedPackId]);
  const selectedInstalled = selectedPack ? installedVersions[selectedPack.id] ?? null : null;
  const hasUpdate = Boolean(selectedPack && selectedInstalled && selectedPack.latestVersion !== selectedInstalled);
  const nicknameError = useMemo(() => {
    if (nicknameDraft.trim().length === 0) {
      return attemptedPlayWithEmptyNick ? NICKNAME_REQUIRED : null;
    }
    return isValidNickname(nicknameDraft.trim()) ? null : NICKNAME_HINT;
  }, [nicknameDraft, attemptedPlayWithEmptyNick]);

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
    if (nicknameDraft.trim().length === 0) {
      setAttemptedPlayWithEmptyNick(true);
      return;
    }
    const saved = nicknameDirty ? await saveNickname(nicknameDraft) : settings;
    if (!saved || !saved.nickname) {
      setError("Введите корректный ник: 3–16 символов, латиница, цифры и _");
      return;
    }
    setError(null);
    setCrash(null);
    setCrashLogsResult(null);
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
    setCrash(null);
    setCrashLogsResult(null);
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

  const dockState: DockState = useMemo(() => {
    if (busy) return "progress";
    if (run === "running") return "running";
    if (!selectedPack) return "play";
    if (hasUpdate) return "update";
    if (selectedInstalled) return "play";
    return "install";
  }, [busy, run, selectedPack, selectedInstalled, hasUpdate]);

  const catalogChip: CatalogStatusChip = useMemo(() => {
    if (catalogInfo?.source === "network" && !catalogInfo.failure) {
      return { dot: "ok", label: "Каталог · GitHub" };
    }
    if (catalogInfo?.source === "cache") {
      return {
        dot: "warn",
        label: "Каталог · сохранённая копия",
        hint: [
          catalogInfo.fetchedAt ? `Копия от ${new Date(catalogInfo.fetchedAt).toLocaleString("ru-RU")}` : null,
          catalogInfo.failure?.message,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    }
    return { dot: "danger", label: "Каталог недоступен", hint: catalogInfo?.failure?.message ?? catalogError ?? undefined };
  }, [catalogInfo, catalogError]);

  if (!settings) {
    return (
      <div className="app">
        <BackgroundScene />
        <div className="boot">
          <LoaderCircle size={20} className="spin" aria-hidden="true" />
          <span>Загрузка…</span>
        </div>
      </div>
    );
  }

  const phaseLabel = PHASE_LABEL[status?.phase ?? "prepare"];
  const phaseBusy = busy;
  const infoText =
    status?.text === "Игра закрыта" || status?.text?.startsWith("Игра завершилась")
      ? status.text
      : run === "idle" && status?.text
        ? status.text
        : "Готово к запуску";

  return (
    <div className="app">
      <BackgroundScene />
      <TopBar
        catalog={catalogChip}
        settingsOpen={settingsOpen}
        collectingLogs={collectingLogs}
        onCollectLogs={() => void collectLogs(selectedPack?.id, "top")}
        onToggleSettings={() => {
          setSettingsOpen((v) => !v);
          void loadDiagnostics();
        }}
      />

      <div className="banners-layer">
        {crash && (
          <CrashBanner
            crash={crash}
            busy={crashLogsBusy}
            result={crashLogsResult}
            onCopyLogs={() => void collectLogs(crash.packId, "crash")}
            onDismiss={() => {
              setCrash(null);
              setCrashLogsResult(null);
            }}
          />
        )}
        {updateEvent && !updateDismissed && (
          <UpdateBanner
            event={updateEvent}
            onUpdate={() => void window.krofn.startUpdate()}
            onDismiss={() => setUpdateDismissed(true)}
          />
        )}
        {logsNotice && (
          <div className={`logs-toast ${logsNotice.ok ? "ok" : "warn"}`} role="status">
            <span>{logsNotice.text}</span>
            <button type="button" className="banner-close" onClick={() => setLogsNotice(null)} aria-label="Скрыть уведомление">
              ×
            </button>
          </div>
        )}
      </div>

      <main className="content">
        <NicknameField
          value={nicknameDraft}
          error={nicknameError}
          onChange={(value) => {
            setNicknameDraft(value);
            setNicknameDirty(true);
            setAttemptedPlayWithEmptyNick(false);
          }}
          onBlur={() => {
            if (nicknameDirty && nicknameDraft.trim().length > 0) void saveNickname(nicknameDraft);
          }}
        />

        <section className="carousel-zone" aria-label="Сборки">
          {catalogError ? (
            <CatalogStateCard
              kind="error"
              title="Каталог сборок недоступен"
              message={catalogError}
              refreshing={catalogRefreshing}
              onRetry={() => void refreshCatalog()}
            />
          ) : packs.length === 0 && !catalogRefreshing ? (
            <CatalogStateCard
              kind="empty"
              title="Пока нет ни одной сборки"
              message="Добавьте сборку через pack-cli — она появится здесь сразу после публикации каталога."
              refreshing={catalogRefreshing}
              onRetry={() => void refreshCatalog()}
            />
          ) : packs.length === 0 ? (
            <div className="catalog-loading">
              <LoaderCircle size={18} className="spin" aria-hidden="true" />
              <span>Загружаем каталог…</span>
            </div>
          ) : (
            <PackCarousel
              packs={packs}
              selectedPackId={selectedPackId}
              installedVersions={installedVersions}
              busy={busy}
              run={run}
              runningPackId={runningPackId}
              onSelectPack={(packId) => void onSelectPack(packId)}
            />
          )}
        </section>

        {selectedPack && packs.length > 0 && !catalogError && (
          <p className="pack-caption">{selectedPack.description}</p>
        )}

        <ActionDock
          visible={Boolean(selectedPack) && packs.length > 0 && !catalogError}
          dockState={dockState}
          disabled={phaseBusy || run === "running" || !selectedPack || nicknameDraft.trim().length === 0 || Boolean(nicknameError)}
          updateVersion={hasUpdate && selectedPack ? selectedPack.latestVersion : undefined}
          status={status}
          phaseLabel={phaseLabel}
          error={error}
          infoText={infoText}
          onPlay={() => void onPlay()}
          onCancel={() => void onCancel()}
        />
      </main>

      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        diagnostics={diagnostics}
        catalogInfo={catalogInfo}
        selectedPackName={selectedPack?.name ?? null}
        busy={phaseBusy}
        gameRunning={run === "running"}
        collectingLogs={collectingLogs}
        onRamChange={(ramMb) => void onRamChange(ramMb)}
        onRepair={() => {
          setSettingsOpen(false);
          void onRepair();
        }}
        onCollectLogs={() => void collectLogs(selectedPack?.id, "top")}
      />
    </div>
  );
}
