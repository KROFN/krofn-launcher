import { useEffect, useState, type CSSProperties } from "react";
import { ClipboardCopy, FileText, HardDrive, ShieldCheck, X } from "lucide-react";
import type { Settings } from "@shared/types";
import { MAX_RAM_MB, MIN_RAM_MB } from "@shared/types";
import type { CatalogInfo, Diagnostics } from "../view-model";

interface SettingsDrawerProps {
  open: boolean;
  onClose: () => void;
  settings: Settings | null;
  diagnostics: Diagnostics | null;
  catalogInfo: CatalogInfo | null;
  selectedPackName: string | null;
  busy: boolean;
  gameRunning: boolean;
  collectingLogs: boolean;
  onRamChange: (ramMb: number) => void;
  onRepair: () => void;
  onCollectLogs: () => void;
}

const SLIDER_STEP = 512;

function formatGb(ramMb: number): string {
  const gb = ramMb / 1024;
  return Number.isInteger(gb) ? `${gb} ГБ` : `${gb.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} ГБ`;
}

/**
 * Right-side glass drawer. Rendered permanently so open/close is a pure CSS
 * transform transition; inert (pointer-events + aria-hidden) while closed.
 */
export function SettingsDrawer({
  open,
  onClose,
  settings,
  diagnostics,
  catalogInfo,
  selectedPackName,
  busy,
  gameRunning,
  collectingLogs,
  onRamChange,
  onRepair,
  onCollectLogs,
}: SettingsDrawerProps) {
  // Visual slider value updates locally during the drag; the (disk) save is
  // committed on release / keyboard so a single drag does not spam settings.json.
  const [ramVisual, setRamVisual] = useState<number>(settings?.ramMb ?? 4096);
  const [ramDraft, setRamDraft] = useState<string>(settings ? String(settings.ramMb) : "4096");

  useEffect(() => {
    if (settings) {
      setRamVisual(settings.ramMb);
      setRamDraft(String(settings.ramMb));
    }
  }, [settings?.ramMb]); // eslint-disable-line react-hooks/exhaustive-deps

  const ramMb = settings?.ramMb ?? 4096;
  const fillPercent = ((ramVisual - MIN_RAM_MB) / (MAX_RAM_MB - MIN_RAM_MB)) * 100;

  const commitDraft = () => {
    const parsed = Number.parseInt(ramDraft, 10);
    if (!Number.isFinite(parsed)) {
      setRamDraft(String(ramMb));
      return;
    }
    const clamped = Math.min(MAX_RAM_MB, Math.max(MIN_RAM_MB, parsed));
    setRamDraft(String(clamped));
    if (clamped !== ramMb) onRamChange(clamped);
  };

  const commitSlider = () => {
    if (ramVisual !== ramMb) onRamChange(ramVisual);
    setRamDraft(String(ramVisual));
  };

  return (
    <>
      <div
        className={`drawer-backdrop ${open ? "open" : ""}`}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        className={`drawer ${open ? "open" : ""}`}
        role="dialog"
        aria-label="Настройки"
        aria-hidden={!open}
      >
        <div className="drawer-head">
          <span className="drawer-title">Настройки</span>
          <button type="button" className="ghost-icon" onClick={onClose} aria-label="Закрыть настройки" tabIndex={open ? 0 : -1}>
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="drawer-scroll" tabIndex={open ? 0 : -1}>
          <section className="drawer-group">
            <div className="drawer-label-row">
              <span className="drawer-label">Память для игры</span>
              <span className="drawer-value">{formatGb(ramVisual)}</span>
            </div>
            <input
              type="range"
              className="ram-slider"
              min={MIN_RAM_MB}
              max={MAX_RAM_MB}
              step={SLIDER_STEP}
              value={ramVisual}
              style={{ "--ram-fill": `${fillPercent}%` } as CSSProperties}
              onChange={(event) => setRamVisual(Number(event.currentTarget.value))}
              onPointerUp={commitSlider}
              onKeyUp={commitSlider}
              aria-label="Память для игры, мегабайты"
              tabIndex={open ? 0 : -1}
            />
            <div className="ram-precise">
              <label className="ram-precise-label" htmlFor="ram-input">
                Точное значение
              </label>
              <div className="ram-input-wrap">
                <input
                  id="ram-input"
                  className="ram-input"
                  inputMode="numeric"
                  value={ramDraft}
                  onChange={(event) => setRamDraft(event.currentTarget.value.replace(/[^\d]/g, ""))}
                  onBlur={commitDraft}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                  }}
                  tabIndex={open ? 0 : -1}
                />
                <span className="ram-unit">МБ</span>
              </div>
              <span className="ram-range-hint">
                {MIN_RAM_MB / 1024}–{MAX_RAM_MB / 1024} ГБ
              </span>
            </div>
          </section>

          <section className="drawer-group">
            <span className="drawer-label">Файлы</span>
            <button type="button" className="drawer-btn" onClick={() => void window.krofn.openDataFolder()} tabIndex={open ? 0 : -1}>
              <HardDrive size={15} aria-hidden="true" />
              Папка данных
            </button>
            <button type="button" className="drawer-btn" onClick={() => void window.krofn.openLogs()} tabIndex={open ? 0 : -1}>
              <FileText size={15} aria-hidden="true" />
              Логи лаунчера
            </button>
            <button
              type="button"
              className="drawer-btn"
              onClick={onCollectLogs}
              disabled={collectingLogs}
              tabIndex={open ? 0 : -1}
            >
              <ClipboardCopy size={15} aria-hidden="true" />
              {collectingLogs ? "Сбор логов…" : "Собрать логи"}
            </button>
          </section>

          {selectedPackName && (
            <section className="drawer-group">
              <span className="drawer-label">Обслуживание</span>
              <button
                type="button"
                className="drawer-btn"
                onClick={onRepair}
                disabled={busy || gameRunning}
                tabIndex={open ? 0 : -1}
              >
                <ShieldCheck size={15} aria-hidden="true" />
                Проверить и восстановить «{selectedPackName}»
              </button>
            </section>
          )}

          {diagnostics && (
            <section className="drawer-group diag">
              <span className="drawer-label">Диагностика</span>
              <div className="diag-row">
                <span className="diag-key">Версия</span>
                <span>
                  {diagnostics.appVersion} · Electron {diagnostics.electronVersion}
                </span>
              </div>
              <div className="diag-row">
                <span className="diag-key">Данные</span>
                <span className="diag-path" title={diagnostics.dataDir}>
                  {diagnostics.dataDir}
                </span>
              </div>
              <div className="diag-row">
                <span className="diag-key">Каталог</span>
                <span className="diag-path" title={diagnostics.catalogUrl}>
                  {diagnostics.catalogUrl}
                </span>
              </div>
              {catalogInfo?.source && (
                <div className="diag-row">
                  <span className="diag-key">Источник</span>
                  <span>
                    {catalogInfo.source === "network"
                      ? "сеть"
                      : catalogInfo.source === "cache"
                        ? `кэш${catalogInfo.fetchedAt ? ` · ${new Date(catalogInfo.fetchedAt).toLocaleString("ru-RU")}` : ""}`
                        : "нет"}
                  </span>
                </div>
              )}
            </section>
          )}
        </div>

        <div className="drawer-foot">Offline-режим · Аккаунт Microsoft не требуется</div>
      </aside>
    </>
  );
}
