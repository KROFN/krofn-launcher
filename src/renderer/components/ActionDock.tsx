import { Download, Play, RefreshCw, TriangleAlert, X } from "lucide-react";
import type { DockState, StatusLine } from "../view-model";

interface ActionDockProps {
  /** Dock mounts (with the enter animation) only when a pack is actionable. */
  visible: boolean;
  dockState: DockState;
  /** Play blocked (invalid nickname) while still showing the button. */
  disabled: boolean;
  updateVersion?: string;
  status: StatusLine | null;
  phaseLabel: string;
  error: string | null;
  infoText: string;
  onPlay: () => void;
  onCancel: () => void;
}

const BUTTON_LABEL: Record<"install" | "update" | "play", string> = {
  install: "Установить",
  update: "Обновить",
  play: "Играть",
};

/**
 * The single bottom action component with five states of identical height:
 * install / update / play buttons, the progress capsule, and the locked
 * "game running" capsule. Height never jumps between states.
 */
export function ActionDock({
  visible,
  dockState,
  disabled,
  updateVersion,
  status,
  phaseLabel,
  error,
  infoText,
  onPlay,
  onCancel,
}: ActionDockProps) {
  if (!visible) {
    return <div className="dock-spacer" aria-hidden="true" />;
  }

  return (
    <footer className="action-dock">
      {dockState === "progress" ? (
        <div className="dock-row">
          <div className="progress-capsule" role="status">
            <div className="progress-row">
              <span className="progress-phase">{phaseLabel}</span>
              <span className="progress-msg">{status?.text}</span>
              <span className="progress-num">
                {status?.bytes && <span className="progress-bytes">{status.bytes}</span>}
                {status?.percent !== undefined && (
                  <span className="progress-pct">{Math.round(status.percent)}%</span>
                )}
              </span>
            </div>
            <div className="progress-track" aria-hidden="true">
              <div
                className={`progress-fill ${status?.percent === undefined ? "indeterminate" : ""}`}
                style={
                  status?.percent !== undefined
                    ? { width: `${Math.max(2, Math.min(100, status.percent))}%` }
                    : undefined
                }
              />
            </div>
          </div>
          <button type="button" className="dock-cancel" title="Отменить" onClick={onCancel}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      ) : dockState === "running" ? (
        <div className="running-capsule" role="status">
          <span className="live-dot" aria-hidden="true" />
          <span className="running-text">Игра запущена</span>
          <span className="running-hint">Вернитесь после выхода</span>
        </div>
      ) : (
        <button
          type="button"
          className={`action-btn ${dockState === "play" ? "primary" : ""}`}
          onClick={onPlay}
          disabled={disabled}
        >
          {dockState === "install" && <Download size={17} aria-hidden="true" />}
          {dockState === "update" && <RefreshCw size={17} aria-hidden="true" />}
          {dockState === "play" && <Play size={17} aria-hidden="true" />}
          <span className="action-label">{BUTTON_LABEL[dockState]}</span>
          {dockState === "update" && updateVersion && <span className="ver-badge">v{updateVersion}</span>}
        </button>
      )}

      <div className={`dock-line ${error ? "has-error" : ""}`} role={error ? "alert" : undefined}>
        {error ? (
          <>
            <TriangleAlert size={13} aria-hidden="true" />
            <span className="dock-error-text">{error}</span>
          </>
        ) : (
          <span>{dockState === "progress" ? "" : infoText}</span>
        )}
      </div>
    </footer>
  );
}
