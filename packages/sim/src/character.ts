import { z } from 'zod';

/** Rectangle in character-local space, px, x mirrored by facing. y grows upward from feet. */
const Rect = z.object({ x: z.number().int(), y: z.number().int(), w: z.number().int().positive(), h: z.number().int().positive() });
export type Rect = z.infer<typeof Rect>;

const HitLevel = z.enum(['high', 'mid', 'low', 'throw']);
export type HitLevel = z.infer<typeof HitLevel>;

const Cmd = z.enum(['LP', 'RP', 'LK', 'RK', 'LP+RP', 'LK+RK']);
const Dir = z.enum(['neutral', 'forward', 'back', 'down', 'downforward', 'downback', 'up', 'any']);

const MoveSchema = z.object({
  name: z.string().min(1),
  /** Direction held + button pressed. */
  dir: Dir.default('neutral'),
  cmd: Cmd,
  /** Sequence of direction motions before the button (e.g. ["down","downforward","forward"]). Empty = normal. */
  motion: z.array(Dir).default([]),
  air: z.boolean().default(false), // performed in the air
  ground: z.boolean().default(true),
  startup: z.number().int().min(1),
  active: z.number().int().min(1),
  recovery: z.number().int().min(0),
  damage: z.number().int().min(0),
  hitstun: z.number().int().min(0),
  blockstun: z.number().int().min(0),
  hitstop: z.number().int().min(0).default(6),
  pushback: z.number().int().min(0), // px
  launch: z.number().int().min(0).default(0), // px/frame upward velocity on hit
  knockdown: z.boolean().default(false),
  level: HitLevel,
  hitbox: Rect,
  hurtboxes: z.array(Rect).optional(),
  /** Frames (relative to move start, inclusive) during which another move may cancel this one. */
  cancelWindow: z.tuple([z.number().int(), z.number().int()]).optional(),
  cancelInto: z.array(z.string()).default([]),
  /** Forward movement px applied over the startup frames. */
  advance: z.number().int().default(0),
  /** Requires health below this fraction*100 (super). */
  requiresHpBelowPct: z.number().int().min(0).max(100).optional(),
  projectile: z.object({ speed: z.number().int().positive(), life: z.number().int().positive(), y: z.number().int() }).optional(),
});
export type Move = z.infer<typeof MoveSchema>;

export const CharacterSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    archetype: z.enum(['rushdown', 'grappler', 'zoner', 'balanced']),
    walkSpeed: z.number().int().positive(), // px/frame
    backSpeed: z.number().int().positive(),
    dashSpeed: z.number().int().positive(),
    dashFrames: z.number().int().positive(),
    backdashSpeed: z.number().int().positive(),
    backdashFrames: z.number().int().positive(),
    jumpVel: z.number().int().positive(), // px/frame
    jumpFwd: z.number().int().nonnegative(),
    standHurtbox: Rect,
    crouchHurtbox: Rect,
    airHurtbox: Rect,
    pushbox: Rect,
    throwDamage: z.number().int().positive(),
    throwStartup: z.number().int().positive(),
    throwRecovery: z.number().int().positive(),
    moves: z.array(MoveSchema).min(1),
  })
  .superRefine((c, ctx) => {
    const names = new Set<string>();
    for (const m of c.moves) {
      if (names.has(m.name)) ctx.addIssue({ code: 'custom', message: `duplicate move name ${m.name}` });
      names.add(m.name);
      if (m.cancelWindow) {
        const [a, b] = m.cancelWindow;
        const total = m.startup + m.active + m.recovery;
        if (a < 0 || b < a || b > total) ctx.addIssue({ code: 'custom', message: `${m.name}: cancelWindow out of range` });
      }
    }
    for (const m of c.moves) for (const n of m.cancelInto) if (!names.has(n)) ctx.addIssue({ code: 'custom', message: `${m.name}: cancelInto unknown move ${n}` });
  });
export type Character = z.infer<typeof CharacterSchema>;

export function parseCharacter(json: unknown): Character {
  const r = CharacterSchema.safeParse(json);
  if (!r.success) throw new Error('Invalid character data: ' + r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  return r.data;
}

export function moveTotal(m: Move): number {
  return m.startup + m.active + m.recovery;
}
