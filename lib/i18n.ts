import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const supportedLocales = [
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
] as const;
type Tokens = Record<string, string | number>;
type Catalog = Record<string, Record<string, string>>;
export type Message = { key: string; tokens?: Tokens };
type Translator = { __?: (key: string, tokens?: Tokens) => string } | undefined;
const folder = join(__dirname, "..", "locales");
const catalog: Catalog = JSON.parse(
  readFileSync(join(folder, "en.json"), "utf8"),
);
const phrases = Object.entries(catalog)
  .filter(([section]) => section === "state" || section === "errors")
  .flatMap(([section, values]) =>
    Object.entries(values).map(
      ([name, value]) => [section + "." + name, value] as const,
    ),
  );
const exact = new Map(
  phrases
    .filter(([, value]) => !/__\w+__/.test(value))
    .map(([key, value]) => [value, key]),
);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const templates = phrases
  .filter(([, value]) => /__\w+__/.test(value))
  .map(([key, value]) => {
    const names = [...value.matchAll(/__(\w+)__/g)].map((m) => m[1]);
    const parts = value.split(/__\w+__/);
    // Ports and banks are indices, not arbitrary text. Match more specific
    // display labels before their generic prefix so nested units stay intact.
    const pattern = parts
      .map(
        (part, i) =>
          escape(part) +
          (i < names.length
            ? names[i] === "port" || names[i] === "bank"
              ? "(\\d+)"
              : "(.+?)"
            : ""),
      )
      .join("");
    return {
      key,
      names,
      pattern: new RegExp("^" + pattern + "$"),
      specificity: parts.join("").length,
    };
  })
  .sort((a, b) => b.specificity - a.specificity);
function format(value: string, tokens?: Tokens) {
  return value.replace(/__(\w+)__/g, (token, name) =>
    Object.hasOwn(tokens ?? {}, name) ? String(tokens![name]) : token,
  );
}
function lookup(data: Catalog, key: string) {
  const [section, name] = key.split(".");
  return data[section]?.[name];
}
// Used for canonical controller state and backwards-compatible Flow tokens, not UI language.
export function en(key: string, tokens?: Tokens): string {
  const value = lookup(catalog, key);
  if (value === undefined) throw Error("Unknown locale key: " + key);
  return format(value, tokens);
}
export function message(value?: string | null): Message | undefined {
  if (!value) return;
  const key = exact.get(value);
  if (key) return { key };
  for (const { key, names, pattern } of templates) {
    const match = pattern.exec(value);
    if (match)
      return {
        key,
        tokens: Object.fromEntries(
          names.map((name, i) => [name, match[i + 1]]),
        ),
      };
  }
}
export function localize(homey: Translator, value: string): string {
  const m = message(value);
  if (!m) return value;
  const tokens = { ...m.tokens };
  for (const k of ["hint", "output", "metric", "title"])
    if (typeof tokens[k] === "string")
      tokens[k] = localize(homey, tokens[k] as string);
  return homey?.__?.(m.key, tokens) || value;
}
const localized = Symbol("localized");
export function localizeError(homey: Translator, error: unknown): Error {
  if (!(error instanceof Error))
    return Error(localize(homey, en("errors.unexpected")));
  const tagged = error as Error & { [localized]?: boolean };
  if (tagged[localized]) return error;
  if (message(error.message)) error.message = localize(homey, error.message);
  else if (homey?.__) error.message = localize(homey, en("errors.unexpected"));
  tagged[localized] = true;
  return error;
}
function renderCatalogue(lang: Catalog, m: Message): string {
  const tokens = { ...m.tokens };
  for (const name of ["hint", "output", "metric", "title"]) {
    const nested =
      typeof tokens[name] === "string"
        ? message(tokens[name] as string)
        : undefined;
    if (nested) tokens[name] = renderCatalogue(lang, nested);
  }
  return format(lookup(lang, m.key) ?? lookup(catalog, m.key)!, tokens);
}
// Homey capability metadata accepts a map of language codes. Supply every actual catalogue,
// not placeholder translations. Missing keys fall back to the English source.
export function title(value: string) {
  const m = message(value);
  if (!m) return { en: value };
  const result: Record<string, string> = { en: value };
  for (const filename of readdirSync(folder)) {
    const code = filename.replace(/\.json$/, "");
    if (
      code === "en" ||
      !(supportedLocales as readonly string[]).includes(code)
    )
      continue;
    const lang: Catalog = JSON.parse(
      readFileSync(join(folder, filename), "utf8"),
    );
    const text = lookup(lang, m.key);
    if (text) {
      result[code] = renderCatalogue(lang, m);
    }
  }
  return result;
}
