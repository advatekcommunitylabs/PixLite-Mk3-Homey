// Geometry and interaction checks in a simulated Homey mobile WebKit host.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const sharp = process.env.SHARP_MODULE
  ? require(process.env.SHARP_MODULE)
  : null;
const dictionary = JSON.parse(fs.readFileSync("locales/en.json", "utf8"));
const read = (p) => fs.readFileSync(p, "utf8");
const pair = read("drivers/pixlite/pair/connect.html");
const widget = read("widgets/lighting/public/index.html")
  .replace(
    '<link rel="stylesheet" href="style.css" />',
    "<style>" + read("widgets/lighting/public/style.css") + "</style>",
  )
  .replace(
    '<script src="widget.js"></script>',
    "<script>" +
      read("widgets/lighting/public/widget.js") +
      "</script><script>onHomeyReady(Homey)</script>",
  );
const name = "Garden نور & Lights";
const scene = "Demo <ضوء> Mk3";
const state = {
  online: true,
  name,
  model: "PixLite A4-S Mk3",
  scenes: [{ id: "demo.scn", name: scene }],
  playlists: [{ id: "playlist.pl", name: "Evening نور" }],
  active: "playlist.pl",
  item: "demo.scn",
  paused: false,
  values: {
    onoff: true,
    dim: 0.4,
    show_mode: "Playlist",
    show_health: "Normal",
    now_playing: scene,
    "measure_temperature.cpu": 36.6,
    "measure_voltage.bank1": 12.2,
    "measure_current.pixel1": 1.2,
    "port_fuse.pixel1": "Overcurrent trip",
    white_level: 25,
    light_temperature: 0.5,
    "aux_level.1": 25,
  },
  health: {
    issues: ["Fuse tripped on output 1"],
    fault: true,
    recent: false,
    label: "Connected",
  },
  auxLive: { "aux_level.1": "manual" },
  presentation: {
    values: {
      show_health: { key: "state.normal" },
      show_mode: { key: "state.playlist" },
      "port_fuse.pixel1": { key: "state.overcurrent_trip" },
    },
    healthLabel: { key: "state.connected" },
    issues: [{ key: "state.fuse_issue", tokens: { port: 1 } }],
  },
};
const open = (page, html) =>
  page.goto("data:text/html;charset=utf-8," + encodeURIComponent(html));
const fit = async (page) => {
  const size = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    viewport: innerWidth,
  }));
  assert.ok(size.width <= size.viewport + 1, JSON.stringify(size));
};
const setup = async (page, rtl) => {
  await page.addInitScript(
    ({ dictionary, state, rtl, name }) => {
      window.actions = [];
      let release;
      window.releaseScan = () =>
        release?.([
          { name, mac: "020000000001", ip: "192.0.2.2", paired: false },
        ]);
      window.Homey = {
        __(key, tokens = {}) {
          const [section, prop] = key.split(".");
          const raw = dictionary[section]?.[prop];
          if (raw === undefined) throw Error("Missing locale: " + key);
          const text = raw.replace(/__(\w+)__/g, (_, k) => {
            if (!(k in tokens)) throw Error("Missing token: " + k);
            return String(tokens[k]);
          });
          // Expanded, mixed-script pseudo-locale. Not a real Arabic translation.
          return rtl ? "تجربة " + text + " ترجمة" : text;
        },
        ready() {},
        done() {},
        setHeight() {
          return Promise.resolve();
        },
        getDeviceIds() {
          return ["device"];
        },
        getWidgetInstanceId() {
          return "widget";
        },
        async emit(event) {
          if (event === "account") return null;
          if (event === "scan")
            return new Promise((resolve) => {
              release = resolve;
            });
          if (event === "connect") {
            window.actions.push({ action: "connect" });
            return null;
          }
        },
        async api(method, url, payload) {
          if (method === "POST") {
            window.actions.push(payload);
            if (payload.action === "dim")
              state.values.dim = payload.value / 100;
            if (payload.action === "light_temperature")
              state.values.light_temperature = payload.value / 100;
            if (payload.action === "white_level")
              state.values.white_level = payload.value;
          }
          return state;
        },
      };
    },
    { dictionary, state, rtl, name },
  );
};
const phase = (page) =>
  page.locator(".discovery").evaluate((el) => {
    const css = getComputedStyle(el, "::before"),
      track = el.getBoundingClientRect();
    const dx = css.transform === "none" ? 0 : new DOMMatrix(css.transform).m41;
    const block = parseFloat(css.width),
      dir = getComputedStyle(el).direction;
    const centered = css.animationName === "none";
    const start = centered
      ? (track.width - block) / 2
      : dir === "rtl"
        ? track.width - block
        : 0;
    return {
      width: track.width,
      block,
      dx,
      start,
      dir,
      animation: css.animationName,
      marginStart: parseFloat(css.marginInlineStart),
      marginEnd: parseFloat(css.marginInlineEnd),
    };
  });
const assertContained = (p) => {
  assert.ok(
    p.start + p.dx >= -1 && p.start + p.dx + p.block <= p.width + 1,
    JSON.stringify(p),
  );
};
const barInfo = (input) =>
  input.evaluate((el) => ({
    value: Number(el.value),
    direction: getComputedStyle(el).direction,
    bar: getComputedStyle(el).getPropertyValue("--bar").trim(),
    p: el.style.getPropertyValue("--p"),
    outline: getComputedStyle(el).outlineStyle,
    label: el.getAttribute("aria-label"),
  }));
const setValue = (input, value) =>
  input.evaluate((el, v) => {
    el.value = String(v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, value);
async function railPixels(page, input, rtl, kind, value) {
  if (!sharp) return;
  await input.scrollIntoViewIfNeeded();
  const box = await input.boundingBox();
  const buf = await page.screenshot({ scale: "css" });
  const { data, info } = await sharp(buf)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const at = (fraction) => {
    const x = Math.round(box.x + box.width * (rtl ? 1 - fraction : fraction));
    const y = Math.round(box.y + box.height / 2);
    const pixels = [];
    for (let dy = -2; dy <= 2; dy++) {
      const index = ((y + dy) * info.width + x) * info.channels;
      pixels.push([...data.subarray(index, index + 3)]);
    }
    return pixels;
  };
  const color = (xs, fn) => xs.some(fn);
  const orange = ([r, g, b]) => r > 210 && g < 145 && b < 85;
  const cool = ([r, g, b]) => b > 170 && b > r + 20;
  const warm = ([r, g, b]) => r > 200 && g > 100 && b < 180;
  if (kind === "warmth") {
    const cold = [0.12, 0.18, 0.24, 0.3].flatMap(at),
      hot = [0.7, 0.76, 0.82, 0.88].flatMap(at);
    assert.ok(color(cold, cool), JSON.stringify({ box, rtl, cold }));
    assert.ok(color(hot, warm), JSON.stringify({ box, rtl, hot }));
    return;
  }
  if (value === 0) {
    assert.ok(!color(at(0.2), orange));
    assert.ok(!color(at(0.8), orange));
  }
  if (value === 25 || value === 50) {
    assert.ok(color(at(0.1), orange), JSON.stringify(at(0.1)));
    assert.ok(!color(at(0.85), orange), JSON.stringify(at(0.85)));
  }
  if (value === 100) {
    assert.ok(color(at(0.2), orange));
    assert.ok(color(at(0.8), orange));
  }
}
(async () => {
  const browser = await webkit.launch();
  try {
    for (const rtl of [false, true])
      for (const theme of ["light", "dark"]) {
        const page = await browser.newPage({
          viewport: { width: theme === "dark" ? 320 : 390, height: 844 },
          locale: rtl ? "ar" : "en",
          colorScheme: theme,
          hasTouch: true,
          isMobile: true,
          deviceScaleFactor: 1,
        });
        page.setDefaultTimeout(8000);
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        await setup(page, rtl);
        await open(
          page,
          '<!doctype html><html dir="' +
            (rtl ? "rtl" : "ltr") +
            '"><body>' +
            pair +
            "</body></html>",
        );
        await page.waitForSelector("#controller[aria-busy=true]");
        const phases = [];
        for (let i = 0; i < 5; i++) {
          const p = await phase(page);
          assertContained(p);
          phases.push(p.dx);
          await page.waitForTimeout(205);
        }
        assert.ok(
          Math.max(...phases) - Math.min(...phases) > 10,
          JSON.stringify(phases),
        );
        assert.ok(phases.every((x) => (rtl ? x <= 1 : x >= -1)));
        assert.equal(
          await page.locator(".discovery").getAttribute("role"),
          "progressbar",
        );
        await page.evaluate(() => window.releaseScan());
        await page.waitForFunction(
          () => !document.getElementById("connect").disabled,
        );
        const option = await page
          .locator("#controller option")
          .first()
          .textContent();
        assert.match(option, /Garden .*Lights/);
        assert.ok(option.includes("⁦192.0.2.2⁩"));
        assert.ok(
          (await page.locator("#status").textContent()).includes(
            "⁦02:00:00:00:00:01⁩",
          ),
        );
        await fit(page);
        await page.locator("#scan").focus();
        await page.keyboard.press("Tab");
        assert.ok(
          await page.evaluate(() => document.activeElement !== document.body),
        );
        await open(page, widget);
        await page.waitForFunction(
          () => !document.getElementById("panel").hidden,
        );
        assert.equal(await page.locator("#room").textContent(), name);
        assert.equal(await page.locator("#room").getAttribute("dir"), "auto");
        await page.locator("#library summary").click();
        assert.equal(
          await page.locator("#scenes button strong").textContent(),
          scene,
        );
        assert.equal(
          await page.locator("#scenes button strong").getAttribute("dir"),
          "auto",
        );
        await page.locator("#library summary").click();
        assert.equal(
          await page
            .locator("#next svg")
            .evaluate((el) => getComputedStyle(el).transform),
          rtl ? "matrix(-1, 0, 0, 1, 0, 0)" : "none",
        );
        await page.locator("#warning").click();
        assert.match(await page.locator("#details").textContent(), /1/);
        await page.locator("#warning").click();
        const slider = page.locator("#levels input").first();
        for (const value of [0, 25, 50, 100]) {
          await setValue(slider, value);
          const info = await barInfo(slider);
          assert.equal(info.value, value);
          assert.equal(info.p, value + "%");
          assert.ok(info.bar.includes(rtl ? "to left" : "to right"), info.bar);
          assert.equal(info.direction, rtl ? "rtl" : "ltr");
          assert.ok(info.label);
          await railPixels(page, slider, rtl, "brightness", value);
        }
        await slider.scrollIntoViewIfNeeded();
        const box = await slider.boundingBox();
        const x = (fraction) =>
          box.x + 10 + (box.width - 20) * (rtl ? 1 - fraction : fraction);
        for (const frac of [0, 0.25, 0.5, 1]) {
          await page.mouse.click(x(frac), box.y + box.height / 2);
          await page.waitForTimeout(100);
          const val = await slider.evaluate((el) => Number(el.value));
          assert.ok(
            Math.abs(val - frac * 100) <= 5,
            JSON.stringify({ rtl, frac, val }),
          );
          await page.waitForTimeout(60);
        }
        await page.touchscreen.tap(x(0.75), box.y + box.height / 2);
        await page.waitForTimeout(100);
        const touch = await slider.evaluate((el) => Number(el.value));
        assert.ok(Math.abs(touch - 75) <= 5, JSON.stringify({ rtl, touch }));
        await setValue(slider, 50);
        await slider.focus();
        await page.keyboard.press(rtl ? "ArrowLeft" : "ArrowRight");
        const after = await slider.evaluate((el) => Number(el.value));
        assert.equal(after, 51, JSON.stringify({ rtl, after }));
        await page.waitForTimeout(60);
        await page.keyboard.press(rtl ? "ArrowRight" : "ArrowLeft");
        assert.equal(await slider.evaluate((el) => Number(el.value)), 50);
        assert.equal((await barInfo(slider)).outline, "solid");
        await page.locator("#white summary").click();
        const warmth = page.locator("#whiteLevels input.warmth");
        for (const value of [0, 100]) {
          await setValue(warmth, value);
          const info = await barInfo(warmth);
          assert.equal(info.value, value);
          assert.ok(info.bar.includes(rtl ? "to left" : "to right"));
          await railPixels(page, warmth, rtl, "warmth", value);
        }
        await warmth.scrollIntoViewIfNeeded();
        const wb = await warmth.boundingBox();
        for (const value of [0, 100]) {
          const px =
            wb.x + 10 + (wb.width - 20) * (rtl ? 1 - value / 100 : value / 100);
          await page.mouse.click(px, wb.y + wb.height / 2);
          await page.waitForTimeout(60);
          assert.ok(
            Math.abs(
              (await warmth.evaluate((el) => Number(el.value))) - value,
            ) <= 5,
          );
        }
        const actions = await page.evaluate(() => window.actions);
        assert.ok(
          actions.some(
            (a) => a.action === "dim" && typeof a.value === "number",
          ),
        );
        assert.ok(
          actions.some(
            (a) =>
              a.action === "light_temperature" && typeof a.value === "number",
          ),
        );
        await fit(page);
        assert.deepEqual(errors, []);
        await page.close();
        console.log(
          (rtl ? "RTL" : "LTR") +
            " " +
            theme +
            ": progress, sliders, focus, bidi, geometry" +
            (sharp ? ", rendered pixel samples" : "") +
            " passed",
        );
      }
    for (const rtl of [false, true]) {
      const page = await browser.newPage({
        viewport: { width: 320, height: 844 },
        locale: rtl ? "ar" : "en",
        reducedMotion: "reduce",
      });
      await setup(page, rtl);
      await open(
        page,
        '<!doctype html><html dir="' +
          (rtl ? "rtl" : "ltr") +
          '"><body>' +
          pair +
          "</body></html>",
      );
      const p = await phase(page);
      assert.equal(p.animation, "none");
      assert.equal(p.dx, 0);
      assert.ok(Math.abs(p.marginStart - p.marginEnd) <= 1);
      assertContained(p);
      await page.close();
    }
    console.log(
      "Reduced motion: both directions use centred, motionless discovery segment",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
