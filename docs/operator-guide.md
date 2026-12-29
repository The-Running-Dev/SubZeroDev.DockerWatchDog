# Operator guide

How the watchdog behaves, and every setting it reads. To get it running, start with the [quick start](quick-start.md).

## What runs

One Node process serves the API, the web UI and a socket.io stream. It talks to Docker through the mounted socket, and runs the `docker` CLI with the Compose plugin for `compose`, `pull` and `image prune`.

## The updater

It runs once at start (`UpdateOnStart`), on `CronSchedule` (`UpdaterCronJob`), and when you ask. All three are independent: turning the schedule off does not stop the run at start.

One run does this:

1. Takes the running containers that belong to a Compose project. The project the watchdog itself runs in is skipped, so it never updates itself. `IncludeProjects`, or else `ExcludeProjects`, narrows the list.
2. Pulls each image those containers use, once per image. Images pinned by digest are skipped. A failed pull is logged and leaves that image alone.
3. For each project with a newer image, runs `docker compose up -d` with `DockerComposeAdditionalArgs` for the **whole project**. Services you had stopped by hand are started again.
4. Waits up to 120 seconds for the project's containers to become healthy and reports those that do not. It does not roll back.
5. If anything was updated and `PruneAfterUpdate` is on, runs `docker image prune --all --force`. This removes every image on the host that no container uses, not only images of the updated projects.

A dry run pulls nothing and changes nothing. It asks the registry whether a newer image exists, and assumes there is one when it cannot tell. `UpdaterTest` makes scheduled and startup runs dry; a run you start with **Update now**, or with `"dryRun": false`, is not.

## The health monitor

It watches Docker events and restarts a container with `docker restart` when its health check turns `unhealthy`. During an update it waits up to 20 minutes for the update to finish.

- It covers **every container on the host** that has a health check. `IncludeProjects` and `ExcludeProjects` do not apply to it.
- No setting turns it off.
- There is no retry limit or back-off. A container that keeps turning unhealthy is restarted each time.
- `ContainerDependencies` names containers to restart after another one. They are restarted only once the first is healthy again, which must happen within 60 seconds. For example `{"database": ["web", "worker"]}`.

## Restarting by hand

In the UI, through the API or by webhook.

**A container** can be recreated (the default: `docker compose up -d --no-deps --force-recreate <service>`, optionally after a pull) or restarted (`docker restart`). Recreating falls back to `docker restart` when the container is not a Compose service or its project cannot be found.

**A project** runs `pull` (on by default), then `up -d`. Two options go further:

| Option                                              | What it adds                                                                            |
| --------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Hard reset (`hardReset`)                            | `docker compose down --remove-orphans` before `up -d --force-recreate --remove-orphans` |
| Delete volumes (`deleteVolumes`, needs `hardReset`) | `--volumes` on that `down`. **The data in those volumes is gone for good.**             |

A dry run returns the commands without running them. Only one restart of the same target runs at a time; a second request gets `409`. These restarts are not limited by `IncludeProjects` or `ExcludeProjects`.

## How projects are found

Projects live under `ProjectsDirectory`, each in its own folder. A folder holds `compose.yaml`, `compose.yml`, `docker-compose.yaml` or `docker-compose.yml`, or one or more other `docker-compose*.yml` or `.yaml` files. Symlinked folders are not followed.

For a project that has containers, the watchdog uses what Compose recorded on them: the project name, the working folder, and the compose and env files. The working folder is matched against `ProjectsDirectory`. When that fails, a folder named after the project is used if there is exactly one; otherwise the watchdog reports that it cannot find the compose files and leaves the project alone. A project without containers is found by its folder name.

A Portainer `stack.env` is passed with `--env-file`. For Portainer stacks, mount Portainer's data folder where the watchdog can see it, under `ProjectsDirectory`.

Three things differ from running `docker compose` on the host:

- Relative paths in volumes resolve against the folder as the watchdog's container sees it. Mount your projects at the same path inside and outside the container.
- Variables you had set in your shell are not there. `.env`, `stack.env` and the env files Compose recorded are.
- Files the compose project refers to outside `ProjectsDirectory` must be mounted too.

## Authentication and network exposure

Authentication is **off** until you set `ApiKey`, or both `AdminUser` and `AdminPassword`. Once on, everything under the API needs credentials except `/health`, `/api/auth/status` and `/api/auth/login`. The UI's static files are always served.

| Credential                      | How it is sent                                                         |
| ------------------------------- | ---------------------------------------------------------------------- |
| `ApiKey`                        | `x-api-key` header; the UI can sign in with it too                     |
| `AdminUser` and `AdminPassword` | Sign in to the UI; requests then carry `Authorization: Bearer <token>` |

For webhooks, set `ApiKey`: login tokens expire.

- **Never leave authentication off**, even on a private network. Without it, anyone who reaches the port controls your containers. Pages on other sites are refused when a browser shows where they come from, but this does not cover DNS rebinding, and it does nothing against anyone calling the port directly. Behind a reverse proxy, forward the public `Host` or set `X-Forwarded-Host`, or the UI's own requests may be refused over plain HTTP.
- The watchdog serves plain HTTP. Put it behind a reverse proxy with TLS before credentials cross a network.
- There is no rate limit or lockout on the login or the API key. Use long random values.
- Keep it off the public internet. Bind the port to `127.0.0.1` or a private interface.

## Configuration

Settings are read in this order, later wins:

1. Built-in defaults.
2. `CONFIG_FILE` (default `/app/config.json`; the image has none).
3. `CONFIG_OVERRIDES_FILE` (default `config.overrides.json` beside the config file, so `/app/config.overrides.json`).
4. An environment variable named exactly after the key, for example `ApiKey=...` or `UpdaterCronJob=false`. Lists take JSON or a comma-separated string; `ContainerDependencies` takes JSON.

For booleans, the strings `true`, `1`, `yes` and `on` are true and any other string is false. `TZ` also sets `TimeZone` unless a file or `TimeZone` sets it. An invalid value stops the watchdog at start with a message. Mount an overrides file only if it exists on the host, or Docker creates a folder in its place.

| Key                           | Default                                          | Description                                                             |
| ----------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------- |
| `ProjectsDirectory`           | `/projects`                                      | Folder holding the Compose projects                                     |
| `CronSchedule`                | `0 4 * * *`                                      | When the updater runs (cron, in `TimeZone`)                             |
| `UpdaterCronJob`              | `true`                                           | Run the updater on `CronSchedule`                                       |
| `UpdateOnStart`               | `true`                                           | Run the updater once at start                                           |
| `UpdaterTest`                 | `false`                                          | Make scheduled and startup runs dry runs                                |
| `PruneAfterUpdate`            | `true`                                           | After an update, remove every image no container uses                   |
| `IncludeProjects`             | `[]`                                             | Update only these projects (empty: all)                                 |
| `ExcludeProjects`             | `[]`                                             | Never update these projects; ignored when `IncludeProjects` is set      |
| `DockerComposeAdditionalArgs` | `["--always-recreate-deps", "--remove-orphans"]` | Options for `docker compose up`; not applied by `POST /restart-project` |
| `ContainerDependencies`       | `{}`                                             | Containers the monitor restarts after another one                       |
| `DiscordWebhookUrl`           | `""`                                             | Discord webhook; anything else turns notifications off                  |
| `SendUpdaterNotifications`    | `true`                                           | Notify about updater runs that found updates                            |
| `SendMonitorNotifications`    | `true`                                           | Notify about health-monitor restarts                                    |
| `SendAPINotifications`        | `true`                                           | Notify about restarts from the Uptime Kuma webhook                      |
| `UpdaterNotificationTitle`    | `Containers Update`                              | Title of the update notification                                        |
| `TimeZone`                    | `UTC`                                            | Time zone for the schedule and notifications                            |
| `ApiKey`                      | `""`                                             | Required in the `x-api-key` header when set                             |
| `AdminUser`, `AdminPassword`  | `""`                                             | UI login; both must be set to turn it on                                |
| `JwtSecret`                   | `""`                                             | Signs login tokens; random when empty, so logins end on restart         |
| `JwtExpiresIn`                | `12h`                                            | Login token lifetime                                                    |

Other environment variables:

| Variable                    | Default (image) | Description                      |
| --------------------------- | --------------- | -------------------------------- |
| `PORT`                      | `80`            | HTTP port                        |
| `WATCHDOG_UI_PATH`          | `/app/ui`       | Built UI; empty turns the UI off |
| `APP_VERSION`, `BUILD_DATE` | set at build    | Shown by `/api/info`             |

## Logs and notifications

The watchdog writes to its container output (`docker logs watchdog`) and keeps the last 1000 entries in memory for the Logs page. It does not write a log file, so the entries are gone when it restarts.

Discord messages are sent for updater runs that found updates, and for successful restarts made by the health monitor or the Uptime Kuma webhook. Restarts from the UI, the API and the other webhooks are not announced, and neither are failed restarts.

## Uptime Kuma

1. **Settings, Notifications, Set Up Notification**: type **Webhook**, Post URL `http://<watchdog-host>:7000/restart`, body preset `application/json`. With `ApiKey` set, add the additional header `{"x-api-key": "<key>"}`. The address must be one Uptime Kuma can reach: a port bound to `127.0.0.1` is not, unless both containers share a Docker network, in which case use `http://watchdog/restart`.
2. On the container's monitor, turn that notification on and set **Description** to `container-<name>` (for example `container-shop-web-1`). Without it, the monitor's name is taken as the container name.

When the monitor goes down, the watchdog restarts that container with `docker restart`. `ContainerDependencies` is not applied here.

## Updating a project from CI

After pushing an image, a CI job can ask the watchdog to pull and bring the project up:

```yaml
- name: Update the project on the host
  run: |
    curl -fsS -X POST https://watchdog.example.com/restart-project \
      -H 'Content-Type: application/json' -H "x-api-key: ${{ secrets.WATCHDOG_API_KEY }}" \
      -d '{"event":"update-project","data":{"projectId":"shop","additionalArgs":["--remove-orphans"]}}'
```

`additionalArgs` replaces `DockerComposeAdditionalArgs` here: without it, `up -d` runs with no extra options. Each entry must start with `-`.

## API

| Route                                          | Description                                                                                                                                                                         |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`                                  | `{"status":"healthy"}`; always open                                                                                                                                                 |
| `POST /restart`                                | Uptime Kuma webhook: restarts the container named in `monitor.description` (`container-<name>`) or `monitor.name`, only when `heartbeat.status` is `0`                              |
| `POST /restart-project`                        | `{"event":"update-project","data":{"projectId":"shop","additionalArgs":[],"isTest":false}}`                                                                                         |
| `POST /api/webhook`                            | `{"event":"update-project" or "update-container","data":{"projectOrContainerId":"shop","hardReset":false,"deleteVolumes":false,"isTest":false}}`; `deleteVolumes` needs `hardReset` |
| `POST /api/auth/login`, `GET /api/auth/status` | UI login                                                                                                                                                                            |
| `GET /api/info`                                | Version, build date, Docker version, whether auth is on                                                                                                                             |
| `GET /api/config`                              | Effective configuration, secrets masked                                                                                                                                             |
| `GET /api/projects`                            | Projects with their containers, status and health                                                                                                                                   |
| `POST /api/projects/:name/restart`             | Body: `pull` (default true), `hardReset`, `deleteVolumes` (needs `hardReset`), `dryRun`, `additionalArgs`                                                                           |
| `GET /api/containers`                          | Containers                                                                                                                                                                          |
| `POST /api/containers/:name/restart`           | Body: `mode` (`recreate` or `restart`), `pull`, `dryRun`                                                                                                                            |
| `GET /api/logs?page&limit`                     | Recent log entries                                                                                                                                                                  |
| `GET /api/updater`, `POST /api/updater/run`    | Updater state; run it now, with an optional `dryRun`                                                                                                                                |
| socket.io `/`                                  | `log-event`, `containers-event`, `restart-event`, `update-event` (same auth as the API)                                                                                             |

Errors are JSON with `statusCode` or `error` and a message; a missing project or container is a 404.

## Upgrading the watchdog

The updater skips the watchdog's own project, so upgrade it yourself: change the image tag, then `docker compose pull && docker compose up -d` in its folder.

## Running as a non-root user

The image runs as root by default. The Docker socket is root-equivalent anyway, so this limits little, and the watchdog has to read every project's compose and env files and the registry credentials. To run it as the image's `node` user, make those readable by it and add the socket's group:

```yaml
user: node
group_add:
  - '999' # stat -c %g /var/run/docker.sock on the host
environment:
  DOCKER_CONFIG: /home/node/.docker
volumes:
  - ~/.docker/config.json:/home/node/.docker/config.json:ro
```

The image listens on port 80 inside the container. If your Docker setup does not let a non-root user bind it, set `PORT`, for example to `8080`, and publish that port instead.
