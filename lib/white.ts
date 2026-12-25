import { en } from './i18n';
import { Command, State, flowBrightness, solid } from './pixlite';

export const orders = ['independent', 'w_warm', 'x_warm'];
export const whiteIds = ['white_level', 'light_temperature', 'light_mode'];

export function controls(type: string, order: string) {
  if (type === 'RGBWX' && (order === 'w_warm' || order === 'x_warm')) return whiteIds;
  return type === 'RGBW' || type === 'RGBWX' ? ['white_level'] : [];
}

const max = 65535;

// A scene or a playlist item is not a global colour. Never sample its channels.
function channels(status: State, type: string) {
  const p = status.params;
  if (status.mode !== 'playback' || p?.op !== 'Color') return;
  const scale = p.colorRes === '16Bit' ? 1 : 257;
  if (
    !Array.isArray(p.color) ||
    p.color.length < 3 ||
    !p.color.every((n: number) => Number.isInteger(n) && n >= 0 && n * scale <= max)
  )
    return;
  return Array.from({ length: type.length }, (_, i) => (p.color[i] ?? 0) * scale);
}

export function whiteState(
  status: State,
  type: string,
  order: string,
  lastTemp = 0.5,
): Record<string, number | string> {
  const ids = controls(type, order);
  if (!ids.length) return {};
  const c = channels(status, type);
  const w = c?.[3] ?? 0;
  if (ids.length === 1) return { white_level: Math.round((100 * w) / max) };
  const x = c?.[4] ?? 0;
  const total = w + x;
  return {
    white_level: Math.round((100 * Math.min(total, max)) / max),
    light_temperature: total ? (order === 'w_warm' ? w : x) / total : lastTemp,
    light_mode: total && !c?.slice(0, 3).some(Boolean) ? 'temperature' : 'color',
  };
}

// A single native colour command keeps the master dimmer and live priority intact.
export function colourCommand(
  v: State,
  status: State,
  type: string,
  order: string,
  current: State,
  fade: number,
): Command | undefined {
  const ids = controls(type, order);
  if (whiteIds.some((id) => v[id] !== undefined && !ids.includes(id)))
    throw Error(en('errors.check_the_pixel_type_and_white_channel_mapping'));
  const rgb =
    v.light_hue !== undefined || v.light_saturation !== undefined || v.light_mode === 'color';
  const temp =
    v.light_mode === 'temperature' ||
    (v.light_temperature !== undefined && v.light_mode !== 'color');
  const level = v.white_level === undefined ? undefined : flowBrightness(v.white_level);
  if (!rgb && !temp && level === undefined) return;
  const previous = channels(status, type);
  if (!previous && !temp && !rgb && level === 0) return;
  // A warmth adjustment must not turn an explicitly black solid into full white.
  if (temp && level === undefined && previous?.every((n) => n === 0)) return;
  const state = whiteState(status, type, order, current.light_temperature ?? 0.5);
  const cmd = solid(
    v.light_hue ?? current.light_hue ?? 0,
    v.light_saturation ?? current.light_saturation ?? 1,
    type,
    previous,
    fade,
  );
  const color = cmd.params.color as number[];
  if (!rgb || temp)
    color.splice(0, 3, ...(temp ? [0, 0, 0] : (previous?.slice(0, 3) ?? [0, 0, 0])));
  if (ids.length === 1 && level !== undefined) color[3] = Math.round(level * max);
  if (ids.length > 1) {
    if (level !== undefined || temp) {
      const warmth = v.light_temperature ?? state.light_temperature;
      if (!Number.isFinite(warmth) || warmth < 0 || warmth > 1)
        throw Error(en('errors.choose_a_colour_temperature_from_cool_to_warm'));
      // Split a single white level. Rounding one side only keeps the sum constant.
      const total =
        level === undefined
          ? Math.min(max, (previous?.[3] ?? 0) + (previous?.[4] ?? 0) || max)
          : Math.round(level * max);
      const warm = Math.round(total * warmth);
      color[3] = order === 'w_warm' ? warm : total - warm;
      color[4] = total - color[3];
    } else if (rgb && state.light_mode === 'temperature') {
      color[3] = color[4] = 0;
    }
  }
  return cmd;
}
