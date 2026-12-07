import { create } from 'zustand';

export const ACCENT_PRESETS: Record<string, { accent: string; accent2: string; soft: string }> = {
  blue: { accent: '#3b82f6', accent2: '#06b6d4', soft: '#93c5fd' },
  violet: { accent: '#8b5cf6', accent2: '#4f46e5', soft: '#c4b5fd' },
  teal: { accent: '#14b8a6', accent2: '#0ea5e9', soft: '#99f6e4' },
  pink: { accent: '#f94c84', accent2: '#b23afc', soft: '#f9a8d4' },
  green: { accent: '#22c55e', accent2: '#14b8a6', soft: '#86efac' },
  orange: { accent: '#f97316', accent2: '#ef4444', soft: '#fdba74' },
  gold: { accent: '#eab308', accent2: '#f97316', soft: '#fde68a' },
  red: { accent: '#ef4444', accent2: '#db2777', soft: '#fca5a5' },
};

export const colors = {
  bg: '#09090d',
  surface: 'rgba(20, 20, 28, 0.78)',
  glassBorder: 'rgba(255, 255, 255, 0.1)',
  glassFill: 'rgba(255, 255, 255, 0.055)',
  hairline: 'rgba(255, 255, 255, 0.08)',
  text: '#f5f5f7',
  textSecondary: '#a1a1aa',
  textTertiary: '#8e8e9a',
  success: '#4ade80',
  warning: '#fbbf24',
  danger: '#f87171',
  info: '#7dd3fc',
};

export const radius = { card: 16, poster: 10, pill: 999 };

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function resolveAccent(value?: string | null) {
  if (value && ACCENT_PRESETS[value]) return ACCENT_PRESETS[value];
  return ACCENT_PRESETS.blue;
}

export function withAlpha(hex: string, alpha: number) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

type AccentState = ReturnType<typeof resolveAccent> & {
  preset: string;
  setAccent: (value?: string | null) => void;
};

export const useAccent = create<AccentState>((set) => ({
  preset: 'blue',
  ...ACCENT_PRESETS.blue,
  setAccent: (value) => {
    const preset = value && ACCENT_PRESETS[value] ? value : 'blue';
    set({ preset, ...resolveAccent(preset) });
  },
}));
