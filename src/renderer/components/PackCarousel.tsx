import { ChevronLeft, ChevronRight } from "lucide-react";
import type { CatalogPackEntry } from "@shared/types";
import { coverFor } from "../covers";
import { packBadge, type RunState } from "../view-model";

export const SLOT_WIDTH = 440;
export const SLOT_HEIGHT = 230;
const SLOT_GAP = 28;

interface PackCarouselProps {
  packs: CatalogPackEntry[];
  selectedPackId: string | null;
  installedVersions: Record<string, string | null>;
  busy: boolean;
  run: RunState;
  runningPackId?: string;
  onSelectPack: (packId: string) => void;
}

type PackCardProps = Omit<PackCarouselProps, "packs"> & {
  pack: CatalogPackEntry;
  index: number;
  active: boolean;
};

function PackCard({ pack, index, active, installedVersions, run, runningPackId, busy, onSelectPack }: PackCardProps) {
  const installed = installedVersions[pack.id] ?? null;
  const badge = packBadge(pack, installed, run === "running" && runningPackId === pack.id);
  return (
    <button
      type="button"
      className={`pack-card ${active ? "is-active" : "is-side"}`}
      style={{ left: index * (SLOT_WIDTH + SLOT_GAP), width: SLOT_WIDTH, height: SLOT_HEIGHT }}
      onClick={() => {
        if (!active) onSelectPack(pack.id);
      }}
      disabled={busy}
      tabIndex={active ? 0 : -1}
      aria-pressed={active}
    >
      <span className="pack-cover" aria-hidden="true">
        <img src={coverFor(pack.id)} alt="" draggable={false} />
      </span>
      <span className="cover-fade" aria-hidden="true" />

      <span className="pack-body">
        <span className="pack-name">{pack.name}</span>
        <span className="pack-pills">
          {pack.minecraftVersion && <span className="pill">{pack.minecraftVersion}</span>}
          {pack.loader && (
            <span className="pill">
              {pack.loader.type === "fabric" ? "Fabric" : "Forge"} {pack.loader.version}
            </span>
          )}
        </span>
      </span>

      <span className={`pack-badge badge-${badge.kind}`}>
        <span className="badge-dot" aria-hidden="true" />
        {badge.label}
      </span>
    </button>
  );
}

/**
 * Centered carousel. A single pack renders as a centered hero card with no
 * navigation chrome; multiple packs get side previews, arrows and dots.
 * Only transform/opacity animate — side cards never use backdrop-filter.
 */
export function PackCarousel({ packs, selectedPackId, installedVersions, busy, run, runningPackId, onSelectPack }: PackCarouselProps) {
  const selected = packs.findIndex((pack) => pack.id === selectedPackId);
  const selectedIndex = selected === -1 ? 0 : selected;
  const single = packs.length === 1;
  const center = selectedIndex * (SLOT_WIDTH + SLOT_GAP) + SLOT_WIDTH / 2;

  const step = (delta: number) => {
    const next = packs[selectedIndex + delta];
    if (next && !busy) onSelectPack(next.id);
  };

  return (
    <div className="carousel">
      <div className="carousel-viewport">
        <div
          className="carousel-track"
          style={{ width: packs.length * SLOT_WIDTH + (packs.length - 1) * SLOT_GAP, transform: `translate(${-center}px, -50%)` }}
        >
          {packs.map((pack, index) => (
            <PackCard
              key={pack.id}
              pack={pack}
              index={index}
              active={index === selectedIndex}
              selectedPackId={selectedPackId}
              installedVersions={installedVersions}
              busy={busy}
              run={run}
              runningPackId={runningPackId}
              onSelectPack={onSelectPack}
            />
          ))}
        </div>
      </div>

      {!single && (
        <>
          <button
            type="button"
            className="carousel-arrow left"
            aria-label="Предыдущая сборка"
            disabled={busy || selectedIndex === 0}
            onClick={() => step(-1)}
          >
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="carousel-arrow right"
            aria-label="Следующая сборка"
            disabled={busy || selectedIndex === packs.length - 1}
            onClick={() => step(1)}
          >
            <ChevronRight size={18} aria-hidden="true" />
          </button>
          <div className="carousel-dots" role="tablist" aria-label="Сборки">
            {packs.map((pack, index) => (
              <button
                key={pack.id}
                type="button"
                className={`carousel-dot ${index === selectedIndex ? "active" : ""}`}
                aria-label={pack.name}
                aria-current={index === selectedIndex}
                disabled={busy}
                onClick={() => onSelectPack(pack.id)}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
