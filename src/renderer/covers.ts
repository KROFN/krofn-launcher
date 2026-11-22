// Bundled cover scenes for pack cards. Assignment is deterministic per pack id,
// so the same pack always shows the same artwork — no network needed.

import coverForest from "./assets/scenes/covers/cover-forest.svg";
import coverCabin from "./assets/scenes/covers/cover-cabin.svg";
import coverLake from "./assets/scenes/covers/cover-lake.svg";
import { hashString } from "./view-model";

const COVERS = [coverForest, coverCabin, coverLake];

export function coverFor(packId: string): string {
  return COVERS[hashString(packId) % COVERS.length] ?? coverForest;
}
