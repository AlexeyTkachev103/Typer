import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

async function windowsDesktopInstall() {
  try {
    const powershell = join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    );
    const { stdout } = await run(
      powershell,
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1 -ExpandProperty InstallLocation',
      ],
      { timeout: 5000, windowsHide: true },
    );
    return stdout.trim();
  } catch {
    return undefined;
  }
}

async function accessible(path: string) {
  try {
    await access(path, constants.X_OK);
    return path;
  } catch {
    return undefined;
  }
}

type Location = {
  env?: NodeJS.ProcessEnv;
  home?: string;
  platform?: NodeJS.Platform;
  desktopInstall?: () => Promise<string | undefined>;
};

export async function resolveCodexExecutable({
  env = process.env,
  home = homedir(),
  platform = process.platform,
  desktopInstall = windowsDesktopInstall,
}: Location = {}) {
  if (env.QUILL_CODEX_BIN) return env.QUILL_CODEX_BIN;

  const windows = platform === 'win32';
  const name = windows ? 'codex.exe' : 'codex';
  const local = await accessible(join(home, '.local', 'bin', name));
  if (local || !windows) return local ?? 'codex';

  for (const entry of (env.PATH ?? env.Path ?? '').split(delimiter)) {
    const directory = entry.trim().replace(/^"(.*)"$/, '$1');
    if (!isAbsolute(directory)) continue;
    const binary = await accessible(join(directory, name));
    if (binary) return binary;
  }

  // The Microsoft Store desktop app bundles the CLI without adding it to PATH.
  const location = await desktopInstall();
  const bundled =
    location && isAbsolute(location)
      ? await accessible(join(location, 'app', 'resources', name))
      : undefined;
  return bundled ?? 'codex';
}
