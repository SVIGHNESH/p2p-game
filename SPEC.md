# gamep2p - Browser 2D Fighting Game (Tekken-style), 1v1 over the internet

## 1. Goal

A polished, browser-based 2D fighting game where two friends fight each other in real time from different networks.
No install: open a URL, share a room code, fight.
Single EC2 instance hosts everything.

Non-goals (v1): 3D, ranked matchmaking, accounts, mobile touch controls, more than 2 players per room, mid-match reconnect.

## 2. Tech stack (pinned)

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript 5.x everywhere | one language, shared types between client/server/sim |
| Runtime | Node 22 LTS (`.nvmrc`, `engines`), pnpm 10, Turborepo 2 | `apps/web`, `apps/server`, `packages/*` |
| Client rendering | Pixi.js 8.x (WebGL) | fast 2D sprites, particles, spritesheet atlases |
| Client UI | React 19 + Vite 6 + Tailwind 4 + Framer Motion 12 | menus, overlays, animated HUD; canvas handles the fight |
| Netcode | WebRTC DataChannel (unreliable, unordered) P2P + rollback | lowest latency for 2 players; rollback hides jitter |
| Signaling + rooms | Fastify 5 + `ws` 8 | SDP/ICE exchange, room codes, slot assignment |
| NAT traversal | coturn (pinned image tag) on the same EC2 | STUN + TURN fallback for symmetric NAT / CGNAT |
| Deterministic sim | `packages/sim`, pure TS, `Int32Array` state, fixed-point ints | rollback needs bit-identical results on both peers |
| Reverse proxy / TLS | Caddy 2 | auto Let's Encrypt, Brotli, HTTPS is required for WebRTC secure context |
| Process mgmt | Docker Compose | `docker compose up -d` on EC2 |
| CI | GitHub Actions | typecheck, tests, build, ssh deploy |
| Assets | pixel-art packs (licence verified before use) + own VFX/UI | keep art scope sane; polish via VFX, lighting, UI |

## 3. Architecture

```
Browser A  <== WebRTC DataChannel (inputs, ready, hashes) ==>  Browser B
    \                                                            /
     \--- wss: signaling (SDP/ICE, room, slot) ---- Fastify/ws on EC2
      \--- STUN/TURN --------------------------- coturn on EC2 (host net, external-ip=EIP)
```

- The server never simulates the game; it assigns P1/P2 slots and relays signaling.
- The DataChannel is opened immediately on room join.
  Character select, stage select, ready, rematch, and inputs all ride the DataChannel; signaling WS is only used until ICE completes.
- Each client runs the identical deterministic `sim` at 60 ticks/s inside a **Web Worker** (netcode + sim).
  The main thread only renders, samples input, and plays audio.
  Reason: background tabs throttle `requestAnimationFrame` to 0; the Worker keeps ticking via `setTimeout`/`setInterval` so the peer never stalls.
- Only inputs (a few bytes per tick) cross the wire.
- If direct P2P fails, TURN relays the DataChannel; game logic unchanged.

### 3.1 Match start

1. Server assigns slot on join: first peer = P1, second = P2.
2. ICE completes, DataChannel `open`.
3. Both pick character/stage over DataChannel, both send `READY`.
4. P1 sends `START { seed: u32, inputDelay: u8 }`.
   Both peers set frame = 0 and begin ticking on receipt.
   P1's `inputDelay` setting wins for the match.
   The channel is unreliable, so `SELECT`+`READY` are re-sent every 300 ms while ready and `START` is sent 5 times 60 ms apart; receivers ignore repeats.
   P2 never sends `START`; a stray `START` from P2 is ignored.
5. Room identity travels in the URL hash (`#room=CODE&token=...`), so the token never appears in server access logs or referrers.
   Opening an invite link lands directly in the lobby and joins.

### 3.2 Rollback netcode (packages/netcode)

`Session` is transport-agnostic: the app decodes DataChannel bytes and calls `receive(msg, now)`, calls `tick(localInput, now)` once per 60 Hz frame, and sends every message in the returned `out` list.

- Frame model: `frame()` is the last simulated frame (0 = initial state).
  Frame n is produced by consuming the inputs scheduled for frame n.
  A local input pressed on the tick that advances to frame n is scheduled for frame `n + inputDelay`.
  Frames `1..inputDelay` are neutral for both sides so the first frames need no exchange.
- Input delay: 2 frames default, user-adjustable 0..5. Both peers must use the same value (sent in `START`).
- Max rollback: 8 frames; a tick that would put the local sim more than 8 frames past the last confirmed remote input stalls with `stall = 'waiting'` and a "waiting for opponent" indicator.
- Every tick (also when stalled) sends one `INPUT` message.
  The window is `[max(1, min(localFrame, peerFrame) - 8) .. newestScheduledLocal]`, clamped to 16 entries, where `peerFrame` is derived from the newest input frame the peer has sent (its frame + delay at send time).
  A fixed "last 8" window is not enough: a stalled peer can be missing inputs older than that, which deadlocks both sides.
  The app should call `resendInputs()` on a timer while it is not ticking (e.g. hidden tab).
- Prediction = repeat the opponent's last confirmed input.
  Predicted values are written into the remote input ring so a later confirmation can detect the mispredict.
  Rollback runs at the start of the next `tick()` (or on `resync()`): restore snapshot `frame - 1`, re-simulate to the current frame.
- Snapshots: sim state is a single preallocated `Int32Array`.
  Snapshot = `ringBuffer[frame % 16].set(state)` after every simulated frame. Zero allocation during play.
- Sim events are emitted once per frame number: a frame re-simulated by rollback never re-emits events (rollback event dedupe).
  Mispredicted events that were already emitted are not retracted; the presentation layer must tolerate this (short sounds/particles only, no state).
- Desync detection: each peer hashes (FNV-1a over the state array) every 30th *confirmed* frame, taken from the snapshot ring, and sends `HASH`.
  Checkpoints whose snapshot has already been overwritten are skipped by both sides.
  On mismatch: `onDesync({frame, localHash, remoteHash})` fires once, the match ends in a "Desync" results state, and the client offers "Download replay".
- Replay: both peers record the confirmed input stream per match (2 x u16 per frame, interleaved P1, P2 from frame 1).
  Replay file = `{ version: 1, seed, characters, stage, inputDelay, inputs[] }`; `runReplay()` re-runs it offline in Training to reproduce desyncs.
  The Worker answers a `replay` request with the stream recorded so far (local matches record every stepped frame the same way, with `inputDelay: 0`).
  The Fight screen requests it when the match ends and waits at most 500 ms before showing Results, so the file is complete even on desync or disconnect.
  "Download replay" saves it as JSON named `<p1>-vs-<p2>-<seed hex>-<frames>f.json`; the item is hidden when nothing was recorded.
  Playback: Title -> "Watch Replay" opens a file picker; the file is validated (version 1, known characters, even-length u16 stream, at most 1 hour of frames) and a bad file shows an inline error on the Title screen.
  The Worker runs `start-replay`, stepping the recorded pair per frame at 60 Hz with live input ignored, and posts `replay-end` when the stream is exhausted.
  The Fight screen shows a REPLAY badge with a progress bar and frame counter; Esc stops playback.
  Playback controls: Space pauses/resumes, Right arrow (or `.`) pauses and advances exactly one frame, `[` and `]` step the speed through 0.25x / 0.5x / 1x / 2x / 4x.
  Seeking: Left arrow (or `,`) pauses and steps back one frame, Shift+Left/Right jumps 5 s (300 frames), Home restarts from frame 0; seeking past the end lands on the last frame and playback then ends normally.
Controls are sent to the Worker as a `playback` message; while paused the Worker holds its frame clock so resuming never bursts, and speed scales the frame period (the 4-frame catch-up cap still applies).
Seeks are exact: the Worker keeps a state snapshot every 300 frames as playback advances and re-steps from the nearest earlier snapshot (or a fresh state from the seed) to the target frame, posting a single frame when done.
  The badge reads PAUSED while paused and shows the multiplier whenever speed is not 1x.
  Playback ends into a Results screen with no rematch or download; a stream that runs out before match end (mid-match quit or disconnect) shows the winner decided so far with the reason "replay ended early".
  Live rollback state must equal the offline replay of the same inputs (asserted by the harness).
- Clock sync: a `PING` is sent every 30 frames with a u32 millisecond timestamp (`floor(performance.now())`), echoed by `PONG`; RTT is measured from it.
  Frame advantage = `localFrame - (peerNewestInputFrame - inputDelay + RTT/2 in frames)`, smoothed with an EMA.
  When the advantage exceeds 1 frame the ahead peer skips one tick (`stall = 'sync'`), at most once per 10 frames.
- Disconnect: no packet for 3 s shows a "connection lost" overlay; 10 s = forfeit, other player wins (`connectionStatus(now)`).
  No reconnect in v1.

### 3.3 Deterministic simulation (packages/sim)

- State: one `Int32Array` with a documented offset table (`frame`, per-player block, projectiles, round, timer, rngSeed).
  `step(state, inputs: [u16, u16]): void` mutates in place.
- Fixed-point: positions/velocities in **1/64 px** units.
  All multiplies go through `Math.imul`, division through an `idiv` helper (no `/`), no floats, no `Math.random` (xorshift32 seeded from `START`).
  Documented ranges: positions < 2^20, velocities < 2^12, so products stay under 2^31.
- Input is a sampled bitmask per tick (see 5.1), never event-driven.
- Frame data per move: startup / active / recovery, hitboxes and hurtboxes per frame as rectangles in **character-local space, x mirrored by facing**.
  Facing only flips while grounded.
  Fields: damage, hitstun, blockstun, pushback, launch (y velocity), knockdown, cancel windows, hit level (high/mid/low/throw).
- Combo system (Tekken feel = juggles):
  - Damage scaling by hit index: 100 / 80 / 70 / 60 / 50%, floor 50%.
  - Juggle gravity: base gravity + 1/64 px per additional airborne hit, so long juggles fall out.
  - Hitstun decays 1 frame per hit after the 4th.
  - Wall/corner: pushback transfers to attacker when defender is at the wall.
- Systems: walk, back-dash, dash (double-tap forward/back within 10 f), jump, block (hold back; high/mid/low: highs whiff on crouchers, lows hit standing block, mids hit crouch block), throws (LP+RP, tech with LP or RP within 8 f), KO, round timer, sudden death.
- Cancels only trigger on contact (hit or block), never on whiff, so cancel chains are a reward for landing the first hit.
- Input buffer: a button pressed during the last 4 frames of recovery/blockstun/hitstun/knockdown/getup/dash fires on the first actionable frame. Buffering during hitstun and knockdown makes a reversal on wake-up reliable, and it also means the buffer decays in those states instead of a stale press surviving a long combo.
- The buffer also runs while airborne, so a ground button pressed on the way down fires on the first grounded frame instead of being dropped. An air move on that button still wins: the jump state tries `findMove(air)` first and only buffers the press when no air move matches, and an air attack in progress cannot restart, so its late presses always buffer. The window is the same 4 frames, so a press early in a jump has expired by landing.
- Round draw (double KO or equal HP at time over) awards a round to both players.
  If that makes both reach the win target, a sudden-death round is played at 20% HP.
- The buffer also feeds the cancel window: if a cancel is pressed a few frames before the window opens, the button is still held once it does, so `findMove` (which needs a fresh press) misses it. In that case the buffered move is used instead, provided it is listed in the cancelling move's `cancelInto`. A buffered move the current move cannot cancel into is left alone and fires at the end of recovery as before.

- Dashes buffer too: forward/back taps are tracked in *every* state, so the second tap of a double-tap made during recovery, blockstun, hitstun or a jump completes there and is stored in `P_DASH_BUF`/`P_DASH_BUF_T` (same 4-frame window), starting the dash on the first actionable frame. In grounded neutral the tap is detected and consumed on the same frame, so a normal double-tap dash is unchanged. The dash buffer is consumed after the move buffer, so an attack buffered in the same window still wins.
- Jumps buffer too: a fresh up-press in *any* state sets `P_JUMP_BUF` to the same 4-frame window, so an up tapped and released during recovery, blockstun, hitstun or just before landing still jumps on the first actionable frame instead of being dropped.
The jump buffer is consumed after the move and dash buffers, so a buffered attack or dash in the same window still wins, and the slot is cleared when the jump starts so one tap never produces two jumps.
- Throws buffer too: LP+RP with a fresh press and no down held is stored as a `BUF_THROW` (-2) sentinel in the buffer slot and starts `Throwing` on the first actionable frame. It outranks a normal on the same frame, exactly as in grounded neutral, and a buffered throw expires with the same 4-frame timer. Because the buffer is only consumed on the ground, a throw buffered in the air waits for landing.
- Throw tech is lenient in the same spirit: a fresh LP or RP press stays valid as a tech for `TECH_BUFFER` (4) frames after it happened (`P_TECH_BUF`), so a punch thrown out just before being grabbed still techs even though the button is already held down by the time the `Thrown` state starts. A punch held from further back than that window does not tech, so mashing a held button is not a free escape.
- Hitstop freezes the whole sim (both players) for the move's `hitstop` frames; buffered presses still register during hitstop.
- Data-driven characters: `characters/*.json` validated with a Zod schema at load; invalid frame data throws.
  The sim never hardcodes a character.
- Sim emits events `{ frame, type, ... }` (hit, block, whiff, ko).
  The renderer/audio consume them only when the frame is **confirmed** (both inputs known) or dedupes by `(frame, type, playerId)` so rolled-back hits never play twice or at all.

## 4. Gameplay spec (v1)

- 3 characters at launch: **Kael** (rushdown), **Brak** (grappler) and **Sable** (zoner), 4 stretch.
  The roster is data-driven: a new fighter is one `packages/sim/characters/<id>.json`, an entry in `CHARACTERS`/`CHARACTER_IDS` (`apps/web/src/match.ts`, the index is the wire/replay id so only append) and a `FIGHTERS` card in `apps/web/src/ui/fighters.ts`; the select grid, lobby picker, move list and replay names read those lists.
- Best of 3 rounds, 99 s rounds, sudden death on double KO.
- Inputs: 4 directions + 4 attack buttons (LP, RP, LK, RK) + throw (LP+RP). Naming is internal; rename before any public release.
- Move list per character: 10 normals (8 ground, 2 air), 3 motion specials, 1 throw, 1 "burst" super at <25% health.
  Air normals are `mid` so jump-ins connect on crouchers (a `high` whiffs on anyone crouching, see 3.3).
  `tools/chardata` (`pnpm chardata` at the root, `chardata [--strict] <file|dir>`) validates every `characters/*.json` with the sim schema and lints what the schema cannot express: the roster counts above, id = file name, no two normals on the same input, `cancelInto` needs a `cancelWindow`, damage <= 35% of max HP, highs/lows whose hitbox height contradicts their level, blockstun above hitstun; errors fail the command, warnings only fail with `--strict`.
- Motion inputs (`packages/sim/src/sim.ts`): each frame the sim shifts the player's relative direction (forward/back/down/up bits, so motions read the same on either side) into a 24-frame history (`P_DIR_HIST0..2`, one nibble per frame, `MOTION_WINDOW` = 24).
  A move whose `motion` list is non-empty only matches when its directions appear in order (gaps allowed) inside that window; the match scores above any plain-direction move on the same button, and starting any move clears the history so one motion feeds exactly one special.
  Specials use `dir: "any"`, so the direction held at the button press is irrelevant.
  Because the history is relative, a side switch invalidates it, so whenever a player's facing flips - a crossup landing behind them, or a throw spinning them round - the sim mirrors the whole buffer, swapping the forward and back bit of every stored nibble.
  A motion half-entered before the flip therefore keeps meaning what the player's hands are doing: the same physical quarter-circle finishes as the quarter-circle-*back* special on the new side, rather than matching nothing at all (or, worse, firing the move for the opposite motion).
  Kael: `blitz_rush` (down, downforward, forward + LP, advancing mid), `rising_dragon` (forward, down, downforward + RP, launcher), `tornado_kick` (down, downback, back + LK).
  Brak: `boulder_toss` (down, downforward, forward + RP, projectile), `quake_stomp` (down, downback, back + RK, low knockdown), `goring_charge` (back, forward + LP, long-range knockdown).
  Sable: `needle_shot` (down, downforward, forward + LP, fast projectile), `drift_orb` (down, downback, back + RP, slow long-lived projectile so both can share the screen), `mist_veil` (down, downback, back + LK, close-range knockdown with a negative `advance` that carries Sable backwards); her burst is the only projectile super.
  Sable walks back faster than forward (`backSpeed` 4 > `walkSpeed` 3) and has the longest backdash, with the lowest throw damage of the cast.
- Keyboard default (WASD + UIJK) and gamepad; remappable, saved in localStorage.
- Local versus (one keyboard or two pads), Training (dummy, hitbox overlay, input display, replay playback).
- Training rules (applied by the Worker around `step()`, never inside the sim): the round clock is pinned to 99 s, both health bars refill once both fighters have been in neutral (idle/walk/crouch, no stun) for 60 consecutive frames, and `Tab` cycles the P2 dummy through stand / crouch / block / crouch block / cpu / manual (manual hands P2 back to its own bindings; block holds away from P1 based on the dummy's facing).
  Versus CPU is a full match (rounds, timer, results, replay recording) in which the Worker synthesises P2's bitmask from the same `Cpu` before `step()`, seeded from the match seed so the recorded replay plays back identically; it is refused online and in training, where the `cpu` dummy mode covers it.
  Difficulty (`CPU_TUNING`) scales the decision hold, the attack cooldown, the throw rate, the special/super rates and - on easy only - the chance an incoming attack is blocked at all; `normal` is the tuning the training dummy has always used, and the extra block roll is skipped at 100% so its input stream is unchanged.
  Versus CPU hands the `Cpu` P2's parsed character, which is where its command list comes from: ground motion specials are performed by queueing one input mask per frame (each direction held `MOTION_HOLD` = 2 frames, then the button alone so the sim sees a fresh press with the motion still inside its 24 frame history), converted from relative to absolute directions using the CPU's own facing so a quarter-circle is not mirrored when it stands on the left.
  The desperation super (a button pair with no motion) is thrown at attack range under the same HP gate the sim enforces, so the mechanic the HUD advertises now exists on both sides of the screen.
  A queued motion outranks a new decision and is abandoned outright if the CPU is hit mid-input, since the sim clears the direction history on any move.
  The air game is handled from the same character data: a jumping opponent inside `ANTI_AIR_RANGE` (130 px) is met with the character's launching special if it has one and its launching normal otherwise, and no throw is attempted at an airborne opponent because the sim refuses to grab one.
  During its own jump the CPU presses one of its air normals inside `AIR_ATTACK_RANGE` (115 px); `PState.Jump` was always actionable, but every ground button is rejected by the sim's air/ground move filter, so before this a CPU jump-in landed without an attack.
  Projectiles are answered by holding back: an active projectile the CPU does not own, travelling toward it and within `PROJ_BLOCK_RANGE` (200 px), outranks every other decision and is stood-blocked for `PROJ_BLOCK_FRAMES` (12) frames.
  Standing is enough because every shipped projectile is a `mid`, and the check also runs while the CPU is in stun so a fireball meeting it on wake-up is still guarded.
  This applies with or without a character - the training dummy walked into fireballs too - while the special, super and air behaviour above still needs the parsed character and is otherwise unchanged.
  Versus CPU also hands the `Cpu` P1's parsed character, used for one thing only: reading the hit level of the move P1 is currently committed to (the sim stores its index in `P_MOVE`), so the block height is correct rather than guessed - lows are met crouching, everything else standing, both when the CPU is free to act and while it is still in blockstun.
  Without P1's character (the training dummy, and any older call site) the CPU falls back to the previous 35% crouch roll, so its input stream there is unchanged.
  Without a character (the training dummy) the `Cpu` behaves exactly as before: normals, throws and movement only.
  `cpu` (`apps/web/src/worker/cpu.ts`) drives the dummy with a deterministic opponent AI so training doubles as a solo fight: it reads only the snapshot and its own xorshift state (never the sim's RNG), returns a plain input bitmask, and re-decides at most every `REACT_FRAMES` (10) frames so it cannot react faster than a human.
  Its policy is block first (hold away, sometimes crouching, while P1 is in the first 24 frames of an attack, and keep holding away through its own stun so wake-up pressure is guarded), then walk in from beyond `ATTACK_RANGE` (105 px) with occasional jump-ins and spacing resets, then poke or throw once close, rate-limited by an attack cooldown so it never mashes.
  A combo that empties a bar still KOs and resets the round, and Esc opens the pause menu (RESTART replays the fight from the start, QUIT returns to the title).
  Training records no replay, because state edited outside `step()` would not re-run faithfully.
  Frame advantage: after every hit or block the Worker's training wrapper counts, from the connecting frame, when each fighter can act again (not attacking, in stun, down, getting up, throwing or KO'd) and reports `defenderFree - attackerFree` from P1's point of view (positive = P1 recovers first, sign flipped when the dummy attacks in manual).
  A follow-up hit restarts the count so a combo reports the advantage of its last hit; throws are not measured.
  The HUD training badge shows it as `ADV +N`/`-N` (gold plus, red minus, `--` before the first measurement; `data-advantage` carries the number or `none`).

## 5. Client

### 5.1 Input

- Keyboard and Gamepad API are **polled** once per tick into a u16 bitmask; the Worker receives the bitmask via `postMessage`.
  Event-driven input drops presses between frames.
- Gamepad-first menu navigation (`src/input/padNav.ts`): menus poll `navigator.getGamepads()` every 16 ms through `PadEdges`, which reports rising edges only, so a held button fires once.
  The four direction bits are the exception: holding one repeats after `DAS_MS` (400 ms) and then every `ARR_MS` (90 ms), matching the auto-repeat the browser already gives a held arrow key, so a stick held across a long character grid glides instead of needing one tap per cell.
  `ok` and `back` never repeat, and releasing a direction clears its deadline so the next press pays the full delay again.
  The repeat is driven by a caller-supplied monotonic clock that defaults to 0, so a caller wanting edges only gets exactly the old behaviour.
  Standard mapping for menus: dpad or left stick = move, `A`/`X` = confirm, `B`/`Y` = back; the Title and Results menus accept any pad, character select uses pad 0 for P1 and pad 1 for P2.
  Edge state must live outside React re-renders (a ref), otherwise a re-registered poller sees a held button as a new press.
- Sampling rule: the main thread keeps a held-key set from `keydown`/`keyup` (`KeyboardEvent.code`, so layouts do not matter) and samples it plus `navigator.getGamepads()` on every animation frame, posting `{p1, p2}` only when a mask changes.
  A 16 ms `setInterval` keeps sampling while `requestAnimationFrame` is paused in a hidden tab.
- Edge flush: `attach()` also takes an `onEdge` callback and fires it after every `keydown`/`keyup` that actually changed the held set (auto-repeat and releases of unheld keys are ignored), and both match controllers use it to sample and post on the spot.
  Polling alone leaves a press sitting unseen for up to a display frame before the Worker's next tick can act on it; flushing on the edge cuts that dead time to a `postMessage`, on the press and on the release alike.
  This changes only how fresh the bitmask the Worker reads is - the Worker still ticks on its own fixed 16.67 ms clock - so replay and rollback determinism are untouched.
- Press latching (`src/input/latch.ts`): polling alone loses a button tapped and released inside one 16.67 ms frame, because both the browser sampler and the Worker keep only the newest bitmask.
  `PressLatch` records the rising edge of every attack bit it is shown and ORs it into the next tick, so a press is guaranteed at least one frame of life and short taps always produce a move.
  The poller applies the same rule to keys pressed since the last `sample()`; the Worker applies it again on receipt, which covers the race between the rAF sampler and the 16 ms fallback both draining the same tap.
  Only `LP/RP/LK/RK` latch (`LATCH_MASK`) - carrying a direction into a later frame could produce left+right at once and corrupt motion inputs.
  The latch is reset on start/stop/pause-teardown and bypassed during replay playback, so recorded input streams stay reproducible; latched frames are what gets recorded, so replays match what was played.
- Default keyboard: P1 `WASD` + `UIJK`, P2 arrows + numpad `4/5/1/2`.
  Gamepad standard mapping: dpad or left stick = directions, `X/Y` = LP/RP, `A/B` = LK/RK; pad 0 is P1, pad 1 is P2.
  Stick directions use a Schmitt trigger (`src/input/axis.ts`): a direction turns on past `AXIS_ON` (0.5) but only turns off once the stick falls back below `AXIS_OFF` (0.3).
  With a single threshold a stick resting near 0.5 chatters, so a walk stutters, a held crouch drops out, and in menus each wobble fires a fresh rising edge and jumps the cursor an extra cell; the same thresholds are used by the fight poller and by `padNavMask`.
  While a match runs, `InputPoller.attach` polls both pads every `PAD_POLL_MS` (4 ms) instead of only at sample time.
  A pad has no events, so before this the keyboard flushed a press to the Worker the instant it arrived while an identical pad press waited up to a full display frame, and a press that began and ended inside one frame was never seen at all.
  The poll flushes the new mask on any change and latches pad attack rising edges (`LATCH_MASK` only, same rule as the keyboard) until the next `sample()`, so pads and keys now have the same latency and the same sub-frame tap guarantee.
  Losing focus (window `blur`, or a `visibilitychange` that hides the document) calls `InputPoller.releaseAll()`, which clears the held keys, the latched taps and all three pad masks, then flushes the now-empty mask on the same edge path as a keyup.
  The browser delivers no keyup for a key that was down when focus left and a hidden tab gets no animation frames, so without this the sim kept reading the last mask sent for the whole time the player was away - holding forward into the corner, or repeating an attack, in an online match that cannot auto-pause.
  A held pad button re-arms on the next 4 ms poll once focus returns, so the release is momentary rather than sticky.
- Bindings are stored in `localStorage` key `gamep2p.bindings.v1` as `[Bindings, Bindings]` of key codes; unknown keys fall back to defaults.
- Worker loop: a 4 ms `setInterval` checks `performance.now()` against a fixed 16.67 ms schedule and steps at most 4 frames per wake, resyncing the schedule if it falls further behind, so timer drift never changes sim speed.
  Each stepped frame posts a copy of the state (`Int32Array.slice()`, transferred) plus that frame's events.
- Renderer/HUD read only that snapshot: the sim owns all gameplay state, the renderer owns only cosmetic state (sparks, shake, banners).
  Intro banners key off the `PreRound -> Fight` phase transition, not the `round_start` event (which fires at the start of pre-round).
- Health bars: the coloured fill tracks HP frame-exactly while the gold ghost bar behind it lags (`ui/ghostHp.ts`).
  A hit starts a 550 ms hold during which the ghost keeps the pre-combo high-water mark, so further chip in the same combo drains as one bar rather than a staircase; after the hold the ghost matches the fill and a 0.5 s CSS ease drains it.
  Healing (round reset, rematch) snaps the ghost up immediately. The ghost state is advanced at frame time in `Fight.tsx`, not during render, so it survives StrictMode double-renders; `data-ghost` on the bar exposes the value for tests.
- Super threshold: supers are desperation moves gated on `requiresHpBelowPct`, so the HUD reads that threshold out of the character JSON (`ui/superMeter.ts`) and draws a gold notch on the health track at it.
  The notch is positioned from the bar's own origin (`left` for P1, `right` for the flipped P2 bar) so it stays aligned with the fill.
  Crossing the threshold fades in a pulsing "SUPER READY" flag under the bar (`data-testid="super-ready-p1"`/`p2`); it clears again on heal, and a fighter at 0 HP is never armed.
  `superState` uses `hp <= threshold` to match the sim's `hp * 100 > MAX_HP * pct` rejection exactly, so the flag can never disagree with whether the move actually comes out.

### 5.1.1 Online transport (apps/web/src/net)

- `PeerLink` owns the signaling WebSocket and one `RTCPeerConnection` with a single DataChannel `game` (`ordered: false, maxRetransmits: 0`).
  P1 (slot 1) always offers, either on `slot { peerPresent: true }` or on `peer-joined`; P2 answers.
  ICE candidates that arrive before the remote description are queued and flushed after it is set.
  The answerer may see `ondatachannel` with the channel already `open`, so "connected" is derived from `readyState`, not only `onopen`.
  Once the channel opens the signaling socket is closed with `leave`; the room stays alive on the server only for the other peer's socket.
- Path detection reads `getStats()` after open: the selected candidate pair is `relayed` if either candidate is `relay`, else `direct`.
- Two channels per connection.
  P1's offer carries a reliable, ordered `lobby` channel that the main thread owns for the whole session: `SELECT`/`READY`/`START` in the lobby, `FORFEIT` during a fight, `REMATCH`/`BYE`/`START` on the online Results screen, and peer-left detection (its `close` fires `onPeerLeft`).
  Each match then opens a fresh `game` channel with `negotiated: true` and a shared id (`16 + match index`, both peers create it locally, no SDP round trip), `ordered: false`, `maxRetransmits: 0`; redundant INPUT windows cover loss.
- Worker ownership: the sim Worker runs the netcode `Session` and, on Chromium 138+, owns the `game` channel outright.
  The main thread never sends or receives on the game channel, which is the condition for transferring an `RTCDataChannel` into a Worker (it is refused with `DataCloneError` after any traffic), so `OnlineMatch` transfers it right after `createDataChannel`.
  Chromium 138+ and Firefox 153 both accept the transfer (verified by the online E2E on each, which asserts `data-bridged="false"` on the net badge).
  Where the transfer is refused (Safari) the main thread bridges the game channel's bytes through `postMessage` both ways (`net` in, `send` out), costing two main-thread hops per direction; the net badge then shows `bridged`.
  Appending `&bridge=1` to the invite hash forces this fallback on any browser (read once at load); the online E2E uses it to run a bridged peer against a Worker-owned peer and checks both stay in lockstep.
  Stopping the match terminates the Worker, which closes that match's game channel; the peer's Worker reports `closed`, which only ends the fight if it has not already ended.
- The Worker applies rollbacks on receipt of an INPUT (`resync()`), not only at the next tick, and re-sends the redundant input window every 50 ms while stalled.
- Net badge (bottom-left in online fights): local slot, RTT, rollbacks in the last second, and `waiting for opponent` / `connection lost` while stalled.
  `forfeit` (10 s silence) or peer `leave`/channel close ends the match with the local player as winner; a hash mismatch ends it as `desync detected` with no winner.
- Online input: the local player always uses the P1 bindings / pad 0, whichever slot they hold.
- Escape during an online fight opens a Forfeit confirm instead of quitting immediately.
  Confirming sends one `FORFEIT` over the reliable lobby channel and goes to Results as the loser (reason `you forfeited`); the peer's `OnlineMatch` decodes lobby traffic during the fight only for `FORFEIT` and ends the match as the winner (reason `opponent forfeited`).
  The connection stays up, so both Results screens still offer a rematch.
- Rematch (`src/ui/OnlineResults.tsx`): after a completed online match the lobby channel stays open and the results screen holds a vote.
  Choosing Rematch sends `REMATCH` every 300 ms over the lobby channel until the screen unmounts (a peer that voted first still needs ours to know both agreed).
  When P1 has seen both votes it sends `START` with a fresh seed and P1's input delay five times, 60 ms apart, and both peers re-enter the fight with the same characters and slots.
  Back to title sends `BYE`; receiving `BYE` (or the connection dropping) shows `Opponent left` and removes the Rematch option.
  Matches that ended by `opponent left` / `opponent disconnected` / `desync detected` offer no rematch; the two forfeit reasons do.
  The Worker ignores any late `REMATCH` that arrives after the new session starts.
- Input delay is stored in `localStorage` key `gamep2p.inputDelay.v1` (0..5, default 2), adjustable from the Settings screen's stepper (`src/prefs.ts` clamps on load and save); P1's value is used for the match and sent in `START`.

### 5.2 UX (must look professional)

Design: dark arena aesthetic, charcoal `#0B0D12` base, `#FF3B3B` (P1), `#3B82FF` (P2), gold `#F5C542` for KO/timer.
Type: `Bebas Neue` for numerals/titles, `Inter` for UI text.
Motion: animated screen transitions, health bars with delayed ghost bar, hit sparks, screen shake on heavies, slow-mo on KO.
Slow-mo on KO lives in the sim, not the renderer, so it is deterministic and rollback-safe: when a round ends by KO (`S_KO_SLOWMO` = 1, never on time-over) the world only advances on even `S_PHASE_T` frames for the first `KO_SLOWMO_FRAMES` (60) frames of `RoundEnd`, so the fall plays at half speed for one second and then resumes at full speed.

Screens:
1. **Loading** (`src/ui/Loading.tsx`, `src/boot.ts`) - boot screen with a progress bar over three checks, then the Title (or the lobby when the URL carries an invite hash).
   All art and audio are procedural, so there are no atlases to fetch; the checks cover what actually gates the first fight: the web fonts (`document.fonts.load` for Bebas Neue / Inter, 3 s timeout, a fallback face is not a failure), a WebGL context probe, and one throwaway sim Worker answered with `ready` to a `ping` so the sim + netcode module is compiled and cached (8 s timeout).
   The screen stays up at least `LOADING_MIN_MS` (600 ms) so the bar reads as a bar; a WebGL or Worker failure keeps the screen with the message and a RETRY button instead of a blank arena later.
   Test hooks: `data-testid=loading` with `data-error`, `loading-step`, `loading-error`.
   Static assets are served compressed by Caddy; if real atlases arrive later they join the step list here (budget < 30 MB).
2. **Title** - logo, animated background, Local Versus / Versus CPU / Arcade / Training / Play Online / Watch Replay / Settings, plus the stage card (screen 5).
   The Versus CPU row carries a difficulty chip (`data-testid=cpu-difficulty`, `data-difficulty`); `A`/`D` (or the arrows, or a click on the chip) cycles easy -> normal -> hard while that row is selected and the choice persists in `gamep2p.cpuDifficulty.v1`.
   The Arcade row shows the best run so far (`data-testid=arcade-best`, `data-best`) once one bout has ever been cleared.

   **Arcade mode** (`src/ui/arcade.ts`) is a three-fight single-player ladder.
   `arcadeLadder(player)` is pure and deterministic: the other roster members in order at `easy` then `normal`, and a mirror match against the player's own fighter at `hard`, each bout on its own stage.
   A run is only `{ player, bout }`; every bout is an ordinary versus-CPU match (recorded and replayable), so the sim, netcode and replay paths are untouched.
   The fight HUD carries the progress line under the round counter (`data-testid=arcade-banner`), and the results screen chains the run: `Next fight` after a win, `Try again` after a loss, and no continuation once the ladder is cleared, with the reach summarised under the menu.
   `gamep2p.arcadeBest.v1` records the most bouts ever cleared in one run and only ever grows.
3. **Online lobby** - Create room (6-char code + copy invite link) / Join room (paste invite link).
   Shows: signaling -> waiting for opponent -> connecting P2P -> connected (direct / relayed).
   Fighter pick and ready-up live on the same screen (v1 merges character select into the lobby); the opponent's pick and ready state update live.
4. **Character select** (`src/ui/CharacterSelect.tsx`) - Local Versus, Versus CPU, Arcade and Training go through it; online keeps the merged lobby pick.
   In the single-player modes (training and versus CPU, `data-cpu` carries the difficulty) P1's controls pick P2 as well, once P1 has locked in.
   In arcade (`data-arcade=1`) only P1 picks: the P2 panel previews the first rung of the hovered fighter's ladder and a single lock-in starts the run.
   One shared grid, two cursors at once: P1 moves with `A`/`D`, locks in with `U`/`J` (or Enter/Space) and unlocks with `I`/`K`; P2 moves with the arrows, locks with `Numpad4`/`Numpad5`/`NumpadEnter` and unlocks with `Numpad1`/`Numpad2`.
   Gamepads: pad 0 moves P1 with dpad/stick left-right, locks with `A`/`X`, and `B`/`Y` unlocks or backs out like `Esc`; pad 1 does the same for P2 (in training pad 0 drives the dummy after P1 locks, like the keys).
   Clicking a cell moves P1's cursor (right-click moves P2's) and each side panel has a LOCK IN button.
   A locked cursor ignores movement; `Esc` unlocks the most recently locked side, or returns to the Title when nothing is locked.
   Training: once P1 has locked in, the P1 keys drive the dummy's (P2) cursor and lock.
   When both sides are locked a portrait reveal (names slam in from each side, VS in the middle) holds for `REVEAL_MS` (1400 ms), then the fight mounts with a fresh seed and the Title's stage pick.
   Side panels show name, archetype, tagline and speed/power/range bars from `src/ui/fighters.ts` (presentation only; the sim reads the character JSON).
   Test hooks: the screen root `data-testid=select` carries `data-ready` (`"10"` = P1 locked only), `data-cursor` (P1 and P2 grid indices) and `data-training`, `panel-p1`/`panel-p2` carry `data-fighter` and `data-ready`, the reveal overlay is `data-testid=reveal`, and the fight's arena host exposes `data-p1`/`data-p2`.
5. **Stage select** - 3 stages with parallax: Neon District, Ember Temple, Frost Summit (`src/render/stages.ts`).
   Stages are cosmetic and procedural (no atlases): a banded sky gradient, a horizon glow and two or three silhouette layers (`towers` / `hills` / `pillars` / `stars`) drawn from a deterministic PRNG, each layer sliding against a camera that eases toward the fighters' midpoint by its `depth` (0 = pinned, 1 = moves with the floor).
   v1 has no separate screen: the Title shows a stage card next to the fighter cards (`data-testid=stage-pick`, `data-stage`), a click cycles it and the index persists in `gamep2p.stage.v1`.
   Local and Training use that pick; online the P1 (room creator) pick rides in `SELECT.stage` and P2 adopts it; replays store the index in `stage` and playback clamps out-of-range values to 0.
   The arena host exposes `data-stage` (stage id) for tests; the sim never reads the stage.
6. **Fight** - Pixi canvas + React HUD (health, round pips, timer, combo counter, input display and frame advantage in training).
   The Worker posts a snapshot 60 times a second, but the HUD is only handed a new `HudState` when something it draws actually differs (`src/ui/hudDirty.ts`): health, chip-ghost, wins, round, timer, phase and combo.
   `hitstop` and `matchWinner` drive fight logic off an always-current ref rather than rendered state, and `frame` is compared only during replay playback, where the badge doubles as a frame-accurate readout for the single-frame step controls, so a settled neutral costs about one React pass a second instead of sixty and leaves the main thread to Pixi.
   The arena host exposes `data-hud-updates` (count of frames that reached React) for tests.
   Move list: `F2` toggles a command-list overlay for both fighters in every fight mode (local, training, online, replay); `Esc` closes it first, so a stray Esc with the list open never quits or forfeits.
   Rows come from the sim's character JSON through `src/ui/moveList.ts` (name, arrow notation such as `↓↘→ + LP`, damage, startup, hit level, tags for launcher / knockdown / projectile / `< 25% HP`) plus the universal throw, so the list can never drift from the frame data; specials are gold, the super is red.
   Test hooks: `data-testid=move-list`, `move-list-p1` / `move-list-p2`, and each row carries `data-kind` (normal / special / super / throw).
   Pause (`src/ui/pause.ts`): `Esc` in a local or training fight opens a PAUSED overlay with RESUME, RESTART and QUIT instead of dropping the match on the spot.
   The overlay is keyboard- and gamepad-navigable like every other screen: W/S or the arrows move a cursor over the three rows, Enter or the pad's OK button picks one, `Esc`/back always means resume, and the mouse keeps working (hovering moves the cursor).
   The cursor resets to RESUME each time the menu opens, so a reflexive Enter can never quit or restart the match.
   RESTART re-runs the fight from frame 0 with the same characters, stage and seed by remounting the match; the Worker, the recorded replay stream and the HUD all start over.
   Pausing posts `{type:'pause'}` to the Worker, which holds `nextTick` at the current time so no sim time accrues and the round clock, the timer and the fighters are all exactly where they were on resume; cosmetics (Pixi ticker, shake decay, sparks) keep running, so the frozen frame is still alive.
   Losing the tab auto-pauses for the same reason - a backgrounded tab throttles the Worker's timer and would otherwise burn the round clock unattended.
   Pause is offline-only: online shares its clock with the peer (`Esc` there is the forfeit confirm) and replay playback has its own Space/step transport, and it is refused once the match is decided so it cannot stall the results hand-off.
   Test hooks: `data-testid=pause-menu` / `pause-resume` / `pause-quit`, and the arena host's `data-frame` (the sim's own frame counter) which must not move while paused.
7. **Results** - winner / Desync state, rematch vote (both accept; status line shows the peer's vote), download replay (local and online), back to title.
   Under the winner's name sits the match summary (`src/ui/matchStats.ts`, `src/ui/MatchSummary.tsx`): how long the match ran, and rounds won, damage dealt and longest combo for each side.
   The tally is folded from the HUD snapshots the fight already produces - damage is read as a drop in the victim's health credited to the other side, so a round reset's refill is not credit - which is why it needs nothing from the sim and works the same for local, versus CPU, arcade, online and replay playback.
   It freezes the moment the match is decided, so the KO hold and the frames the sim keeps stepping after a replay stream runs out are not counted.
   Test hooks: `data-testid=match-summary` with `data-duration` (sim frames), and one `tally-rounds` / `tally-damage` / `tally-best` row per statistic carrying `data-side` values.
8. **Settings** - controls, input delay, audio, music, show hitboxes, resolution scale, motion, fullscreen.
   Settings is keyboard- and gamepad-navigable like every other screen: `apps/web/src/ui/settingsNav.ts` is the pure cursor model - one flat row list (the eight rebindable actions, then the seven option rows), wrapping vertical movement, and `settingsEdit` mapping a navigation press to the edit it performs.
   W/S or up/down move the cursor and scroll the focused row into view; on a binding row A/D switch player column and Enter starts the rebind (the next key is captured, Esc cancels); on an option row A/D adjust the value, Enter raises it and the hitbox and fullscreen switches toggle on any of them.
   Only those keys are intercepted, so a rebind can still capture any other key, and the mouse controls (click a key cell, the +/- steppers) are unchanged.
   Show hitboxes (`gamep2p.showHitboxes.v1`, default off) draws hurt/hit/push boxes in local, online and replay fights; training always draws them.
   `F1` toggles the overlay during any fight and, outside training, saves the new value.
   Resolution scale (`gamep2p.renderScale.v1`, default `0` = auto) sets the Pixi renderer resolution for the 1280x720 logical view: auto renders one backing pixel per screen pixel, otherwise one of 50 / 75 / 100 / 150 / 200 %.
   The canvas is laid out at its logical size and then CSS-scaled to fill the window, so auto is `devicePixelRatio` times that fit scale, quantised up to quarter steps and clamped to 1..3; without the fit factor a 1920x1080 window or a fullscreen view stretched every backing pixel and the whole game read soft.
   Auto is re-applied on every resize and fullscreen change (the renderer is resized in place, the CSS size is untouched); an explicit percentage stays a fixed multiplier of the logical view and is read when the fight mounts.
   The arena host exposes `data-resolution` for tests.
   Motion (`gamep2p.motion.v1`, default `auto`) is the accessibility switch for the game's juice: `auto` follows the OS `prefers-reduced-motion`, `full` and `reduced` override it in either direction.
   `apps/web/src/ui/motion.ts` is the pure model - the resolve, the cycle, and the multipliers - plus the one resolved boolean the Pixi ticker reads, since the arena is built once per fight and could not see a React prop change.
   Reduced motion zeroes the screen shake (a small shake is still the whole viewport moving, which is the thing that triggers motion sensitivity), dims the full-screen impact flash to a quarter rather than removing it, drops the zoom from the screen transition in favour of a shorter cross-fade, and stills the pulsing super badge, the health-bar slide and the menu-item nudge via `html[data-motion='reduced']` CSS.
   Everything else is untouched: hitstop, sparks, sound and the simulation itself are identical, so the setting never changes how a match plays.
   `App` resolves it on mount, on an OS change and on a Settings bump (which dispatches `gamep2p:motion`), and mirrors it onto `<html data-motion>` for the CSS and for tests.
   Fullscreen (`gamep2p.fullscreen.v1`, default off, `apps/web/src/ui/fullscreen.ts`) is the last option row and the only one whose truth lives in the browser rather than in the preference: the player can leave fullscreen with `Esc` or `F11` at any time, so the row, the `<html data-fullscreen>` flag and the row's `data-fullscreen` all mirror `document.fullscreenElement`.
   `setFullscreen` swallows a refused request (no user gesture, a permission policy) and reads the real state back, and it is that reached state - never the requested one - that is stored, so a rejection can neither leave the UI claiming a fullscreen it did not get nor leave a preference `App` would retry on every load.
   `F3` toggles it during a fight next to `F1`/`F2`, and because a reload always lands windowed, `App` re-applies a stored wish on the first key or click and then drops the listener.
   The arena is fitted to `innerWidth`/`innerHeight`, so this is worth about the browser chrome's height on both axes.
   Audio (`gamep2p.sfxVolume.v1`, integer 0..10, default 7, gain = (step/10)^2) sets the SFX volume; 0 mutes and skips synthesis.
   SFX are synthesised with WebAudio (no assets) in `apps/web/src/audio/sfx.ts` for hit (heavy = damage >= 90), block, whiff, throw, KO, round start, jump, land and dash.
   Rollback safety: each (frame, type, player) key plays at most once per match, so frames re-simulated after a rollback never repeat a sound; mispredicted sounds are not retracted.
   The AudioContext is created lazily on the first sound, which is always after the menu key press that started the fight, so the autoplay policy never blocks it.
   The arena host exposes `data-sfx` (enabled) and `data-sfx-played` (count) for tests.
   Menus are not silent either: `apps/web/src/audio/ui.ts` synthesises five cues - cursor `move`, `confirm`, `back`, fighter `lock` and an option `toggle` - shared by the Title/Results menu hook, character select (cursor, lock in, unlock, Esc) and Settings (every option bump).
   They run through one process-wide `UiSfx` on the same volume preference, are throttled to one cue per `UI_THROTTLE_MS` (45 ms) so a held arrow key cannot machine-gun, and every cue is triggered by a real key, pad button or click, so the AudioContext is still only created inside a user gesture.
   Unlike the fight SFX, the menu cues pick up a volume change immediately (`setUiVolumeStep`), so the Settings volume row previews itself as it is bumped.
   Background music (`apps/web/src/audio/music.ts`) is procedural too: a bass line and a lead arpeggio walked over a four-bar minor progression, one track for the menus and a faster one for any arena (fight, online fight, replay), switched from `App` by screen name via `trackForScreen`.
   Notes are queued `LOOKAHEAD` (0.6 s) ahead on the *audio* clock by a 50 ms timer, so a main-thread stall - a Pixi frame spike, a rollback burst - cannot make the music stutter or drift; the cost is that stopping a track leaves up to that much already-queued tail.
   That tail cannot be unscheduled, so each track plays into its own gain node: a track change (or a stop) ramps the outgoing node to silence over `FADE_S` (0.35 s) while the incoming one ramps up from silence, and the outgoing node is disconnected once its last committed note has passed.
   Without it the menu track kept sounding at full volume under the fight track for more than half a second on every transition, in a different key and tempo.
   `notesForBar` is pure (bar index -> notes), which is what makes the scheduler testable without WebAudio.
   Music has its own volume (`gamep2p.musicVolume.v1`, integer 0..10, default 4, gain = 0.6*(step/10)^2 so it sits under the SFX); 0 stops the player outright and the Settings row applies and re-arms the track immediately.
   Nothing here is a user gesture, so the AudioContext starts suspended: the scheduler queues nothing and simply retries `resume()` each tick until the browser lets it run, which is the first key or click.
   Both synths are built from the two generators in `apps/web/src/audio/synth.ts` (`tone`, `noise`), which schedule on the audio clock - the round-start second note now uses that offset instead of a `setTimeout`, which drifted under main-thread load.
   Both generators share one `envelope`: an exponential rise from silence to full gain over `ATTACK_S` (4 ms) before the decay, because a voice that opens at full gain on its first sample is a waveform discontinuity and is heard as a click in front of the sound - most obvious on the short, repeated cues (block, whiff, dash, menu clicks).
   The attack is capped at a quarter of the sound's duration so it never softens a short one, and every ramp target stays above zero since an exponential ramp cannot reach it.
   The fight SFX bus does not connect to the output directly: its master gain feeds a near-brickwall `DynamicsCompressor` (`limiter`, threshold -6 dB, ratio 20, 3 ms attack) first, because the per-sound gains are summed raw and a heavy hit (0.9 + 0.35) landing with a KO or a `land` exceeds full scale, which the device hard-clips into a crackle on exactly the loudest moments; a context without the node falls back to the destination unchanged.
   A volume change is smoothed, not assigned: `rampGain` anchors the bus's master gain at its current value and approaches the new one with `setTargetAtTime` over ~20 ms (`VOL_RAMP_S`).
   Settings previews itself while music plays, so dragging a volume slider used to step the gain once per frame and each step was an audible zipper click on the sustained tone.
   The approach is exponential rather than linear, so it can reach silence and does not disturb the music crossfade's use of linear ramps; contexts without `setTargetAtTime` fall back to the instant assignment.

Rendering: 1280x720 logical, scaled to fit, 60 fps.
The sim advances at a fixed 60 Hz in the Worker while the display ticks at the monitor's rate, so the renderer interpolates between the last two snapshots (`src/render/interp.ts`): each ticker frame places the fighters, their boxes, the projectiles and the parallax camera `elapsed / 16.67 ms` of the way from the previous sim frame to the current one.
Projectiles are paired between the two snapshots by their sim slot (`prevBySlot`), not by their position in the packed draw list: when one of two live projectiles expires the list shifts down, and pairing by index would interpolate the survivor from the dead projectile's last position - a full-screen smear for a frame. A projectile that spawned this frame has no previous record and is drawn where it is.
Two snapshots more than `SNAP_DIST` (90 px) apart are a teleport (round reset, throw warp) and snap instead of smearing.

Poses are blended the same way: `poseFor` runs once per sim frame and the ticker draws the figure from `mixPose(prevPose, curPose, alpha)`, so the limbs glide at display rate instead of stepping at 60 Hz (a limb crossing 60 px in a frame would otherwise jump in 60 px steps on a 144 Hz screen).
The per-sim-frame pass (`drawFighter`) only reads position, facing, the pose and the colours/glows that go with it, plus the debug boxes; the figure itself is painted per display frame (`paintFighter`).
Ground shadow (`src/render/shadow.ts`): the shadow ellipse is drawn at the interpolated height, so it stays welded to the floor line for the whole arc of a jump, shrinking and fading with `groundShadow(air)`.
It is painted into its own unscaled Graphics rather than into the figure's, because the figure's horizontal scale is the facing turn: a body mid-turn is drawn as little as `MIN_TURN_SCALE` wide, and a shadow riding that transform pinched to a sliver on the ground and snapped back on every cross-over.
A snapped position snaps the pose too, so a warp never smears the figure through a blend of two unrelated stances.
Facing (`src/render/turn.ts`): the sim flips a fighter's facing on the single frame the two cross over, and writing that straight onto the figure's horizontal scale mirrored a whole body between two display frames.
The drawn scale is instead walked from -1 to +1 over `TURN_MS` (90 ms) of wall-clock time, so the figure spins on the spot at the same speed on any monitor, and `MIN_TURN_SCALE` keeps it from collapsing to nothing as it passes edge-on.
Facing itself still comes from the snapshot - only the drawn mirror lags, by at most half a turn - so hitboxes, the debug boxes and the sim are untouched; a round reset snaps the turn along with the camera, and reduced motion flips instantly.
Afterimages (`src/render/trail.ts`): every part of the figure is now drawn at display rate, but a fast move still reads as a body that was here and is now there, because one silhouette carries no history.
A sim frame that moves a fighter more than `TRAIL_SPEED` (9 logical px) leaves a ghost of the position and pose it just left, at most one per `TRAIL_GAP_MS` (28 ms) and at most `TRAIL_MAX` (5) alive, each fading from `TRAIL_ALPHA` to nothing over `TRAIL_MS` (150 ms) of wall-clock time on the ticker.
Each ghost also stores the colour the body was drawn in at emit time, so being counter-hit mid-dash flashes the fighter white without retroactively repainting the ghosts behind it.
Ghosts are drawn as a stick silhouette in world coordinates behind both fighters, so they keep the position and facing they were emitted at; a teleport (round reset, throw warp, anything past `SNAP_DIST`) is not motion and emits nothing, a round reset clears the trail, and reduced motion disables it entirely.

Interpolation runs on the Pixi ticker only.
The Worker's `frame` message advances the pacing accumulator and records the new snapshot but paints nothing: the ticker presents every frame it draws and re-interpolates from that same accumulator before the next present, so painting on the sim path as well only built a figure that was overwritten before it could be seen - one wasted repaint of both fighters, the projectiles and the camera per sim frame, 60 a second on top of the display-rate ones.
The canvas carries `data-paints` (the repaint count) so an e2e can assert the repaint rate tracks the display, not the sim.

Repaint gating (`src/render/repaint.ts`): painting at display rate means rebuilding each fighter's `Graphics` from scratch - a dozen stroked segments, four fills and a re-tessellation - 2.4 times per sim frame on a 144 Hz monitor, and a large share of those frames ask for the figure that is already on screen.
Hitstop freezes the sim for 8-12 frames on every hit (so `mixPose` blends a pose with itself and returns bit-identical numbers at any alpha), KO slow-motion holds each snapshot for two sim frames, the pause menu and a paused replay hold the clock entirely, and a downed fighter's pose is constant for the whole knockdown.
`samePose` and `sameStyle` compare the blended pose and the frame's colours, build and strike glow bit-exactly, and an unchanged figure is not rebuilt; the ground shadow is likewise rebuilt only when the fighter's drawn height changes.
The comparison is exact rather than epsilon-based so nothing that moves at all is ever quantised away, and the freed frame time lands exactly on the frames that are busiest with sparks, screen shake and the impact push-in.
The canvas carries `data-figure-draws` alongside `data-paints`, so the two counters separate "frames presented" from "figures rebuilt".
The same gate covers the three layers that are empty for most of a match - each fighter's afterimage trail, the projectile layer and the FX layer (screen flash and sparks).
`needsRepaint(nowEmpty, wasEmpty)` clears a layer on the frame it drains and then leaves it alone until something is drawn into it again, so a neutral exchange with no fireball, no ghost and no sparks issues no `Graphics.clear()` at all for those layers.

Frame pacing (`src/render/pacer.ts`): Worker `frame` messages do not land on exact 16.67 ms boundaries, so resetting that elapsed counter to 0 on arrival would put the transport's jitter straight on screen - a late snapshot freezes the drawn motion until it arrives, an early one skips the drawn position forward to it.
The counter instead carries the signed error into the next interval (`carryOver`), and `alphaFor` honours `ALPHA_SLACK` (a quarter frame, ~4 ms) of extrapolation either side of the segment, so a late snapshot is run slightly ahead of and an early one slightly behind the drawn segment.
Drawn distance per millisecond is then constant through the jitter; at fighter walk speed the slack is worth about a pixel of overshoot.
The carry is always reconciled against the length of the segment that just elapsed, not the one about to start: entering or leaving KO slow-motion changes the span by a whole sim frame, which would otherwise be misread as a 16.67 ms pacing error and throw the carry away on both transition frames.
An error larger than the slack is a stall rather than jitter (tab resume, rollback catch-up burst, long GC pause) and restarts the clock at 0 instead of smearing a backlog, and `alphaFor` clamps at the slack so a stopped sim holds rather than running away.
Camera (`src/render/camera.ts`): the world container pans to the midpoint of the fighters and pushes in when they close the gap - `zoomFor` fits the separation plus `CAM_PAD` (270 px) of room outside each fighter into the view, clamped to `1..1.25`, and `clampCamX` keeps the visible slice inside the stage so the camera can never show past a corner.
The pan eases at 0.15 per sim frame and the zoom at 0.06 (slower, so trading pokes does not pump the view); a `round_start` event snaps the camera to its new framing instead of sliding to it, and the interpolated camera is applied by pivoting the world on the camera point at the floor line, so the ground stays put while the view moves.
Parallax layers are pushed back by `1 - depth` of the camera offset, so each layer still travels only `depth` of the way once the world's own pan is counted; the impact push-in and screen shake multiply/offset the same camera transform.
Impact push-in (`src/render/impact.ts`): a landed hit freezes the sim for a few frames and the camera answers with a small extra zoom.
That zoom was a binary step written on the sim frame (`1.004` while hitstop held, `1` otherwise), so the view snapped in on one display frame and back out on another - the last cosmetic still moving at sim rate.
It is now an energy in [0,1] advanced on the render ticker: it charges over `IMPACT_IN_MS` (45 ms) while hitstop holds and releases over `IMPACT_OUT_MS` (260 ms) once it ends, scaling a `IMPACT_ZOOM` (1.8%) push-in.
The slow release deliberately outlives hitstop, so the view is still easing back out as the combo continues; a `round_start` drops the energy with the camera snap, and reduced motion removes the push-in entirely (the hit still lands in hitstop, sparks and sound).
KO slow-motion (`src/render/slowmo.ts`): the sim halves its speed for the first `KO_SLOWMO_FRAMES` (60) of a KO round end by not stepping on alternate frames, but it still posts those frames, so the renderer used to receive each snapshot twice.
Taking a duplicate as a new interpolation segment froze the drawn fall for a frame and then jumped it - a 30 Hz staircase during the most-watched moment of the match.
The renderer now ignores a held frame (`slowmoHeld`: RoundEnd, KO flag set, odd `S_PHASE_T` inside the window) and stretches the segment between two stepped snapshots to the two sim frames of wall-clock time it actually occupies (`spanMs`), which `alphaFor` and `carryOver` take as the segment length instead of assuming one sim frame.
The KO fall is then continuous half speed at any refresh rate; nothing about the sim's own slow-motion changes, so rollback and replay stay deterministic.

Screen shake (`src/render/shake.ts`) is a damped directional oscillation, not per-frame noise: an impact sets an amplitude and a unit direction (the attacker's facing, tilted down on heavies; straight down on a KO) and each display frame offsets the camera by that amplitude times a 26 Hz sine along the impact axis plus a 17 Hz, 0.45x wobble across it.
Amplitude bleeds off in wall-clock milliseconds (`SHAKE_DECAY`, so a KO's 26 px kick still lasts ~360 ms) instead of per rendered frame, so a 144 Hz monitor shakes for the same duration and with the same shape as a 60 Hz one; a weaker impulse arriving inside a bigger one is ignored, so a jab during a KO cannot flatten it.
The shake offsets the world container without a compensating zoom, and the camera x is already clamped so the visible slice fits the stage exactly, so the stage is painted `STAGE_BLEED` (32 px, >= `SHAKE_MAX`) past every view edge - sky bands, horizon glow, floor line, floor fill and its grid lines all extend into the bleed. Without it a heavy hit or a KO slid the backdrop off and flashed a strip of the renderer's clear colour along a screen edge.
Hit sparks, the KO flash and the round banner's punch-in (`src/render/fx.ts`) step on the same display ticker.
Pixi's `deltaTime` is normalised to 60 Hz frames, so terms multiplied by it were already refresh-rate safe, but the per-frame constants were not: spark drag (`vx *= 0.92`) and the banner ease are raised to the power of the delta so they cover the same ground per millisecond at any refresh rate, and the banner ease can no longer overshoot past its target on a long frame.
Every cosmetic delta is first clamped to `MAX_DELTA` (12 frames, ~200 ms) so returning from a backgrounded tab does not fling the sparks across the stage in one visible frame.
Poses, hitboxes and every other geometry are still generated once per sim frame from the snapshot alone, so this is purely where things are drawn, never what: rollback and replay determinism are untouched, at the cost of drawing up to one frame behind the newest snapshot.
Fighters are procedural articulated figures (`src/render/pose.ts` + `Arena.drawFighter`), not sprites: a pure `poseFor(input, character)` maps the sim state (state, frames in state, height, vertical speed, crouch, stun flags, current move) to joint positions (head, neck, hip, hands, feet, bend hints, lean), and the arena strokes two-segment limbs, torso and head in the player colour with darker back limbs.
Every pose is a function of the snapshot only (no clocks), so rollbacks and replays draw identical figures; idle breathes and walking cycles off `P_STATE_T`.
Attacks aim the striking limb (hand for `LP`/`RP`, foot for `LK`/`RK`) at the move's hitbox centre: wound back during startup, on target during active frames, easing home over recovery, so the figure can never disagree with the frame data.
Hitstun leans back, block guards up (gold shield), jumps tuck, knockdown/KO tilt into a lying pose over 8 frames and getup stands over 14; `buildFor` picks limb/torso thickness per archetype (grappler heavy, zoner slim) so the three fighters read differently from the same skeleton.

## 6. Server (apps/server)

Single Node process (Fastify 5) that serves the static web build and signaling.
Everything is in memory; a restart drops all rooms, which is acceptable because a room only lives for the handshake.

Endpoints:
- `GET /healthz` -> `{ ok, rooms }`, polled by a free external uptime pinger (e.g. UptimeRobot).
- `POST /rooms` -> `{ code, token }`.
  Rate-limited per IP (10/min, fixed window, `429 rate-limited`), max 200 concurrent rooms (`503 room-full`).
  The token is 24 random bytes (base64url) and is shared with the friend as part of the invite link; both peers present the same token.
- `WS /ws?room=CODE&token=...` - checked at HTTP upgrade time, before any socket is accepted:
  path must be `/ws` (404), `Origin` must be in `ALLOWED_ORIGINS` (403; unset = allow any, dev only), code/token must be well-formed (400) and match a live room (403).
  Messages: `join`, `slot` (P1/P2), `peer-joined`, `offer`, `answer`, `ice`, `leave`, `error`.
  `join` takes the lowest free slot; a third `join` gets `error room-full` but the socket stays open.
  `offer`/`answer`/`ice` before `join` -> `error not-joined`; otherwise relayed verbatim to the other slot (dropped if absent).
  Socket close or `leave` frees the slot and sends `leave { slot }` to the peer, so a rejoin gets the same slot number and the peer sees `peer-joined` again.
  Binary frames and invalid JSON -> `error bad-message`, socket stays open. Max WS payload 96 KiB.
- `GET /ice-config?room=CODE&token=...` -> `{ iceServers, ttlSeconds }`.
  `403 bad-token` unless the token matches a live room, so the relay cannot be used by outsiders.
  Always includes `stun:<TURN_HOST>:3478`; when `TURN_SECRET` is set also `turn:` udp+tcp on 3478 (and `turns:` 5349 when `TURN_TLS=1`)
  with coturn `use-auth-secret` credentials: username `<unix-expiry>:<room-code>`, credential `base64(HMAC-SHA1(secret, username))`, TTL 1 h.

Rules: 2 peers max per room, rooms with nobody connected expire after 10 min idle (swept every 30 s and on every create), in-memory store.
Token comparison is constant-time.

Env: `PORT` (8080), `HOST`, `ALLOWED_ORIGINS` (comma list; defaults to `https://$DOMAIN`), `TURN_SECRET`, `TURN_HOST` (defaults to `DOMAIN`), `TURN_TTL_SECONDS`, `TURN_TLS`, `STATIC_DIR` (`../web/dist`; SPA fallback to `index.html` for HTML GETs), `TRUST_PROXY` (on by default, Caddy sets `X-Forwarded-For`).
Build: esbuild bundles `src/index.ts` (workspace packages inlined, npm deps external) to `dist/index.js`; `pnpm --filter @gamep2p/server dev` runs `tsx watch`.

## 7. Protocol (packages/protocol)

DataChannel binary messages (`Uint8Array`, little-endian):
- `0x01 INPUT`: frame u32, count u8 (1..16), inputs[count] u16.
  `frame` is the frame of `inputs[0]`; inputs are consecutive ascending frames (oldest first), so the newest input is at `frame + count - 1`.
- `0x02 PING` / `0x03 PONG`: timestamp u32 (sender's ms clock, wraps; PONG echoes the PING value).
- `0x04 HASH`: frame u32, hash u32 (FNV-1a of the state array after that frame's step).
- `0x05 SELECT`: character u8, stage u8 (index into the roster/stage list).
- `0x06 READY`
- `0x07 START`: seed u32, inputDelay u8
- `0x08 REMATCH`
- `0x09 BYE`
- `0x0A FORFEIT` (lobby channel, mid-match; sender concedes)

Framing: one message per DataChannel datagram; decoders reject unknown types, truncated payloads, and trailing bytes.
The encoder is preallocated (returns a view into a reused buffer) so the 60 Hz send path allocates nothing.

Signaling messages are JSON validated with Zod; types shared by both apps.
- Client -> server: `join`, `offer`, `answer`, `ice`, `leave`.
- Server -> client: `slot { slot: 1|2, peerPresent }`, `peer-joined { slot }`, `offer`, `answer`, `ice` (relayed verbatim), `leave { slot }`, `error { code, message }`.
- Error codes: `room-not-found`, `room-full`, `bad-token`, `bad-message`, `rate-limited`, `not-joined`.
- Room codes: 6 chars from `A-HJ-NP-Z2-9` (no 0/O/1/I). Invalid JSON or schema failures close nothing but are ignored server-side and answered with `error bad-message`.

## 8. Repo layout

```
gamep2p/
  apps/web/            Vite + React + Pixi client (main thread) + netcode worker
  apps/server/         Fastify signaling server
  packages/sim/        deterministic simulation, Int32Array state, character schema
  packages/netcode/    rollback, snapshots, input queues (browser-agnostic)
  packages/protocol/   shared message types + binary encoders
  packages/assets/     atlases, audio, character JSON, licence manifest
  tools/chardata/      validator + CLI for characters/*.json
  deploy/              docker-compose.yml, Caddyfile, turnserver.conf, .env.example, ec2-setup.sh
  Dockerfile           two-stage image: web build + bundled signaling server
  .github/workflows/   ci.yml, deploy.yml
```

## 9. Deployment on EC2

- Instance: t3.small (Ubuntu 24.04), Elastic IP, DNS A record.
  Cost driver is TURN **egress bandwidth**, not CPU.
- Security group: 80 TCP, 443 TCP+UDP (Caddy, HTTP/3), 3478 TCP/UDP, 5349 TCP (TURNS), **49152-49999 UDP** (TURN relay).
- Image: root `Dockerfile`, two stages on `node:22-bookworm-slim` with pnpm 10 via corepack.
  Stage 1 installs the workspace and runs `vite build` + the esbuild server bundle; stage 2 installs only the server's prod deps (`pnpm install --prod --filter @gamep2p/server` needs the lockfile plus the server and protocol `package.json`) and copies both `dist` dirs.
  Runs as `node`, `STATIC_DIR=/app/apps/web/dist`, healthcheck on `/healthz`.
- Compose (`deploy/docker-compose.yml`): `caddy` (2.9, ports 80/443), `app` (image from GHCR, `expose 8080`, env `DOMAIN`, `ALLOWED_ORIGINS=https://$DOMAIN`, `TURN_HOST`, `TURN_SECRET`, `TURN_TLS=1`, `TRUST_PROXY=1`), `coturn` (4.6, `network_mode: host`).
- Caddy (`deploy/Caddyfile`): one site block for `{$DOMAIN}`, zstd/gzip, HSTS, nosniff, `frame-ancestors 'none'`, CSP allowing self + Google Fonts + `wss://$DOMAIN`, `reverse_proxy app:8080` for everything.
  The app serves the static build itself, so Caddy needs no path routing.
- coturn (`deploy/turnserver.conf`): static file with `min-port=49152`, `max-port=49999`, `use-auth-secret`, `no-multicast-peers`, `denied-peer-ip` for all RFC1918/link-local/loopback/multicast ranges, `max-bps=200000`, `no-cli`.
  Host-specific values are passed as flags from compose: `--realm=$DOMAIN`, `--external-ip=$EIP/$PRIVATE_IP`, `--static-auth-secret=$TURN_SECRET`, and `--cert/--pkey` pointing at Caddy's Let's Encrypt files inside the shared `caddy_data` volume (coturn runs as root to read the 0600 key).
  Missing `external-ip` makes coturn advertise the private VPC IP and relay silently fails.
- Secrets in `deploy/.env` (template `.env.example`): `DOMAIN`, `EIP`, `PRIVATE_IP`, `TURN_SECRET`, `IMAGE`.
- Host bootstrap: `deploy/ec2-setup.sh` installs Docker CE, fetches the compose files into `/opt/gamep2p`, fills `EIP`/`PRIVATE_IP` from IMDSv2 and generates `TURN_SECRET`; the operator sets `DOMAIN` and runs `docker compose up -d`.
- GitHub Actions: `ci.yml` (push to main / PRs) runs typecheck, tests, build and a Docker build smoke on Node from `.nvmrc`, plus an `e2e` job running the Playwright suite from section 10.
  `deploy.yml` (tags `v*` or manual) builds and pushes `ghcr.io/<repo>` with semver/latest/sha tags, then SSHes to the host (`EC2_HOST`, `EC2_USER`, `EC2_SSH_KEY` secrets, `production` environment) and runs `docker compose pull app && up -d`.

## 10. Testing

- `sim`: unit tests for frame data and hit resolution; determinism test runs 10k random-input frames twice and compares hashes; overflow test asserts all math stays in i32 range at extreme positions/velocities.
- `tools/chardata`: unit tests for the roster lint rules; `pnpm chardata` (turbo `check`) runs the CLI over the shipped roster and must report 0 errors.
- `netcode`: two-peer harness with injected latency/jitter/loss, asserts final state arrays are equal; rollback event-dedupe test.
- `server`: Fastify inject tests for room lifecycle, origin check, token gating on `/ice-config`.
- E2E: Playwright (`apps/web/e2e`, `pnpm --filter @gamep2p/web e2e`) against the built bundle served by the built signaling server on one origin (`playwright.config.ts` starts `apps/server/dist` on port 4173 with `STATIC_DIR=../web/dist`).
  Specs: local versus and training go through character select (two cursors, lock-in, Esc unlock/back, training dummy pick, reveal, the picked ids reach the arena host) and start a fight, Esc pauses and QUIT returns to the title, Tab cycles the training dummy and the clock stays at 99 while a fight would normally have counted down; a synthetic replay file plays back with pause/step/speed and a malformed file shows the error line; two contexts create/join a room via the invite link, the DataChannel connects via **host candidates only** (no TURN in CI), both peers pick/ready and the round starts on both, then P2 forfeits, both accept the rematch and re-enter the fight in lockstep, and Back to title on one side shows `Opponent left` on the other (the forfeit path keeps the whole rematch flow under a minute, where a played-out match takes ~4 min in the harness).
  Two Playwright projects: `chromium` runs every spec, `firefox` runs only the online spec so the WebRTC path (loopback ICE, negotiated game channel, Worker transfer) is proven on two engines.
  Locally `PLAYWRIGHT_CHROMIUM=/usr/bin/chromium` drives a system Chromium (Firefox uses Playwright's own build, `playwright install firefox`); CI's `e2e` job installs both and uploads traces on failure.
- Manual: real cross-network test (hotspot vs home Wi-Fi) to validate TURN, verified relayed and direct paths both work.

## 11. Milestones

1. **Core sim + local versus** (2 weeks)
   Exit: two people play on one keyboard; determinism + overflow tests green; sim runs in a Worker at a stable 60 Hz with the tab hidden.
2. **Online** (2 weeks)
   Exit: play with a friend on another network, RTT shown, no desyncs in 10 matches, TURN verified with `external-ip`, replay download works.
3. **Content + polish** (4 weeks)
   Exit: 3 characters with art/animations, 3 stages, SFX with rollback-safe audio, VFX, full menu flow, gamepad, loading screen.
4. **Hardening** (1 week)
   Exit: training mode with replay playback, settings, disconnect/forfeit flow, rate limiting, uptime pinger.

## 12. Risks

- Determinism bugs -> fixed-point + `Math.imul`, hash checks, fuzz test, replay download from milestone 2.
- P2P fails for some ISPs -> TURN on EC2; expect 10-20% relayed sessions.
- Art scope is the schedule risk -> data-driven characters, procedural pose figures (5.2) instead of sprite atlases until real art exists, ship 1 stage if needed, verify asset licences before use.
- Background-tab throttling -> Worker-based sim (milestone 1 exit criterion).
- Single EC2 -> fine for friends; only TURN bandwidth costs anything.
