# gamep2p

Browser 2D fighting game, 1v1 over WebRTC with rollback netcode.
See `SPEC.md` for the full design.

## Requirements

- Node 22+ (`.nvmrc`), pnpm 10.

## Commands

```
pnpm install
pnpm test        # all packages
pnpm typecheck
```

## Layout

- `packages/sim` - deterministic simulation (Int32Array state, fixed-point math, data-driven characters in `characters/*.json`).
