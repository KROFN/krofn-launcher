// Pack card covers are rendered as deterministic CSS gradients — no image
// assets needed for now. Each pack id maps to one of six restrained dark
// variants (warm slate family, subtle sheen), so the same pack always shows
// the same artwork. When real covers arrive, replace `gradientFor` with an
// image lookup and keep the .cover-fade overlay for text readability.

import { hashString } from "./view-model";

const GRADIENTS = [
  // ember amber
  "radial-gradient(120% 90% at 26% 14%, rgba(240, 184, 77, 0.18), transparent 46%), linear-gradient(158deg, #4a3520 0%, #1a140d 52%, #0d1015 100%)",
  // pine teal
  "radial-gradient(120% 90% at 72% 12%, rgba(120, 200, 178, 0.12), transparent 44%), linear-gradient(158deg, #26453f 0%, #111c1a 52%, #0d1015 100%)",
  // dusk violet
  "radial-gradient(120% 90% at 30% 16%, rgba(178, 152, 220, 0.12), transparent 44%), linear-gradient(158deg, #3a3156 0%, #171420 52%, #0d1015 100%)",
  // deep slate blue
  "radial-gradient(120% 90% at 68% 14%, rgba(140, 180, 224, 0.12), transparent 44%), linear-gradient(158deg, #29405a 0%, #121a24 52%, #0d1015 100%)",
  // moss green
  "radial-gradient(120% 90% at 28% 12%, rgba(196, 216, 130, 0.11), transparent 44%), linear-gradient(158deg, #3a4a2a 0%, #161c10 52%, #0d1015 100%)",
  // ember rose
  "radial-gradient(120% 90% at 70% 16%, rgba(224, 152, 168, 0.11), transparent 44%), linear-gradient(158deg, #4d2e3c 0%, #1c1216 52%, #0d1015 100%)",
];

export function gradientFor(packId: string): string {
  return GRADIENTS[hashString(packId) % GRADIENTS.length] ?? GRADIENTS[0]!;
}
