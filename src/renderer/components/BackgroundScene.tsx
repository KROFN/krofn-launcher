import bgUrl from "@wallpaper";

/**
 * Static scenery: the wallpaper from the project root (`wallpaper.jpg`,
 * bundled at build time) plus two readability overlays. To re-skin the
 * launcher, replace that one file and rebuild. No realtime filters and no
 * animation here — the image is painted once and compositor-cached
 * (translateZ(0)), so window resize is the only repaint.
 */
export function BackgroundScene() {
  return (
    <div className="bg-scene" aria-hidden="true">
      <img className="bg-image" src={bgUrl} alt="" draggable={false} />
      <div className="bg-vignette" />
      <div className="bg-shade" />
    </div>
  );
}
