import bgUrl from "../assets/scenes/bg-dusk.svg";

/**
 * Static scenery: the locally bundled landscape plus two readability overlays.
 * No realtime filters and no animation here — the image is painted once and
 * compositor-cached (translateZ(0)), so window resize is the only repaint.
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
