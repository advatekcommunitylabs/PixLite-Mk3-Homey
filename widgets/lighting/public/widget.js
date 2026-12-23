'use strict';
const $ = (s) => document.querySelector(s);
const glyphs = {
  sun: '<circle cx="12" cy="12" r="4.5"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  moon: '<path d="M21 14A9.5 9.5 0 0 1 10 3a9.5 9.5 0 1 0 11 11Z"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  check: '<path d="m5 12 4 4 10-10"/>',
  close: '<path d="M6 6l12 12M6 18 18 6"/>',
  pause:
    '<rect x="5" y="3" width="4.5" height="18" rx="1"/><rect x="14.5" y="3" width="4.5" height="18" rx="1"/>',
  play: '<path d="M5 3l15 9-15 9Z"/>',
  next: '<path d="M4 4l12 8-12 8ZM19 4v16" stroke-width="2.4"/>',
  prev: '<path d="M20 4 8 12l12 8ZM5 4v16" stroke-width="2.4"/>',
  live: '<path d="M3 10v4m4-8v12m5-15v18m5-13v8m4-6v4" stroke-width="2.5"/>',
  warn: '<path d="m12 3 10 17H2Z M12 9v4m0 3.5v.2"/>',
  tune: '<path d="M3 7h5m4 0h9M3 17h9m4 0h5"/><circle cx="10" cy="7" r="2.5"/><circle cx="14" cy="17" r="2.5"/>',
};
const icon = (k) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + glyphs[k] + '</svg>';

const esc = (x) =>
  String(x ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const number = (x) => Number.isFinite(x);
const put = (el, html) => {
  if (el.innerHTML !== html) el.innerHTML = html;
};
let H,
  route,
  state,
  busy = false,
  revision = 0,
  lastKey = {},
  failed = false,
  visibleError = '',
  timer;
function paintShows() {
  const empty = $('#empty');
  empty.hidden = !!(state.scenes.length || state.playlists.length);
  empty.textContent = state.fileError || 'No saved scenes or playlists.';
  paintGroup('scenes');
  paintGroup('playlists');
}
function paintGroup(tab) {
  const items = state[tab],
    box = $('#' + tab);
  box.parentElement.hidden = !items.length;
  const key = JSON.stringify(items);
  if (key !== lastKey[tab]) {
    lastKey[tab] = key;
    box.replaceChildren();
    items.forEach(({ id, name }) => {
      const button = document.createElement('button');
      button.className = 'tile';
      button.title = name;
      button.setAttribute(
        'aria-label',
        'Play ' + (tab === 'scenes' ? 'scene ' : 'playlist ') + name,
      );
      button.innerHTML = '<strong>' + esc(name) + '</strong>' + icon('check');
      button.onclick = () => send('play', id);
      box.append(button);
    });
    box.scrollTop = box.scrollLeft = 0;
  }
  // Never move the scroll position on an ordinary sensor or playback refresh.
  [...box.children].forEach((button, i) => {
    const selected = state.active === items[i].id && state.values.onoff !== false;
    button.setAttribute('aria-pressed', selected);
  });
}
function readings() {
  const v = state.values,
    voltage = v['measure_voltage.bank1'],
    current = v['measure_current.outputs'],
    watts = v.pixel_watts,
    temp = v['measure_temperature.cpu'];
  const m = (label, n, unit, decimals = 0) =>
    number(n)
      ? '<span class="measurement"><small>' +
        label +
        '</small><strong>' +
        n.toFixed(decimals) +
        ' <i>' +
        unit +
        '</i></strong></span>'
      : '';
  const hasPower = [voltage, current, watts].some(number);
  const t = m('CPU temp', temp, '°C');
  const fields = hasPower
    ? m('Supply', voltage, 'V', 1) +
      m('Current', current, 'A', 2) +
      m('LEDs (est.)', watts, 'W', 1) +
      t
    : t +
      m('CPU load', v.controller_cpu, '%') +
      m('Output', v.output_fps, 'fps') +
      m('Rated max', v.measure_power, 'W', 1);
  put($('.meter'), fields || '<span class="note">Readings unavailable</span>');
  const { issues = [], fault, recent } = state.health || {};
  const warning = $('#warning');
  warning.hidden = !issues.length;
  warning.classList.toggle('recent', !fault);
  if (issues.length) {
    const more = issues.length > 1 ? ' +' + (issues.length - 1) : '';
    const label = fault ? issues[0] : issues[0] + ' in the last minute';
    put(warning, icon('warn') + '<span>' + esc(label) + more + '</span>' + icon('right'));
  }
  if ($('#details').hidden) return;
  const row = (label, val, unit = '') =>
    val == null
      ? ''
      : '<div class="report"><span>' +
        esc(label) +
        '</span><strong>' +
        esc(val) +
        esc(unit) +
        '</strong></div>';
  let html = '';
  for (let i = 1; i <= 4; i++) {
    const a = v['measure_current.pixel' + i],
      f = v['port_fuse.pixel' + i];
    const text = [number(a) ? a.toFixed(2) + ' A' : '', f].filter(Boolean).join(' · ');
    if (text) html += row('Output ' + i, text);
  }
  if (html)
    html =
      '<h2>Powered outputs</h2>' +
      html +
      '<p class="note">LED watts exclude external power feeds, controller and power supply losses.</p>';
  if (number(v.measure_power))
    html +=
      row('Controller maximum', v.measure_power, ' W') +
      '<p class="note">Fixed rating for the controller alone.</p>';
  html +=
    '<h2>Device</h2>' +
    row('Status', v.show_health) +
    row('Mode', v.show_mode) +
    row('Playlist', state.playlists.find((p) => p.id === state.active)?.name) +
    row('Scene', state.scenes.find((p) => p.id === (state.item || state.active))?.name) +
    row('Pixel brightness', number(v.dim) ? Math.round(v.dim * 100) : null, '%') +
    row('Brightness source', state.intensitySource) +
    row('CPU temperature', temp, ' °C') +
    row('CPU load', v.controller_cpu, '%') +
    row('Pixel input', v.show_signal, ' fps') +
    row('Pixel output', v.output_fps, ' fps');
  for (const [key, n] of Object.entries(v))
    if (key.startsWith('output_fps.'))
      html += row('DMX ' + key.split('.')[1] + ' output', n, ' fps');
  html += row('microSD', v.show_storage);
  if (number(v.pixel_overruns) || number(v.pixel_drops))
    html +=
      '<h2>Pixels · Last completed minute</h2>' +
      row('Overruns', v.pixel_overruns, ' / min') +
      row('Dropped frames', v.pixel_drops, ' / min');
  const alerts = issues.length
    ? '<h2>Health</h2>' +
      issues.map((issue) => '<div class="report">' + esc(issue) + '</div>').join('') +
      (recent ? '<p class="note">Frame issues shown for the last minute.</p>' : '')
    : '';
  put($('#details'), alerts + html);
}
function feedback(msg, error = false) {
  $('#feedback').hidden = !msg;
  $('#feedback').textContent = msg;
  $('#feedback').classList.toggle('error', error);
}
// Expanding a title is local to the widget and must never recall a scene.
function fitTitle() {
  const track = $('.track');
  if (!track.clientWidth || track.getAttribute('aria-expanded') === 'true') return;
  // Measure with the full available width, without the disclosure arrow.
  track.removeAttribute('aria-expanded');
  const clipped = [...$('#playing').children].some((line) => line.scrollWidth > line.clientWidth);
  track.disabled = !clipped;
  if (clipped) track.setAttribute('aria-expanded', 'false');
}
function render() {
  const online = state?.online && !failed;
  $('#room').textContent = state?.name || 'PixLite® Mk3';
  const model = state?.model !== state?.name ? state?.model : '';
  const status = online ? state.health?.label || 'Connected' : 'Offline';
  $('#model').textContent = model ? model + ' · ' + status : status;
  $('#panel').hidden = !online;
  const v = state?.values || {};
  $('#power').disabled =
    !online || typeof v.onoff !== 'boolean' || busy || v.show_mode === 'Recording';
  $('#power').setAttribute('aria-checked', String(online && v.onoff === true));
  if (!online) {
    feedback(
      failed ? 'Homey unavailable. Reconnecting…' : 'Controller offline. Check power and network.',
      true,
    );
    return;
  }
  feedback(visibleError, !!visibleError);
  paintShows();
  const blocked = busy || v.show_mode === 'Recording';
  for (const b of document.querySelectorAll('.tile,.controls button')) b.disabled = blocked;
  const aux = Object.keys(v).filter((id) => /^aux_level\.[1-9]\d*$/.test(id) && number(v[id]));
  $('#power').setAttribute('aria-label', aux.length ? 'Pixel power' : 'Power');
  const pl = state.playlists.find((x) => x.id === state.active);
  const current = state.scenes.find((x) => x.id === state.item);
  const playing =
    current?.name ||
    (v.now_playing && v.now_playing !== 'None'
      ? v.now_playing.replace(/ \(paused\)$/, '')
      : v.show_mode);
  const title = $('#playing');
  const previousTitle = title.textContent;
  put(
    title,
    '<b>' +
      esc(playing) +
      '</b>' +
      (pl
        ? '<small>' +
          (current || pl.name !== playing ? 'Playlist · ' + esc(pl.name) : 'Playlist') +
          '</small>'
        : '') +
      (v.onoff === false
        ? aux.length
          ? '<small>Pixels off</small>'
          : '<small>Lights off</small>'
        : state.paused
          ? '<small>Paused</small>'
          : ''),
  );
  put($('#playIcon'), icon(state.paused || v.onoff === false ? 'moon' : 'live'));
  $('#previous').hidden = $('#next').hidden = !pl;
  $('#pause').hidden = !state.active;
  $('#pause').setAttribute('aria-label', state.paused ? 'Resume' : 'Pause');
  put($('#pause'), icon(state.paused ? 'play' : 'pause'));
  if (title.textContent !== previousTitle) {
    $('.track').removeAttribute('aria-expanded');
    fitTitle();
  }
  paintLevels($('#levels'), ['dim', ...aux], v, blocked);
  const whites = ['white_level', 'light_temperature'].filter((id) => number(v[id]));
  $('#white').hidden = !whites.length;
  $('#white .note').hidden = v.show_mode === 'Colour';
  if (!whites.length) $('#white').open = false;
  paintLevels($('#whiteLevels'), whites, v, blocked);
  readings();
}
function paintLevels(box, ids, values, blocked) {
  // Keep the actual range elements in place through polls and during a drag.
  if (box.dataset.ids !== ids.join(',')) {
    box.dataset.ids = ids.join(',');
    box.replaceChildren();
    for (const id of ids) {
      const name =
        { dim: 'Pixels', white_level: 'White', light_temperature: 'Warmth' }[id] ??
        'DMX ' + id.split('.')[1];
      const row = document.createElement('div');
      row.className = 'slider';
      row.innerHTML =
        (ids.length === 1 && id === 'dim'
          ? icon('sun')
          : '<span class="level-name">' + name + '</span>') +
        '<input type="range" min="0" max="100" step="1"><output></output>';
      const input = row.querySelector('input');
      const temp = id === 'light_temperature';
      input.classList.toggle('warmth', temp);
      input.setAttribute(
        'aria-label',
        temp ? 'Colour temperature, cool to warm' : name + ' brightness',
      );
      input.oninput = () => {
        input.dragging = true;
        slider(input);
      };
      input.onchange = () => {
        input.dragging = false;
        const value = Number(input.value);
        input.pending = true;
        send(id, value).finally(() => {
          input.pending = false;
          render();
        });
      };
      input.onpointercancel = input.onblur = () => {
        input.dragging = false;
      };
      if (id.startsWith('aux_level.')) {
        const source = document.createElement('div');
        source.className = 'aux-source';
        source.hidden = true;
        source.innerHTML = '<span></span><button type="button"></button>';
        const button = source.querySelector('button');
        button.onclick = () => send('yield_dmx', Number(id.split('.')[1]));
        row.append(source);
      }
      box.append(row);
    }
  }
  ids.forEach((id, i) => {
    const input = box.children[i].querySelector('input');
    const value = values[id];
    input.disabled = blocked || !number(value);
    const source = box.children[i].querySelector('.aux-source');
    if (source) {
      const mode = state.auxLive?.[id];
      source.hidden = !mode;
      if (mode) {
        const button = source.querySelector('button');
        const manual = mode === 'manual' || mode === 'manualSilent';
        const label = {
          manual: 'Manual',
          manualSilent: 'Manual · No signal',
          live: 'Live input',
          waiting: 'Waiting for live input',
        }[mode];
        put(source.firstElementChild, (manual ? '' : icon('live')) + label);
        button.hidden = !manual;
        button.disabled = blocked || !manual;
        button.textContent = mode === 'manualSilent' ? 'Use live when ready' : 'Return to live';
        button.setAttribute(
          'aria-label',
          button.textContent + ' for DMX ' + id.split('.')[1] + ' brightness',
        );
      }
    }
    if (input.dragging || input.pending) return;
    input.value = number(value)
      ? id === 'dim' || id === 'light_temperature'
        ? Math.round(value * 100)
        : value
      : 0;
    slider(input);
    if (!number(value)) input.nextElementSibling.textContent = 'N/A';
  });
}
function slider(input) {
  const pct = input.value + '%';
  input.style.setProperty('--p', pct);
  input.nextElementSibling.textContent = pct;
}
function later() {
  clearTimeout(timer);
  if (!document.hidden) timer = setTimeout(refresh, failed || !state?.online ? 5000 : 2000);
}
async function refresh() {
  if (busy || document.hidden) return;
  const seq = ++revision;
  try {
    const data = await H.api('GET', '/state/' + route, {});
    if (seq !== revision) return;
    state = data;
    failed = false;
  } catch {
    if (seq !== revision) return;
    failed = true;
  }
  render();
  later();
}
async function send(action, value) {
  if (busy || !state?.online || failed) return;
  busy = true;
  revision++;
  clearTimeout(timer);
  visibleError = '';
  render();
  try {
    state = await H.api('POST', '/control/' + route, { action, value });
    if (action === 'play') $('#library').open = false;
    failed = false;
  } catch (err) {
    visibleError = err?.message || 'Could not confirm the change. Check the controller.';
  } finally {
    busy = false;
    render();
    later();
  }
}
function setDetails(show) {
  $('#details').hidden = !show;
  $('.foot').setAttribute('aria-expanded', show);
  $('#warning').setAttribute('aria-expanded', show);
  readings();
}
function onHomeyReady(Homey) {
  H = Homey;
  const root = document.documentElement;
  const theme = () => {
    const css = getComputedStyle(document.body);
    const c = css.backgroundColor.match(/\d+/g);
    const dark = css.getPropertyValue('--homey-background-color').trim()
      ? +c[0] < 125
      : matchMedia('(prefers-color-scheme: dark)').matches;
    root.classList.toggle('dark', dark);
  };
  theme();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', theme);
  let height = Math.ceil($('main').getBoundingClientRect().height);
  Homey.ready({ height: Math.max(114, height) });
  new ResizeObserver(() => {
    const h = Math.ceil($('main').getBoundingClientRect().height);
    if (h !== height) {
      height = h;
      Homey.setHeight(h).catch(() => {});
    }
  }).observe($('main'));
  const ids = Homey.getDeviceIds() || [];
  if (ids.length !== 1) {
    $('#model').textContent = 'Select a PixLite in widget settings.';
    return;
  }
  route = encodeURIComponent(ids[0]) + '/' + encodeURIComponent(Homey.getWidgetInstanceId());

  $('#power').onclick = () => send('power', !state.values.onoff);
  const track = $('.track');
  track.onclick = () => {
    track.setAttribute('aria-expanded', String(track.getAttribute('aria-expanded') !== 'true'));
    fitTitle();
  };
  new ResizeObserver(fitTitle).observe(track);

  $('#previous').innerHTML = icon('prev');
  $('#next').innerHTML = icon('next');
  $('#pause').onclick = () => send(state.paused ? 'resume' : 'pause');
  $('#next').onclick = () => send('next');
  $('#previous').onclick = () => send('previous');
  $('.foot').onclick = () => setDetails($('#details').hidden);
  const readingsPanel = $('#readings');
  readingsPanel.ontoggle = () => {
    if (!readingsPanel.open) setDetails(false);
  };
  $('#warning').onclick = () => {
    const show = !readingsPanel.open || $('#details').hidden;
    readingsPanel.open = show;
    setDetails(show);
  };
  document.addEventListener('visibilitychange', () => {
    clearTimeout(timer);
    if (!document.hidden) refresh();
  });
  refresh();
}
