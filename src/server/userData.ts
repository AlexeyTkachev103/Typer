import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
} from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const checkoutRoot = fileURLToPath(new URL('../../', import.meta.url));

type StorageLocation = {
  cwd?: string;
  projectRoot?: string;
  env?: NodeJS.ProcessEnv;
};

async function exists(path: string) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function copyLegacyContents(source: string, destination: string) {
  if (!(await lstat(source)).isDirectory())
    throw new Error(`Expected a legacy Typer directory at ${source}.`);
  for (const name of await readdir(source)) {
    await cp(join(source, name), join(destination, name), {
      recursive: true,
      force: false,
      errorOnExist: true,
      filter: async (path) => {
        const entry = await lstat(path);
        if (entry.isFile() || entry.isDirectory()) return true;
        throw new Error(`Unsupported file type in legacy Typer data: ${path}`);
      },
    });
  }
}

async function migrateLegacyData(projectRoot: string, dataDir: string) {
  if (await exists(dataDir)) return;
  const legacyData = join(projectRoot, 'data');
  const legacyRuntime = join(projectRoot, '.runtime');
  const [hasData, hasRuntime] = await Promise.all([
    exists(legacyData),
    exists(legacyRuntime),
  ]);
  if (!hasData && !hasRuntime) return;

  const stage = await mkdtemp(join(projectRoot, '.typer-import-'));
  try {
    if (hasData) await copyLegacyContents(legacyData, stage);
    const runtimeDir = join(stage, 'runtime');
    await mkdir(runtimeDir, { recursive: true, mode: 0o700 });
    if (hasRuntime) await copyLegacyContents(legacyRuntime, runtimeDir);
    // Publish only a complete copy, on the same filesystem as the new root.
    if (!(await exists(dataDir))) await rename(stage, dataDir);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

export async function prepareUserData({
  cwd = process.cwd(),
  projectRoot = checkoutRoot,
  env = process.env,
}: StorageLocation = {}) {
  const override = env.QUILL_DATA_DIR;
  const dataDir = override
    ? resolve(cwd, override)
    : join(projectRoot, 'private');
  if (!override) {
    try {
      await migrateLegacyData(projectRoot, dataDir);
    } catch (cause) {
      throw new Error(
        `Could not migrate Typer data to ${dataDir}. Original files are unchanged.`,
        { cause },
      );
    }
  }
  const configDir = join(dataDir, 'config');
  const runtimeDir = join(dataDir, 'runtime');
  await mkdir(runtimeDir, { recursive: true, mode: 0o700 });
  return { dataDir, configDir, runtimeDir };
}
