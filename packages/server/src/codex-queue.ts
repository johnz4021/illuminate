import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Some desktop installations bundle a newer CLI than the one on PATH. */
export async function findQueueCommand(): Promise<string | null> {
  const candidates = ['codex'];
  if (process.platform === 'darwin') candidates.push('/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex');
  for (const command of candidates) {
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
