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
import { displayTitle, readingLabel, pickerChoices } from "../lib/readings";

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
  assert.equal(title("DMX 2 brightness").en, "DMX 2 brightness");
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

// Actual locale PRs must cover all runtime keys, native SDK translation maps and Store copy.
function tokens(value: string) {
  return [...value.matchAll(/__\w+__|\[\[[^\]]+\]\]/g)].map((m) => m[0]).sort();
}
function negations(value: string) {
  return [...value.matchAll(/!\{\{([^{}|]+)\|([^{}|]+)\}\}/g)].length;
}
function translationMaps(value: unknown): Record<string, string>[] {
  if (Array.isArray(value)) return value.flatMap(translationMaps);
  if (!value || typeof value !== "object") return [];
  const obj = value as Record<string, unknown>;
  if (typeof obj.en === "string") return [obj as Record<string, string>];
  return Object.values(obj).flatMap(translationMaps);
}
test("present languages completely translate the native and runtime catalogues", () => {
  const dirs = [".homeycompose", "drivers", "widgets"];
  const sources = dirs.flatMap((dir) =>
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((file) =>
        dir === ".homeycompose"
          ? file.endsWith(".json")
          : file.endsWith(".compose.json"),
      )
      .map((file) => `${dir}/${file}`),
  );
  const maps = sources.flatMap((file) =>
    translationMaps(JSON.parse(readFileSync(file, "utf8"))),
  );
  assert.equal(maps.length, 160);
  for (const file of readdirSync("locales").filter((f) =>
    f.endsWith(".json"),
  )) {
    const code = file.slice(0, -5);
    const locale = JSON.parse(readFileSync(`locales/${file}`, "utf8"));
    assert.deepEqual(
      Object.keys(locale).sort(),
      Object.keys(catalog).sort(),
      code,
    );
    for (const [section, entries] of Object.entries(
      catalog as Record<string, Record<string, string>>,
    )) {
      assert.deepEqual(
        Object.keys(locale[section]).sort(),
        Object.keys(entries).sort(),
        `${code}.${section}`,
      );
      for (const [key, english] of Object.entries(entries)) {
        const translated = locale[section][key];
        assert.equal(typeof translated, "string", `${code}.${section}.${key}`);
        assert.ok(translated.trim(), `${code}.${section}.${key}`);
        assert.deepEqual(
          tokens(translated),
          tokens(english),
          `${code}.${section}.${key}`,
        );
      }
    }
    for (const map of maps) {
      assert.equal(typeof map[code], "string", `${code}: ${map.en}`);
      assert.ok(map[code].trim(), `${code}: ${map.en}`);
      assert.deepEqual(tokens(map[code]), tokens(map.en), `${code}: ${map.en}`);
      assert.equal(
        negations(map[code]),
        negations(map.en),
        `${code}: ${map.en}`,
      );
    }
    const readme = code === "en" ? "README.txt" : `README.${code}.txt`;
    assert.ok(readFileSync(readme, "utf8").trim().length > 200, readme);
    assert.ok(title("DMX 2 brightness")[code], code);
  }
  assert.equal(localize({ __: () => "" }, "Normal"), "Normal");
});

test("dynamic reading labels select the specific template before generic prefixes", () => {
  const direct = [
    ["state.pixel_voltage", { port: 2 }],
    ["state.pixel_current", { port: 2 }],
    ["state.pixel_fuse", { port: 2 }],
    ["state.flow_port_power", { port: 2 }],
    ["state.power_bank", { bank: 1 }],
    ["state.power_port_voltage", { port: 2 }],
    ["state.power_port_current", { port: 2 }],
    ["state.power_port_watts", { port: 2 }],
    ["state.dmx_drops_issue", { port: 2 }],
    ["state.dmx_overruns_issue", { port: 2 }],
    ["state.dmx_output_rate", { port: 2 }],
    ["state.pixel_number", { port: 2 }],
    ["state.dmx_port", { port: 2 }],
  ] as const;
  const inputs: {
    key: string;
    value: string;
    nested?: string;
    tokens: Record<string, string | number>;
  }[] = direct.map(([key, tokens]) => ({
    key,
    value: en(key, tokens),
    tokens,
  }));
  for (const [key, suffix] of [
    ["state.drops_issue", "Dropped frames"],
    ["state.overruns_issue", "Overruns"],
  ] as const) {
    const output = en("state.dmx_port", { port: 2 });
    // Specific DMX templates have exactly the same canonical string as the generic version.
    const rendered = en(key, { output });
    assert.equal(rendered, `DMX 2 · ${suffix}`);
    assert.equal(
      message(rendered)?.key,
      suffix === "Dropped frames"
        ? "state.dmx_drops_issue"
        : "state.dmx_overruns_issue",
    );
    const pixel = en("state.pixel_number", { port: 2 });
    inputs.push({
      key,
      value: en(key, { output: pixel }),
      nested: "state.pixel_number",
      tokens: { output: pixel, port: 2 },
    });
  }
  for (const [id, nested] of [
    ["measure_current.pixel2", "state.pixel_current"],
    ["measure_voltage.pixel2", "state.pixel_voltage"],
    ["output_fps.2", "state.dmx_output_rate"],
  ]) {
    const metric = en(nested, { port: 2 });
    const value = readingLabel(id, metric);
    inputs.push({
      key: "state.metric_with_unit",
      value,
      nested,
      tokens: {
        metric,
        port: 2,
        unit: id.startsWith("measure_current")
          ? "A"
          : id.startsWith("measure_voltage")
            ? "V"
            : "fps",
      },
    });
  }
  assert.equal(
    displayTitle("measure_voltage.bank1", "Test"),
    en("state.power_bank", { bank: 1 }),
  );
  assert.equal(
    displayTitle("measure_current.pixel2", "Test"),
    en("state.power_port_current", { port: 2 }),
  );
  for (const input of inputs) {
    assert.equal(message(input.value)?.key, input.key, input.value);
    for (const file of readdirSync("locales").filter((f) =>
      f.endsWith(".json"),
    )) {
      const code = file.slice(0, -5),
        lang = JSON.parse(readFileSync(`locales/${file}`, "utf8"));
      const phrase = (
        key: string,
        tokens: Record<string, string | number> = {},
      ) => {
        const [section, name] = key.split(".");
        return lang[section][name].replace(
          /__(\w+)__/g,
          (match: string, k: string) =>
            Object.hasOwn(tokens, k) ? String(tokens[k]) : match,
        );
      };
      const tokens = { ...input.tokens };
      if (input.nested) {
        const nested = phrase(input.nested, tokens);
        if ("metric" in tokens) tokens.metric = nested;
        else if ("output" in tokens) tokens.output = nested;
      }
      const expected = phrase(input.key, tokens);
      if (code !== "en")
        assert.equal(
          title(input.value)[code],
          expected,
          `${code} ${input.key}`,
        );
      assert.equal(
        localize({ __: phrase }, input.value),
        expected,
        `${code} ${input.value}`,
      );
    }
  }
  assert.equal(en("state.pixel_current", { port: 2 }), "Pixel 2 current");
  assert.equal(message("Pixel fixtures by James"), undefined);
});
