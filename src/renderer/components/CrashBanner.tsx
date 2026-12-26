import { Check, ClipboardCopy, TriangleAlert, X } from "lucide-react";
import type { CrashEvent, DiagnosticsResult } from "@shared/types";

interface CrashBannerProps {
  crash: CrashEvent;
  busy: boolean;
  result: DiagnosticsResult | null;
  onCopyLogs: () => void;
  onDismiss: () => void;
}

/** Prominent banner shown when Minecraft exits abnormally. */
export function CrashBanner({ crash, busy, result, onCopyLogs, onDismiss }: CrashBannerProps) {
  const subtitle =
    crash.code === null
      ? "Процесс игры аварийно завершился"
      : `Код выхода: ${crash.code}${crash.reason === "crash_report" ? " · обнаружен crash-report" : ""}`;

  return (
    <section className="crash-banner" role="alert" aria-live="assertive">
      <div className="crash-banner-icon" aria-hidden="true">
        <TriangleAlert size={20} />
      </div>
      <div className="crash-banner-body">
        <div className="crash-banner-title">Игра завершилась с ошибкой</div>
        <div className="crash-banner-sub">{subtitle}</div>
        {result && (
          <div className={`crash-banner-result ${result.ok ? "ok" : "fallback"}`}>
            {result.ok
              ? `Ссылка скопирована в буфер обмена: ${result.url}`
              : `Не удалось отправить онлайн (${result.error}). Отчёт сохранён: ${result.filePath}`}
          </div>
        )}
      </div>
      <div className="crash-banner-actions">
        <button type="button" className="banner-primary" onClick={onCopyLogs} disabled={busy}>
          {result?.ok ? <Check size={15} aria-hidden="true" /> : <ClipboardCopy size={15} aria-hidden="true" />}
          <span>{busy ? "Сбор логов…" : result?.ok ? "Ссылка скопирована" : "Скопировать ссылку на логи"}</span>
        </button>
        <button type="button" className="banner-close" onClick={onDismiss} aria-label="Скрыть сообщение об ошибке">
          <X size={15} aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
