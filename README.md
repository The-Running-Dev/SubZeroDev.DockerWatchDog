# SubZeroDev Docker Watchdog

Keeps the Docker Compose projects on a host up to date, restarts containers that turn unhealthy, and gives you a small web UI and API to look at and restart them. It replaces the earlier PowerShell/Flask watchdog and Container-Manager; the Uptime Kuma endpoints are unchanged.

Image: `ghcr.io/the-running-dev/subzerodev-watchdog` (`linux/amd64`)

Docker Watchdog is a preview: there is no GitHub release.

> **It controls your Docker host.** It needs the Docker socket, which is root-equivalent. With default settings it updates projects as soon as it starts, removes unused images, and has authentication off. Read the [quick start](docs/quick-start.md) before running it.

## Documentation

- [Quick start](docs/quick-start.md): run it in a cautious mode, check what it would do, then turn updating on.
- [Operator guide](docs/operator-guide.md): the updater, the health monitor, restarts, how projects are found, authentication, every setting, Uptime Kuma, CI webhooks, the API and running as a non-root user.

The same pages are published at <https://docker-watchdog.subzerodev.com/>.

[`docker-compose.example`](docker-compose.example) is a minimal compose file that leaves every setting at its default.

## Features

- **Scheduled updater** that pulls newer images and brings the affected Compose projects up again.
- **Health monitor** that restarts containers whose health check turns `unhealthy`.
- **Uptime Kuma and CI webhooks.** `POST /restart` and `POST /restart-project`, with the same payloads as before.
- **Web UI** with projects, live logs, settings and a webhook tester.
- **Discord notifications** for updates, monitor restarts and Uptime Kuma restarts.
- **Optional auth.** An API key and an admin login, both off until you set them.

## How it is built

```
apps/api         NestJS API, updater, health monitor, notifications
apps/ui          React + Vite + MUI web UI
packages/shared  Types and request schemas shared by both
website          Public site: front page and these docs
```

One Node process serves the API, the UI and a socket.io stream. The image has no PowerShell or Python.

## This repository's deployment

The VPS deployment (Portainer stack, Cloudflare tunnel) is in [`vps/`](vps) and [`deploy/`](deploy). For it, follow the [Kuma cutover and verification runbook](deploy/README.md). The VPS route `http://watchdog/restart` uses the private Docker network `watchdog-restart`, which only Kuma and Watchdog join, and needs the Watchdog API key only once `ApiKey` is set.

## Development

Node 26 (`.nvmrc`) and pnpm 10.

```bash
pnpm install
pnpm --filter @subzerodev/watchdog-api dev   # API on :3000, with the UI's dist when built
pnpm --filter @subzerodev/watchdog-ui dev    # UI with hot reload, proxying /api to the API
pnpm lint && pnpm format:check && pnpm typecheck && pnpm test && pnpm build
pnpm test:docker                             # API tests against a real Docker daemon
```

When you run the API locally against your own Docker, set `UpdateOnStart=false` and `UpdaterCronJob=false` unless you want it to update your projects. The health monitor still restarts unhealthy containers on that host.

The public site is in [`website/`](website): `npm ci && npm run build` there, then `npm run preview`.

## Image and CI

- [`node.yml`](.github/workflows/node.yml): lint, format, typecheck, test and build on pull requests and `main`, plus the Docker integration tests.
- [`image.yml`](.github/workflows/image.yml): builds the image on pull requests; on `main` pushes it to GHCR as `<semver>`, `<major>.<minor>`, `latest` and `sha-<commit>`, and pushes the git tag `v<semver>`. Versions come from GitVersion ([`GitVersion.yml`](GitVersion.yml)).
- [`pages.yml`](.github/workflows/pages.yml): builds the site and, on `main`, publishes it to GitHub Pages.

Build it by hand:

```bash
docker build --build-arg APP_VERSION=0.0.0-local -t subzerodev-watchdog .
```

[`build.ps1`](build.ps1) builds and pushes `:latest` with the `PackagesToken` environment variable.

## License

MIT
