import type { CharacterId } from '../match.js';

/** Presentation data for the character select (the sim reads the JSON, not this). */
export interface FighterInfo {
  id: CharacterId;
  name: string;
  archetype: string;
  tagline: string;
  /** 1..5 bars shown on the select panel. */
  stats: { speed: number; power: number; range: number };
}

export const FIGHTERS: Record<CharacterId, FighterInfo> = {
  kael: { id: 'kael', name: 'Kael', archetype: 'rushdown', tagline: 'Fast hands, faster feet. Pressure until it breaks.', stats: { speed: 5, power: 2, range: 3 } },
  brak: { id: 'brak', name: 'Brak', archetype: 'grappler', tagline: 'One grab ends the round. Get in, stay in.', stats: { speed: 2, power: 5, range: 2 } },
  sable: { id: 'sable', name: 'Sable', archetype: 'zoner', tagline: 'Keep your distance. Every step forward costs you.', stats: { speed: 3, power: 3, range: 5 } },
};
