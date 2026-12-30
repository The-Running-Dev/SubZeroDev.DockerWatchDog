# Quick start

This guide starts the watchdog in a cautious mode, lets you check what it would do, and only then lets it update anything.

Docker Watchdog is a preview. There is no GitHub release and the repository has no licence file. Container images are published from `main` to `ghcr.io/the-running-dev/subzerodev-watchdog`, for `linux/amd64` only.

## Read this first

> **The watchdog controls your Docker host.** It gets the Docker socket, which is the same as root on that machine, and its container runs as root. It can recreate containers, delete volumes when asked to, and remove unused images.

- **With its default settings it updates at once.** On the first start it pulls newer images and recreates the Compose projects that have them, repeats this daily at 04:00 UTC, and removes every image that no container uses. It passes `--remove-orphans` to `docker compose up`.
- **Authentication is off by default.** Anyone who can reach the port can restart containers, hard reset projects and delete their volumes.
- **The health monitor is always on.** No setting turns it off. It restarts _any_ container on the host whose health check turns `unhealthy`, including containers that `IncludeProjects` and `ExcludeProjects` leave out of updates.

The compose file below turns authentication on, keeps the port on the host itself and turns updating off.

## 1. Lay out your projects

Each Compose project needs its own folder, all under one parent folder. This guide uses `/srv/stacks`:

```text
/srv/stacks/shop/compose.yaml
/srv/stacks/wiki/compose.yaml
```

**Mount that folder at the same path inside the container as on the host.** The watchdog runs `docker compose` inside its own container, so a relative volume such as `./data:/var/lib/data` is resolved against the path the container sees, and the Docker daemon then reads that path on the host. If the two differ, a recreated container gets an empty folder in place of its data.

## 2. Write the compose file

Put this in a folder of its own, for example `/srv/watchdog/compose.yaml`:

```yaml
services:
  watchdog:
    image: ghcr.io/the-running-dev/subzerodev-watchdog:0.16.0
    container_name: watchdog
    restart: unless-stopped
    environment:
      TZ: UTC
      ProjectsDirectory: /srv/stacks
      ApiKey: ${WATCHDOG_API_KEY:?set it in .env}
      AdminUser: admin
      AdminPassword: ${WATCHDOG_ADMIN_PASSWORD:?set it in .env}
      # Watch only: no scheduled or startup update, checks are dry runs, nothing is pruned.
      UpdaterCronJob: 'false'
      UpdateOnStart: 'false'
      UpdaterTest: 'true'
      PruneAfterUpdate: 'false'
    volumes:
      - /srv/stacks:/srv/stacks
      - /var/run/docker.sock:/var/run/docker.sock
    ports:
      - '127.0.0.1:7000:80'
```

Next to it, create `.env` with two long random values (`openssl rand -hex 32` makes one), and keep the file private:

```ini
WATCHDOG_API_KEY=
WATCHDOG_ADMIN_PASSWORD=
```

The image tag is a fixed version. The `latest` tag moves with every merge to `main`.

## 3. Start it and check

```bash
docker compose up -d
curl http://127.0.0.1:7000/health
```

The second command answers `{"status":"healthy"}`. Open `http://127.0.0.1:7000/` on the host and sign in. From another machine, use an SSH tunnel:

```bash
ssh -L 7000:127.0.0.1:7000 user@your-host
```

The Projects page lists the containers on the host, grouped by Compose project.

## 4. See what it would do

Press **Check for updates** on the Projects page, or call the API:

```bash
curl -X POST http://127.0.0.1:7000/api/updater/run \
  -H "x-api-key: $WATCHDOG_API_KEY" -H 'Content-Type: application/json' \
  -d '{"dryRun":true}'
```

A dry run pulls nothing and restarts nothing. The result appears in the UI and on the Logs page.

Then check how the watchdog would run each project. This lists the commands and runs none of them:

```bash
curl -X POST http://127.0.0.1:7000/api/projects/shop/restart \
  -H "x-api-key: $WATCHDOG_API_KEY" -H 'Content-Type: application/json' \
  -d '{"dryRun":true}'
```

The answer names the project, and the compose and env files it takes from that project's containers. If it says no compose file was found, see [how projects are found](operator-guide.md#how-projects-are-found).

`UpdaterTest` does not cover **Update now**, restart buttons or webhooks. Those act for real unless you choose a dry run.

## 5. Turn updating on

Back up the volumes of the projects involved first: there is no rollback. Then start with one project and widen from there:

```yaml
IncludeProjects: shop
UpdaterTest: 'false'
UpdaterCronJob: 'true'
CronSchedule: '0 4 * * *'
```

Apply it with `docker compose up -d`. Leave `PruneAfterUpdate` off if you keep images you are not running, such as earlier versions to go back to.

## Private registries

To pull private images, mount your Docker client configuration read-only. The file must exist on the host, and it has to hold the logins itself: a credential helper on the host is not available inside the container.

```yaml
- ~/.docker/config.json:/root/.docker/config.json:ro
```

## Next

The [operator guide](operator-guide.md) covers every setting, what the updater and the monitor do, authentication, webhooks and the API.
