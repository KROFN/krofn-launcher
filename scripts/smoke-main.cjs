// Wrapper executed by scripts/smoke.mjs: reads env and calls the bundled flows.
const { runSmoke, runForgeSmoke } = require("./smoke-bundle.cjs");
const root = process.env["KROFN_SMOKE_ROOT"];
const skipLaunch = process.env["KROFN_SMOKE_NO_LAUNCH"] === "1";
const forgeOnly = process.env["KROFN_SMOKE_FORGE"] === "1";
if (!root) {
  console.error("KROFN_SMOKE_ROOT is not set");
  process.exit(1);
}
const log = (line) => console.log(line);
const flow = forgeOnly
  ? runForgeSmoke({ root, log }).then((r) => ({ forgeVersionId: r.versionId }))
  : runSmoke({ root, skipLaunch, log }).then((r) => ({ ...r }));

flow
  .then((result) => {
    console.log("\nSMOKE OK:", JSON.stringify(result, null, 2));
    process.exit(0);
  })
  .catch((error) => {
    console.error("\nSMOKE FAILED:", error instanceof Error ? error.stack ?? error.message : String(error));
    process.exit(1);
  });
