/** Input bitmask (u16). Directions are absolute (screen-space); the sim converts to forward/back using facing. */
export const IN_UP = 1 << 0;
export const IN_DOWN = 1 << 1;
export const IN_LEFT = 1 << 2;
export const IN_RIGHT = 1 << 3;
export const IN_LP = 1 << 4;
export const IN_RP = 1 << 5;
export const IN_LK = 1 << 6;
export const IN_RK = 1 << 7;
export const IN_MASK = 0xffff;

export const BUTTONS = [IN_LP, IN_RP, IN_LK, IN_RK] as const;
export const BUTTON_NAMES = ['LP', 'RP', 'LK', 'RK'] as const;
export type ButtonName = (typeof BUTTON_NAMES)[number];
