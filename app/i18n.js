// Sprache: Deutsch, außer das Gerät ist auf Englisch gestellt. Texte stehen in locales/de.json und en.json.
export const LANG = (navigator.language || 'de').toLowerCase().startsWith('en') ? 'en' : 'de';
export const LOCALE = LANG === 'de' ? 'de-DE' : 'en-GB';

const dict = await (await fetch(new URL(`./locales/${LANG}.json`, import.meta.url))).json();
const plural = new Intl.PluralRules(LOCALE);

// t('schluessel', { n: 3 }): gibt es schluessel_one und schluessel_other, wird nach n gewählt
export function t(key, vars = {}) {
  let text = vars.n !== undefined ? (dict[`${key}_${plural.select(vars.n)}`] ?? dict[`${key}_other`]) : undefined;
  text = text ?? dict[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? ''));
}

const dateFmt = new Intl.DateTimeFormat(LOCALE, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat(LOCALE, { weekday: 'short', day: '2-digit', month: '2-digit' });
const timeFmt = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit' });
export const formatDateTime = (ms) => dateFmt.format(ms);
export const formatDay = (ms) => dayFmt.format(ms);
export const formatTime = (ms) => timeFmt.format(ms);
export const formatDuration = (sec) => {
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
