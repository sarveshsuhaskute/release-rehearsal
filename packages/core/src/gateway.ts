/**
 * Stands in for the load balancer of a real release. The browser always talks to one address;
 * the gateway decides which frontend and backend answer, and records all API traffic.
 */
import { Agent, createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Exchange, Version } from './types.ts';

export interface Route {
  frontendUrl: string;
  backendUrl: string;
  backend: Version;
}

const MAX_BODY = 20_000;
const clip = (b: Buffer) => (b.length === 0 ? null : b.length > MAX_BODY ? `${b.subarray(0, MAX_BODY)}… (cut)` : b.toString());

export class Gateway {
  route: Route;
  exchanges: Exchange[] = [];
  origin = '';
  #apiPrefix: string;
  #server: Server;
  #agent = new Agent({ keepAlive: false });
  #active = 0;
  #count = 0;
  #lastActivity = 0;

  constructor(apiPrefix: string, route: Route) {
    this.#apiPrefix = apiPrefix;
    this.route = route;
    this.#server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const route = this.route; // fixed when the request arrives, even if the release moves on
        const target = req.url ?? '/';
        const isApi = target === this.#apiPrefix || target.startsWith(`${this.#apiPrefix}/`) || target.startsWith(`${this.#apiPrefix}?`);
        const body = Buffer.concat(chunks);
        const started = Date.now();
        this.#active++;
        const finish = (status: number, answer: Buffer, contentType: string) => {
          this.#active--;
          this.#lastActivity = Date.now();
          if (isApi) {
            this.exchanges.push({
              id: ++this.#count, at: started, method: req.method ?? 'GET', path: target,
              requestBody: clip(body), status, responseBody: clip(answer), contentType, backend: route.backend, ms: Date.now() - started,
            });
          }
          res.end(answer);
        };
        const headers: typeof req.headers = { ...req.headers, connection: 'close', 'accept-encoding': 'identity' };
        headers['x-forwarded-for'] ??= '127.0.0.1'; // as a load balancer does
        delete headers['if-none-match']; // always get the full answer, so that it can be recorded
        delete headers['if-modified-since'];
        const out = request(new URL(target, isApi ? route.backendUrl : route.frontendUrl), {
          method: req.method, headers, agent: this.#agent,
        }, (answer) => {
          const parts: Buffer[] = [];
          answer.on('data', (c: Buffer) => parts.push(c));
          answer.on('error', () => out.destroy());
          answer.on('end', () => {
            const headers = { ...answer.headers };
            delete headers['transfer-encoding'];
            delete headers.connection;
            const full = Buffer.concat(parts);
            res.writeHead(answer.statusCode ?? 502, { ...headers, 'content-length': full.length });
            finish(answer.statusCode ?? 502, full, String(answer.headers['content-type'] ?? ''));
          });
        });
        out.on('error', (e) => {
          const text = Buffer.from(`The ${isApi ? 'backend' : 'frontend'} did not answer: ${e.message}`);
          if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain', 'content-length': text.length });
          finish(502, text, 'text/plain');
        });
        out.end(body);
      });
    });
  }

  async listen(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.#server.once('error', reject);
      this.#server.listen(0, '127.0.0.1', resolve);
    });
    this.origin = `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  /** Milliseconds since the last request ended; 0 while one is being answered. */
  quietFor(): number {
    return this.#active > 0 ? 0 : Date.now() - this.#lastActivity;
  }

  /** Waits until the page has stopped sending requests. */
  async idle(quietMs = 60, maxMs = 3000): Promise<void> {
    const deadline = Date.now() + maxMs;
    const from = Date.now();
    while (Date.now() < deadline) {
      if (this.#active === 0 && Date.now() - Math.max(this.#lastActivity, from) >= quietMs) return;
      await sleep(10);
    }
  }

  async close(): Promise<void> {
    this.#server.closeAllConnections();
    await new Promise<void>((resolve) => this.#server.close(() => resolve()));
    this.#agent.destroy();
  }
}
