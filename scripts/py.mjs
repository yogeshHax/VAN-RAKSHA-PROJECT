/**
 * Cross-platform Python runner.
 * Prefers the project virtual environment (backend/.venv) so pipeline and service commands work
 * on Windows and POSIX without activating anything.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const venv =
  process.platform === "win32"
    ? path.join("backend", ".venv", "Scripts", "python.exe")
    : path.join("backend", ".venv", "bin", "python");

let cmd;
if (fs.existsSync(venv)) cmd = venv;
else if (process.platform === "win32") cmd = "py";
else cmd = "python3";

const res = spawnSync(cmd, process.argv.slice(2), { stdio: "inherit" });
if (res.error) {
  console.error(`Failed to start ${cmd}: ${res.error.message}`);
  console.error("Create the analysis environment with: py -m venv backend/.venv && py -m pip install -r backend/requirements.txt");
  process.exit(1);
}
process.exit(res.status ?? 1);
