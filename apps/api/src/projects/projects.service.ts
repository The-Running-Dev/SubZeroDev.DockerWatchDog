import { Injectable, NotFoundException } from '@nestjs/common';
import type { DockerContainer, RestartResult, RestartSource } from '@subzerodev/watchdog-shared';
import { ConfigService } from '../config/config.service.js';
import { LogService } from '../logging/log.service.js';
import { COMPOSE_ENVIRONMENT_FILE_LABEL, COMPOSE_WORKING_DIR_LABEL, DockerService } from '../docker/docker.service.js';
import { RestartExecutor } from '../restart/restart-executor.service.js';
import { projectRestartSteps } from './compose-commands.js';
import {
  asRunFor,
  findOnlyProject,
  findProject,
  findRunDirectory,
  portainerStack,
  type LocatedProject,
} from './project-locator.js';

export interface ProjectRestart {
  pull: boolean;
  hardReset: boolean;
  deleteVolumes: boolean;
  dryRun: boolean;
  /** Options for `docker compose up`; DockerComposeAdditionalArgs when not given. */
  additionalArgs?: string[];
}

function newestFirst(a: DockerContainer, b: DockerContainer): number {
  return b.CreatedAt.localeCompare(a.CreatedAt);
}

@Injectable()
export class ProjectsService {
  constructor(
    private readonly config: ConfigService,
    private readonly docker: DockerService,
    private readonly executor: RestartExecutor,
    private readonly log: LogService,
  ) {}

  get projectsDirectory(): string {
    return this.config.values.ProjectsDirectory;
  }

  /** The project's directory and compose files, or null. */
  locate(name: string): Promise<LocatedProject | null> {
    return findProject(this.projectsDirectory, name);
  }

  /**
   * A compose container's project: the directory compose ran in, set up to run the way compose
   * ran it. Portainer checks a redeployed stack out to a new directory and containers it did
   * not recreate still name the old one, so the newest container of the stack is asked first.
   * When that directory is not visible here, a directory named after the project is used only
   * if there is just one: many stacks have directories with the same name.
   */
  async locateFor(container: DockerContainer): Promise<LocatedProject | null> {
    const project = container.Project;

    if (!container.Labels[COMPOSE_WORKING_DIR_LABEL]) {
      const named = project ? await this.locate(project) : null;

      return named && this.asRun(named, container);
    }

    for (const source of await this.sameStack(container)) {
      const found = await findRunDirectory(this.projectsDirectory, source.Labels[COMPOSE_WORKING_DIR_LABEL]!);

      if (found) return this.asRun(found, source);
    }

    const only = project ? await findOnlyProject(this.projectsDirectory, project) : null;

    if (only) return this.asRun(only, container);

    this.log.warn(
      `${project ?? container.Name}: cannot tell which directory compose ran in (${container.Labels[COMPOSE_WORKING_DIR_LABEL]})`,
    );

    return null;
  }

  /**
   * A project by name: by the compose project of its containers when any exist, so it runs the
   * way compose ran it (a Portainer stack, say, whose directory is a commit hash), else by the
   * name of its directory.
   */
  async locateByName(name: string): Promise<LocatedProject | null> {
    const containers = (await this.containers()).filter((container) => container.Project === name).sort(newestFirst);
    const container = containers.find((c) => c.State === 'running') ?? containers[0];

    return container ? this.locateFor(container) : this.locate(name);
  }

  async restart(name: string, options: ProjectRestart, source: RestartSource): Promise<RestartResult> {
    const project = await this.locateByName(name);

    if (!project) {
      throw new NotFoundException(`No compose file found for project '${name}' in ${this.projectsDirectory}`);
    }

    return this.restartProject(project, options, source);
  }

  /** Restarts a project already located, e.g. by locateFor. */
  restartProject(project: LocatedProject, options: ProjectRestart, source: RestartSource): Promise<RestartResult> {
    const steps = projectRestartSteps(project, {
      pull: options.pull,
      hardReset: options.hardReset,
      deleteVolumes: options.deleteVolumes,
      upArgs: options.additionalArgs ?? this.config.values.DockerComposeAdditionalArgs,
    });

    return this.executor.execute({ kind: 'project', target: project.name, steps, dryRun: options.dryRun, source });
  }

  private asRun(project: LocatedProject, container: DockerContainer): Promise<LocatedProject> | LocatedProject {
    if (!container.Project) return project;

    return asRunFor(project, {
      project: container.Project,
      workingDir: container.Labels[COMPOSE_WORKING_DIR_LABEL],
      configFiles: container.ConfigFiles,
      environmentFile: container.Labels[COMPOSE_ENVIRONMENT_FILE_LABEL],
    });
  }

  /** The containers whose working directory can stand for this one's, newest first. */
  private async sameStack(container: DockerContainer): Promise<DockerContainer[]> {
    const stack = portainerStack(container.Labels[COMPOSE_WORKING_DIR_LABEL]!);

    if (!stack || !container.Project) return [container];

    const others = (await this.containers()).filter(
      (other) =>
        other.Id !== container.Id &&
        other.Project === container.Project &&
        portainerStack(other.Labels[COMPOSE_WORKING_DIR_LABEL] ?? '') === stack,
    );

    return [container, ...others].sort(newestFirst);
  }

  /** The engine's containers; none when it cannot be reached, so a project is still found by directory. */
  private async containers(): Promise<DockerContainer[]> {
    try {
      return await this.docker.listContainers();
    } catch {
      return [];
    }
  }
}
