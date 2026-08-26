import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import { buildApp } from './app.js';

const env = process.env;
const port = Number(env.PORT ?? 8080);
const host = env.HOST ?? '0.0.0.0';
const allowedOrigins = (env.ALLOWED_ORIGINS ?? (env.DOMAIN ? `https://${env.DOMAIN}` : ''))
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const app = buildApp({
  logger: true,
  trustProxy: env.TRUST_PROXY !== '0',
  allowedOrigins,
  turn: {
    secret: env.TURN_SECRET ?? '',
    host: env.TURN_HOST ?? env.DOMAIN ?? 'localhost',
    ttlSeconds: Number(env.TURN_TTL_SECONDS ?? 3600),
    tls: env.TURN_TLS === '1',
  },
});

// Serve the built web client from the same process when present (compose `app` service).
const staticDir = resolve(env.STATIC_DIR ?? '../web/dist');
if (existsSync(staticDir)) {
  await app.fastify.register(fastifyStatic, { root: staticDir, prefix: '/' });
  app.fastify.setNotFoundHandler((req, reply) => {
    if (req.method === 'GET' && !req.url.startsWith('/ws') && req.headers.accept?.includes('text/html')) {
      return reply.sendFile('index.html');
    }
    return reply.code(404).send({ error: 'not found' });
  });
}

await app.fastify.listen({ port, host });
app.fastify.log.info({ allowedOrigins, staticDir: existsSync(staticDir) ? staticDir : null }, 'signaling up');

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    void app.close().then(() => process.exit(0));
  });
}
