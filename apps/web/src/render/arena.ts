import { Application, Container, Graphics, Text, TextStyle } from 'pixi.js';
import {
  activeHitbox, hurtbox, MAX_PROJ, P_CROUCH, P_FACING, P_HITSTUN, P_BLOCKSTUN, P_KNOCKDOWN, P_STATE, P_X, P_Y,
  PR_ACTIVE, PR_X, PR_Y, PR_OWNER, PROJ_BASE, PROJ_SIZE, S_HITSTOP, S_PHASE, S_SUDDEN, pbase, type Character, type SimEvent,
} from '@gamep2p/sim';
import { clampStage, STAGES, stageRng, type StageDef } from './stages.js';

export const VIEW_W = 1280;
export const VIEW_H = 720;
const FLOOR = 620;
const P1 = 0xff3b3b;
const P2 = 0x3b82ff;
const GOLD = 0xf5c542;

const enum St { Idle = 0, Walk, Crouch, Jump, Attack, Hitstun, Blockstun, Knockdown, Getup, Dash, Backdash, Throwing, Thrown, KO, Win }

interface Spark { x: number; y: number; vx: number; vy: number; life: number; max: number; color: number; size: number }

/** Pixi renderer for the fight. Reads a state snapshot each frame; owns only cosmetic state. */
export class Arena {
  readonly app = new Application();
  private readonly world = new Container();
  private readonly bg = new Graphics();
  private readonly parallax = new Container();
  private readonly layers: Graphics[] = [];
  private readonly floor = new Graphics();
  private stageDef: StageDef = STAGES[0]!;
  /** Camera x in world units; the parallax layers slide against it. */
  private camX = VIEW_W / 2;
  private readonly fighters = [new Graphics(), new Graphics()];
  private readonly boxes = new Graphics();
  private readonly fx = new Graphics();
  private readonly projectiles = new Graphics();
  private readonly banner: Text;
  private sparks: Spark[] = [];
  private shake = 0;
  private flash = 0;
  private lastFrame = -1;
  private lastPhase = -1;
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
    this.world.addChild(this.bg, this.parallax, this.floor, this.projectiles, this.fighters[0]!, this.fighters[1]!, this.boxes, this.fx);
    this.app.stage.addChild(this.world, this.banner);
    this.app.ticker.add(() => this.cosmetic());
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
    const bands = 24;
    for (let i = 0; i < bands; i++) {
      const t = i / (bands - 1);
      g.rect(0, (FLOOR * i) / bands, VIEW_W, FLOOR / bands + 1).fill({ color: lerpColor(st.skyTop, st.skyBottom, t) });
    }
    for (let i = 0; i < 6; i++) g.rect(0, FLOOR - 160 + i * 26, VIEW_W, 26).fill({ color: st.horizon, alpha: 0.03 + i * 0.02 });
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
    f.rect(0, FLOOR - 2, VIEW_W, 4).fill({ color: st.floorLine, alpha: 0.9 });
    f.rect(0, FLOOR, VIEW_W, VIEW_H - FLOOR).fill({ color: st.floor });
    for (let x = -VIEW_W; x < VIEW_W * 2; x += 80) {
      f.moveTo(x, FLOOR).lineTo(x - 120, VIEW_H).stroke({ color: 0xffffff, alpha: 0.05, width: 1 });
    }
    for (let y = FLOOR + 20; y < VIEW_H; y += 28) f.moveTo(0, y).lineTo(VIEW_W, y).stroke({ color: 0xffffff, alpha: 0.04, width: 1 });
    // Stage bounds markers
    f.rect(38, FLOOR - 80, 4, 80).fill({ color: 0xffffff, alpha: 0.08 });
    f.rect(VIEW_W - 42, FLOOR - 80, 4, 80).fill({ color: 0xffffff, alpha: 0.08 });
  }

  /** Slide each silhouette layer against the camera by its depth; nearer layers move more. */
  private updateParallax(): void {
    const dx = this.camX - VIEW_W / 2;
    this.stageDef.layers.forEach((layer, i) => {
      const lg = this.layers[i];
      if (lg) lg.position.x = -dx * layer.depth;
    });
  }

  /** Called once per simulated frame with the state copy and that frame's events. */
  render(s: Int32Array, events: SimEvent[]): void {
    if (!this.chars) return;
    for (const e of events) this.onEvent(e, s);
    // Camera follows the midpoint of the fighters; only the parallax backdrop reacts (the view itself is fixed).
    const mid = (s[pbase(0) + P_X]! + s[pbase(1) + P_X]!) / 128;
    this.camX += (mid - this.camX) * 0.15;
    this.updateParallax();
    this.lastFrame = s[0]!;
    this.projectiles.clear();
    for (let i = 0; i < MAX_PROJ; i++) {
      const b = PROJ_BASE + i * PROJ_SIZE;
      if (!s[b + PR_ACTIVE]) continue;
      const x = s[b + PR_X]! / 64;
      const y = FLOOR - s[b + PR_Y]! / 64;
      const col = s[b + PR_OWNER] === 0 ? P1 : P2;
      this.projectiles.circle(x, y, 18).fill({ color: col, alpha: 0.35 });
      this.projectiles.circle(x, y, 10).fill({ color: 0xffffff });
    }
    this.boxes.clear();
    for (let p = 0 as 0 | 1; p < 2; p = (p + 1) as 0 | 1) this.drawFighter(s, p);
    const hitstop = s[S_HITSTOP]!;
    this.world.scale.set(hitstop > 0 ? 1.004 : 1);
    // Phase transitions drive the intro banner; the sim's round_start fires at pre-round start.
    const phase = s[S_PHASE]!;
    if (phase === 1 && this.lastPhase === 0) this.showBanner('FIGHT', 45);
    this.lastPhase = phase;
  }

  private drawFighter(s: Int32Array, p: 0 | 1): void {
    const ch = this.chars![p];
    const b = pbase(p);
    const g = this.fighters[p]!;
    const x = s[b + P_X]! / 64;
    const y = FLOOR - s[b + P_Y]! / 64;
    const facing = s[b + P_FACING]!;
    const st = s[b + P_STATE]!;
    const crouch = s[b + P_CROUCH]! === 1 || st === St.Crouch;
    const kd = s[b + P_KNOCKDOWN]! === 1 || st === St.Knockdown || st === St.KO;
    const base = p === 0 ? P1 : P2;
    const inHit = s[b + P_HITSTUN]! > 0 || st === St.Hitstun || st === St.Thrown;
    const inBlock = s[b + P_BLOCKSTUN]! > 0 || st === St.Blockstun;
    const attacking = st === St.Attack || st === St.Throwing;
    const color = inHit ? 0xffffff : base;

    g.clear();
    g.position.set(x, y);
    g.scale.x = facing;
    const h = kd ? 40 : crouch ? 100 : 150;
    const w = 44;
    // Shadow
    g.ellipse(0, (FLOOR - y), 34, 8).fill({ color: 0x000000, alpha: 0.5 });
    // Body silhouette: torso + head; lean forward while attacking, tilt back in hitstun.
    const lean = attacking ? 8 : inHit ? -10 : 0;
    g.roundRect(-w / 2 + lean * 0.3, -h, w, h - (kd ? 0 : 30), 10).fill({ color, alpha: 0.95 });
    if (!kd) g.circle(lean, -h + 6, 17).fill({ color });
    // Glow rim in player colour
    g.roundRect(-w / 2 + lean * 0.3, -h, w, h - (kd ? 0 : 30), 10).stroke({ color: 0xffffff, alpha: inBlock ? 0.9 : 0.25, width: inBlock ? 4 : 2 });
    // Attack telegraph: a bright fist/foot swept forward during active frames.
    const mv = activeHitbox(s, p, ch);
    if (mv) {
      const hb = mv.hitbox;
      g.roundRect(hb.x, -(hb.y + hb.h), hb.w, hb.h, 8).fill({ color: 0xffffff, alpha: 0.85 });
      g.roundRect(hb.x - 6, -(hb.y + hb.h) - 6, hb.w + 12, hb.h + 12, 12).stroke({ color: base, alpha: 0.9, width: 3 });
    }
    // Block shield
    if (inBlock) g.roundRect(w / 2 - 2, -h + 10, 10, h - 40, 4).fill({ color: GOLD, alpha: 0.9 });

    if (this.showBoxes) {
      const hu = hurtbox(s, p, ch);
      const bx = this.boxes;
      const fx = (lx: number, lw: number) => (facing === 1 ? x + lx : x - lx - lw);
      bx.rect(fx(hu.x, hu.w), y - hu.y - hu.h, hu.w, hu.h).stroke({ color: 0x3bff8a, width: 2, alpha: 0.9 });
      const pb = ch.pushbox;
      bx.rect(fx(pb.x, pb.w), y - pb.y - pb.h, pb.w, pb.h).stroke({ color: 0xffffff, width: 1, alpha: 0.35 });
      if (mv) bx.rect(fx(mv.hitbox.x, mv.hitbox.w), y - mv.hitbox.y - mv.hitbox.h, mv.hitbox.w, mv.hitbox.h).fill({ color: 0xff3b3b, alpha: 0.35 }).stroke({ color: 0xff3b3b, width: 2 });
    }
  }

  private onEvent(e: SimEvent, s: Int32Array): void {
    const x = e.x / 64;
    const y = FLOOR - e.y / 64;
    const col = e.player === 0 ? P1 : e.player === 1 ? P2 : GOLD;
    switch (e.type) {
      case 'hit': {
        const heavy = e.data >= 90;
        this.burst(x, y, heavy ? 28 : 14, heavy ? 0xffffff : col, heavy ? 9 : 6);
        this.shake = Math.max(this.shake, heavy ? 14 : 5);
        break;
      }
      case 'block':
        this.burst(x, y, 8, GOLD, 4);
        break;
      case 'throw':
        this.burst(x, y, 20, col, 7);
        this.shake = Math.max(this.shake, 10);
        break;
      case 'ko':
        this.burst(x, y, 60, 0xffffff, 10);
        this.shake = 26;
        this.flash = 1;
        this.showBanner('K.O.', 110);
        break;
      case 'round_start':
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
    const dt = this.app.ticker.deltaTime;
    // Screen shake decays; offset is applied to the world container only.
    if (this.shake > 0) {
      this.world.position.set((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake * 0.6);
      this.shake = Math.max(0, this.shake - dt * 1.2);
    } else this.world.position.set(0, 0);
    // Sparks
    this.fx.clear();
    if (this.flash > 0) {
      this.fx.rect(-40, -40, VIEW_W + 80, VIEW_H + 80).fill({ color: 0xffffff, alpha: this.flash * 0.6 });
      this.flash = Math.max(0, this.flash - dt * 0.08);
    }
    const alive: Spark[] = [];
    for (const sp of this.sparks) {
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.vy += 0.5 * dt;
      sp.vx *= 0.92;
      sp.life -= dt;
      if (sp.life <= 0) continue;
      const t = sp.life / sp.max;
      this.fx.rect(sp.x - sp.size * t * 0.5, sp.y - sp.size * t * 0.5, sp.size * t, sp.size * t).fill({ color: sp.color, alpha: t });
      alive.push(sp);
    }
    this.sparks = alive;
    // Banner: punch-in then fade
    if (this.banner.visible) {
      const sc = this.banner.scale.x;
      this.banner.scale.set(sc + (1 - sc) * 0.25 * dt);
      this.bannerT -= dt;
      if (this.bannerT < 20) this.banner.alpha = Math.max(0, this.bannerT / 20);
      if (this.bannerT <= 0) this.banner.visible = false;
    }
  }
}

function lerpColor(a: number, b: number, t: number): number {
  const ch = (sh: number) => Math.round(((a >> sh) & 0xff) + (((b >> sh) & 0xff) - ((a >> sh) & 0xff)) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}
