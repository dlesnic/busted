// Text in the user's language. All of it is in /_locales/<language>/messages.json; English fills in anything missing.

const message = (key, values = []) => chrome.i18n.getMessage(key, values);
// In right-to-left text, an address, time or number inside a sentence has to keep its own direction (Unicode isolates).
const asText = (subs) => subs.map(subs.length && locale() === "he" ? (v) => `\u2068${v}\u2069` : String);

/** The message called `key`, with $1, $2... replaced by `subs`. A missing one shows its name, so it can't go unnoticed. */
export const t = (key, ...subs) => message(key, asText(subs)) || key;

/** The language the messages are in, like "pt-BR". It can differ from Chrome's own language, which Busted may not have. */
export const locale = () => message("locale");

/** A message that depends on a number, following the language's own plural rules. Without `subs`, $1 is the number. */
export function tn(key, n, ...subs) {
  const values = asText(subs.length ? subs : [n]);
  const form = new Intl.PluralRules(locale()).select(n);
  return message(`${key}_${form}`, values) || message(`${key}_other`, values) || key;
}

/** A message with elements in place of $1, $2..., as a list of nodes and strings, in the order the language needs. */
export function rich(key, ...nodes) {
  const marks = nodes.map((_, i) => `\u0001${i}\u0001`);
  return message(key, marks).split("\u0001").map((part, i) => (i % 2 ? nodes[part] : part));
}

/** Short day names, Sunday = 0: "Mon", or "Mo" where space is tight. */
export const dayName = (d) => t("days3").split(",")[d];
export const dayShort = (d) => t("days2").split(",")[d];

const ATTRIBUTES = { title: "title", placeholder: "placeholder", label: "aria-label", alt: "alt" };
/** Put the language into a page: data-i18n for text, data-i18n-title and so on for attributes. Templates too. */
export function localize(root = document) {
  if (root === document) {
    document.documentElement.lang = locale();
    document.documentElement.dir = locale() === "he" ? "rtl" : "ltr";
  }
  for (const e of root.querySelectorAll("[data-i18n]")) e.textContent = t(e.dataset.i18n);
  for (const [name, attribute] of Object.entries(ATTRIBUTES)) {
    for (const e of root.querySelectorAll(`[data-i18n-${name}]`)) e.setAttribute(attribute, t(e.getAttribute(`data-i18n-${name}`)));
  }
  for (const tpl of root.querySelectorAll("template")) localize(tpl.content);
}
