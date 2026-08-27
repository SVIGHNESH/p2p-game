import { CharacterSchema, moveTotal, type Character, type Move } from '@gamep2p/sim';

/** Roster rules from SPEC section 4 that the Zod schema cannot express. */
export const RULES = {
  groundNormals: 8,
  airNormals: 2,
  specials: 3,
  supers: 1,
  maxMoveFrames: 90,
  maxNormalStartup: 30,
  maxDamagePct: 35,
  maxHp: 1000,
} as const;

export interface Issue {
  level: 'error' | 'warn';
  move?: string;
  message: string;
}

export function moveKind(m: Move): 'super' | 'special' | 'air' | 'ground' {
  if (m.requiresHpBelowPct !== undefined) return 'super';
  if (m.motion.length > 0) return 'special';
  return m.air ? 'air' : 'ground';
}

/** Validate raw JSON and lint it; returns issues (empty = clean) and the parsed character when the schema passed. */
export function lintCharacter(json: unknown, expectedId?: string): { character?: Character; issues: Issue[] } {
  const issues: Issue[] = [];
  const r = CharacterSchema.safeParse(json);
  if (!r.success) {
    for (const i of r.error.issues) issues.push({ level: 'error', message: `${i.path.join('.') || '(root)'}: ${i.message}` });
    return { issues };
  }
  const c = r.data;
  if (expectedId && c.id !== expectedId) issues.push({ level: 'error', message: `id "${c.id}" does not match file name "${expectedId}"` });

  const counts = { ground: 0, air: 0, special: 0, super: 0 };
  for (const m of c.moves) counts[moveKind(m)]++;
  const want: Record<keyof typeof counts, number> = { ground: RULES.groundNormals, air: RULES.airNormals, special: RULES.specials, super: RULES.supers };
  for (const k of Object.keys(counts) as (keyof typeof counts)[]) {
    if (counts[k] !== want[k]) issues.push({ level: 'error', message: `${counts[k]} ${k} moves, SPEC wants ${want[k]}` });
  }

  const seenInput = new Map<string, string>();
  for (const m of c.moves) {
    const total = moveTotal(m);
    if (total > RULES.maxMoveFrames) issues.push({ level: 'warn', move: m.name, message: `${total} total frames exceeds ${RULES.maxMoveFrames}` });
    const kind = moveKind(m);
    if ((kind === 'ground' || kind === 'air') && m.startup > RULES.maxNormalStartup)
      issues.push({ level: 'warn', move: m.name, message: `normal with ${m.startup}f startup (max ${RULES.maxNormalStartup})` });
    if (m.damage * 100 > RULES.maxDamagePct * RULES.maxHp)
      issues.push({ level: 'error', move: m.name, message: `damage ${m.damage} exceeds ${RULES.maxDamagePct}% of ${RULES.maxHp} HP` });
    if (m.hitbox.h <= 0 || m.hitbox.w <= 0) issues.push({ level: 'error', move: m.name, message: 'empty hitbox' });
    if (m.level === 'low' && m.hitbox.y + m.hitbox.h > 60) issues.push({ level: 'warn', move: m.name, message: `low hits at y=${m.hitbox.y + m.hitbox.h} (>60, may not read as a low)` });
    if (m.level === 'high' && m.hitbox.y < 40) issues.push({ level: 'warn', move: m.name, message: `high hits at y=${m.hitbox.y} (<40, may not whiff on crouchers)` });
    if (m.cancelInto.length > 0 && !m.cancelWindow) issues.push({ level: 'error', move: m.name, message: 'cancelInto without cancelWindow' });
    if (m.cancelInto.includes(m.name)) issues.push({ level: 'error', move: m.name, message: 'cancels into itself' });
    if (m.projectile && m.level === 'throw') issues.push({ level: 'error', move: m.name, message: 'projectile cannot be a throw' });
    if (m.air && m.ground) issues.push({ level: 'warn', move: m.name, message: 'both air and ground; the air flag wins in findMove' });
    if (m.level === 'throw' && m.hitstun > 0) issues.push({ level: 'warn', move: m.name, message: 'throw-level move with hitstun (throws use the universal throw path)' });
    if (m.blockstun > m.hitstun) issues.push({ level: 'warn', move: m.name, message: `blockstun ${m.blockstun} > hitstun ${m.hitstun}` });
    if (m.motion.length > 0 && m.dir !== 'any') issues.push({ level: 'warn', move: m.name, message: `motion special with dir "${m.dir}" (expected "any")` });
    // Two moves on the same raw input with no motion and same air flag would shadow each other.
    if (m.motion.length === 0 && m.requiresHpBelowPct === undefined) {
      const key = `${m.air ? 'air' : 'ground'}:${m.dir}:${m.cmd}`;
      const prev = seenInput.get(key);
      if (prev) issues.push({ level: 'error', move: m.name, message: `same input as ${prev} (${key})` });
      seenInput.set(key, m.name);
    }
  }
  if (c.pushbox.w >= c.standHurtbox.w * 2) issues.push({ level: 'warn', message: 'pushbox is at least twice as wide as the standing hurtbox' });
  return { character: c, issues };
}

export function summary(c: Character): string {
  const rows = c.moves.map((m) => {
    const k = moveKind(m);
    const input = (m.motion.length ? m.motion.join(',') + ' ' : m.dir !== 'neutral' && m.dir !== 'any' ? m.dir + ' ' : '') + m.cmd;
    return `  ${m.name.padEnd(16)} ${k.padEnd(8)} ${input.padEnd(30)} dmg ${String(m.damage).padStart(3)}  ${m.startup}/${m.active}/${m.recovery}  ${m.level}`;
  });
  return `${c.name} (${c.id}, ${c.archetype}) ${c.moves.length} moves\n${rows.join('\n')}`;
}
