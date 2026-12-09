// Regressietest #423: de app laadt enkel i18n_en.properties (supportedLocales: ["en"]).
// Een sleutel die enkel in i18n.properties staat, toont in de app de technische naam.
import { readFileSync } from 'node:fs';

const keys = (file) => new Set(
  readFileSync(new URL(`../../app/teamapp/webapp/i18n/${file}`, import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((line) => line && !line.startsWith('#') && line.includes('='))
    .map((line) => line.slice(0, line.indexOf('=')).trim())
);

test('elke sleutel uit i18n.properties staat ook in i18n_en.properties', () => {
  const en = keys('i18n_en.properties');
  const missing = [...keys('i18n.properties')].filter((key) => !en.has(key));
  expect(missing).toEqual([]);
});
