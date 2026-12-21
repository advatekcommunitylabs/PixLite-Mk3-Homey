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
      if (key.startsWith('port_fuse.pixel') && value === 'Overcurrent trip')
        issues.push('Fuse tripped on output ' + key.split('pixel')[1]);
    }
    const status = values.show_health;
    if (status === 'Error' && !issues.length) issues.push('Controller error');
    if (typeof status === 'string' && !['Normal', 'Testing', 'Error'].includes(status))
      issues.push(status);
    const faults = issues.length;
    for (const [id, at] of this.recent) {
      if (now - at >= 60000 || now < at) continue;
      const [metric, port] = id.split('.');
      const output = port ? 'DMX ' + port : 'Pixels';
      issues.push(output + (metric === 'frame_drops' ? ' · Dropped frames' : ' · Overruns'));
    }
    const label = issues.length
      ? 'Connected'
      : status === 'Testing'
        ? 'Testing'
        : values.show_mode === 'Blank'
          ? 'Blanked'
          : status === 'Normal'
            ? 'Normal'
            : 'Connected';
    return { label, fault: faults > 0, recent: issues.length > faults, issues };
  }
}
