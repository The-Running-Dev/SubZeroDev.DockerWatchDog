import { afterAll, describe, expect, it } from 'vitest';
import { tempTree } from '../../test/helpers.js';
import { asRunFor, composeFileArgs, envFileArgs, findProject, isValidProjectName } from './project-locator.js';

const tree = tempTree({
  'a/web/README.md': '',
  'b/web/docker-compose.yml': '',
  'c/web/compose.yaml': '',
  'media/docker-compose.prod.yaml': '',
  'media/docker-compose.base.yml': '',
  'node_modules/hidden/compose.yaml': '',
  'deep/er/still/api/compose.yml': '',
  'portainer/compose/27/abc123/compose.yaml': '',
  'portainer/compose/27/abc123/compose.tunnel.yaml': '',
  'portainer/compose/27/abc123/stack.env': '',
  'portainer/compose/36/def456/deploy/edge/compose.yaml': '',
  'portainer/compose/36/def456/deploy/edge/.env': '',
});

afterAll(() => tree.dispose());

describe('findProject', () => {
  it('takes the first matching directory with compose files, in name order', async () => {
    const project = await findProject(tree.root, 'web');

    expect(project?.directory.replaceAll('\\', '/')).toMatch(/\/b\/web$/);
    expect(project?.composeArgs).toEqual([]);
  });

  it('passes every docker-compose*.yml as --file when there is no default file', async () => {
    expect((await findProject(tree.root, 'media'))?.composeArgs).toEqual([
      '--file',
      'docker-compose.base.yml',
      '--file',
      'docker-compose.prod.yaml',
    ]);
  });

  it('searches nested directories but skips node_modules', async () => {
    expect(await findProject(tree.root, 'api')).not.toBeNull();
    expect(await findProject(tree.root, 'hidden')).toBeNull();
  });

  it("passes Portainer's stack.env, which compose does not load on its own", async () => {
    expect((await findProject(tree.root, 'abc123'))?.composeArgs).toEqual(['--env-file', 'stack.env']);
  });

  it('returns null for unknown or unsafe names and a missing root', async () => {
    expect(await findProject(tree.root, 'nope')).toBeNull();
    expect(await findProject(tree.root, '..')).toBeNull();
    expect(await findProject(`${tree.root}/missing`, 'web')).toBeNull();
  });
});

describe('asRunFor', () => {
  const stack = '/data/compose/27/abc123';
  const located = () => findProject(tree.root, 'abc123').then((p) => p!);

  it('uses the project name and the compose files compose recorded, from our side of the mount', async () => {
    const project = await asRunFor(await located(), {
      project: 'biblestudy',
      workingDir: stack,
      configFiles: `${stack}/compose.yaml,${stack}/compose.tunnel.yaml`,
    });

    expect(project.name).toBe('biblestudy');
    expect(project.directory).toBe((await located()).directory);
    expect(project.composeArgs).toEqual([
      '--project-name',
      'biblestudy',
      '--file',
      'compose.yaml',
      '--file',
      'compose.tunnel.yaml',
      '--env-file',
      'stack.env',
    ]);
  });

  it('uses the recorded env files when there are any', async () => {
    const project = await asRunFor(await located(), {
      project: 'biblestudy',
      workingDir: stack,
      configFiles: `${stack}/compose.yaml`,
      environmentFile: `${stack}/stack.env`,
    });

    expect(project.composeArgs.slice(-2)).toEqual(['--env-file', 'stack.env']);
    expect(project.composeArgs.filter((arg) => arg === '--env-file')).toHaveLength(1);
  });

  it("falls back to the directory's files when a recorded one is outside it or missing", async () => {
    const fallback = ['--project-name', 'biblestudy', '--env-file', 'stack.env'];

    for (const configFiles of [`${stack}/compose.yaml,/elsewhere/compose.yaml`, `${stack}/compose.gone.yaml`]) {
      expect(
        (await asRunFor(await located(), { project: 'biblestudy', workingDir: stack, configFiles })).composeArgs,
      ).toEqual(fallback);
    }

    expect((await asRunFor(await located(), { project: 'biblestudy' })).composeArgs).toEqual(fallback);
  });

  it('keeps a working directory below the stack root, and leaves .env to compose', async () => {
    const edge = '/data/compose/36/def456/deploy/edge';
    const project = await asRunFor((await findProject(tree.root, 'edge'))!, {
      project: 'adventures-edge',
      workingDir: edge,
      configFiles: `${edge}/compose.yaml`,
    });

    expect(project.composeArgs).toEqual(['--project-name', 'adventures-edge', '--file', 'compose.yaml']);
  });
});

describe('envFileArgs', () => {
  it.each([
    [['compose.yaml'], []],
    [['.env'], []],
    [['stack.env'], ['--env-file', 'stack.env']],
    [
      ['.env', 'stack.env'],
      ['--env-file', '.env', '--env-file', 'stack.env'],
    ],
  ])('%j', (files, expected) => expect(envFileArgs(files)).toEqual(expected));
});

describe('isValidProjectName', () => {
  it.each(['web', 'my-app_2', 'v1.2'])('accepts %s', (name) => expect(isValidProjectName(name)).toBe(true));
  it.each(['', '.', '..', '../etc', 'a/b', 'a\\b', '-x', '.hidden', 'a b'])('refuses %j', (name) =>
    expect(isValidProjectName(name)).toBe(false),
  );
});

describe('composeFileArgs', () => {
  it('returns null without compose files', () => {
    expect(composeFileArgs(['README.md', 'docker-compose.yml.bak'])).toBeNull();
  });
});
