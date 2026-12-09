// Gedeelde regels en defaults voor afwezigheden die een lead registreert (status INCOMPLETE).
// Elke default is een open vraag voor Flexso: zie docs/open-questions-lead-registration.md.

// TODO(open vraag): telt een lead-registratie als UNAVAILABLE of als PENDING? Default: UNAVAILABLE.
export const INCOMPLETE_COUNTS_AS = 'UNAVAILABLE';

// TODO(open vraag): aantal werkdagen na knownUntil waarin de kalender een waarschuwing toont. Default: 2.
export const CONFIRM_WINDOW_WORKDAYS = 2;

// TODO(open vraag): mag HR aanvullen namens de employee? Default: ja.
export const HR_MAY_COMPLETE = true;

// Vandaag in Belgische tijd (YYYY-MM-DD); toISOString() geeft UTC en loopt tot 2u achter na middernacht
export const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' });
