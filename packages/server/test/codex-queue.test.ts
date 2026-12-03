// Which Codex can be sent questions from the map: a chat's own Codex has to be new enough to run a queued turn.
import { describe, expect, it } from 'vitest';
import { QUEUE_SINCE, takesQueuedTurns, windowsCommand } from '../src/hosts/codex-queue';

describe('which Codex takes queued turns', () => {
  it('is 0.149.0 or later, from the version Codex gives when it connects', () => {
    expect(QUEUE_SINCE).toBe('0.149.0');
    expect(takesQueuedTurns('0.139.0')).toBe(false);
    expect(takesQueuedTurns('0.148.0')).toBe(false);
    expect(takesQueuedTurns('0.149.0')).toBe(true);
    expect(takesQueuedTurns('0.173.0')).toBe(true);
    expect(takesQueuedTurns('0.171.0-alpha.13.2')).toBe(true);
    expect(takesQueuedTurns('1.0.0')).toBe(true);
  });

  it('leaves a version it can\'t read to the search for a CLI', () => {
    expect(takesQueuedTurns('0')).toBeNull();
    expect(takesQueuedTurns(undefined)).toBeNull();
  });
});

describe('finding Codex on Windows', () => {
  const npm = 'C:\\Users\\sam\\AppData\\Roaming\\npm';
  // What npm's cmd-shim writes for `npm i -g @openai/codex`.
  const npmShim = [
    '@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', '',
    'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ') ELSE (', '  SET "_prog=node"', '  SET PATHEXT=%PATHEXT:;.JS;=;%', ')', '',
    'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*',
  ].join('\r\n');

  it('runs npm\'s codex.cmd as the script it starts, since Node won\'t run a .cmd', () => {
    expect(windowsCommand(`${npm}\\codex.cmd`, npmShim)).toBe(`${npm}\\node_modules\\@openai\\codex\\bin\\codex.js`);
  });

  it('follows a shim that points elsewhere, and falls back to where npm puts it', () => {
    const pnpm = '@SETLOCAL\r\n@IF EXIST "%~dp0\\node.exe" (\r\n  "%~dp0\\node.exe"  "%~dp0\\..\\global\\5\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n)';
    expect(windowsCommand('C:\\pnpm\\codex.CMD', pnpm)).toBe('C:\\global\\5\\node_modules\\@openai\\codex\\bin\\codex.js');
    expect(windowsCommand(`${npm}\\codex.cmd`, null)).toBe(`${npm}\\node_modules\\@openai\\codex\\bin\\codex.js`);
  });

  it('runs an .exe as it is, and skips the shell scripts', () => {
    expect(windowsCommand('C:\\Program Files\\Codex\\codex.exe', null)).toBe('C:\\Program Files\\Codex\\codex.exe');
    expect(windowsCommand(`${npm}\\codex`, null)).toBeNull();
    expect(windowsCommand(`${npm}\\codex.ps1`, null)).toBeNull();
  });
});
