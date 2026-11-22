import { PackageOpen, RefreshCw, TriangleAlert } from "lucide-react";

interface CatalogStateCardProps {
  kind: "error" | "empty";
  title: string;
  message: string;
  refreshing?: boolean;
  onRetry?: () => void;
}

/** Centered glass state card for catalog failures / empty catalog. */
export function CatalogStateCard({ kind, title, message, refreshing, onRetry }: CatalogStateCardProps) {
  return (
    <div className={`state-glass state-${kind}`}>
      {kind === "error" ? (
        <TriangleAlert size={22} className="state-icon" aria-hidden="true" />
      ) : (
        <PackageOpen size={22} className="state-icon" aria-hidden="true" />
      )}
      <h2 className="state-title">{title}</h2>
      <p className="state-text">{message}</p>
      {onRetry && (
        <button type="button" className="retry-btn" onClick={onRetry} disabled={refreshing}>
          <RefreshCw size={14} className={refreshing ? "spin" : ""} aria-hidden="true" />
          Обновить список
        </button>
      )}
    </div>
  );
}
