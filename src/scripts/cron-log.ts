#!/usr/bin/env ts-node

import { spawn } from "child_process";
import { createWriteStream, mkdirSync } from "fs";
import path from "path";

function timestamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

const logsDir = path.resolve(process.cwd(), "logs");
mkdirSync(logsDir, { recursive: true });

const logPath = path.join(logsDir, `cron-${timestamp()}.log`);
const logFile = createWriteStream(logPath);

const child = spawn("pnpm", ["cron"], { shell: true });

child.stdout.pipe(process.stdout);
child.stdout.pipe(logFile, { end: false });
child.stderr.pipe(process.stderr);
child.stderr.pipe(logFile, { end: false });

child.on("error", (err) => {
  console.error("[cron:log] Failed to start `pnpm cron`:", err);
  process.exit(1);
});

child.on("close", (code) => {
  console.log(`\n[cron:log] Wrote ${logPath}`);
  logFile.end(() => process.exit(code ?? 1));
});
