import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const SHA = /^[a-f0-9]{40}$/i;

// Only established documentation locations may skip a build. Unknown paths,
// changed images, dependency files and executable sources always require one.
export function isDocumentationPath(path) {
  if (!path || path.startsWith('/') || /[\\\r\n\0]/.test(path)
    || path.split('/').some(part => ['', '.', '..'].includes(part))) return false;
  return /(?:^|\/)(?:README|AGENTS|CHANGELOG)\.md$/i.test(path)
    || /^(?:frontend\/)?docs\/.+\.md$/i.test(path);
}

function git(args, cwd) {
  const result = spawnSync('git', args, {
    cwd, encoding: 'utf8', timeout: 10_000, maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.error || result.status !== 0) throw new Error('Git inspection unavailable');
  return result.stdout;
}

export function buildDecision({ env = process.env, cwd = process.cwd(), runGit = git } = {}) {
  const previous = env.VERCEL_GIT_PREVIOUS_SHA;
  const current = env.VERCEL_GIT_COMMIT_SHA;
  if (!SHA.test(previous ?? '') || !SHA.test(current ?? ''))
    return { skip: false, reason: 'missing or invalid commit metadata' };
  try {
    // Vercel runs this from frontend/. Resolve the repository root explicitly so
    // the allowlist always receives repository-relative paths.
    const root = runGit(['rev-parse', '--show-toplevel'], cwd).trim();
    if (!root) return { skip: false, reason: 'repository root unavailable' };
    const head = runGit(['rev-parse', '--verify', 'HEAD'], root).trim();
    if (head.toLowerCase() !== current.toLowerCase())
      return { skip: false, reason: 'checkout does not match deployment commit' };
    for (const sha of [previous, current]) runGit(['cat-file', '-e', `${sha}^{commit}`], root);
    // No rename detection: renaming executable code to README.md must still
    // report the deleted source path and require a build. NUL delimiters avoid
    // treating unusual filenames as separate documentation paths.
    const changed = runGit(['diff', '--name-only', '--no-renames', '-z', previous, current, '--'], root);
    const paths = changed.split('\0').filter(Boolean);
    if (!paths.length) return { skip: false, reason: 'no verified documentation changes' };
    return paths.every(isDocumentationPath)
      ? { skip: true, reason: 'only approved documentation changed' }
      : { skip: false, reason: 'source or unrecognized files changed' };
  } catch {
    // A shallow checkout, first branch build, missing history or git failure
    // must build normally, never fail the deployment's ignore command.
    return { skip: false, reason: 'commit history unavailable' };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const decision = buildDecision();
  console.log(`[ClipWeave] ${decision.skip ? 'Skipping build' : 'Build required'}: ${decision.reason}`);
  // Vercel defines 0 as skip, 1 as proceed with the build.
  process.exitCode = decision.skip ? 0 : 1;
}
