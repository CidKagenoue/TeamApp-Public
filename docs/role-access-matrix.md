# Rechtenmatrix per rol — ticket 142 / subtaak 148

Status: **bevestigd door het team** (25 okt 2026). Sectie A beschrijft de code op `8da9acf`; wijzigingen door de nieuwe autorisatie op `main` (`e0fa6f5`, `1f78ee1`) staan in de findings (D5, D7, D7b, D16) en in D17 hieronder. Bevindingen uitgewerkt in `docs/role-access-findings.md`.
Gebaseerd op commit `3d55fda` (`origin/main`, 25 okt 2026). Matrix bevestigd door het team; beslissingen in sectie D.

Bronnen in de code:
- `srv/absence-service.cds` — `@requires: 'authenticated-user'` op de service, `@restrict` op `Absences` en `Employees`
- `srv/admin-service.cds` — `@requires: ['HR', 'Admin']` op de service, `@restrict` op `Employees`, `Roles`, `Departments`
- `srv/admin-service.js` — handler: enkel `Admin` mag `role_code` zetten (403)
- `srv/absence-service.js` — geen rolchecks; bij CREATE wordt `employee_ID` uit de ingelogde gebruiker gezet en `status_code = PENDING`
- `xs-security.json` — rolnamen in de code: `Employee`, `LeadEmployee`, `HR`, `Admin`

Legende: ✅ toegestaan · ❌ geweigerd · 🔒 beperkt tot eigen rijen · ⚠️ verschil met CLAUDE.md · ❓ open punt (niet zelf beslist)

---

## A. Matrix zoals ze NU in de code zit

Rollen zijn **niet cumulatief** in de code: een gebruiker met enkel `LeadEmployee` krijgt geen `Employee`-rechten. Of een lead ook `Employee` krijgt, hangt af van de rolcollectie/mocked user.

### AbsenceService (`/odata/v4/absence`)

| Entiteit / operatie | Employee | LeadEmployee (alleen) | HR | Admin |
| --- | --- | --- | --- | --- |
| `Absences` READ | 🔒 eigen (`employee.userId = $user`) | ✅ **alle**, incl. type, comment | ✅ alle | ✅ alle |
| `Absences` CREATE | ✅ (handler zet `employee_ID` = ingelogde gebruiker) ¹ | ❌ | ✅ | ✅ |
| `Absences` UPDATE | 🔒 eigen **én** status PENDING — alle velden, ook `status_code` ² | ❌ | ✅ alle | ✅ alle |
| `Absences` DELETE | 🔒 eigen **én** status PENDING (fysieke delete) | ❌ | ✅ alle | ✅ alle |
| Goedkeuren/afwijzen | geen actie; enkel via UPDATE `status_code` (zie ²) | ❌ | ✅ via UPDATE | ✅ via UPDATE |
| `Employees` READ | 🔒 enkel zichzelf (`userId = $user`) | ✅ alle | ✅ alle | ✅ alle |
| Codelijsten (`Roles`, `Departments`, `AbsenceTypes`, `ApprovalStatuses`, `DayParts`) READ | ✅ | ✅ | ✅ | ✅ |
| Codelijsten schrijven | ❌ (`@readonly`) | ❌ | ❌ | ❌ |
| `me()` | ✅ (403 als geen Employee gekoppeld) | ✅ | ✅ | ❌ 403 (Admin heeft geen Employee-rij) |

### AdminService (`/odata/v4/admin`)

| Entiteit / operatie | Employee | LeadEmployee | HR | Admin |
| --- | --- | --- | --- | --- |
| Hele service | ❌ (403, `@requires`) | ❌ | ✅ | ✅ |
| `Employees` READ / CREATE / UPDATE | ❌ | ❌ | ✅ — maar `role_code` meesturen → 403 (handler) | ✅ |
| `Employees` DELETE | ❌ | ❌ | ❌ | ✅ |
| `Roles` READ | ❌ | ❌ | ✅ | ✅ |
| `Roles` schrijven | ❌ | ❌ | ❌ | ✅ |
| `Departments` READ | ❌ | ❌ | ✅ | ✅ |
| `Departments` schrijven | ❌ | ❌ | ❌ | ✅ |
| Rol toewijzen (`role_code`) | ❌ | ❌ | ❌ | ✅ via generieke UPDATE |

¹ CAP dwingt een `where`-voorwaarde niet af op CREATE; de handler overschrijft wel `employee_ID`. Te verifiëren in stap 2.
² Er is geen inputcontrole: een Employee kan bij UPDATE van een eigen PENDING-aanvraag vermoedelijk `status_code: 'APPROVED'` of een andere `employee_ID` meesturen. Te verifiëren in stap 2.

### Bestaat (nog) niet in de code

Geen `Team`/`TeamMember`, geen `Availability`-view, geen `WorkLocation`, `LeaveBalance`, `Attachment`; geen enkele CAP-actie uit CLAUDE.md §6.3 (`submitAbsence`, `withdrawAbsence`, `approveAbsence`, `rejectAbsence`, `registerOnBehalf`, `requestCertificate`, `assignRole`, `setTeamPlanning`, `setTeamStatus`, …); geen statussen `INCOMPLETE`, `WITHDRAWN`, `CHANGE_PENDING`. Tests hiervoor worden `test.todo`.

---

## B. Matrix volgens CLAUDE.md §3 naast de code

| Actie (CLAUDE.md §3) | Rol | CLAUDE.md | Code nu | Verschil |
| --- | --- | --- | --- | --- |
| Eigen afwezigheid aanvragen | Employee | ja | ✅ | — |
| | Lead | ja (erft Employee) | ❌ tenzij ook rol `Employee` | ⚠️ D1 |
| | HR | ja (aanname A6) | ✅ (via `*`) | ❓ A6 open |
| | Admin | nee | ✅ (via `*`) | ⚠️ D2 / ❓ a |
| Eigen afwezigheid wijzigen | Employee | ja, via `requestChange` bij APPROVED | 🔒 generieke UPDATE, enkel PENDING, alle velden | ⚠️ D3 |
| Eigen afwezigheid intrekken | Employee | ja → status WITHDRAWN | 🔒 fysieke DELETE, enkel PENDING | ⚠️ D4 |
| Kalender/beschikbaarheid van anderen | Employee | teamgenoten | ❌ (bestaat niet; ziet enkel zichzelf) | todo (geen teams/Availability) |
| | Lead | eigen teams | ✅ alle afwezigheden van iedereen | ⚠️ D5 |
| | HR | iedereen | ✅ | — |
| | Admin | nee | ✅ alle | ⚠️ D2 / ❓ a |
| **Type/reden van anderen zien** | Employee | **nee** | ❌ (ziet anderen niet) | — (klopt, zolang er geen teamweergave is) |
| | Lead | **nee** | ✅ **ziet type, comment** | ⚠️ **D6** / ❓ c |
| | HR | ja | ✅ | — |
| | Admin | nee | ✅ | ⚠️ D2 / ❓ a |
| Teams beheren, planned days, teamstatus | Lead / HR | eigen / alle | bestaat niet | todo |
| Capaciteitsdashboard | Lead / HR | per team | bestaat niet | todo |
| **Goedkeuren/afwijzen** | Employee | nee | ⚠️ vermoedelijk eigen PENDING via UPDATE `status_code` | ⚠️ **D7** (te verifiëren) |
| | Lead | **nee** | ❌ | — ❓ b |
| | HR | ja (approve op INCOMPLETE geweigerd) | ✅ via UPDATE, geen statuscontrole | ⚠️ D8 |
| | Admin | nee | ✅ via UPDATE | ⚠️ D2 / ❓ a |
| Namens iemand registreren/corrigeren | HR | ja | ✅ via CREATE/UPDATE; handler zet wél `employee_ID` = HR zelf | ⚠️ D9 |
| | Admin | nee | ✅ (zelfde gedrag) | ⚠️ D2 / ❓ a |
| Medewerkers beheren | HR | ja | ✅ READ/CREATE/UPDATE, geen DELETE | — (archiveren i.p.v. delete is consistent) |
| | Admin | nee (AGENTS §3: beheert geen medewerkergegevens) | ✅ `*` incl. DELETE | ⚠️ D10 / ❓ a |
| Gebruikers en rollen beheren | Admin | ja, `assignRole`, gelogd, niet eigen rol | ✅ via UPDATE `role_code`, geen log, eigen rol wijzigbaar | ⚠️ D11 |
| | HR | nee | ❌ (403 op `role_code`) | — |
| Absence types en tellers beheren | Admin | ja (voorstel) | ❌ niemand (`@readonly`) | ⚠️ D12 (voorstel, niet bevestigd) |
| Endpoint buiten de rol → 403 | alle | ja | AdminService: 403 voor Employee/Lead ✅; AbsenceService: open voor elke ingelogde gebruiker | — |

---

## C. Verschillen

| # | Verschil | Ernst | Bestand |
| --- | --- | --- | --- |
| D1 | Lead erft Employee niet in de code; met enkel `LeadEmployee` kan een lead geen eigen afwezigheid aanvragen of zien (hij ziet wel alles via READ). Hangt af van de rolcollectie. | middel | `srv/absence-service.cds` |
| D2 | Admin heeft `*` op `Absences` (lezen incl. type, goedkeuren, wijzigen, verwijderen). CLAUDE.md: Admin heeft geen rechten op afwezigheden. **Bevestigd door test.** | hoog | `srv/absence-service.cds` |
| D3 | Wijzigen = generieke UPDATE op PENDING; geen `requestChange`/CHANGE_PENDING-flow voor APPROVED. | laag (feature sprint 3) | `srv/absence-service.cds` |
| D4 | Intrekken = fysieke DELETE i.p.v. status WITHDRAWN (historiek verdwijnt). | middel (feature sprint 3) | `srv/absence-service.cds` |
| D5 | Lead ziet afwezigheden van **iedereen**, niet enkel van leden van eigen teams (teams bestaan nog niet). | hoog | `srv/absence-service.cds` |
| **D6** | **Lead ziet type, comment en alle velden van andermans afwezigheid** (ook via `$expand=type`). Schendt CLAUDE.md §4.6 / AGENTS regel 7. **Bevestigd door test.** | **hoog (privacy, P1)** | `srv/absence-service.cds` |
| **D7** | **Employee en Lead kunnen hun eigen PENDING-aanvraag goedkeuren of afwijzen** door `status_code` mee te sturen bij UPDATE (geen inputcontrole). **Bevestigd door test.** | **hoog (P1)** | `srv/absence-service.cds`, `srv/absence-service.js` |
| **D7b** | **Employee en Lead kunnen `employee_ID` van een eigen PENDING-aanvraag wijzigen naar een collega**; de aanvraag verhuist naar die collega. **Bevestigd door test.** | **hoog (P1)** | `srv/absence-service.cds`, `srv/absence-service.js` |
| D8 | HR keurt goed via generieke UPDATE; geen geldige-overgangencontrole, geen log (decidedBy/decidedAt/rejectReason). INCOMPLETE bestaat nog niet. | middel (feature sprint 3) | `srv/absence-service.js` |
| D9 | `registerOnBehalf` bestaat niet; HR die een afwezigheid aanmaakt krijgt `employee_ID` van zichzelf (handler overschrijft), en status wordt altijd PENDING. **Bevestigd door test.** | middel | `srv/absence-service.js` |
| D10 | Admin heeft `*` op `AdminService.Employees` en `Departments` (incl. DELETE). AGENTS §3: Admin beheert geen medewerkergegevens. **Bevestigd door test.** | middel | `srv/admin-service.cds` |
| D11 | Rol toewijzen via generieke UPDATE: geen log, Admin kan eigen rol wijzigen, geen `accountStatus`. | middel | `srv/admin-service.cds/.js` |
| D12 | Niemand kan absence types beheren (`@readonly`); CLAUDE.md stelt Admin voor (open). | laag | `srv/absence-service.cds` |
| D13 | Twee rolbronnen: autorisatie gebruikt token-rollen `Employee/LeadEmployee/HR/Admin`; `Employees.role` (`EMPLOYEE/LEAD/HR/ADMIN`) wordt nergens gebruikt. CLAUDE.md sprint 1: rollen staan op de gebruiker. | middel | `xs-security.json`, `db/people.cds` |
| D17 | Lead-relatie: de code gebruikt één veld `Employees.teamLeadUserId` (sinds `main` `e0fa6f5`) om te bepalen welke afwezigheden een Lead ziet. CLAUDE.md §4.1 beschrijft een Team-model: `Team` (lead, periode, status) en `TeamMember` (geplande dagen, from/to); een employee kan in meerdere teams zitten. | middel (sprint 2) | `db/people.cds`, `srv/absence-service.js` |
| ~~D14~~ | ~~`me()` niet geïmplementeerd~~ — opgelost in `fe7593b`. | — | — |
| ~~D15~~ | ~~`X-Demo-User`-header~~ — verwijderd in `d3e8879`. | — | — |

---

## D. Beslissingen van het team (25 okt 2026)

- **a)** Admin = enkel gebruikers- en rollenbeheer. D2 en D10 zijn bevindingen.
- **b)** Lead "beheren" = enkel bekijken (Available/Unavailable/Pending), niet wijzigen of goedkeuren.
- **c)** Type/reden/comment/bijlage van anderen nooit zichtbaar voor Employee of Lead; test eist dat (D6).
- **Rolcombinatie**: Lead = `Employee` + `LeadEmployee`, HR = `Employee` + `HR`, Admin = enkel `Admin` (lost D1 op via de rolcollectie, niet via de code).
- D5: bevinding + `test.todo` (Team-model in sprint 2).
- D9 en niet-bestaande acties (approve, reject, registerOnBehalf, assignRole): bevinding of `test.todo` met sprintnummer.
- **Te bevestigen door het team**: mag HR een eigen aanvraag goedkeuren? De test verwacht "nee" (zie findings).
- Buiten scope van ticket 142: Admin die niet-rolvelden van een employee wijzigt; Admin die `AbsenceService.Employees` leest.

---

## D2. Latere teambeslissing (november 2026)

- **Medewerkersbeheer:** HR en Admin mogen medewerkers aanmaken, deactiveren, heractiveren en de rol van anderen wijzigen. Alleen Admin mag een medewerker zonder historiek verwijderen. Het medewerkerdetail verbergt de verwijderknop voor gebruikers met de HR-rol.

---

## D3. Lead registreert een afwezigheid (feature/lead-registers-absence, november 2026)

Een LeadEmployee registreert een afwezigheid voor een lid van een eigen team (bv. na een ongeval), zonder type of reden. Status `INCOMPLETE` tot de employee (of HR) aanvult; daarna beslist HR.

| Actie (AbsenceService) | Employee | LeadEmployee | HR | Admin |
| --- | --- | --- | --- | --- |
| `registerForMember` | ❌ 403 | 🔒 enkel leden met een **actieve** `TeamAssignment` (vandaag, niet beëindigd) in een **actief team waarvan hij eigenaar is**; anders 403 (zelfde controle als D20). Start- of einddatum in het weekend → 400 | ❌ 403 (tenzij ook `LeadEmployee`) | ❌ 403 |
| `extendAbsence` ("Still absent": `knownUntil` → **volgende werkdag**, vrijdag → maandag) | ❌ 403 | 🔒 idem; enkel open `INCOMPLETE` zonder einddatum (anders 409) | ❌ 403 | ❌ 403 |
| `closeAbsence` ("Back at work": `endDate = knownUntil`, of de **vorige werkdag** als `knownUntil` in het weekend valt; blijft `INCOMPLETE`) | ❌ 403 | 🔒 idem | ❌ 403 | ❌ 403 |
| `openRegistrations()` (lijst "Needs confirmation") | ❌ 403 | 🔒 open registraties van leden van eigen actieve teams. `needsConfirmation` enkel als vandaag een werkdag is én `knownUntil` < vandaag; `confirmableToday = false` op zaterdag/zondag | ❌ 403 | ❌ 403 |
| `completeAbsence` (einddatum, type, comment, bijlage → `PENDING`, of `DRAFT` als de attestregel geldt) | 🔒 enkel eigen `INCOMPLETE` (anders 403/409) | 🔒 idem (via rol `Employee`) | ✅ namens de employee ❓ | ❌ 403 |
| `Absences` UPDATE `status_code = APPROVED` op `INCOMPLETE` | — | — | ❌ 409 | ❌ 409 |
| `Absences` UPDATE naar `PENDING`/`APPROVED` zonder `endDate` of type | — | — | ❌ 400 | ❌ 400 |

- **Privacy:** de lead-acties, `openRegistrations()` en `teamCalendar` geven nooit type, comment of bijlage terug. De kalender toont enkel Available/Unavailable/Pending en `unconfirmedAfter` (datum).
- **Nog open (D6):** via `/Absences` leest een lead nog alle velden van employees met `teamLeadUserId` = lead, dus ook het type nadat de employee aanvulde. Gecontroleerd op `main` `6c497f6` (november 2026): `/Absences` is voor een lead **niet** beperkt tot eigen rijen. Bewust niet opgelost in deze branch (teambeslissing: enkel de nieuwe endpoints); de bestaande `test.failing` in `test/role-access/lead.test.js` blijven ongewijzigd.
- **Kalender:** `INCOMPLETE` telt als `INCOMPLETE_COUNTS_AS` (= UNAVAILABLE) t/m `knownUntil` (of `endDate` als die bekend is); daarna AVAILABLE. In de `CONFIRM_WINDOW_WORKDAYS` (= 2) **werkdagen** (ma–vr) na `knownUntil` krijgt de rij `unconfirmedAfter`. Pending blijft apart: Available + Unavailable + Pending = planned. De occupancy-service (Team overview) telt `INCOMPLETE` **niet** mee (teambeslissing: enkel de kalender).
- **Einddatum:** de lead mag optioneel een einddatum invullen (`endDate`, een werkdag; laatste dag `FULL` of `AM`); dan is geen duur nodig, `knownUntil = endDate` en de kalender toont de hele periode als UNAVAILABLE. Zonder einddatum kiest de lead `ONLY_THIS_DAY` (server zet `endDate = startDate`; eerste dag Full day, Morning only of Afternoon only) of `UNKNOWN` (geen `endDate`; eerste dag Full day of Afternoon only). De server leidt `endDate`, `knownUntil` en `openEnded` zelf af. Blijft altijd `INCOMPLETE` tot het type gekozen is.
- **Werkdagen:** maandag t/m vrijdag (`srv/lib/workdays.js`). Feestdagen tellen nog als werkdag (open vraag).
- **CREATE-handler:** ongewijzigd. Lead-registraties schrijven rechtstreeks naar de database-entiteit, dus Employee-self-service (`employee_ID` = ingelogde gebruiker) blijft zoals hij was.

**Teambeslissingen (november 2026):**
- `ONLY_THIS_DAY` gaat ook naar `INCOMPLETE` (een `PENDING` vereist een type, dat enkel de employee kiest). Geen uitzondering op de regel "PENDING/APPROVED vereisen endDate en type".
- D6: enkel de nieuwe endpoints zijn privacy-veilig; `/Absences` blijft ongewijzigd.
- Occupancy: enkel de kalender telt `INCOMPLETE` mee; `srv/occupancy-service.js` blijft ongewijzigd. Tot een later ticket kunnen de cijfers van de teamkalender en het occupancy-scherm verschillen.
- De lead mag optioneel een einddatum invullen (gebruikersbeslissing tijdens de bouw).

**Open vragen (default gebruikt, constante + TODO in `srv/lib/incomplete-absence.js`):** ❓ zie `docs/open-questions-lead-registration.md`
- `INCOMPLETE_COUNTS_AS = 'UNAVAILABLE'`: telt een lead-registratie als UNAVAILABLE of als PENDING?
- `CONFIRM_WINDOW_WORKDAYS = 2`: lengte van het waarschuwingsvenster.
- `HR_MAY_COMPLETE = true`: mag HR aanvullen namens de employee?
- Feestdagen (`srv/lib/workdays.js`).

---

## E. Testaccounts en testopzet

Profiel `[test]` in `package.json` (`cds.requires`), enkel actief bij `npm test`; productie blijft `xsuaa` + `hana`.

| Login (mocked user) | Rollen | Employee-rij in fixture |
| --- | --- | --- |
| `sam.peeters@example.test` | Employee | ja |
| `lotte.janssens@example.test` | Employee | ja ("andermans data") |
| `nora.vermeulen@example.test` | Employee, LeadEmployee | ja |
| `karen.dubois@example.test` | Employee, HR | ja |
| `bram.peeters@example.test` | Admin | nee (bewust) |

- Database: SQLite in-memory, gereset vóór elke test.
- Testdata: `test/role-access/fixtures.js` (eigen employees, afwezigheidstype `RAT_LEAVE` en afwezigheden); de tests hangen niet af van de rijen in `db/data`.
- Framework: `jest` + `@cap-js/cds-test`; draaien met `npm test`.
