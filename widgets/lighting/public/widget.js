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
const isolate = (value, ltr = false) => (ltr ? '\u2066' : '\u2068') + String(value) + '\u2069';
const locale = () => document.documentElement.lang || 'en';
const decimal = (value, digits) => new Intl.NumberFormat(locale(), digits === undefined ? { maximumFractionDigits: 6 } : { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
const percentage = (value) => new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 0 }).format(value / 100);
const put = (el, html) => {
  if (el.innerHTML !== html) el.innerHTML = html;
};
const t = (key, tokens) => H.__(key, tokens);
const present = (descriptor, value) => {
  if (!descriptor) return value;
  const tokens = { ...descriptor.tokens };
  for (const key of ['file', 'name']) if (typeof tokens[key] === 'string') tokens[key] = isolate(tokens[key]);
  return t(descriptor.key, tokens);
};
function localizeView() {
  const root = document.documentElement;
  if (!root.lang) root.lang = navigator.language || 'en';
  if (!root.dir && root.lang.split('-')[0] === 'ar') root.dir = 'rtl';
  for (const element of document.querySelectorAll('[data-i18n]')) element.textContent = t(element.dataset.i18n);
  for (const attr of ['aria-label', 'placeholder', 'alt']) {
    for (const element of document.querySelectorAll('[data-i18n-' + attr + ']'))
      element.setAttribute(attr, t(element.getAttribute('data-i18n-' + attr)));
  }
}

let H,
  route,
  state,
  busy = false,
  refreshing = false,
  revision = 0,
  lastKey = {},
  failed = false,
  visibleError = '',
  timer;
function paintShows() {
  const empty = $('#empty');
  empty.hidden = !!(state.scenes.length || state.playlists.length);
  empty.textContent = present(state.presentation?.fileError, state.fileError) || t('widget.no_saved_scenes_or_playlists');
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
        t(tab === 'scenes' ? 'widget.play_scene' : 'widget.play_playlist', { name: isolate(name) }),
      );
      button.innerHTML = '<strong dir="auto">' + esc(name) + '</strong>' + icon('check');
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
  if (!state?.online || failed) return;
  const v = state.values,
    voltage = v['measure_voltage.bank1'],
    current = v['measure_current.outputs'],
    watts = v.pixel_watts,
    temp = v['measure_temperature.cpu'];
  const m = (label, n, unit, decimals = 0) =>
    number(n)
      ? '<span class="measurement"><small>' +
        esc(label) +
        '</small><strong><bdi dir="ltr">' +
        esc(unit === '%' ? percentage(n) : decimal(n, decimals)) +
        (unit === '%' ? '' : ' <i>' + esc(unit) + '</i>') +
        '</bdi></strong></span>'
      : '';
  const hasPower = [voltage, current, watts].some(number);
  const tempField = m(t('widget.cpu_temp'), temp, '°C');
  const fields = hasPower
    ? m(t('widget.supply'), voltage, 'V', 1) +
      m(t('widget.current'), current, 'A', 2) +
      m(t('widget.leds_est'), watts, 'W', 1) +
      tempField
    : tempField +
      m(t('widget.cpu_load'), v.controller_cpu, '%') +
      m(t('widget.output'), v.output_fps, 'fps') +
      m(t('widget.rated_max'), v.measure_power, 'W', 1);
  put($('.meter'), fields || '<span class="note">' + esc(t('widget.readings_unavailable')) + '</span>');
  const { issues: rawIssues = [], fault, recent } = state.health || {};
  const issues = rawIssues.map((issue, index) => present(state.presentation?.issues?.[index], issue));
  const warning = $('#warning');
  warning.hidden = !issues.length;
  warning.classList.toggle('recent', !fault);
  if (issues.length) {
    const more = issues.length > 1 ? ' +' + decimal(issues.length - 1) : '';
    const label = fault ? issues[0] : t('widget.recent_issue', { issue: issues[0] });
    put(warning, icon('warn') + '<span>' + esc(label) + (more ? esc(isolate(more, true)) : '') + '</span>' + icon('right'));
  }
  if ($('#details').hidden) return;
  const row = (label, val, unit = '') =>
    val == null
      ? ''
      : '<div class="report"><span>' +
        esc(label) +
        '</span><strong><bdi dir="auto">' +
        esc(number(val) ? (unit === '%' ? percentage(val) : decimal(val)) : val) +
        esc(unit === '%' ? '' : unit) +
        '</bdi></strong></div>';
  let html = '';
  for (let i = 1; i <= 4; i++) {
    const a = v['measure_current.pixel' + i],
      f = v['port_fuse.pixel' + i];
    const text = [number(a) ? isolate(decimal(a, 2) + ' A', true) : '', present(state.presentation?.values?.['port_fuse.pixel' + i], f)].filter(Boolean).join(' · ');
    if (text) html += row(t('widget.output_port', { port: i }), text);
  }
  if (html)
    html =
      '<h2>' + esc(t('widget.powered_outputs')) + '</h2>' +
      html +
      '<p class="note">' + esc(t('widget.led_watts_exclude_external_power_feeds_controller_and_power_supply_losses')) + '</p>';
  if (number(v.measure_power))
    html +=
      row(t('widget.controller_maximum'), v.measure_power, ' W') +
      '<p class="note">' + esc(t('widget.fixed_rating_for_the_controller_alone')) + '</p>';
  html +=
    '<h2>' + esc(t('widget.device')) + '</h2>' +
    row(t('widget.status'), present(state.presentation?.values?.show_health, v.show_health)) +
    row(t('widget.mode'), present(state.presentation?.values?.show_mode, v.show_mode)) +
    row(t('widget.playlist'), state.playlists.find((p) => p.id === state.active)?.name) +
    row(t('widget.scene'), state.scenes.find((p) => p.id === (state.item || state.active))?.name) +
    row(t('widget.pixel_brightness'), number(v.dim) ? Math.round(v.dim * 100) : null, '%') +
    row(t('widget.brightness_source'), present(state.presentation?.intensitySource, state.intensitySource)) +
    row(t('widget.cpu_temperature'), temp, ' °C') +
    row(t('widget.cpu_load'), v.controller_cpu, '%') +
    row(t('widget.pixel_input'), v.show_signal, ' fps') +
    row(t('widget.pixel_output'), v.output_fps, ' fps');
  for (const [key, n] of Object.entries(v))
    if (key.startsWith('output_fps.'))
      html += row(t('widget.dmx_output', { port: key.split('.')[1] }), n, ' fps');
  html += row(t('widget.microsd'), present(state.presentation?.values?.show_storage, v.show_storage));
  if (number(v.pixel_overruns) || number(v.pixel_drops))
    html +=
      '<h2>' + esc(t('widget.pixels_last_completed_minute')) + '</h2>' +
      row(t('widget.overruns'), v.pixel_overruns, ' / min') +
      row(t('widget.dropped_frames'), v.pixel_drops, ' / min');
  const alerts = issues.length
    ? '<h2>' + esc(t('widget.health')) + '</h2>' +
      issues.map((issue) => '<div class="report">' + esc(issue) + '</div>').join('') +
      (recent ? '<p class="note">' + esc(t('widget.frame_issues_shown_for_the_last_minute')) + '</p>' : '')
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
  const status = online ? present(state.presentation?.healthLabel, state.health?.label) || t('widget.connected') : t('widget.offline');
  $('#model').textContent = model ? t('widget.model_status', { model: isolate(model, true), status }) : status;
  $('#panel').hidden = !online;
  const v = state?.values || {};
  $('#power').disabled =
    !online || typeof v.onoff !== 'boolean' || busy || v.show_mode === 'Recording';
  $('#power').setAttribute('aria-checked', String(online && v.onoff === true));
  if (!online) {
    feedback(
      failed ? t('widget.homey_unavailable_reconnecting') : t('widget.controller_offline_check_power_and_network'),
      true,
    );
    return;
  }
  feedback(visibleError, !!visibleError);
  paintShows();
  const blocked = busy || v.show_mode === 'Recording';
  for (const b of document.querySelectorAll('.tile,.controls button')) b.disabled = blocked;
  const aux = Object.keys(v).filter((id) => /^aux_level\.[1-9]\d*$/.test(id) && number(v[id]));
  $('#power').setAttribute('aria-label', aux.length ? t('widget.pixel_power') : t('widget.power'));
  const pl = state.playlists.find((x) => x.id === state.active);
  const current = state.scenes.find((x) => x.id === state.item);
  const playing =
    current?.name ||
    (v.now_playing && v.now_playing !== 'None'
      ? v.now_playing.replace(/ \(paused\)$/, '')
      : present(state.presentation?.values?.show_mode, v.show_mode));
  const title = $('#playing');
  const previousTitle = title.textContent;
  put(
    title,
    '<b dir="auto">' +
      esc(playing) +
      '</b>' +
      (pl
        ? '<small>' +
          (current || pl.name !== playing ? esc(t('widget.playlist_name', { name: isolate(pl.name) })) : esc(t('widget.playlist'))) +
          '</small>'
        : '') +
      (v.onoff === false
        ? aux.length
          ? '<small>' + esc(t('widget.pixels_off')) + '</small>'
          : '<small>' + esc(t('widget.lights_off')) + '</small>'
        : state.paused
          ? '<small>' + esc(t('widget.paused')) + '</small>'
          : ''),
  );
  put($('#playIcon'), icon(state.paused || v.onoff === false ? 'moon' : 'live'));
  $('#previous').hidden = $('#next').hidden = !pl;
  $('#pause').hidden = !state.active;
  $('#pause').setAttribute('aria-label', state.paused ? t('widget.resume') : t('widget.pause'));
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
        { dim: t('widget.pixels'), white_level: t('widget.white'), light_temperature: t('widget.warmth') }[id] ??
        t('widget.dmx_port', { port: id.split('.')[1] });
      const row = document.createElement('div');
      row.className = 'slider';
      row.innerHTML =
        (ids.length === 1 && id === 'dim'
          ? icon('sun')
          : '<span class="level-name">' + esc(name) + '</span>') +
        '<input type="range" min="0" max="100" step="1"><output></output>';
      const input = row.querySelector('input');
      const temp = id === 'light_temperature';
      input.classList.toggle('warmth', temp);
      input.setAttribute(
        'aria-label',
        temp ? t('widget.colour_temperature_cool_to_warm') : t('widget.brightness_for', { name }),
      );
      // WebKit keeps horizontal keyboard steps LTR even when its RTL thumb moves the other way.
      // Match the visible slider direction; vertical arrows/Home/End stay native.
      input.onkeydown = (event) => {
        if (getComputedStyle(input).direction !== 'rtl' || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        const before = input.value;
        if (event.key === 'ArrowLeft') input.stepUp();
        else input.stepDown();
        if (before !== input.value) {
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
        }
      };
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
          manual: t('widget.manual'),
          manualSilent: t('widget.manual_no_signal'),
          live: t('widget.live_input'),
          waiting: t('widget.waiting_for_live_input'),
        }[mode];
        put(source.firstElementChild, (manual ? '' : icon('live')) + esc(label));
        button.hidden = !manual;
        button.disabled = blocked || !manual;
        button.textContent = mode === 'manualSilent' ? t('widget.use_live_when_ready') : t('widget.return_to_live');
        button.setAttribute(
          'aria-label',
          t('widget.dmx_action_label', { action: button.textContent, port: id.split('.')[1] }),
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
    if (!number(value)) input.nextElementSibling.textContent = t('widget.n_a');
  });
}
function slider(input) {
  const pct = input.value + '%';
  input.style.setProperty('--p', pct);
  input.nextElementSibling.textContent = isolate(percentage(Number(input.value)));
}
function later() {
  clearTimeout(timer);
  if (!document.hidden) timer = setTimeout(refresh, failed || !state?.online ? 5000 : 2000);
}
async function refresh() {
  if (busy || refreshing || document.hidden) return;
  refreshing = true;
  const seq = ++revision;
  try {
    const data = await H.api('GET', '/state/' + route, {});
    if (seq !== revision) return;
    state = data;
    failed = false;
  } catch {
    if (seq !== revision) return;
    failed = true;
  } finally {
    refreshing = false;
    if (seq === revision) render();
    if (!busy) later();
  }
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
    visibleError = err?.message || t('widget.could_not_confirm_the_change_check_the_controller');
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
  localizeView();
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
    $('#model').textContent = t('widget.select_a_pixlite_in_widget_settings');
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
