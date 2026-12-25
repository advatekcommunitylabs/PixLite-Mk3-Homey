import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import {
  en,
  message,
  localize,
  localizeError,
  supportedLocales,
  title,
} from "../lib/i18n";
import { AccessError } from "../lib/transport";
import { pickerChoices } from "../lib/readings";

const catalog = JSON.parse(readFileSync("locales/en.json", "utf8"));
const mock = {
  __: (key: string, tokens?: Record<string, string | number>) =>
    "[" + en(key, tokens) + "]",
};
const sources = [
  "lib/i18n.ts",
  "lib/discovery.ts",
  "lib/pixlite.ts",
  "lib/readings.ts",
  "lib/transport.ts",
  "lib/white.ts",
  "lib/widget-health.ts",
  "drivers/pixlite/device.ts",
  "drivers/pixlite/driver.ts",
  "drivers/pixlite/pair/connect.html",
  "settings/index.html",
  "widgets/lighting/public/index.html",
  "widgets/lighting/public/widget.js",
  "api.js",
  "widgets/lighting/api.js",
];
test("locale catalogue covers static runtime keys and preserves interpolation", () => {
  const keys = new Set<string>();
  for (const path of sources) {
    const content = readFileSync(path, "utf8");
    for (const match of content.matchAll(
      /['"]((?:errors|state|pair|settings|widget)\.[a-z0-9_]+)['"]/g,
    ))
      if (match[1] !== "widget.js") keys.add(match[1]);
  }
  assert.ok(keys.size > 140);
  for (const k of keys) {
    const [a, b] = k.split(".");
    assert.equal(typeof catalog[a]?.[b], "string", k);
    assert.ok(catalog[a][b].length, k);
  }
  assert.equal(
    en("pair.device_option", { name: "Garden & <Lights>", ip: "192.0.2.2" }),
    "Garden & <Lights> \u00b7 192.0.2.2",
  );
  assert.equal(
    localize(mock, "Fuse tripped on output 4."),
    "[Fuse tripped on output 4.]",
  );
  assert.deepEqual(message("Missing scene (Garden.scn)"), {
    key: "state.missing_scene",
    tokens: { file: "Garden.scn" },
  });
  assert.deepEqual(title("DMX 2 brightness"), { en: "DMX 2 brightness" });
});
test("locale-aware errors preserve transport class and do not translate twice", () => {
  const error = new AccessError(
    en("errors.check_the_pixlite_account_and_password"),
  );
  const rendered = localizeError(mock, error);
  assert.equal(rendered instanceof AccessError, true);
  assert.match(rendered.message, /^\[/);
  assert.equal(localizeError(mock, rendered).message, rendered.message);
  assert.equal(localize(undefined, "Normal"), "Normal");
});
test("supported Homey locale codes are declared; production translations only when complete", () => {
  assert.deepEqual(supportedLocales, [
    "en",
    "nl",
    "de",
    "fr",
    "it",
    "sv",
    "no",
    "es",
    "da",
    "ru",
    "pl",
    "ko",
    "ar",
  ]);
  for (const f of readdirSync("locales")) {
    if (!f.endsWith(".json")) continue;
    const code = f.slice(0, -5);
    assert.ok((supportedLocales as readonly string[]).includes(code));
    const lang = JSON.parse(readFileSync("locales/" + f, "utf8"));
    for (const [section, entries] of Object.entries(lang))
      for (const [key, value] of Object.entries(
        entries as Record<string, string>,
      )) {
        const original = catalog[section]?.[key];
        assert.equal(typeof original, "string", section + "." + key);
        assert.deepEqual(
          [...value.matchAll(/__\w+__/g)].map((x) => x[0]).sort(),
          [...original.matchAll(/__\w+__/g)].map((x) => x[0]).sort(),
          section + "." + key,
        );
      }
  }
});
test("raw state and stored filenames remain invariant even when labels are localized", () => {
  const choices = pickerChoices(["None.scn", "Garden.pl"]);
  assert.equal(choices[0].id, "None.scn");
  assert.equal(choices[0].name, "None");
  assert.equal(choices[1].id, "Garden.pl");
  assert.match(localize(mock, choices[1].name), /^\[/);
  assert.equal(message("A customer-created scene"), undefined);
});

test("custom views contain no new literal UI prose", () => {
  const views = [
    "drivers/pixlite/pair/connect.html",
    "settings/index.html",
    "widgets/lighting/public/index.html",
  ];
  const allowed = new Set([
    "Advatek",
    "Advatek Assistant 3",
    "SHOWTime Studio",
    "PixLite Mk3",
    "PixLite\u00ae Mk3",
  ]);
  for (const path of views) {
    const html = readFileSync(path, "utf8")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
    const text = html
      .split(/<[^>]*>/g)
      .map((part) => part.trim())
      .filter(Boolean);
    for (const literal of text)
      assert.ok(allowed.has(literal), path + ": " + literal);
    for (const match of html.matchAll(
      /(?:aria-label|placeholder|alt)="([^"]+)"/g,
    )) {
      const literal = match[1];
      // Stable examples, product names or data-i18n keys, never prose.
      assert.ok(
        allowed.has(literal) ||
          /^\d{1,3}(\.\d{1,3}){3}$/.test(literal) ||
          /^(?:AA:BB:CC:DD:EE:FF)$/.test(literal) ||
          /^(pair|settings|widget)\.[a-z0-9_]+$/.test(literal),
        path + ": " + literal,
      );
    }
  }
  for (const path of [...views, "widgets/lighting/public/widget.js"]) {
    const script = readFileSync(path, "utf8");
    // Catch straightforward unlocalized DOM status/label assignments.
    for (const match of script.matchAll(
      /\.(?:textContent|innerText|placeholder)\s*=\s*(['"])([^'"]+)\1/g,
    )) {
      assert.ok(allowed.has(match[2]), path + ": " + match[2]);
    }
  }
});
