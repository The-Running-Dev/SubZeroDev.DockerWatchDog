import type { Dirent } from 'node:fs';
import { access, readdir } from 'node:fs/promises';
import { basename, join, posix, relative, resolve } from 'node:path';

/** File names `docker compose` loads on its own when run in a project directory. */
export const DEFAULT_COMPOSE_FILES = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'];

/**
 * Portainer writes a stack's environment variables to this file and interpolates the compose
 * files with it. Compose only loads `.env` on its own, so it has to be passed.
 */
export const PORTAINER_ENV_FILE = 'stack.env';

/** Directories that never hold projects and can be large. */
const SKIPPED_DIRECTORIES = new Set(['.git', 'node_modules']);

const PROJECT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Portainer keeps a stack's checkout in compose/<stack id>/<commit hash or version>; stack.env is there. */
const PORTAINER_STACK = /^(.*\/compose\/\d+)\/[^/]+(\/.*)?$/;

export interface LocatedProject {
  name: string;
  directory: string;
  /** Options before the compose subcommand (--project-name, --file, --env-file); empty when compose's defaults fit. */
  composeArgs: string[];
}

/** What compose recorded on a container about the project it created it for. */
export interface ComposeLabels {
  project: string;
  /** The directory compose ran in, as compose saw it (Portainer's path, say, not ours). */
  workingDir?: string;
  /** Comma-separated compose files, in the same terms. */
  configFiles?: string;
  /** Comma-separated env files, in the same terms. */
  environmentFile?: string;
}

/** Project names are directory names; anything that could leave the projects directory is refused. */
export function isValidProjectName(name: string): boolean {
  return PROJECT_NAME.test(name) && name !== '.' && name !== '..';
}

/**
 * Finds a project by name the way the Flask API did: the first directory under root (depth
 * first, in name order) named after the project that holds compose files. A default compose
 * file means no --file arguments, so compose also picks up its override file; otherwise every
 * docker-compose*.yml/.yaml file is passed in name order. Symlinked directories are not followed.
 */
export async function findProject(root: string, name: string): Promise<LocatedProject | null> {
  if (!isValidProjectName(name)) return null;

  for await (const project of projectsNamed(resolve(root), name)) return project;

  return null;
}

/** The project by that name when exactly one directory has it; null when none or several do. */
export async function findOnlyProject(root: string, name: string): Promise<LocatedProject | null> {
  if (!isValidProjectName(name)) return null;

  const found: LocatedProject[] = [];

  for await (const project of projectsNamed(resolve(root), name)) {
    if (found.push(project) > 1) return null;
  }

  return found[0] ?? null;
}

/**
 * The directory under root that is the working directory compose recorded, which is in
 * compose's terms. Either the path below root ends that path (root is a mount of a parent
 * directory), or the found path ends with all of it but its first part (Portainer sees its
 * data directory as /data). The longest match wins; null when there is none or a tie.
 */
export async function findRunDirectory(root: string, workingDir: string): Promise<LocatedProject | null> {
  const wanted = segments(workingDir);
  const name = wanted.at(-1);

  if (!name || !isValidProjectName(name)) return null;

  const top = resolve(root);
  let best: LocatedProject[] = [];
  let bestLength = 0;

  for await (const project of projectsNamed(top, name)) {
    const full = segments(project.directory);
    const below = segments(relative(top, project.directory));
    const length = commonSuffix(wanted, full);
    const matches = length >= below.length || (wanted.length > 1 && length >= wanted.length - 1);

    if (!matches || length < bestLength) continue;

    best = length > bestLength ? [project] : [...best, project];
    bestLength = length;
  }

  return best.length === 1 ? best[0]! : null;
}

/** The Portainer stack a working directory is in (up to its id), so redeploys of it compare equal. */
export function portainerStack(workingDir: string): string | undefined {
  return PORTAINER_STACK.exec(workingDir)?.[1];
}

/** Every directory under root named `name` that holds compose files. */
async function* projectsNamed(directory: string, name: string): AsyncGenerator<LocatedProject> {
  let entries: Dirent[];

  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }

  if (basename(directory) === name) {
    const files = entries.filter((e) => e.isFile() || e.isSymbolicLink()).map((e) => e.name);
    const fileArgs = composeFileArgs(files);

    if (fileArgs) yield { name, directory, composeArgs: [...fileArgs, ...envFileArgs(files)] };
  }

  const subdirectories = entries
    .filter((entry) => entry.isDirectory() && !SKIPPED_DIRECTORIES.has(entry.name))
    .map((entry) => entry.name)
    .sort();

  for (const subdirectory of subdirectories) yield* projectsNamed(join(directory, subdirectory), name);
}

function segments(path: string): string[] {
  return path.split(/[\\/]+/).filter(Boolean);
}

/** How many trailing parts the two paths share. */
function commonSuffix(a: string[], b: string[]): number {
  let length = 0;

  while (length < a.length && length < b.length && a[a.length - 1 - length] === b[b.length - 1 - length]) length++;

  return length;
}

/** null when the directory has no compose files. */
export function composeFileArgs(files: string[]): string[] | null {
  if (files.some((file) => DEFAULT_COMPOSE_FILES.includes(file))) return [];

  const named = files.filter((file) => file.startsWith('docker-compose') && /\.ya?ml$/.test(file)).sort();

  return named.length ? named.flatMap((file) => ['--file', file]) : null;
}

/** --env-file for a Portainer stack.env; .env first when both are there, since --env-file stops compose loading it. */
export function envFileArgs(files: string[]): string[] {
  if (!files.includes(PORTAINER_ENV_FILE)) return [];

  return [...(files.includes('.env') ? ['--env-file', '.env'] : []), '--env-file', PORTAINER_ENV_FILE];
}

/**
 * The located project as compose ran it for a container: under the container's project name,
 * which can differ from the directory (a Portainer stack runs with -p in a commit-hash
 * directory, and a top-level `name:` may say something else), with the compose and env files
 * compose recorded. Those paths are compose's, so they are taken relative to its working
 * directory and looked up in the located one. When that fails for any of them, the
 * directory's own compose or env files are used instead. A Portainer stack that runs from a
 * folder inside its checkout keeps stack.env at the top of the checkout.
 */
export async function asRunFor(project: LocatedProject, labels: ComposeLabels): Promise<LocatedProject> {
  const files = await directoryFiles(project.directory);
  const composeFiles = await recorded(labels.configFiles);
  const envFiles = await recorded(labels.environmentFile);
  const envArgs = envFiles
    ? envFiles.flatMap((file) => ['--env-file', file])
    : envFileArgs(files).length
      ? envFileArgs(files)
      : await stackEnvAbove();

  return {
    name: labels.project,
    directory: project.directory,
    composeArgs: [
      '--project-name',
      labels.project,
      ...(composeFiles ? composeFiles.flatMap((file) => ['--file', file]) : (composeFileArgs(files) ?? [])),
      ...envArgs,
    ],
  };

  /** --env-file for the stack.env at the top of the Portainer checkout the working directory is in. */
  async function stackEnvAbove(): Promise<string[]> {
    const below = segments(PORTAINER_STACK.exec(labels.workingDir ?? '')?.[2] ?? '');

    if (!below.length) return [];

    const path = posix.join(...below.map(() => '..'), PORTAINER_ENV_FILE);

    if (!(await exists(join(project.directory, path)))) return [];

    return [...(files.includes('.env') ? ['--env-file', '.env'] : []), '--env-file', path];
  }

  /** The recorded files relative to the located directory; null when there are none or one cannot be found. */
  async function recorded(list: string | undefined): Promise<string[] | null> {
    const workingDir = labels.workingDir;
    const paths = (list ?? '').split(',').filter(Boolean);

    if (!paths.length || !workingDir) return null;

    const relative = paths.map((path) =>
      posix.normalize(posix.isAbsolute(path) ? posix.relative(workingDir, path) : path),
    );

    if (relative.some((path) => path === '.' || path.startsWith('..') || posix.isAbsolute(path))) return null;

    const found = await Promise.all(relative.map((path) => exists(join(project.directory, path))));

    return found.every(Boolean) ? relative : null;
  }
}

async function directoryFiles(directory: string): Promise<string[]> {
  try {
    return (await readdir(directory, { withFileTypes: true }))
      .filter((e) => e.isFile() || e.isSymbolicLink())
      .map((e) => e.name);
  } catch {
    return [];
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);

    return true;
  } catch {
    return false;
  }
}
