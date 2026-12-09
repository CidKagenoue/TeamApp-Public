# Toegankelijkheid medewerker-, team- en kalenderschermen — ticket 397

Gecontroleerd op `main` `9817413` (15 november 2026), lokaal met `cds watch` en de lokale login.

## Werkwijze

- **Automatische scan:** axe-core 4.10 in Chromium (headless), regels WCAG 2.0/2.1 niveau A en AA, op elk scherm na het laden van de data.
- **Toetsenbord:** per scherm de eerste 15 tabstops gevolgd: bereikt elke knop/filter de focus en heeft hij een naam?
- **Kleur nooit alleen (CLAUDE.md §4.8):** elke zichtbare status (`ObjectStatus`, kalendercellen) moet tekst en/of een icoon hebben.
- **Gsm-breedte:** My Absences op 390 px (employee-scherm, mobile-first).

Niet gedaan (handmatig nog te doen): test met een echte schermlezer (NVDA of VoiceOver), zoom 200 %, en controle op BTP.

## Resultaat per scherm

| Scherm | Rol | axe-overtredingen | Kleur alleen? | Toetsenbord |
| --- | --- | --- | --- | --- |
| My Absences (desktop) | Employee | 1 (A5) | nee | ok |
| My Absences (390 px) | Employee | 0 | nee | ok |
| Team overview | Lead | 0 | nee | ok |
| My teams | Lead | 0 | nee | ok |
| Team detail | Lead | 2 (A3, A4) | nee | ok |
| Team planning | Lead | 0 | nee | ok |
| Team calendar | Lead | 1 regel, 21 elementen (A1) | nee — stip + tekst | ok |
| My calendar | Employee | 1 regel, 16 elementen (A1, A2) | nee | ok |
| Employees | HR | 0 | nee | ok |

Positief: op geen enkel scherm wordt een status enkel met kleur getoond. Statussen hebben overal tekst en meestal een icoon; de kalendercellen tonen een gekleurde stip met tekst ("Available", "Pending", "Not on this team"). Alle filters hebben een label en alle knoppen zijn met het toetsenbord bereikbaar.

## Verbeterpunten

| ID | Prio | Scherm | Probleem | Voorstel |
| --- | --- | --- | --- | --- |
| A1 | P2 | Team calendar, My calendar | Te laag contrast voor secundaire tekst: `#60758b` op `#f5f7f9` = 4,42:1 (nodig 4,5:1). Betreft het label "CAPACITY" en "of … planned" in de capaciteitskop, de weekdagen (MON, TUE …) en de namen in de legende. | In `css/style.css` de kleur van deze klassen één tint donkerder zetten, of het themaparameter `sapContent_LabelColor` gebruiken in plaats van een vaste kleur. |
| A2 | P2 | My calendar | Dagnummers van de vorige/volgende maand: `#a8b3bf` op `#fafbfc` = 2,05:1. | Donkerder grijs (minstens 4,5:1), of deze dagen leeg laten als ze geen informatie dragen. |
| A3 | P2 | Team detail | De teamkeuze (`teamSwitchSelect`) bovenaan heeft geen toegankelijke naam: een schermlezer leest enkel de gekozen waarde. | `ariaLabelledBy` naar een (verborgen) label "Team" of `tooltip="{i18n>teamName}"` toevoegen. |
| A4 | P3 | Team detail | De kop van de ledentabel mist een verplicht ARIA-attribuut (`aria-required-attr` op `teamMembersTable-header`). | Komt uit de standaard `sap.m.Table` met `headerText`; waarschijnlijk een UI5-kwestie. Opnieuw controleren na een UI5-upgrade; anders de titel als `headerToolbar` met `Title` zetten. |
| A5 | P3 | My Absences (desktop) | De statusfilter (`IconTabBar`) meldt `aria-required-children` op de tabkop. | Waarschijnlijk door de `IconTabSeparator` tussen "All" en de statussen; de scheiding weglaten lost dit op. |
| A6 | P2 | Alle schermen | In het zijmenu staan "Sign in" én "Sign out", ook als je aangemeld bent. Voor toetsenbord- en schermlezergebruikers is dat verwarrend (twee tabstops met tegengestelde betekenis). | "Sign in" verbergen zodra de sessie geladen is (`App.view.xml`, zichtbaarheid op het session-model). |

## Niet-toegankelijkheid, wel gezien

- **Team overview** toont de Lead het afwezigheidstype (bv. "Family leave") van teamleden. Dat is privacybevinding **D6** (`docs/role-access-findings.md`), geen toegankelijkheidsprobleem.
- **Employees** geeft in de console een UI5-waarschuwing `templateShareable` voor de keuzelijsten in de tabel. Geen gevolg voor de gebruiker, wel op te kuisen.

## Volgende stap

A1, A2, A3 en A6 zijn kleine wijzigingen (CSS, één attribuut, één zichtbaarheid) en kunnen samen in een `fix/`-branch. A4 en A5 eerst opnieuw controleren na de volgende UI5-versie.
