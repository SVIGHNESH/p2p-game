# gamep2p

Browser 2D fighting game, 1v1 over WebRTC with rollback netcode.
See `SPEC.md` for the full design.

## Requirements

- Node 22+ (`.nvmrc`), pnpm 10.

## Commands

```
pnpm install
pnpm test        # all packages
pnpm build && PLAYWRIGHT_CHROMIUM=/usr/bin/chromium pnpm --filter @gamep2p/web e2e   # Playwright E2E (local, replay, online; add --project=firefox for Firefox)
pnpm typecheck
```

## Layout

- `packages/sim` - deterministic simulation (Int32Array state, fixed-point math, data-driven characters in `characters/*.json`).
- `packages/protocol` - binary DataChannel codec and Zod signaling schemas.
- `packages/netcode` - transport-agnostic rollback `Session` (input delay, prediction, snapshot ring, desync hashes, clock sync, replay) with a two-peer latency/loss harness.
- `tools/chardata` - character data validator/linter CLI (`pnpm chardata`), see SPEC section 4.
- `apps/web` - Vite + React 19 + Pixi 8 + Tailwind 4 client: title, local versus, training (hitbox overlay + input display), controls remapping, results/rematch, online lobby (create/join via invite link, WebRTC DataChannel, rollback Session in the sim Worker).
  In dev, Vite proxies `/rooms`, `/ice-config` and `/ws` to the server on 8080, so run `pnpm --filter @gamep2p/server dev` alongside.
  The sim runs in a Web Worker at 60 Hz; the main thread polls input and renders.
- `apps/server` - Fastify 5 + ws 8 signaling: `POST /rooms`, `WS /ws` (Origin + token checked at upgrade), `GET /ice-config` with coturn HMAC credentials, `GET /healthz`; serves `apps/web/dist` when present.
  `pnpm --filter @gamep2p/web dev` then open http://localhost:5173.
- `deploy/` - production stack for one EC2 host: `docker-compose.yml` (Caddy, app image, coturn on host network), `Caddyfile`, `turnserver.conf`, `.env.example`, `ec2-setup.sh`.
  The root `Dockerfile` builds the web client and signaling server into one image; `.github/workflows` has CI (typecheck, tests, build, Docker smoke, Playwright E2E) and a tag-triggered GHCR build + SSH rollout.
  See SPEC.md section 9.
