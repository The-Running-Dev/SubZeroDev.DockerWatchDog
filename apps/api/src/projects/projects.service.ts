import { basename } from 'node:path';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { DockerContainer, RestartResult, RestartSource } from '@subzerodev/watchdog-shared';
import { ConfigService } from '../config/config.service.js';
import { COMPOSE_ENVIRONMENT_FILE_LABEL, COMPOSE_WORKING_DIR_LABEL, DockerService } from '../docker/docker.service.js';
import { RestartExecutor } from '../restart/restart-executor.service.js';
import { projectRestartSteps } from './compose-commands.js';
import { asRunFor, findProject, type LocatedProject } from './project-locator.js';

export interface ProjectRestart {
  pull: boolean;
  hardReset: boolean;
  deleteVolumes: boolean;
  dryRun: boolean;
  /** Options for `docker compose up`; DockerComposeAdditionalArgs when not given. */
  additionalArgs?: string[];
}

@Injectable()
export class ProjectsService {
  constructor(
    private readonly config: ConfigService,
    private readonly docker: DockerService,
    private readonly executor: RestartExecutor,
  ) {}

  get projectsDirectory(): string {
    return this.config.values.ProjectsDirectory;
  }

  /** The project's directory and compose files, or null. */
  locate(name: string): Promise<LocatedProject | null> {
    return findProject(this.projectsDirectory, name);
  }

  /**
   * A compose container's project: found by project name, then by the name of the directory
   * compose ran in, then set up to run the way compose ran it for this container.
   */
  async locateFor(container: DockerContainer): Promise<LocatedProject | null> {
    const workingDir = container.Labels[COMPOSE_WORKING_DIR_LABEL];
    const candidates = [container.Project, workingDir && basename(workingDir.replace(/[\\/]+$/, ''))];

    for (const candidate of new Set(candidates)) {
      if (!candidate) continue;

      const project = await this.locate(candidate);

      if (!project) continue;

      return container.Project
        ? asRunFor(project, {
            project: container.Project,
            workingDir,
            configFiles: container.ConfigFiles,
            environmentFile: container.Labels[COMPOSE_ENVIRONMENT_FILE_LABEL],
          })
        : project;
    }

    return null;
  }

  /**
   * A project by name: by the compose project of its containers when any exist, so it runs the
   * way compose ran it (a Portainer stack, say, whose directory is a commit hash), else by the
   * name of its directory.
   */
  async locateByName(name: string): Promise<LocatedProject | null> {
    const containers = (await this.containers()).filter((container) => container.Project === name);
    const container = containers.find((c) => c.State === 'running') ?? containers[0];

    return (container && (await this.locateFor(container))) ?? this.locate(name);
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

  /** The engine's containers; none when it cannot be reached, so a project is still found by directory. */
  private async containers(): Promise<DockerContainer[]> {
    try {
      return await this.docker.listContainers();
    } catch {
      return [];
    }
  }
}
