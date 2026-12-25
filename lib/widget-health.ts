import { en } from './i18n';
import type { Reading } from './readings';

// Counters are cumulative. Remember only increases observed during this connection.
export class WidgetHealth {
  private recent = new Map<string, number>();

  sample(previous: Record<string, Reading>, next: Record<string, Reading>, at: number) {
    for (const id of this.recent.keys()) {
      if (!(id in next)) this.recent.delete(id);
    }
    for (const [id, reading] of Object.entries(next)) {
      if (!/^frame_(drops|overruns)(\.\d+)?$/.test(id)) continue;
      const before = previous[id]?.value;
      const value = reading.value;
      if (typeof before !== 'number' || typeof value !== 'number' || value < before)
        this.recent.delete(id);
      else if (value > before) this.recent.set(id, at);
    }
  }

  summary(values: Record<string, Reading['value']>, now: number) {
    const issues: string[] = [];
    for (const [key, value] of Object.entries(values)) {
      if (key.startsWith('port_fuse.pixel') && value === en('state.overcurrent_trip'))
        issues.push(en('state.fuse_issue', { port: key.split('pixel')[1] }));
    }
    const status = values.show_health;
    if (status === en('state.error') && !issues.length) issues.push(en('state.controller_error'));
    if (typeof status === 'string' && ![en('state.normal'), en('state.testing'), en('state.error')].includes(status))
      issues.push(status);
    const faults = issues.length;
    for (const [id, at] of this.recent) {
      if (now - at >= 60000 || now < at) continue;
      const [metric, port] = id.split('.');
      issues.push(port
        ? en(metric === 'frame_drops' ? 'state.dmx_drops_issue' : 'state.dmx_overruns_issue', { port })
        : en(metric === 'frame_drops' ? 'state.pixel_drops_issue' : 'state.pixel_overruns_issue'));
    }
    const label = issues.length
      ? en('state.connected')
      : status === en('state.testing')
        ? en('state.testing')
        : values.show_mode === en('state.blank')
          ? en('state.blanked')
          : status === en('state.normal')
            ? en('state.normal')
            : en('state.connected');
    return { label, fault: faults > 0, recent: issues.length > faults, issues };
  }
}
