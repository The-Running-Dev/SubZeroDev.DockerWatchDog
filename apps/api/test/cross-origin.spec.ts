import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import { createTestApp, tempTree, type TestApp } from './helpers.js';

const HOST = 'watchdog.lan:8080';
const OTHER = 'http://attacker.example';

describe('Cross-origin browser requests with auth off', () => {
  let t: TestApp | undefined;
  let socket: Socket | undefined;
  let tree: ReturnType<typeof tempTree> | undefined;

  afterEach(async () => {
    socket?.close();
    await t?.app.close();
    tree?.dispose();
    socket = t = tree = undefined;
  });

  async function start(config: Record<string, unknown> = {}): Promise<TestApp> {
    tree = tempTree({ 'web/compose.yaml': '' });
    t = await createTestApp({ ProjectsDirectory: tree.root, ...config });

    return t;
  }

  /** A POST a page can send without a preflight: a form, or no body at all. */
  function post(path: string, headers: Record<string, string>) {
    return request(t!.app.getHttpServer())
      .post(path)
      .set({ host: HOST, ...headers });
  }

  it.each([
    '/api/updater/run',
    '/api/projects/web/restart',
    '/api/containers/web/restart',
    '/restart',
    '/restart-project',
  ])('refuses %s from another site', async (path) => {
    await start();
    // Whatever starting up ran.
    const before = [...t!.runner.calls];

    await post(path, { origin: OTHER }).type('form').send('a=b').expect(403);
    await post(path, { 'sec-fetch-site': 'cross-site' }).expect(403);
    await post(path, { 'sec-fetch-site': 'same-site' }).expect(403);
    await post(path, { origin: 'null' }).expect(403);
    expect(t!.runner.calls).toEqual(before);
  });

  it.each<[string, Record<string, string>]>([
    ['no browser headers (Uptime Kuma, CI, curl)', {}],
    ['the same origin', { origin: `http://${HOST}` }],
    [
      'a same-origin fetch through a proxy that rewrites Host',
      { origin: 'https://public.example', 'sec-fetch-site': 'same-origin' },
    ],
    [
      'a proxy that forwards the public host',
      { origin: 'http://public.example', 'x-forwarded-host': 'public.example' },
    ],
  ])('accepts %s', async (_name, headers) => {
    await start();

    await post('/api/projects/web/restart', headers).send({ dryRun: true }).expect(200);
  });

  it('still answers reads from anywhere', async () => {
    await start();

    await request(t!.app.getHttpServer()).get('/health').set({ origin: OTHER }).expect(200);
  });

  it('leaves requests to the credentials when auth is on', async () => {
    await start({ ApiKey: 'key' });

    await post('/api/projects/web/restart', { origin: OTHER, 'x-api-key': 'key' }).send({ dryRun: true }).expect(200);
  });

  it('refuses a socket opened by another site', async () => {
    await start();
    await t!.app.listen(0, '127.0.0.1');
    const url = `http://127.0.0.1:${(t!.app.getHttpServer().address() as AddressInfo).port}`;

    const connect = (origin: string): Promise<Socket> =>
      new Promise((resolve, reject) => {
        const s = io(url, { transports: ['websocket'], reconnection: false, extraHeaders: { origin } });

        s.on('connect', () => resolve(s));
        s.on('connect_error', (error) => {
          s.close();
          reject(error);
        });
      });

    await expect(connect(OTHER)).rejects.toThrow('Unauthorized');
    socket = await connect(url);
    expect(socket.connected).toBe(true);
  });
});
