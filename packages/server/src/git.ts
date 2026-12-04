// The little git illuminate needs: which commit a map was made from, and whether a file has uncommitted changes.
import { execFileSync } from 'node:child_process';

const git = (root: string, args: string[]): string | null => {
  try {
    return execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return null;
  }
};

export const headCommit = (root: string): string | null => git(root, ['rev-parse', 'HEAD']) || null;

/** True when git reports the file as modified, added or untracked. False outside a git repo. */
export const hasUncommittedChanges = (root: string, file: string): boolean => !!git(root, ['status', '--porcelain', '--', file]);

/**
 * The files (relative to `root`) that differ from `commit` now: changed since, uncommitted or untracked. Null when git
 * can't say (not a repo, or a commit it doesn't have).
 */
export const changedSince = (root: string, commit: string): Set<string> | null => {
  const diff = git(root, ['diff', '--name-only', '--relative', '-z', commit, '--', '.']);
  const untracked = git(root, ['ls-files', '--others', '--exclude-standard', '-z']);
  if (diff === null || untracked === null) return null;
  return new Set([...diff.split('\u0000'), ...untracked.split('\u0000')].filter(Boolean));
};
