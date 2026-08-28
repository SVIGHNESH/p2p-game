import { Application, Container, Graphics, Text, TextStyle } from 'pixi.js';
import {
  activeHitbox, hurtbox, MAX_PROJ, P_FACING, P_STATE, P_X, P_Y,
  KO_SLOWMO_FRAMES, PR_ACTIVE, PR_X, PR_Y, PR_OWNER, PROJ_BASE, PROJ_SIZE, S_HITSTOP, S_KO_SLOWMO, S_PHASE,
  S_PHASE_T, S_SUDDEN, pbase, type Character, type SimEvent,
} from '@gamep2p/sim';
import { clampStage, STAGE_BLEED, STAGES, stageRng, type StageDef } from './stages.js';
import { buildFor, mixPose, poseFor, poseInputFromState, type Pose, type Pt } from './pose.js';
import { alphaFor, lerpPos, prevBySlot, SIM_MS, SNAP_DIST } from './interp.js';
import { slowmoActive, slowmoHeld, spanMs } from './slowmo.js';
import { carryOver } from './pacer.js';
import { approach, cameraTarget, MIN_ZOOM } from './camera.js';
import { SHAKE_MAX, shakeAdd, shakeInit, shakeStep } from './shake.js';
import { drawnTurn, turnStep } from './turn.js';
import { trailAlpha, trailPush, trailStep, trailWorthy, type TrailSample } from './trail.js';
import { groundShadow } from './shadow.js';
import { needsRepaint, samePose, sameStyle, type FigureStyle } from './repaint.js';
import { flashScale, reducedMotion, shakeScale } from '../ui/motion.js';
import { impactStep, impactZoom } from './impact.js';
import { clampDelta, stepBannerScale, stepFlash, stepSparks, type Spark } from './fx.js';

export const VIEW_W = 1280;
export const VIEW_H = 720;
const FLOOR = 620;
const P1 = 0xff3b3b;
const P2 = 0x3b82ff;
const GOLD = 0xf5c542;

const enum St { Idle = 0, Walk, Crouch, Jump, Attack, Hitstun, Blockstun, Knockdown, Getup, Dash, Backdash, Throwing, Thrown, KO, Win }

interface Pos { x: number; y: number }
/**
 * Everything about a fighter's look that comes from the sim frame rather than from its pose lives
 * in `FigureStyle` (render/repaint.ts), next to the equality test that gates the repaint.
 */
interface ProjDraw { /** Sim projectile slot, the identity that pairs this frame's record with the previous one. */ slot: number; x: number; y: number; color: number }

/** Pixi renderer for the fight. Reads a state snapshot each frame; owns only cosmetic state. */
export class Arena {
  readonly app = new Application();
  private readonly world = new Container();
  private readonly bg = new Graphics();
  private readonly parallax = new Container();
  private readonly layers: Graphics[] = [];
  private readonly floor = new Graphics();
  private stageDef: StageDef = STAGES[0]!;
  /** Camera x in world units; the world container pans to it and the parallax layers lag behind. */
  private camX = VIEW_W / 2;
  /** Camera zoom; pushes in when the fighters are close. */
  private camZoom = MIN_ZOOM;
  private readonly trails = [new Graphics(), new Graphics()];
  /** Live afterimage samples per fighter, emitted on fast sim frames and aged on the ticker. */
  private trail: [TrailSample[], TrailSample[]] = [[], []];
  /**
   * Ground shadows, kept out of the fighter Graphics so they do not ride the facing turn's
   * horizontal scale (see shadow.ts).
   */
  private readonly shadows = [new Graphics(), new Graphics()];
  private readonly fighters = [new Graphics(), new Graphics()];
  private readonly boxes = [new Graphics(), new Graphics()];
  private readonly fx = new Graphics();
  private readonly projectiles = new Graphics();
  private readonly banner: Text;
  private sparks: Spark[] = [];
  /** Damped directional screen shake; offsets the camera transform. */
  private readonly shake = shakeInit();
  private shakeX = 0;
  private shakeY = 0;
  /** Whether the last sim frame was in hitstop; drives the impact push-in (see impact.ts). */
  private hitstop = false;
  /** Charge/release energy of that push-in, advanced in wall-clock time on the render ticker. */
  private punch = 0;
  /** Set on a round reset so the camera jumps to its new framing instead of sliding to it. */
  private snapCam = false;
  /**
   * Drawn horizontal scale per fighter, walked between -1 and +1 so a cross-over turns the figure
   * instead of mirroring it in one frame (see turn.ts). `facing` is the sim's value it heads for.
   */
  private turn: [number, number] = [1, -1];
  private facing: [number, number] = [1, -1];
  /** Set on a round reset: both fighters are back on their marks, so the turn is not animated. */
  private snapTurn = true;
  private flash = 0;
  private lastFrame = -1;
  private lastPhase = -1;
  // Render interpolation: positions of the last two sim frames plus the time since the newer one.
  private prevPos: [Pos, Pos] = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
  private curPos: [Pos, Pos] = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
  /** Poses of the last two sim frames; the ticker blends them so limbs move at display rate. */
  private prevPose: [Pose | null, Pose | null] = [null, null];
  private curPose: [Pose | null, Pose | null] = [null, null];
  private style: [FigureStyle | null, FigureStyle | null] = [null, null];
  /**
   * Pose, style and shadow height the figure on screen was last actually built from. A display
   * frame that would rebuild an identical figure is skipped instead (see repaint.ts).
   */
  private drawnPose: [Pose | null, Pose | null] = [null, null];
  private drawnStyle: [FigureStyle | null, FigureStyle | null] = [null, null];
  private drawnShadowY: [number, number] = [NaN, NaN];
  /** Whether each idle-gated layer was empty the last time it was painted (see repaint.ts). */
  private trailEmpty: [boolean, boolean] = [true, true];
  private projEmpty = true;
  private fxEmpty = true;
  private prevProj: ProjDraw[] = [];
  private curProj: ProjDraw[] = [];
  private prevCam = VIEW_W / 2;
  private prevZoom = MIN_ZOOM;
  private simElapsed = 0;
  /** Wall-clock length of the segment being interpolated; two sim frames during KO slow-mo. */
  private span = SIM_MS;
  private seenFrame = false;
  showBoxes = false;
  private chars: [Character, Character] | null = null;

  constructor() {
    this.banner = new Text({ text: '', style: new TextStyle({ fontFamily: 'Bebas Neue', fontSize: 160, fill: GOLD, letterSpacing: 12, dropShadow: { color: 0x000000, blur: 12, distance: 0, alpha: 0.8 } }) });
    this.banner.anchor.set(0.5);
    this.banner.position.set(VIEW_W / 2, VIEW_H / 2 - 40);
    this.banner.visible = false;
  }

  async init(host: HTMLElement, resolution: number = Math.min(2, window.devicePixelRatio || 1)): Promise<void> {
    await this.app.init({ width: VIEW_W, height: VIEW_H, background: 0x0b0d12, antialias: true, resolution, autoDensity: true });
    host.appendChild(this.app.canvas);
    this.drawBackground();
    this.world.addChild(this.bg, this.parallax, this.floor, this.projectiles, this.shadows[0]!, this.shadows[1]!, this.trails[0]!, this.trails[1]!, this.fighters[0]!, this.fighters[1]!, this.boxes[0]!, this.boxes[1]!, this.fx);
    this.app.stage.addChild(this.world, this.banner);
    this.app.ticker.add(() => this.cosmetic());
  }

  /**
   * Re-point the backing store at a new resolution (the window was resized or went fullscreen).
   * A no-op before init() and whenever the value is unchanged, since resizing the renderer
   * reallocates every texture the frame is composited through.
   */
  setResolution(resolution: number): void {
    if (!this.app.renderer) return;
    if (!Number.isFinite(resolution) || resolution <= 0) return;
    if (this.app.renderer.resolution === resolution) return;
    this.app.renderer.resolution = resolution;
    this.app.renderer.resize(VIEW_W, VIEW_H, resolution);
  }

  setCharacters(chars: [Character, Character]): void {
    this.chars = chars;
  }

  /** Pick the cosmetic stage; safe to call before or after init(). */
  setStage(index: number): void {
    this.stageDef = STAGES[clampStage(index)]!;
    if (this.app.renderer) this.drawBackground();
  }

  get stageId(): string {
    return this.stageDef.id;
  }

  destroy(): void {
    this.app.destroy(true, { children: true });
  }

  private drawBackground(): void {
    const st = this.stageDef;
    const g = this.bg;
    g.clear();
    // Sky: banded vertical gradient, then a horizon glow that the silhouettes sit against.
    // Everything is drawn STAGE_BLEED px wider and taller than the view so the screen shake,
    // which slides the whole world container, never exposes the clear colour at an edge.
    const B = STAGE_BLEED;
    const bands = 24;
    for (let i = 0; i < bands; i++) {
      const t = i / (bands - 1);
      const top = (FLOOR * i) / bands;
      g.rect(-B, i === 0 ? -B : top, VIEW_W + B * 2, FLOOR / bands + 1 + (i === 0 ? B : 0)).fill({ color: lerpColor(st.skyTop, st.skyBottom, t) });
    }
    for (let i = 0; i < 6; i++) g.rect(-B, FLOOR - 160 + i * 26, VIEW_W + B * 2, 26).fill({ color: st.horizon, alpha: 0.03 + i * 0.02 });
    // Parallax silhouettes, drawn wider than the view so they can slide with the camera.
    for (const l of this.layers) l.destroy();
    this.layers.length = 0;
    st.layers.forEach((layer, li) => {
      const lg = new Graphics();
      const rng = stageRng(li + 1 + st.id.length * 31);
      const span = VIEW_W * 2;
      if (layer.shapes === 'stars') {
        for (let i = 0; i < 90; i++) lg.circle(-span / 2 + rng() * span * 2, rng() * (FLOOR - 200), 0.8 + rng() * 1.6).fill({ color: layer.color, alpha: layer.alpha * (0.4 + rng() * 0.6) });
      } else if (layer.shapes === 'towers') {
        for (let x = -span / 2; x < span * 1.5; x += 30 + rng() * 60) {
          const h = 80 + rng() * (120 + layer.depth * 300);
          const w = 40 + rng() * 70;
          lg.rect(x, FLOOR - h, w, h).fill({ color: layer.color, alpha: layer.alpha });
          for (let wy = FLOOR - h + 12; wy < FLOOR - 20; wy += 18) for (let wx = x + 8; wx < x + w - 10; wx += 14) if (rng() < 0.35) lg.rect(wx, wy, 5, 8).fill({ color: st.horizon, alpha: 0.35 * layer.alpha });
        }
      } else if (layer.shapes === 'hills') {
        lg.moveTo(-span / 2, FLOOR);
        for (let x = -span / 2; x <= span * 1.5; x += 60) lg.lineTo(x, FLOOR - 60 - rng() * (100 + layer.depth * 260));
        lg.lineTo(span * 1.5, FLOOR).closePath().fill({ color: layer.color, alpha: layer.alpha });
      } else {
        for (let x = -span / 2; x < span * 1.5; x += 160 + rng() * 120) {
          const w = 30 + layer.depth * 40;
          const h = 220 + layer.depth * 320;
          lg.rect(x, FLOOR - h, w, h).fill({ color: layer.color, alpha: layer.alpha });
          lg.rect(x - 10, FLOOR - h - 14, w + 20, 14).fill({ color: layer.color, alpha: layer.alpha });
          lg.rect(x - 6, FLOOR - 16, w + 12, 16).fill({ color: layer.color, alpha: layer.alpha });
        }
      }
      this.layers.push(lg);
      this.parallax.addChild(lg);
    });
    this.updateParallax();
    const f = this.floor;
    f.clear();
    f.rect(-B, FLOOR - 2, VIEW_W + B * 2, 4).fill({ color: st.floorLine, alpha: 0.9 });
    f.rect(-B, FLOOR, VIEW_W + B * 2, VIEW_H - FLOOR + B).fill({ color: st.floor });
    for (let x = -VIEW_W; x < VIEW_W * 2; x += 80) {
      f.moveTo(x, FLOOR).lineTo(x - 120 - (B * 120) / (VIEW_H - FLOOR), VIEW_H + B).stroke({ color: 0xffffff, alpha: 0.05, width: 1 });
    }
    for (let y = FLOOR + 20; y < VIEW_H + B; y += 28) f.moveTo(-B, y).lineTo(VIEW_W + B, y).stroke({ color: 0xffffff, alpha: 0.04, width: 1 });
    // Stage bounds markers
    f.rect(38, FLOOR - 80, 4, 80).fill({ color: 0xffffff, alpha: 0.08 });
    f.rect(VIEW_W - 42, FLOOR - 80, 4, 80).fill({ color: 0xffffff, alpha: 0.08 });
  }

  /**
   * Slide each silhouette layer against the camera by its depth; nearer layers move more.
   * The world container already pans by the full camera offset, so a layer is pushed back by
   * `1 - depth` of it to end up moving only `depth` of the way.
   */
  private updateParallax(camX = this.camX): void {
    const dx = camX - VIEW_W / 2;
    this.stageDef.layers.forEach((layer, i) => {
      const lg = this.layers[i];
      if (lg) lg.position.x = dx * (1 - layer.depth);
    });
  }

  /** Called once per simulated frame with the state copy and that frame's events. */
  render(s: Int32Array, events: SimEvent[]): void {
    if (!this.chars) return;
    for (const e of events) this.onEvent(e, s);
    // KO slow-motion: the sim posts the frames it skipped unchanged. Taking one as a new segment
    // would freeze the drawn fall for a frame and then jump it; ignoring it lets the running
    // segment keep playing across the two sim frames it really lasts (see slowmo.ts).
    const slow = slowmoActive(s[S_PHASE]!, s[S_KO_SLOWMO]!, s[S_PHASE_T]!, KO_SLOWMO_FRAMES);
    if (this.seenFrame && slowmoHeld(s[S_PHASE]!, s[S_KO_SLOWMO]!, s[S_PHASE_T]!, KO_SLOWMO_FRAMES)) {
      this.lastFrame = s[0]!;
      return;
    }
    // The accumulator just walked the *previous* segment, so it is reconciled against that
    // segment's length before the new one replaces it (see pacer.ts). Entering or leaving KO
    // slow-motion changes the span by a whole sim frame, which would otherwise be read as a
    // 16.67 ms pacing error and throw the carry away on both transition frames.
    const prevSpan = this.span;
    this.span = spanMs(slow);
    // Camera pans to the midpoint of the fighters and pushes in when they close the gap.
    // The zoom eases slower than the pan so trading pokes does not pump the view.
    const target = cameraTarget(s[pbase(0) + P_X]! / 64, s[pbase(1) + P_X]! / 64, VIEW_W);
    this.prevCam = this.camX;
    this.prevZoom = this.camZoom;
    if (this.snapCam) {
      this.snapCam = false;
      this.camX = target.x;
      this.camZoom = target.zoom;
    } else {
      this.camX = approach(this.camX, target.x, 0.15, 0.05);
      this.camZoom = approach(this.camZoom, target.zoom, 0.06, 0.0005);
    }
    // A snapped camera must not then be interpolated from its old spot.
    if (Math.abs(this.camX - this.prevCam) > SNAP_DIST) { this.prevCam = this.camX; this.prevZoom = this.camZoom; }
    this.lastFrame = s[0]!;
    // Snapshot the projectiles so the ticker can draw them between sim frames.
    this.prevProj = this.curProj;
    const proj: ProjDraw[] = [];
    for (let i = 0; i < MAX_PROJ; i++) {
      const b = PROJ_BASE + i * PROJ_SIZE;
      if (!s[b + PR_ACTIVE]) continue;
      proj.push({ slot: i, x: s[b + PR_X]! / 64, y: FLOOR - s[b + PR_Y]! / 64, color: s[b + PR_OWNER] === 0 ? P1 : P2 });
    }
    this.curProj = proj;
    this.prevPos = this.seenFrame ? this.curPos : [{ ...this.curPos[0] }, { ...this.curPos[1] }];
    this.prevPose = this.curPose;
    this.curPos = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
    this.curPose = [null, null];
    for (let p = 0 as 0 | 1; p < 2; p = (p + 1) as 0 | 1) this.drawFighter(s, p);
    this.snapTurn = false;
    if (!this.seenFrame) { this.prevPos = [{ ...this.curPos[0] }, { ...this.curPos[1] }]; this.prevPose = this.curPose; this.prevCam = this.camX; this.prevZoom = this.camZoom; this.prevProj = this.curProj; }
    this.seenFrame = true;
    // Keep any overshoot from the interval just finished so jittered `frame` messages do not
    // freeze or jump the interpolation (see pacer.ts). The interval is *not* painted here: the
    // Pixi ticker presents every frame it draws, and it re-runs `interpolate` from this same
    // accumulator before the next present, so painting from the sim message would only build a
    // figure that is overwritten before anyone sees it - one wasted repaint of both fighters per
    // sim frame, i.e. 60 a second on top of the display-rate ones that are actually shown.
    this.simElapsed = carryOver(this.simElapsed, prevSpan);
    this.hitstop = s[S_HITSTOP]! > 0;
    // Phase transitions drive the intro banner; the sim's round_start fires at pre-round start.
    const phase = s[S_PHASE]!;
    if (phase === 1 && this.lastPhase === 0) this.showBanner('FIGHT', 45);
    this.lastPhase = phase;
  }

  /**
   * Read a fighter's sim frame: its position, its facing, the pose it holds this frame and the
   * colours/glows that go with it. The figure itself is painted later, per display frame, so the
   * limbs can be blended between two sim poses (see `paintFighter`).
   */
  private drawFighter(s: Int32Array, p: 0 | 1): void {
    const ch = this.chars![p];
    const b = pbase(p);
    const x = s[b + P_X]! / 64;
    const y = FLOOR - s[b + P_Y]! / 64;
    const facing = s[b + P_FACING]!;
    const st = s[b + P_STATE]!;
    const base = p === 0 ? P1 : P2;
    // Colour the fighter was drawn in on the frame the afterimage below is a ghost of; the
    // current style has not been written yet.
    const prevColor = this.style[p]?.color ?? (p === 0 ? P1 : P2);
    const inp = poseInputFromState(s, p, ch);
    const inHit = inp.hitstun;
    const inBlock = inp.blockstun || st === St.Blockstun;
    const mv = activeHitbox(s, p, ch);
    this.curPos[p] = { x, y };
    this.curPose[p] = poseFor(inp, ch);
    this.style[p] = {
      build: buildFor(ch),
      color: inHit ? 0xffffff : base,
      dark: inHit ? 0xd8dbe2 : shade(base, 0.62),
      inBlock,
      strike: mv ? { ...mv.hitbox, kick: mv.cmd === 'LK' || mv.cmd === 'RK' || mv.cmd === 'LK+RK', base } : null,
    };
    const dir = facing >= 0 ? 1 : -1;
    this.facing[p] = dir;
    if (this.snapTurn) this.turn[p] = dir;

    // Afterimage: a fast step between two sim frames leaves a ghost of where the body just was.
    const pv = this.prevPos[p]!;
    const pp = this.prevPose[p];
    if (this.seenFrame && pp && !reducedMotion() && trailWorthy(x - pv.x, y - pv.y, SNAP_DIST)) {
      this.trail[p] = trailPush(this.trail[p], { x: pv.x, y: pv.y, scaleX: drawnTurn(this.turn[p]!, dir), pose: pp, color: prevColor });
    }

    // Boxes live in the fighter's own space so they ride the same interpolated position.
    const bx = this.boxes[p]!;
    bx.clear();
    if (this.showBoxes) {
      const hu = hurtbox(s, p, ch);
      const fx = (lx: number, lw: number) => (facing === 1 ? lx : -lx - lw);
      bx.rect(fx(hu.x, hu.w), -hu.y - hu.h, hu.w, hu.h).stroke({ color: 0x3bff8a, width: 2, alpha: 0.9 });
      const pb = ch.pushbox;
      bx.rect(fx(pb.x, pb.w), -pb.y - pb.h, pb.w, pb.h).stroke({ color: 0xffffff, width: 1, alpha: 0.35 });
      if (mv) bx.rect(fx(mv.hitbox.x, mv.hitbox.w), -mv.hitbox.y - mv.hitbox.h, mv.hitbox.w, mv.hitbox.h).fill({ color: 0xff3b3b, alpha: 0.35 }).stroke({ color: 0xff3b3b, width: 2 });
    }
  }

  /**
   * Draw this fighter's afterimages: a stick silhouette of each live sample at its own fading
   * alpha, in world coordinates (the trail Graphics does not ride the fighter's transform, since
   * every sample sits at the position and facing it was emitted at).
   */
  private paintTrail(p: 0 | 1): void {
    const g = this.trails[p]!;
    const samples = this.trail[p];
    if (!needsRepaint(samples.length === 0, this.trailEmpty[p])) return;
    this.trailEmpty[p] = samples.length === 0;
    g.clear();
    if (!samples.length) return;
    const { build } = this.style[p]!;
    for (const s of samples) {
      const a = trailAlpha(s.life);
      if (a <= 0) continue;
      // Each ghost keeps the colour the body had when it was emitted, so taking a hit mid-dash
      // does not retroactively flash the whole trail white.
      const color = s.color;
      const px = (v: number) => s.x + v * s.scaleX;
      const pose = s.pose;
      const shoulder = { x: pose.neck.x + pose.lean, y: pose.neck.y + 4 };
      const seg = (from: Pt, to: Pt) =>
        g.moveTo(px(from.x), s.y + from.y).lineTo(px(to.x), s.y + to.y)
          .stroke({ color, width: build.limb, alpha: a, cap: 'round' });
      seg(pose.hip, shoulder);
      seg(shoulder, pose.handB);
      seg(shoulder, pose.handF);
      seg(pose.hip, pose.footB);
      seg(pose.hip, pose.footF);
      g.circle(px(pose.head.x + pose.lean * 0.6), s.y + pose.head.y, build.headR).fill({ color, alpha: a });
    }
  }

  /**
   * Draw the ground shadow for one player. It shrinks as the fighter rises and is drawn at the
   * interpolated height, so it stays welded to the floor line for the whole arc of a jump.
   */
  private paintShadow(p: 0 | 1, y: number): void {
    const g = this.shadows[p]!;
    g.clear();
    const { rx, ry, alpha } = groundShadow(FLOOR - y);
    g.ellipse(0, FLOOR - y, rx, ry).fill({ color: 0x000000, alpha });
  }

  /** Draw the figure for one player from an already-blended pose. */
  private paintFighter(p: 0 | 1, pose: Pose): void {
    const g = this.fighters[p]!;
    const { build, color, dark, inBlock, strike } = this.style[p]!;

    g.clear();
    const shoulder: Pt = { x: pose.neck.x + pose.lean, y: pose.neck.y + 4 };
    const shB: Pt = { x: shoulder.x - build.shoulder * 0.35, y: shoulder.y + 2 };
    const shF: Pt = { x: shoulder.x + build.shoulder * 0.35, y: shoulder.y + 2 };
    const hipB: Pt = { x: pose.hip.x - build.shoulder * 0.3, y: pose.hip.y };
    const hipF: Pt = { x: pose.hip.x + build.shoulder * 0.3, y: pose.hip.y };
    // Back limbs first (darker), then torso and head, then the front limbs.
    limb(g, shB, pose.handB, pose.elbowB, build.limb, dark);
    limb(g, hipB, pose.footB, pose.kneeB, build.limb + 2, dark);
    g.moveTo(pose.hip.x, pose.hip.y).lineTo(shoulder.x, shoulder.y).stroke({ color, width: build.torso, cap: 'round' });
    g.circle(pose.head.x + pose.lean * 0.6, pose.head.y, build.headR).fill({ color });
    // Face band toward the facing direction so the figure reads as looking at the opponent.
    g.roundRect(pose.head.x + pose.lean * 0.6 + build.headR * 0.15, pose.head.y - 4, build.headR * 0.8, 6, 3).fill({ color: 0x0b0d12, alpha: 0.7 });
    limb(g, hipF, pose.footF, pose.kneeF, build.limb + 2, color);
    limb(g, shF, pose.handF, pose.elbowF, build.limb, color);
    // Rim light so the silhouette separates from the stage; bright while blocking.
    g.circle(pose.head.x + pose.lean * 0.6, pose.head.y, build.headR).stroke({ color: 0xffffff, alpha: inBlock ? 0.9 : 0.25, width: inBlock ? 3 : 1.5 });
    // Attack telegraph: a bright glow at the striking limb during active frames.
    if (strike) {
      const tip = strike.kick ? pose.footF : pose.handF;
      g.circle(tip.x, tip.y, build.limb + 6).fill({ color: 0xffffff, alpha: 0.9 });
      g.roundRect(strike.x, -(strike.y + strike.h), strike.w, strike.h, 12).stroke({ color: strike.base, alpha: 0.55, width: 3 });
    }
    // Block shield in front of the guard.
    if (inBlock) {
      const top = pose.neck.y + 6;
      const bottom = pose.down ? -10 : -8;
      g.roundRect(build.shoulder + 6, top, 10, bottom - top, 4).fill({ color: GOLD, alpha: 0.9 });
    }
  }

  /** Facing (+1 / -1) of the acting player, or +1 for global events. */
  private facingOf(s: Int32Array, p: number): number {
    return p === 0 || p === 1 ? (s[pbase(p as 0 | 1) + P_FACING]! >= 0 ? 1 : -1) : 1;
  }

  private onEvent(e: SimEvent, s: Int32Array): void {
    const x = e.x / 64;
    const y = FLOOR - e.y / 64;
    const col = e.player === 0 ? P1 : e.player === 1 ? P2 : GOLD;
    switch (e.type) {
      case 'hit': {
        const heavy = e.data >= 90;
        this.burst(x, y, heavy ? 28 : 14, heavy ? 0xffffff : col, heavy ? 9 : 6);
        // Kick along the blow: the attacker's facing, with a little downward bias on heavies.
        shakeAdd(this.shake, heavy ? 14 : 5, this.facingOf(s, e.player), heavy ? 0.35 : 0.2);
        break;
      }
      case 'block':
        this.burst(x, y, 8, GOLD, 4);
        break;
      case 'throw':
        this.burst(x, y, 20, col, 7);
        shakeAdd(this.shake, 10, this.facingOf(s, e.player), 0.3);
        break;
      case 'ko':
        this.burst(x, y, 60, 0xffffff, 10);
        shakeAdd(this.shake, SHAKE_MAX, 0, 1);
        this.flash = 1;
        this.showBanner('K.O.', 110);
        break;
      case 'round_start':
        // Both fighters teleport back to their start marks, so ease-in would read as a lurch.
        this.snapCam = true;
        this.snapTurn = true;
        this.trail = [[], []];
        this.hitstop = false;
        this.punch = 0;
        this.showBanner(s[S_SUDDEN] ? 'FINAL' : `ROUND ${e.data + 1}`, 95);
        break;
      case 'round_end':
        if (e.data === 2) this.showBanner('DRAW', 110);
        else if (s[S_HITSTOP] === 0 && !this.banner.visible) this.showBanner('TIME', 110);
        break;
      case 'land':
        this.burst(x, FLOOR, 6, 0x8892a6, 3, true);
        break;
      default:
        break;
    }
  }

  /**
   * Place the fighters, their boxes, the projectiles and the parallax camera `a` of the way from the
   * previous sim frame to the current one. Purely cosmetic; drawn geometry is not re-generated.
   */
  private interpolate(a: number): void {
    // Test hook: how many times the fighters were actually painted (see the render-cost e2e).
    this.paints++;
    if (this.app.canvas) {
      const ds = (this.app.canvas as HTMLCanvasElement).dataset;
      ds['paints'] = String(this.paints);
      ds['figureDraws'] = String(this.figureDraws);
    }
    for (let p = 0 as 0 | 1; p < 2; p = (p + 1) as 0 | 1) {
      const prev = this.prevPos[p]!;
      const cur = this.curPos[p]!;
      const { x, y } = lerpPos(prev.x, prev.y, cur.x, cur.y, a);
      this.fighters[p]!.position.set(x, y);
      this.fighters[p]!.scale.x = drawnTurn(this.turn[p]!, this.facing[p]!);
      this.boxes[p]!.position.set(x, y);
      // The shadow shares the fighter's position but not its turn scale, so a cross-over does not
      // pinch it to a sliver on the ground.
      this.shadows[p]!.position.set(x, y);
      const curPose = this.curPose[p];
      if (!curPose || !this.style[p]) continue;
      // The shadow depends on height alone, so it is rebuilt only when the fighter changes it.
      if (this.drawnShadowY[p] !== y) { this.paintShadow(p, y); this.drawnShadowY[p] = y; }
      this.paintTrail(p);
      // A warp (round reset, throw) snaps the position, so the pose must snap with it rather than
      // smear the figure through a blend of two unrelated stances.
      const prevPose = this.prevPose[p];
      const snapped = Math.abs(cur.x - prev.x) > SNAP_DIST || Math.abs(cur.y - prev.y) > SNAP_DIST;
      const pose = prevPose && !snapped ? mixPose(prevPose, curPose, a) : curPose;
      const style = this.style[p]!;
      // Hitstop, KO slow-motion, a pause and a knockdown all hand the ticker the figure that is
      // already on screen; re-tessellating it cannot change a pixel, so don't (see repaint.ts).
      if (samePose(this.drawnPose[p], pose) && sameStyle(this.drawnStyle[p], style)) continue;
      this.drawnPose[p] = pose;
      this.drawnStyle[p] = style;
      this.figureDraws++;
      this.paintFighter(p, pose);
    }
    if (needsRepaint(this.curProj.length === 0, this.projEmpty)) {
      this.projEmpty = this.curProj.length === 0;
      this.projectiles.clear();
      for (let i = 0; i < this.curProj.length; i++) {
        const cur = this.curProj[i]!;
        const prev = prevBySlot(this.prevProj, cur.slot) ?? cur;
        const { x, y } = lerpPos(prev.x, prev.y, cur.x, cur.y, a);
        this.projectiles.circle(x, y, 18).fill({ color: cur.color, alpha: 0.35 });
        this.projectiles.circle(x, y, 10).fill({ color: 0xffffff });
      }
    }
    this.updateParallax(this.prevCam + (this.camX - this.prevCam) * a);
    this.applyCamera(this.prevCam + (this.camX - this.prevCam) * a, this.prevZoom + (this.camZoom - this.prevZoom) * a);
  }

  /**
   * Write the interpolated camera into the world container: pivot on the camera point at the floor
   * line so the ground stays put while the view pushes in, then offset by the current screen shake.
   */
  private applyCamera(camX: number, zoom: number): void {
    const z = zoom * impactZoom(this.punch, reducedMotion());
    this.world.scale.set(z);
    this.world.pivot.set(camX, FLOOR);
    this.world.position.set(VIEW_W / 2 + this.shakeX, FLOOR + this.shakeY);
  }

  /** Count of display-rate fighter repaints; mirrored onto the canvas as `data-paints`. */
  private paints = 0;
  /** Count of figures actually rebuilt, i.e. paints that were not skipped by repaint.ts. */
  private figureDraws = 0;

  private bannerT = 0;
  private showBanner(text: string, frames: number): void {
    this.banner.text = text;
    this.banner.visible = true;
    this.banner.alpha = 1;
    this.banner.scale.set(1.6);
    this.bannerT = frames;
  }

  private burst(x: number, y: number, n: number, color: number, size: number, dust = false): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = dust ? 1 + Math.random() * 2 : 4 + Math.random() * 10;
      const max = dust ? 14 + Math.random() * 8 : 12 + Math.random() * 16;
      this.sparks.push({ x, y, vx: Math.cos(a) * sp, vy: (dust ? -Math.abs(Math.sin(a)) : Math.sin(a)) * sp, life: max, max, color, size });
    }
  }

  /** Runs on the render ticker (display rate), independent of sim frames. */
  private cosmetic(): void {
    const dt = clampDelta(this.app.ticker.deltaTime);
    // Screen shake decays in wall-clock time; the offset rides on top of the camera transform.
    const off = shakeStep(this.shake, this.app.ticker.deltaMS);
    // The shake still decays on its own clock when motion is reduced; only the drawn offset is
    // scaled away, so turning the setting back on mid-fight does not release a stored kick.
    // The impact push-in charges during hitstop and releases after it, on the same wall clock.
    this.punch = impactStep(this.punch, this.hitstop, this.app.ticker.deltaMS);
    const k = shakeScale(reducedMotion());
    this.shakeX = off.x * k;
    this.shakeY = off.y * k;
    // The facing turn runs on wall-clock time like the shake, and is instant under reduced motion.
    for (let p = 0 as 0 | 1; p < 2; p = (p + 1) as 0 | 1) {
      this.turn[p] = reducedMotion() ? this.facing[p]! : turnStep(this.turn[p]!, this.facing[p]!, this.app.ticker.deltaMS);
      // Afterimages fade on wall-clock time, so the trail is the same length at any refresh rate.
      this.trail[p] = reducedMotion() ? [] : trailStep(this.trail[p], this.app.ticker.deltaMS);
    }
    if (this.seenFrame) {
      this.simElapsed += this.app.ticker.deltaMS;
      this.interpolate(alphaFor(this.simElapsed, this.span));
    }
    // Sparks. An empty FX layer that was already empty last frame is left untouched.
    const fxEmptyNow = this.flash <= 0 && this.sparks.length === 0;
    if (!needsRepaint(fxEmptyNow, this.fxEmpty)) { this.stepBanner(dt); return; }
    this.fxEmpty = fxEmptyNow;
    this.fx.clear();
    if (this.flash > 0) {
      this.fx.rect(-40, -40, VIEW_W + 80, VIEW_H + 80).fill({ color: 0xffffff, alpha: this.flash * 0.6 * flashScale(reducedMotion()) });
      this.flash = stepFlash(this.flash, dt);
    }
    this.sparks = stepSparks(this.sparks, dt);
    for (const sp of this.sparks) {
      const t = sp.life / sp.max;
      this.fx.rect(sp.x - sp.size * t * 0.5, sp.y - sp.size * t * 0.5, sp.size * t, sp.size * t).fill({ color: sp.color, alpha: t });
    }
    this.stepBanner(dt);
  }

  /** Banner: punch-in then fade. */
  private stepBanner(dt: number): void {
    if (!this.banner.visible) return;
    this.banner.scale.set(stepBannerScale(this.banner.scale.x, dt));
    this.bannerT -= dt;
    if (this.bannerT < 20) this.banner.alpha = Math.max(0, this.bannerT / 20);
    if (this.bannerT <= 0) this.banner.visible = false;
  }
}

function lerpColor(a: number, b: number, t: number): number {
  const ch = (sh: number) => Math.round(((a >> sh) & 0xff) + (((b >> sh) & 0xff) - ((a >> sh) & 0xff)) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

/** Two-segment limb from a joint to an end point; `bend` picks which side the middle joint bulges to. */
function limb(g: Graphics, from: Pt, to: Pt, bend: number, width: number, color: number): void {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  // Perpendicular offset scaled by how far the limb is from fully extended (short limb = deep bend).
  const reach = Math.min(1, len / 70);
  const bulge = (1 - reach) * 22 + 4;
  const mx = (from.x + to.x) / 2 + (-dy / len) * bulge * bend;
  const my = (from.y + to.y) / 2 + (dx / len) * bulge * bend;
  g.moveTo(from.x, from.y).lineTo(mx, my).lineTo(to.x, to.y).stroke({ color, width, cap: 'round', join: 'round' });
  g.circle(to.x, to.y, width * 0.55).fill({ color });
}

function shade(color: number, k: number): number {
  const r = Math.round(((color >> 16) & 0xff) * k);
  const gg = Math.round(((color >> 8) & 0xff) * k);
  const b = Math.round((color & 0xff) * k);
  return (r << 16) | (gg << 8) | b;
}
