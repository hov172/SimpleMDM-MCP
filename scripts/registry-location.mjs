import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Resolve existing parents even when the registry or its directory has yet to be created.
function canonical(path) {
  try {
    lstatSync(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return join(canonical(dirname(path)), basename(path));
  }
  return realpathSync.native(path);
}

export function registryLocationProblem(path) {
  try {
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) return "Choose the real file path instead of a symbolic link.";
    const full = canonical(resolve(path));
    const roots = [resolve("reports"), fileURLToPath(new URL("../reports", import.meta.url))];
    if (process.env.MCP_REPORTS_DIR) roots.push(resolve(process.env.MCP_REPORTS_DIR));
    for (const root of roots.map(canonical)) {
      const lower = full.toLowerCase();
      if (lower === root.toLowerCase() || lower.startsWith((root.endsWith(sep) ? root : root + sep).toLowerCase())) {
        if (resolve(path) === resolve("reports/fly-users.txt") && full === join(canonical(resolve("reports")), "fly-users.txt")) continue;
        return "Choose a registry file outside the reports directory.";
      }
    }
  } catch {
    return "Cannot verify the registry location. Choose an accessible directory outside reports.";
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const problem = registryLocationProblem(process.argv[2]);
  if (problem) { console.error(problem); process.exitCode = 1; }
}
