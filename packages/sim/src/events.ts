export type SimEventType = 'hit' | 'block' | 'whiff' | 'throw' | 'tech' | 'ko' | 'round_start' | 'round_end' | 'match_end' | 'land' | 'jump' | 'dash';

export interface SimEvent {
  frame: number;
  type: SimEventType;
  /** Acting player (attacker for hit/block/throw, jumper for jump, etc.). -1 for global. */
  player: number;
  /** Move index for hit/block/whiff, damage for hit, winner for round_end/match_end. */
  data: number;
  x: number;
  y: number;
}

export type EventSink = (e: SimEvent) => void;
