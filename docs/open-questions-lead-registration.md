# Open vragen — lead registreert een afwezigheid

Feature: `feature/lead-registers-absence` (november 2026).
Rechten en teambeslissingen: zie `docs/role-access-matrix.md`, sectie D3.

Een LeadEmployee registreert een afwezigheid voor een lid van een eigen team (bv. na een ongeval), zonder type of reden. De afwezigheid staat op `INCOMPLETE` tot de employee (of HR) ze aanvult; daarna beslist HR.

De vragen hieronder zijn **niet bevestigd door Flexso**. Waar de code een keuze nodig had, staat een default als benoemde constante met een `TODO` (AGENTS.md §20.15–16).

| # | Vraag voor Flexso | Default in de code | Waar |
| --- | --- | --- | --- |
| 1 | **Status van een lead-registratie:** telt een afwezigheid die de lead registreerde in de capaciteit als *Unavailable* of als *Pending* (zolang de employee ze niet aangevuld heeft en HR niet beslist heeft)? | Unavailable voor de bevestigde dagen | `INCOMPLETE_COUNTS_AS` in `srv/lib/incomplete-absence.js` |
| 2 | **Waarschuwingsvenster:** hoeveel werkdagen na de laatst bevestigde dag toont de teamkalender "Absence not confirmed after …"? | 2 werkdagen | `CONFIRM_WINDOW_WORKDAYS` in `srv/lib/incomplete-absence.js` |
| 3 | **Automatische verlenging:** moet een open afwezigheid automatisch doorlopen als de lead niets bevestigt, of moet de lead elke dag zelf "Still absent" kiezen? | Geen automatische verlenging; dagen na de laatst bevestigde dag tellen als Available | `srv/calendar-service.js` |
| 4 | **Herinneringen:** krijgt de lead (of HR) een melding als een afwezigheid niet bevestigd is? Via welk kanaal en wanneer? | Geen meldingen; enkel de lijst "Needs confirmation" in de teamkalender | — |
| 5 | **Maximale verlenging:** hoe lang mag een lead een afwezigheid zonder einddatum blijven verlengen voor HR of de employee moet ingrijpen? | Geen maximum | `extendAbsence` in `srv/absence-service.js` |
| 6 | **Feestdagen en sluitingsdagen:** welke bedrijfskalender geldt? Moet "Still absent" ook feestdagen overslaan? | Enkel zaterdag en zondag worden overgeslagen | `srv/lib/workdays.js` |
| 7 | **HR vult aan:** mag HR de afwezigheid aanvullen (einddatum, type) namens de employee, bv. als die niet kan? | Ja | `HR_MAY_COMPLETE` in `srv/lib/incomplete-absence.js` |
| 8 | **Medische info in de comment:** de lead kan een optionele comment ingeven. Hoe voorkomen we dat daar medische informatie in komt (privacy/GDPR)? Moet dat veld er wel zijn, en wie mag het lezen? | Comment blijft optioneel; de dialoog toont "Do not enter a reason or medical details". Enkel de employee en HR zien de comment; de lead krijgt hem nooit terug van de nieuwe endpoints | `RegisterAbsenceDialog.fragment.xml`, `srv/absence-service.js` |

Ook nog open (bekende bevinding, geen vraag voor Flexso): **D6** — via `/Absences` ziet een lead nog type en comment van employees met `teamLeadUserId` = lead. Zie `docs/role-access-findings.md`.
