// Opens a link in the person's default browser.
import { spawn } from 'node:child_process';

export function openBrowser(url: string) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  const child = spawn(cmd as string, args as string[], { stdio: 'ignore', detached: true });
  // The tool also returns the link when the opener is missing or the host blocks it.
  child.on('error', (error) => console.error('Could not open the browser:', error.message));
  child.unref();
}
