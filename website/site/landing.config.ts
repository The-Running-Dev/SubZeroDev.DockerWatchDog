import { defineLandingPage } from "subzerodev-platform-ui-landing-page";

const repository = "https://github.com/The-Running-Dev/SubZeroDev.DockerWatchDog";

const shot = (file: string, width: number, height: number, alt: string, caption: string) => `
    <figure>
      <a href="/screenshots/${file}.png"><img src="/screenshots/${file}.png" width="${width}" height="${height}" alt="${alt}"></a>
      <figcaption>${caption}</figcaption>
    </figure>`;

const body = `
<header class="bar">
  <span class="mark"><img src="/mark.svg" width="26" height="26" alt="">Docker Watchdog</span>
  <nav>
    <a href="/docs/quick-start/">Quick start</a>
    <a href="/docs/operator-guide/">Operator guide</a>
    <a href="${repository}">GitHub</a>
  </nav>
</header>
<main>
  <section class="hero">
    <div>
      <p class="eyebrow">Preview &middot; no release &middot; no licence file</p>
      <h1>Keeps your Compose projects updated and restarts what turns unhealthy</h1>
      <p class="lead">Docker Watchdog is a container you run on a Docker host. It pulls newer images and brings the affected projects up again, restarts containers whose health check fails, and gives you a web page and an API to restart them yourself.</p>
      <p class="caution">It needs the Docker socket, which is root on that machine, and with default settings it starts updating at once. <a href="#before-you-run-it">Read this before you run it.</a></p>
      <p class="actions">
        <a class="button" href="/docs/quick-start/">Quick start</a>
        <a href="${repository}">Read the source</a>
      </p>
    </div>
    <figure class="transcript">
<pre><code><i># restart "shop", hard reset, dry run</i>

<b>Dry run: would restart project 'shop'</b>

docker compose --project-name shop pull
docker compose --project-name shop
  down --remove-orphans
docker compose --project-name shop
  up -d --force-recreate
  --remove-orphans --always-recreate-deps</code></pre>
      <figcaption>A dry run lists the commands and runs none of them. From a run against made-up data; long lines are wrapped.</figcaption>
    </figure>
  </section>

  <section>
    <h2>The problem</h2>
    <div class="columns">
      <div>
        <h3>Images go stale</h3>
        <p>Compose does not fetch newer images on its own. Someone has to pull and bring up each project, again and again.</p>
      </div>
      <div>
        <h3>Unhealthy stays up</h3>
        <p>A restart policy acts when a container exits. A container that is running but failing its health check is left as it is.</p>
      </div>
      <div>
        <h3>A restart means a login</h3>
        <p>To restart what it watches or deploys, an uptime monitor or a build job otherwise needs a login on the host.</p>
      </div>
    </div>
  </section>

  <section>
    <h2>How an update run works</h2>
    <p class="intro">By default it runs once at start and then daily at 04:00 UTC. You can also start a run, or a dry run, from the web page or the API.</p>
    <ol class="steps">
      <li><h3>Find</h3><p>Reads the running containers that belong to a Compose project, and skips its own project.</p></li>
      <li><h3>Pull</h3><p>Pulls each image they use once. Images pinned by digest are left alone.</p></li>
      <li><h3>Bring up</h3><p>Runs <code>docker compose up -d</code> for the whole of each project that has a newer image.</p></li>
      <li><h3>Check</h3><p>Waits up to 120 seconds for health and reports what did not get there. It does not roll back.</p></li>
      <li><h3>Prune</h3><p>If anything was updated, removes every image no container uses. You can turn this off.</p></li>
    </ol>
    <div class="columns">
      <div>
        <h3>Health monitor</h3>
        <p>Watches Docker events and runs <code>docker restart</code> on a container that turns <code>unhealthy</code>. You can name containers to restart after it.</p>
      </div>
      <div>
        <h3>By hand</h3>
        <p>Restart a container or a project from the web page or the API, or ask for a dry run. A hard reset takes the project down before bringing it up.</p>
      </div>
      <div>
        <h3>By webhook</h3>
        <p>Uptime Kuma can restart a container that goes down. A CI job can ask for a project to be pulled and brought up after it pushes an image.</p>
      </div>
    </div>
  </section>

  <section id="before-you-run-it">
    <h2>Before you run it</h2>
    <p class="intro">This tool changes what is running on your host. Know these first.</p>
    <ul class="edges warnings">
      <li><strong>It is root on the host.</strong> It holds the Docker socket and its container runs as root.</li>
      <li><strong>The defaults act immediately.</strong> On first start it updates projects, removes unused images across the host and passes <code>--remove-orphans</code> to Compose. Services you stopped by hand in an updated project are started again.</li>
      <li><strong>Authentication is off until you set it.</strong> Without it, anyone who reaches the port can restart containers, hard reset projects and delete their volumes, and anyone who can call the port can also start an update. From 0.15.0, requests from web pages on other sites are refused when the browser shows where they come from; this does not cover DNS rebinding.</li>
      <li><strong>The health monitor cannot be turned off.</strong> It covers every container on the host with a health check, including projects you exclude from updates, with no retry limit.</li>
      <li><strong>Mount your projects at the same path inside and outside the container.</strong> Otherwise relative volume paths point somewhere else, and a recreated container can start without its data.</li>
      <li><strong>There is no rollback, and deleted volumes do not come back.</strong> Back up first.</li>
      <li><strong>It serves plain HTTP with no login rate limit.</strong> Keep it off the public internet.</li>
    </ul>
  </section>

  <section>
    <h2>The web page</h2>
    <p class="intro">The real interface, fed made-up containers by a stand-in for Docker. Select an image to see it full size.</p>
${shot("ui-projects", 1085, 750, "Projects page listing three made-up Compose projects and their containers, one of them unhealthy, with buttons to check for updates and restart", "Projects, their containers and health, the schedule and the last run.")}
${shot("ui-restart", 444, 324, "Restart dialog for the shop project with options to pull images, hard reset, delete volumes and dry run", "Restarting a project. Deleting volumes needs a hard reset and asks a second time.")}
${shot("ui-logs", 1100, 750, "Logs page after dry runs, with a notice listing the docker compose commands a project restart would run", "The log, and the commands a dry run would have used.")}
  </section>

  <section>
    <h2>Quick start</h2>
    <p class="intro">You need Docker with Compose, and one folder per project under a common parent. For a first run, turn updating off in the watchdog&rsquo;s compose file:</p>
<pre><code>UpdaterCronJob: <b>'false'</b>
UpdateOnStart: <b>'false'</b>
UpdaterTest: <b>'true'</b>
PruneAfterUpdate: <b>'false'</b></code></pre>
    <p><a href="/docs/quick-start/">The quick start</a> has the whole file, with authentication on and the port kept on the host, and then how to check what an update would do before you allow one. The health monitor is active from the first start.</p>
  </section>

  <section>
    <h2>Status: preview</h2>
    <ul class="edges">
      <li>There is no GitHub release. Images are published to GitHub&rsquo;s container registry from every merge to the main branch, so pin a version tag.</li>
      <li>The image is built for <code>linux/amd64</code> only.</li>
      <li>The repository has no licence file.</li>
      <li>Only Docker Compose projects are updated. Other containers can be restarted, not updated.</li>
      <li>Logs are held in memory and are lost when the watchdog restarts.</li>
      <li>Notifications go to Discord only, and do not cover restarts you make yourself.</li>
      <li>There is one API key and one admin login, with no roles.</li>
      <li>It does not update itself.</li>
    </ul>
  </section>
</main>
<footer>Docker Watchdog by <a href="https://subzerodev.com/">SubZeroDev</a></footer>
`;

export default defineLandingPage({
  styles: ["site/page.css"],
  routes: [
    {
      path: "/",
      body,
      metadata: {
        title: "Docker Watchdog: updates and restarts for Compose projects",
        description:
          "A container that keeps the Docker Compose projects on a host updated, restarts unhealthy containers and gives you a web page and API to restart them. Preview.",
        canonicalUrl: "https://docker-watchdog.subzerodev.com/",
        icons: [{ rel: "icon", href: "/mark.svg", type: "image/svg+xml" }],
      },
    },
  ],
});
