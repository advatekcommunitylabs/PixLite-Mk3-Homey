'use strict';
const $ = (s) => document.querySelector(s);
const glyphs = {
  sun: '<circle cx="12" cy="12" r="4.5"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  moon: '<path d="M21 14A9.5 9.5 0 0 1 10 3a9.5 9.5 0 1 0 11 11Z"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  check: '<path d="m5 12 4 4 10-10"/>',
  close: '<path d="M6 6l12 12M6 18 18 6"/>',
  more: '<path d="M9 5h12M9 12h12M9 19h12M3 5h.5M3 12h.5M3 19h.5" stroke-width="2.3"/>',
  list: '<path d="M4 5h16M4 11h9M4 17h6"/><path d="m16 13 5 3.5-5 3.5Z" fill="currentColor"/>',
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

glyphs.grid =
  '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>';
// Decorative covers. File names remain the authoritative labels.
const palettes = [
  ['#2a0817', '#bc243c', '#ff6414', '#ffd582'],
  ['#060f40', '#3049dd', '#1fceff', '#baf7ff'],
  ['#03282c', '#00957f', '#95ed56', '#fff194'],
  ['#160c3b', '#6332e8', '#ce49ff', '#febaf8'],
  ['#3c1224', '#fb4148', '#ff9961', '#fff0b7'],
  ['#311125', '#b31787', '#ef58ba', '#ffd569'],
];
const cached = [];
function draw(canvas) {
  const n = Number(canvas.dataset.pattern),
    ctx = canvas.getContext('2d'),
    w = 324,
    h = 204,
    p = palettes[n];
  if (cached[n]) {
    ctx.drawImage(cached[n], 0, 0);
    return;
  }
  let seed = n + 118;
  function rng() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  ctx.fillStyle = p[0];
  ctx.fillRect(0, 0, w, h);
  const ridge = (x, i) =>
    n === 0
      ? 0.88 - 0.66 * x + 0.16 * Math.sin(5 * x + 1) + 0.22 * i
      : n === 1
        ? 0.59 + 0.19 * Math.sin(x * 5.6 + 1.45 + i * 0.52) + 0.17 * i
        : n === 2
          ? 0.42 + 0.36 * Math.sin(x * 2.3) + i * 0.17
          : n === 3
            ? 0.3 + 0.52 * x + 0.15 * Math.sin(6 * x + 1.4) + 0.19 * i
            : n === 4
              ? 0.5 + 0.4 * Math.sin(x * 3 + 3.5) + i * 0.18
              : 0.72 - 0.43 * x + 0.2 * Math.sin(6 * x + i * 0.45) + 0.22 * i;
  for (let i = -1; i < 2; i++) {
    ctx.beginPath();
    for (let x = 0; x <= w; x += 3) ctx.lineTo(x, h * ridge(x / w, i));
    ctx.lineWidth = 32;
    ctx.strokeStyle = p[i + 2];
    ctx.globalAlpha = 0.28;
    ctx.filter = 'blur(20px)';
    ctx.stroke();
    ctx.filter = 'none';
  }
  ctx.globalAlpha = 1;
  let points = [];
  for (let y = 5; y < h; y += 10)
    for (let x = 3; x < w; x += 10) {
      const a = x / w,
        b = y / h,
        dist = (i) => Math.abs(b - ridge(a, i));
      const v = Math.max(0, 1 - dist(0) * 4, 0.74 - dist(-1) * 3, 0.58 - dist(1) * 3);
      const amp = (n === 2 ? Math.pow(rng(), 3) * 0.94 : v * (0.55 + 0.45 * rng())) + 0.08 * rng();
      const c = amp > 0.87 ? p[3] : amp > 0.57 ? p[2] : p[1];
      points.push([x, y, c, amp]);
    }
  for (const [x, y, c, v] of points) {
    ctx.fillStyle = c;
    ctx.globalAlpha = 0.32 + 0.68 * Math.min(1, v * 2);
    ctx.beginPath();
    ctx.arc(x, y, 1.45 + 2.22 * v, 0, Math.PI * 2);
    ctx.fill();
    if (v > 0.85) {
      let g = ctx.createRadialGradient(x, y, 0, x, y, n === 2 ? 16 : 12);
      g.addColorStop(0, c + 'd0');
      g.addColorStop(1, c + '00');
      ctx.fillStyle = g;
      ctx.fillRect(x - 18, y - 18, 36, 36);
    }
  }
  ctx.globalAlpha = 1;
  cached[n] = canvas;
}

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
// Use the name so adding another file does not change a familiar cover.
function cover(name, group) {
  const hints = [
    /sunset|golden|ember|fireplace/i,
    /ocean|moon|tide|blue/i,
    /garden|forest|fireflies/i,
    /aurora|northern|cinema/i,
    /sunrise|foyer|amber/i,
    /afterglow|pink|rose/i,
  ];
  const hit = hints.findIndex((pattern) => pattern.test(name));
  if (group === 'scenes' && hit >= 0) return hit;
  return [...name].reduce((sum, c) => (sum * 31 + c.codePointAt(0)) >>> 0, 0) % palettes.length;
}
function paintShows() {
  const list = state.list === true,
    layout = $('#layout');
  layout.title = list ? 'Tile view' : 'List view';
  layout.setAttribute('aria-label', layout.title);
  put(layout, icon(list ? 'grid' : 'more'));
  const empty = $('#empty');
  empty.hidden = !!(state.scenes.length || state.playlists.length);
  empty.textContent = state.fileError || 'No saved scenes or playlists.';
  layout.hidden = !empty.hidden;
  paintGroup('scenes', list);
  paintGroup('playlists', list);
}
function paintGroup(tab, list) {
  const items = state[tab],
    box = $('#' + tab);
  box.parentElement.hidden = !items.length;
  box.classList.toggle('pair', items.length === 2);
  box.classList.toggle('single', items.length === 1);
  const key = JSON.stringify([tab, list, items]);
  if (key !== lastKey[tab]) {
    lastKey[tab] = key;
    box.classList.toggle('list', list);
    box.replaceChildren();
    items.forEach(({ id, name }, i) => {
      const button = document.createElement('button');
      button.className = 'tile';
      button.title = name;
      button.setAttribute(
        'aria-label',
        'Play ' + (tab === 'scenes' ? 'scene ' : 'playlist ') + name,
      );
      const art = list
        ? ''
        : '<span class="art"><canvas width="324" height="204" data-pattern="' +
          cover(name, tab) +
          '" aria-hidden="true"></canvas>' +
          (tab === 'playlists' ? '<span class="badge">' + icon('list') + '</span>' : '') +
          '<span class="tick">' +
          icon('check') +
          '</span></span>';
      button.innerHTML = art + '<strong>' + esc(name) + '</strong>' + (list ? icon('check') : '');
      if (!list) draw(button.querySelector('canvas'));
      button.onclick = () => send('play', id);
      box.append(button);
    });
    box.scrollTop = box.scrollLeft = 0;
  }
  // Never move the scroll position on an ordinary sensor or playback refresh.
  [...box.children].forEach((button, i) => {
    const selected = state.active === items[i].id && state.values.onoff !== false;
    button.setAttribute('aria-pressed', selected);
    button.querySelector(list ? 'svg' : '.tick').style.visibility = selected ? 'visible' : 'hidden';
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
  for (const b of document.querySelectorAll('.tile,#layout,.controls button')) b.disabled = blocked;
  const aux = Object.keys(v).filter((id) => /^aux_level\.[1-9]\d*$/.test(id) && number(v[id]));
  $('#power').setAttribute('aria-label', aux.length ? 'Pixel power' : 'Power');
  const pl = state.playlists.find((x) => x.id === state.active);
  const current = state.scenes.find((x) => x.id === state.item);
  const playing =
    current?.name ||
    (v.now_playing && v.now_playing !== 'None'
      ? v.now_playing.replace(/ \(paused\)$/, '')
      : v.show_mode);
  put(
    $('#playing'),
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
    failed = false;
  } catch (err) {
    visibleError = err?.message || 'Could not confirm the change. Check the controller.';
  } finally {
    busy = false;
    render();
    later();
  }
}
function toggleDetails() {
  const show = $('#details').hidden;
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

  $('#layout').onclick = () => send('list', !state.list);
  $('#power').onclick = () => send('power', !state.values.onoff);

  $('#previous').innerHTML = icon('prev');
  $('#next').innerHTML = icon('next');
  $('#pause').onclick = () => send(state.paused ? 'resume' : 'pause');
  $('#next').onclick = () => send('next');
  $('#previous').onclick = () => send('previous');
  $('.foot').onclick = toggleDetails;
  $('#warning').onclick = toggleDetails;
  document.addEventListener('visibilitychange', () => {
    clearTimeout(timer);
    if (!document.hidden) refresh();
  });
  refresh();
}
