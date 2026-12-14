import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ProviderConfigStore } from '../src/server/providerConfig';
import { DocumentStore } from '../src/server/store';
import { prepareUserData } from '../src/server/userData';

let root: string;
let cwd: string;
let projectRoot: string;
const location = () => ({ cwd, projectRoot, env: {} });

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'typer-user-data-'));
  cwd = join(root, 'launch');
  projectRoot = join(root, 'checkout');
  await Promise.all([mkdir(cwd), mkdir(projectRoot)]);
});
afterEach(() => rm(root, { recursive: true, force: true }));

it('creates private/ inside the checkout even when launched elsewhere', async () => {
  const dirs = await prepareUserData(location());
  const dataDir = join(projectRoot, 'private');
  expect(dirs).toEqual({
    dataDir,
    configDir: join(dataDir, 'config'),
    runtimeDir: join(dataDir, 'runtime'),
  });
  expect((await stat(dirs.runtimeDir)).isDirectory()).toBe(true);
  if (process.platform !== 'win32')
    expect((await stat(dataDir)).mode & 0o777).toBe(0o700);
  expect(await readdir(projectRoot)).toEqual(['private']);
  expect(await readdir(cwd)).toEqual([]);
});

it('leaves legacy files alone when private/ already exists', async () => {
  const legacyData = join(projectRoot, 'data');
  const dataDir = join(projectRoot, 'private');
  await Promise.all([mkdir(legacyData), mkdir(dataDir)]);
  await writeFile(join(legacyData, 'not-imported.json'), '{}');

  expect((await prepareUserData(location())).dataDir).toBe(dataDir);
  expect(await readdir(dataDir)).toEqual(['runtime']);
});

it('imports drafts, credentials and runtime files once without changing the originals', async () => {
  const legacyData = join(projectRoot, 'data');
  const legacyConfig = join(legacyData, 'config');
  const legacyRuntime = join(projectRoot, '.runtime');
  const oldStore = new DocumentStore(legacyData);
  await oldStore.init();
  const draft = await oldStore.create('Existing draft', 'Keep this text.');
  const key = 'test-key-not-a-real-credential';
  await new ProviderConfigStore(legacyConfig).update('openai', {
    apiKey: key,
    model: 'test-model',
    activate: true,
  });
  const backupFile = 'providers.json.corrupt-1';
  await writeFile(join(legacyConfig, backupFile), '{');
  const reportFile = 'smoke-result.json';
  await mkdir(legacyRuntime);
  await writeFile(join(legacyRuntime, reportFile), '{"status":"passed"}');

  const dirs = await prepareUserData(location());
  const newStore = new DocumentStore(dirs.dataDir);
  expect(await newStore.get(draft.id)).toEqual(draft);
  expect(await new ProviderConfigStore(dirs.configDir).active()).toMatchObject({
    id: 'openai',
    apiKey: key,
    model: 'test-model',
  });
  expect(await readFile(join(dirs.configDir, backupFile), 'utf8')).toBe('{');
  expect(await readFile(join(dirs.runtimeDir, reportFile))).toEqual(
    await readFile(join(legacyRuntime, reportFile)),
  );
  expect(await readFile(join(dirs.configDir, 'providers.json'))).toEqual(
    await readFile(join(legacyConfig, 'providers.json')),
  );

  await newStore.delete(draft.id, draft.revision);
  expect(await prepareUserData(location())).toEqual(dirs);
  expect(await newStore.list()).toEqual([]);
  expect(await oldStore.get(draft.id)).toEqual(draft);
});

it('keeps the existing QUILL_DATA_DIR layout without importing checkout data', async () => {
  const legacyData = join(projectRoot, 'data');
  await mkdir(legacyData);
  await writeFile(join(legacyData, 'not-imported.json'), '{}');
  const custom = join(root, 'custom');
  await new ProviderConfigStore(join(custom, 'config')).update('ollama', {
    model: 'existing-local-model',
    activate: true,
  });

  const dirs = await prepareUserData({
    ...location(),
    env: { QUILL_DATA_DIR: join('..', 'custom') },
  });
  expect(dirs).toEqual({
    dataDir: custom,
    configDir: join(custom, 'config'),
    runtimeDir: join(custom, 'runtime'),
  });
  expect(await new ProviderConfigStore(dirs.configDir).active()).toMatchObject({
    id: 'ollama',
    model: 'existing-local-model',
  });
  expect((await readdir(custom)).sort()).toEqual(['config', 'runtime']);
  expect(await readdir(projectRoot)).toEqual(['data']);
});

it('cleans up an incomplete import and allows a safe retry', async () => {
  const legacyData = join(projectRoot, 'data');
  await mkdir(legacyData);
  const conflict = join(legacyData, 'runtime');
  await writeFile(conflict, 'not a directory');

  await expect(prepareUserData(location())).rejects.toThrow(
    'Original files are unchanged.',
  );
  expect(await readdir(projectRoot)).toEqual(['data']);
  expect(await readFile(conflict, 'utf8')).toBe('not a directory');

  await rm(conflict);
  expect((await prepareUserData(location())).dataDir).toBe(
    join(projectRoot, 'private'),
  );
});
