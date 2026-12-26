import { Download, RefreshCw, X } from "lucide-react";
import type { UpdateEvent } from "@shared/types";

interface UpdateBannerProps {
  event: UpdateEvent;
  onUpdate: () => void;
  onDismiss: () => void;
}

/** Non-blocking self-update notification banner. */
export function UpdateBanner({ event, onUpdate, onDismiss }: UpdateBannerProps) {
  let text: string;
  switch (event.state) {
    case "available":
      text = `Доступна версия ${event.version}`;
      break;
    case "downloading":
      text = `Загрузка обновления${event.percent !== undefined ? ` · ${event.percent}%` : "…"}`;
      break;
    case "downloaded":
      text = "Обновление загружено, перезапуск…";
      break;
    case "error":
      text = event.message;
      break;
  }

  return (
    <section className={`update-banner update-${event.state}`} role="status" aria-live="polite">
      <span className="update-icon" aria-hidden="true">
        {event.state === "available" ? (
          <Download size={15} />
        ) : event.state === "downloading" ? (
          <RefreshCw size={15} className="spin" />
        ) : null}
      </span>
      <span className="update-text">{text}</span>
      {event.state === "downloading" && event.percent !== undefined && (
        <span className="update-progress" aria-hidden="true">
          <span style={{ width: `${Math.max(2, Math.min(100, event.percent))}%` }} />
        </span>
      )}
      {event.state === "available" && (
        <button type="button" className="banner-primary small" onClick={onUpdate}>
          Обновить
        </button>
      )}
      <button type="button" className="banner-close" onClick={onDismiss} aria-label="Скрыть уведомление об обновлении">
        <X size={14} aria-hidden="true" />
      </button>
    </section>
  );
}
