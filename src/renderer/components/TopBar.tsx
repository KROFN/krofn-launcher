import { FileText, LoaderCircle, Minus, Settings as SettingsIcon, X } from "lucide-react";

export interface CatalogStatusChip {
  dot: "ok" | "warn" | "danger";
  label: string;
  /** Optional tooltip with the full failure reason / fetched-at time. */
  hint?: string;
}

interface TopBarProps {
  catalog: CatalogStatusChip;
  settingsOpen: boolean;
  collectingLogs: boolean;
  onCollectLogs: () => void;
  onToggleSettings: () => void;
}

/**
 * Frameless-window chrome. The whole header strip is a drag region; the
 * buttons opt out explicitly. The catalog status doubles as the brand
 * subtitle required by the composition spec.
 */
export function TopBar({ catalog, settingsOpen, collectingLogs, onCollectLogs, onToggleSettings }: TopBarProps) {
  return (
    <header className="topbar">
      <div className="brand-block">
        <h1 className="brand">KraskovskeMine</h1>
        <span className="brand-rule" aria-hidden="true" />
        <span className={`brand-sub dot-${catalog.dot}`} title={catalog.hint}>
          {catalog.label}
        </span>
      </div>

      <div className="window-chrome">
        <button
          type="button"
          className="logs-btn"
          title="Собрать логи и скопировать ссылку"
          onClick={onCollectLogs}
          disabled={collectingLogs}
        >
          {collectingLogs ? (
            <LoaderCircle size={15} className="spin" aria-hidden="true" />
          ) : (
            <FileText size={15} aria-hidden="true" />
          )}
          <span>Собрать логи</span>
        </button>
        <button
          type="button"
          className={`settings-btn ${settingsOpen ? "is-open" : ""}`}
          title="Настройки"
          aria-label="Настройки"
          aria-expanded={settingsOpen}
          onClick={onToggleSettings}
        >
          <SettingsIcon size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="chrome-btn"
          title="Свернуть"
          aria-label="Свернуть"
          onClick={() => void window.krofn.windowMinimize()}
        >
          <Minus size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="chrome-btn chrome-close"
          title="Закрыть"
          aria-label="Закрыть"
          onClick={() => void window.krofn.windowClose()}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}
