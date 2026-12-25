// Headless WebKit UI smoke with a simulated Homey SDK; no hub or controller required.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const dictionary = JSON.parse(fs.readFileSync("locales/en.json", "utf8"));
const read = (p) => fs.readFileSync(p, "utf8");
const pair = read("drivers/pixlite/pair/connect.html");
const settings =
  read("settings/index.html").replace(
    /<script src="\/homey.js"[^>]*><\/script>/,
    "",
  ) + "<script>onHomeyReady(Homey)</script>";
const widget = read("widgets/lighting/public/index.html").replace(
  '<script src="widget.js"></script>',
  "<script>" +
    read("widgets/lighting/public/widget.js") +
    "</script><script>onHomeyReady(Homey)</script>",
);
const state = {
  online: true,
  name: "Garden & Lights",
  model: "PixLite A4-S Mk3",
  scenes: [{ id: "demo.scn", name: "Demo <scene>" }],
  playlists: [{ id: "playlist.pl", name: "Evening" }],
  active: "playlist.pl",
  item: "demo.scn",
  paused: false,
  values: {
    onoff: true,
    dim: 0.4,
    show_mode: "Playlist",
    show_health: "Normal",
    now_playing: "Demo <scene>",
    "measure_temperature.cpu": 36,
    "measure_voltage.bank1": 12.2,
    "measure_current.pixel1": 1.2,
    "port_fuse.pixel1": "Overcurrent trip",
    aux_level: 0,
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
(async () => {
  const browser = await webkit.launch();
  try {
    for (const locale of ["en", "ar"]) {
      const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
        locale,
      });
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.addInitScript(
        ({ dictionary, locale, state }) => {
          window.calls = [];
          window.Homey = {
            __(key, tokens = {}) {
              const [section, name] = key.split(".");
              const value = dictionary[section]?.[name];
              if (value === undefined) throw Error("Missing locale key " + key);
              const formatted = value.replace(/__(\w+)__/g, (match, k) => {
                if (!(k in tokens))
                  throw Error("Missing token " + k + " for " + key);
                return String(tokens[k]);
              });
              window.calls.push(key);
              // Deliberately expanded pseudo-RTL text, not an Arabic translation.
              return locale === "ar" ? "⟦" + formatted + "⟧" : formatted;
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
                return [
                  {
                    name: "PixLite A4-S Mk3",
                    mac: "020000000001",
                    ip: "192.0.2.2",
                    paired: false,
                  },
                ];
              if (event === "connect")
                throw Error(
                  this.__("errors.check_the_pixlite_account_and_password"),
                );
            },
            api(method, url, payload, cb) {
              if (typeof cb === "function") {
                if (method === "GET")
                  return cb(null, [
                    {
                      id: "device",
                      name: "Garden & Lights",
                      order: "independent",
                      online: true,
                    },
                  ]);
                return cb(null, { order: "w_warm" });
              }
              return Promise.resolve(state);
            },
          };
        },
        { dictionary, locale, state },
      );
      const label = (txt) => (locale === "ar" ? "⟦" + txt + "⟧" : txt);
      const open = async (html) => {
        await page.goto(
          "data:text/html;charset=utf-8," + encodeURIComponent(html),
        );
      };
      await open(pair);
      await page.waitForFunction(
        () => !document.getElementById("connect").disabled,
      );
      assert.equal(
        await page.locator("#connect").textContent(),
        label("Connect"),
      );
      assert.match(
        await page.locator("#controller option").first().textContent(),
        /PixLite A4-S Mk3/,
      );
      await page.locator("#connect").click();
      await page.waitForFunction(
        () => document.getElementById("error").textContent.length > 0,
      );
      assert.match(
        await page.locator("#error").textContent(),
        /account and password/,
      );
      assert.equal(await page.locator("#account").getAttribute("open"), "");
      await open(settings);
      await page.waitForSelector("main select");
      assert.equal(
        await page.locator("h1").textContent(),
        label("Advanced settings"),
      );
      assert.equal(
        await page
          .locator("main label")
          .evaluate((el) => el.firstChild.textContent),
        "Garden & Lights",
      );
      await page.locator("main select").selectOption("w_warm");
      assert.equal(
        await page.locator("output").textContent(),
        label("Saved in Homey"),
      );
      await open(widget);
      await page.waitForFunction(
        () => !document.getElementById("panel").hidden,
      );
      assert.equal(
        await page.locator("#room").textContent(),
        "Garden & Lights",
      );
      assert.equal(
        await page.locator("#power").getAttribute("aria-label"),
        label("Pixel power"),
      );
      await page.locator("#library summary").click();
      assert.equal(
        await page.locator("#scenes button").textContent(),
        "Demo <scene>",
      );
      assert.match(
        await page.locator("#scenes button").getAttribute("aria-label"),
        /Demo <scene>/,
      );
      await page.locator("#warning").click();
      await page.waitForSelector("#details .report");
      assert.match(
        await page.locator("#details").textContent(),
        /Fuse tripped on output 1/,
      );
      assert.equal(
        await page.locator("html").getAttribute("dir"),
        locale === "ar" ? "rtl" : null,
      );
      assert.deepEqual(errors, []);
      await page.close();
      console.log(
        locale +
          ": pairing error + settings change + dashboard state/ARIA/RTL passed",
      );
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
