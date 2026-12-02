import { execFile } from 'node:child_process';
import { readlink } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/**
 * The first Codex whose chats take a turn queued with `codex queue` (checked 2026-12: a 0.148.0 session leaves a queued
 * message waiting, a 0.149.0 one runs it). Any Codex with the command can queue it; it is the chat's own Codex that
 * has to be this new, so this is checked against the version Codex gives when it connects.
 */
export const QUEUE_SINCE = '0.149.0';

const parts = (v: string): number[] | null => {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};

/** Whether a Codex of this version can be sent questions from the map; null when the version isn't one to compare. */
export function takesQueuedTurns(version: string | undefined): boolean | null {
  const have = version ? parts(version) : null;
  const need = parts(QUEUE_SINCE)!;
  if (!have) return null;
  for (let i = 0; i < 3; i++) if (have[i] !== need[i]) return have[i]! > need[i]!;
  return true;
}

/**
 * The Codex that started this server, found by going up from this process to its parents: it runs the chat, so it is
 * the one CLI sure to match it, even when the `codex` on PATH is another, older install. Not looked for on Windows.
 */
async function launchingCodex(): Promise<string | null> {
  if (process.platform === 'win32') return null;
  let pid = process.ppid;
  try {
    for (let i = 0; i < 8 && pid > 1; i++) {
      const { stdout } = await run('ps', ['-o', 'ppid=,comm=', '-p', String(pid)], { timeout: 2000 });
      const m = /^\s*(\d+)\s+(.+)$/.exec(stdout.trim());
      if (!m) return null;
      // macOS gives the full path; Linux only a short name, so its executable is read from /proc.
      const exe = process.platform === 'linux' ? await readlink(`/proc/${pid}/exe`).catch(() => m[2]!) : m[2]!;
      if (path.isAbsolute(exe) && path.basename(exe) === 'codex') return exe;
      pid = Number(m[1]);
    }
  } catch {
    // No `ps`: fall back to the installs below.
  }
  return null;
}

/** A Codex CLI that has `codex queue`: the one running the chat first, then PATH's, then the desktop app's. */
export async function findQueueCommand(): Promise<string | null> {
  const candidates = [await launchingCodex(), 'codex'];
  if (process.platform === 'darwin') candidates.push('/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex');
  for (const command of new Set(candidates)) {
    if (!command) continue;
    try {
      await run(command, ['help', 'queue'], { timeout: 5000 });
      return command;
    } catch {
      // Try the next installed binary.
    }
  }
  return null;
}

export async function queueRequest(command: string, thread: string, ticket: string): Promise<void> {
  await run(command, ['queue', '--thread', thread, '--message',
    `Illuminate has a request from the map. Call illuminate_next with ticket "${ticket}". Complete the request through illuminate_submit. The answer belongs on the map.`],
    { timeout: 15000 });
}
