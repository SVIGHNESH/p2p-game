import { parseCharacter, type Character, type Move } from '@gamep2p/sim';

/** One row of the in-fight move list; built from the sim's character JSON so it can never drift from the frame data. */
export interface MoveRow {
  name: string;
  /** Notation as shown to the player, e.g. "↓↘→ + LP", "→ + RP", "air RK". */
  input: string;
  damage: number;
  startup: number;
  level: string;
  kind: 'normal' | 'special' | 'super' | 'throw';
  /** Extra tag such as "launcher", "knockdown", "projectile", "< 25% HP". */
  note: string;
}

const ARROW: Record<string, string> = { neutral: '', any: '', forward: '→', back: '←', down: '↓', up: '↑', downforward: '↘', downback: '↙' };

export function moveInput(m: Move): string {
  const motion = m.motion.map((d) => ARROW[d] ?? '').join('');
  const dir = ARROW[m.dir] ?? '';
  const prefix = motion || dir;
  const cmd = m.cmd.replace('+', ' + ');
  const notation = prefix ? `${prefix} + ${cmd}` : cmd;
  return m.air ? `air ${notation}` : notation;
}

export function moveKind(m: Move): MoveRow['kind'] {
  if (m.requiresHpBelowPct !== undefined) return 'super';
  return m.motion.length > 0 ? 'special' : 'normal';
}

function moveNote(m: Move): string {
  const tags: string[] = [];
  if (m.requiresHpBelowPct !== undefined) tags.push(`< ${m.requiresHpBelowPct}% HP`);
  if (m.projectile) tags.push('projectile');
  if (m.launch > 0) tags.push('launcher');
  if (m.knockdown) tags.push('knockdown');
  return tags.join(', ');
}

/** Rows in JSON order (normals, then specials, then super) followed by the universal throw. */
export function moveRows(raw: unknown): MoveRow[] {
  const c: Character = parseCharacter(raw);
  const rows: MoveRow[] = c.moves.map((m) => ({
    name: m.name.replace(/_/g, ' '),
    input: moveInput(m),
    damage: m.damage,
    startup: m.startup,
    level: m.level,
    kind: moveKind(m),
    note: moveNote(m),
  }));
  rows.push({ name: 'throw', input: 'LP + RP', damage: c.throwDamage, startup: c.throwStartup, level: 'throw', kind: 'throw', note: 'tech LP/RP' });
  return rows;
}
