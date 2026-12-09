# Bevindingen toegangsrechten per rol — ticket 142 / subtaak 149

Gevonden met de servicetests in `test/role-access/` (`npm test`), op commit `8da9acf` van `main`.
**Bijgewerkt** na de nieuwe autorisatie op `main` (`e0fa6f5` „Harden authorization and app navigation”, `1f78ee1`): D7 en D7b opgelost, D5 deels opgelost, D6 bestaat nog, nieuwe regressie D16. **Bijgewerkt** op `main` `18b3dbd`: nieuwe regressie D18 (sinds `ad80171`).
Rechtenmatrix en beslissingen: `docs/role-access-matrix.md`.

De onderstaande bevindingen beschrijven de oorspronkelijke toestand. D5 en D6 zijn afgehandeld door aanvragen af te schermen voor andere medewerkers en teams via de kalender beschikbaarheid te tonen. D16 is afgehandeld met het bewerken van eigen aanvragen in status PENDING en intrekken via de bestaande actie. D19 wordt server-side afgedwongen en D23 is afgehandeld via het HR-scherm, dat de afwijzing, reden en historiek samen opslaat.

De tests van de bevindingen staan op `test.failing`: de suite is groen zolang de bug bestaat en **wordt rood zodra de bug gefixt is**. Wie een bevinding oplost, zet de bijhorende test(s) terug op `test(...)`.

In de fixture heeft Nora `teamLeadUserId` van Sam en Lotte (CLAUDE.md §7: Nora is hun lead); Karen valt buiten haar team.

Testaccounts (mocked users, profiel `[test]`): Sam en Lotte = Employee, Nora = Employee + LeadEmployee, Karen = Employee + HR, Bram = Admin.

Prioriteit: D7b, D4 en D16 zijn door het team vastgelegd; de andere prioriteiten zijn een voorstel.

## Overzicht

| ID | Prioriteit | Rol(len) | Kort |
| --- | --- | --- | --- |
| ~~D22~~ | P1 | HR | HR kan een ingetrokken (WITHDRAWN) aanvraag nog goedkeuren — **opgelost** op branch `feature/approval-flow-tests` |
| D23 | P1 | HR | Er is geen scherm waarin HR aanvragen kan goedkeuren of afwijzen — **gepland** in #416 (lijst) en #428 (goedkeuren/afwijzen) |
| D19 | P2 | HR, Lead | Gedeactiveerde medewerker kan nog aan een team toegewezen worden |
| ~~D18~~ | P1 | Employee, Lead | **Regressie:** Employee en Lead zien alle medewerkers via `Employees` — **opgelost** op branch `fix/employees-read-restriction` |
| D21 | P2 | HR | HR ziet enkel de kalender van teams waarvan HR eigenaar of lid is |
| D16 | P1 | Employee, Lead | **Regressie:** eigen PENDING-aanvraag bewerken of intrekken geeft 403 — **deels opgelost**: intrekken via actie `withdraw`; bewerken geeft nog 403 (**gepland** in #421, beslissing team) |
| D6 | P1 | Lead | Lead ziet type en comment van afwezigheden van teamleden — **bestaat nog** |
| D20 | P1 | Lead | Lead kan medewerkers inplannen in het team van een andere Lead |
| D2 | P1 | Admin | Admin kan afwezigheden lezen, goedkeuren, wijzigen en verwijderen |
| D10 | P2 | Admin | Admin kan medewerkers verwijderen en departments aanmaken |
| D9 | P2 | HR | Aanvraag namens een employee komt op naam van HR |
| ~~D4~~ | P2 | Employee, Lead | Intrekken is een fysieke DELETE i.p.v. status WITHDRAWN — **opgelost**: actie `withdraw` zet status WITHDRAWN (was verloren bij merge PR #35, hersteld op branch `feature/approval-flow-tests`) |
| D5 | P2 | Lead | Lead ziet afwezigheden van iedereen i.p.v. enkel eigen teamleden — **deels opgelost** op `main` `e0fa6f5` |
| ~~D7~~ | P1 | Employee, Lead (HR: te bevestigen) | Eigen aanvraag zelf goedkeuren/afwijzen via `status_code` — **opgelost** op `main` `e0fa6f5` (Employee, Lead) |
| ~~D7b~~ | P1 | Employee, Lead | Eigen aanvraag verhuizen naar een collega via `employee_ID` — **opgelost** op `main` `e0fa6f5` |

---

## D22 — HR kan een ingetrokken aanvraag nog goedkeuren

- **Prioriteit:** P1
- **Rol(len):** HR
- **Beschrijving:** een door de employee ingetrokken aanvraag (WITHDRAWN) is afgesloten (BEH-10), maar HR kon de status nog wijzigen.
- **Stappen:**
  1. Log in als `sam.peeters@example.test` en trek een eigen PENDING-aanvraag in (`POST …/Absences(<ID>)/AbsenceService.withdraw`).
  2. Log in als `karen.dubois@example.test` (HR).
  3. `PATCH /odata/v4/absence/Absences(<ID>)` met body `{ "status_code": "APPROVED" }`.
- **Verwacht:** 409; status blijft WITHDRAWN.
- **Werkelijk:** 200; status werd APPROVED. **Opgelost** op branch `feature/approval-flow-tests`.
- **Plek:** `srv/absence-service.js` › `before('UPDATE', Absences)` (HR-tak).
- **Tests:** `manage.test.js` › Beheer › `BEH-02 – PENDING-aanvraag intrekken`.

## D23 — Geen goedkeuringsscherm voor HR

- **Prioriteit:** P1
- **Rol(len):** HR
- **Beschrijving:** de backend laat HR goedkeuren en afwijzen via `PATCH status_code`, maar de app heeft geen scherm of knop om dat te doen. Het Team overview is enkel een lijst.
- **Stappen:** log in als `hr@teamapp.local` en zoek een PENDING-aanvraag om te beslissen.
- **Verwacht:** HR kan een PENDING-aanvraag openen en goedkeuren of afwijzen.
- **Werkelijk:** geen actie mogelijk in de UI. **Gepland** in #416 „Lijst met afwezigheidsaanvragen (HR)” en #428 „Afwezigheid afwijzen/goedkeuren” (afwijzen met reden, beslisser en beslisdatum).
- **Tests:** service gedekt in `hr.test.js` › HR — goedkeuren en afwijzen; UI manueel getest (browser, 27-11-2026).

## D19 — Gedeactiveerde medewerker blijft inplanbaar

- **Prioriteit:** P2
- **Rol(len):** HR, Lead (wie toewijzingen maakt)
- **Beschrijving:** sinds PR #20 kan een medewerker gedeactiveerd worden (`Employees.active = false`). De user story "Medewerkers aanmaken en verwijderen" (#362) zegt dat enkel actieve medewerkers beschikbaar zijn voor nieuwe project- en teamplanning, maar `active` wordt nergens gecontroleerd.
- **Stappen:**
  1. Log in als `karen.dubois@example.test` (HR).
  2. `POST /odata/v4/admin/Employees(<Sam>)/AdminService.deactivate`.
  3. `POST /odata/v4/team/TeamAssignments` met `employee_ID` = Sam.
- **Verwacht:** 4xx met een melding dat de medewerker gedeactiveerd is.
- **Werkelijk:** 201; de gedeactiveerde medewerker wordt ingepland.
- **Vermoedelijke plek:** `srv/team-service.js`, `before('CREATE', TeamAssignments)` controleert enkel dat de employee bestaat. Ook de keuzelijsten in de UI filteren niet op `active`.
- **Test:** `test/admin-service/employees.test.js` › Deactiveren en heractiveren › `gedeactiveerde medewerker kan niet aan een team toegewezen worden` (`test.failing`).

## D18 — Regressie: Employee en Lead zien alle medewerkers

- **Status:** **opgelost** op branch `fix/employees-read-restriction`: de `before('READ', Employees)`-handler is teruggezet zoals vóór `ad80171` (Employee: zichzelf; Lead: zichzelf + medewerkers met `teamLeadUserId` = Lead; HR en Admin: iedereen). Lead-tests toegevoegd. Het teamlead-model zelf (`teamLeadUserId` i.p.v. Team/TeamMember, D17) blijft een open verschil.

- **Prioriteit:** P1 (autorisatieregressie; CLAUDE.md §3: Employee ziet enkel teamgenoten, Lead enkel eigen teams)
- **Rol(len):** Employee, Lead
- **Notion:** ticket "Bug D18: Employee en Lead zien alle medewerkers (regressie)", Sprint 2
- **Beschrijving:** sinds `main` `ad80171` ("feat: add file attachment button to absence request", 26 okt 2026) is de `before('READ', Employees)`-handler in `srv/absence-service.js` verwijderd. Die beperkte Employee tot zichzelf en Lead tot zichzelf + medewerkers met `teamLeadUserId` = Lead. `Employees` in `AbsenceService` heeft geen `@restrict`, dus elke ingelogde gebruiker leest nu de volledige tabel.
- **Stappen:**
  1. Log in als `sam.peeters@example.test` (Employee) of `nora.vermeulen@example.test` (Employee + LeadEmployee).
  2. `GET /odata/v4/absence/Employees`.
- **Verwacht:** Employee: enkel de eigen rij. Lead: de eigen rij + eigen teamleden.
- **Werkelijk:** 200 met alle medewerkers, inclusief `email`, `role_code`, `department_ID`, `location` en `teamLeadUserId`, voor zowel Employee als Lead (gecontroleerd op `main` `438f259`: 11 van 11 medewerkers in de testdata).
- **Vermoedelijke plek:** `srv/absence-service.js` (verwijderde `before('READ', Employees)`-handler); `srv/absence-service.cds` (`Employees` enkel `@readonly`, zonder `@restrict`).
- **Tests:**
  - `employee.test.js` › Employee — afwezigheden van een andere employee › `Employees: enkel zichzelf zichtbaar` (gewone test, faalt sinds `ad80171`).
  - `lead.test.js` › Lead — medewerkers (D18) › `Employees: enkel zichzelf en eigen teamleden zichtbaar` en `medewerker buiten het eigen team op key lezen → 404`.
- **Gevolg:** `npm test` is rood op `main` en op elke branch daarvan tot dit opgelost is. De test bewust niet op `test.failing` gezet: het is een regressie van bestaand gedrag, geen open feature.


## D21 — HR ziet de kalender niet van elk team

- **Prioriteit:** P2 (CLAUDE.md §3: "Kalender van anderen zien — HR: iedereen")
- **Rol(len):** HR
- **Beschrijving:** `CalendarService.teamCalendar` geeft 404 als de ingelogde gebruiker geen eigenaar of lid van het team is, ook voor HR. `myTeams()` toont HR daarom ook enkel die teams. HR kan zo de beschikbaarheid van andere teams niet raadplegen in de teamkalender (wel via de bezetting in TeamPlanning).
- **Stappen:**
  1. Log in als `karen.dubois@example.test` (HR), geen lid van "Integration Team".
  2. `GET /odata/v4/calendar/teamCalendar(teamID=<Integration Team>,weekStart=2026-10-05)`.
- **Verwacht:** 200 met alle leden (HR ziet iedereen).
- **Werkelijk:** 404 "Team not found".
- **Vermoedelijke plek:** `srv/calendar-service.js`, `teamCalendar` (controle `team.owner_ID !== me.ID && !isMember`) en `myTeams` (enkel eigen teams en lidmaatschappen); een uitzondering voor HR ontbreekt. Te bevestigen met het team of dit bewust is.
- **Test:** `test/calendar-service/calendar.test.js` › Kalender van HR › `HR ziet de kalender van elk team` (`test.failing`).

## D16 — Regressie: eigen PENDING-aanvraag bewerken of intrekken geweigerd

- **Prioriteit:** P1 (regressie; CLAUDE.md §3: eigen afwezigheid aanvragen, wijzigen en intrekken mag voor Employee en Lead)
- **Rol(len):** Employee, Lead
- **Beschrijving:** sinds `main` `e0fa6f5` krijgen Employee en Lead 403 op elke UPDATE en DELETE van `Absences`, ook op hun eigen PENDING-aanvraag. Daarmee zijn D7 en D7b dicht, maar kan niemand behalve HR/Admin nog een aanvraag bewerken of intrekken. Er bestaat ook nog geen `withdrawAbsence`-actie als alternatief (zie D4).
- **Stappen:**
  1. Log in als `sam.peeters@example.test` (Employee) of `nora.vermeulen@example.test` (Employee + LeadEmployee).
  2. `PATCH /odata/v4/absence/Absences(<eigen PENDING-ID>)` met body `{ "comment": "updated" }`.
  3. `DELETE /odata/v4/absence/Absences(<eigen PENDING-ID>)`.
- **Verwacht:** bewerken van een eigen PENDING-aanvraag toegestaan (200), zonder `status_code`/`employee_ID` te kunnen wijzigen (D7/D7b blijven dicht); intrekken toegestaan (volgens CLAUDE.md §4.4 als status WITHDRAWN).
- **Werkelijk:** 403 op beide, voor Employee en voor Lead.
- **Vermoedelijke plek:** `srv/absence-service.cds:6-28` (`@restrict` geeft Employee en LeadEmployee enkel READ/CREATE) en `srv/absence-service.js:34-39` (`before(['UPDATE', 'DELETE'])` weigert Employee).
- **Tests:**
  - `employee.test.js` › Employee — eigen afwezigheden › `eigen PENDING-aanvraag bewerken (comment) is toegestaan`
  - `employee.test.js` › Employee — eigen afwezigheden › `eigen PENDING-aanvraag intrekken (DELETE) is toegestaan`
  - `lead.test.js` › Lead — eigen afwezigheden (erft Employee) › `eigen PENDING-aanvraag bewerken (comment) is toegestaan`
  - `lead.test.js` › Lead — eigen afwezigheden (erft Employee) › `eigen PENDING-aanvraag intrekken (DELETE) is toegestaan`

## D7 — Eigen aanvraag zelf goedkeuren of afwijzen

- **Status:** **opgelost op `main` `e0fa6f5`** voor Employee en Lead (UPDATE geeft nu 403; zie wel D16). Voor HR nog open, zie "Te bevestigen door het team".

- **Prioriteit:** P1 (autorisatie, CLAUDE.md §3 en §9)
- **Rol(len):** Employee, Lead. HR: zie "Te bevestigen door het team".
- **Beschrijving:** een employee kan de status van zijn eigen PENDING-aanvraag zelf op `APPROVED` of `REJECTED` zetten met een generieke UPDATE. De `@restrict` controleert enkel de bestaande rij (eigen + PENDING), niet welke velden er binnenkomen.
- **Stappen:**
  1. Log in als `sam.peeters@example.test` (Employee).
  2. `PATCH /odata/v4/absence/Absences(<eigen PENDING-ID>)` met body `{ "status_code": "APPROVED" }`.
  3. Lees de aanvraag opnieuw.
- **Verwacht:** 403 (of 400); status blijft `PENDING`. Enkel HR beslist, via `approveAbsence`/`rejectAbsence`.
- **Werkelijk:** 200; status is `APPROVED` in de database. Idem met `REJECTED`. Zelfde gedrag voor Lead.
- **Vermoedelijke plek:** `srv/absence-service.cds:15-23` (UPDATE-grant voor Employee zonder veldbeperking); er ontbreekt een `before('UPDATE', Absences)`-check in `srv/absence-service.js` die `status_code` (en `employee_ID`) weigert voor niet-HR.
- **Tests:**
  - `employee.test.js` › D7 — Employee … › `UPDATE status_code=APPROVED op eigen PENDING-aanvraag wordt geweigerd` (nu gewone test, slaagt)
  - `employee.test.js` › D7 — Employee … › `UPDATE status_code=REJECTED op eigen PENDING-aanvraag wordt geweigerd` (nu gewone test, slaagt)
  - `lead.test.js` › D7 — Lead … › `UPDATE status_code=APPROVED op eigen PENDING-aanvraag wordt geweigerd` (nu gewone test, slaagt)
  - `hr.test.js` › D7 — HR … › `UPDATE status_code=APPROVED op eigen PENDING-aanvraag wordt geweigerd` (`test.failing`, te bevestigen)

## D7b — Eigen aanvraag verhuizen naar een collega

- **Status:** **opgelost op `main` `e0fa6f5`** (UPDATE geeft nu 403 voor Employee en Lead; zie wel D16).

- **Prioriteit:** P1
- **Rol(len):** Employee, Lead
- **Beschrijving:** een employee kan `employee_ID` van een eigen PENDING-aanvraag wijzigen naar een collega. De aanvraag verdwijnt uit zijn eigen lijst en verschijnt bij de collega, die er niets van weet.
- **Stappen:**
  1. Log in als `sam.peeters@example.test`.
  2. `PATCH /odata/v4/absence/Absences(<eigen PENDING-ID>)` met body `{ "employee_ID": "<ID van Lotte>" }`.
  3. Log in als `lotte.janssens@example.test` en lees de aanvraag.
- **Verwacht:** 403 (of 400); `employee_ID` blijft Sam.
- **Werkelijk:** 204 (Employee) / 200 (Lead); `employee_ID` is Lotte, en Lotte ziet de aanvraag (200).
- **Vermoedelijke plek:** idem D7 — `srv/absence-service.cds:15-23` en een ontbrekende `before('UPDATE')`-check in `srv/absence-service.js`.
- **Tests:**
  - `employee.test.js` › D7 — Employee … › `UPDATE employee_ID naar een andere employee wordt geweigerd` (nu gewone test, slaagt)
  - `lead.test.js` › D7 — Lead … › `UPDATE employee_ID naar een andere employee wordt geweigerd (D7b)` (nu gewone test, slaagt)

## D20 — Lead plant medewerkers in het team van een andere Lead

- **Prioriteit:** P1 (autorisatie; CLAUDE.md §3: Lead beheert enkel eigen teams)
- **Rol(len):** Lead
- **Beschrijving:** `TeamService.TeamAssignments` geeft LeadEmployee `CREATE` met `where: 'team.owner.userId = $user.id'`. CAP controleert een `where` niet bij CREATE (er is nog geen rij om tegen te testen). Een Lead kan dus een toewijzing maken in elk team. Wijzigen van dat team wordt wel correct geweigerd (403).
- **Stappen:**
  1. Log in als `nora.vermeulen@example.test` (Lead).
  2. `POST /odata/v4/team/TeamAssignments` met `team_ID` van een team van iemand anders.
- **Verwacht:** 403.
- **Werkelijk:** 204; de toewijzing staat in het andere team.
- **Vermoedelijke plek:** `srv/team-service.js`, `before('CREATE', TeamAssignments)`: controleer voor niet-HR/Admin dat `team.owner` de ingelogde Lead is.
- **Test:** `test/team-service/assignments.test.js` › Toewijzen door de Lead › `Lead wijst iemand toe aan het team van een ander → geweigerd` (`test.failing`).

## D6 — Lead ziet type en comment van andermans afwezigheid

- **Status:** **bestaat nog** op `main` `1f78ee1`. Sinds `e0fa6f5` ziet de Lead enkel afwezigheden van zichzelf en van employees met `teamLeadUserId` = zijn userId, maar van die teamleden nog altijd alle velden.

- **Prioriteit:** P1 (privacy, CLAUDE.md §4.6, AGENTS.md regel 7)
- **Rol(len):** Lead
- **Beschrijving:** de Lead mag van anderen enkel de status zien (Available/Unavailable/Pending). De service geeft alle velden terug, inclusief `type_code`, `comment`, en het volledige type via `$expand`.
- **Stappen:**
  1. Zorg dat Lotte `teamLeadUserId` = `nora.vermeulen@example.test` heeft (zoals in de fixture).
  2. Log in als `nora.vermeulen@example.test` (Employee + LeadEmployee).
  3. `GET /odata/v4/absence/Absences` en `GET /odata/v4/absence/Absences(<ID van Lotte>)?$expand=type`.
- **Verwacht:** enkel ID, periode en status van andermans aanvragen; geen `type_code`, `type`, `comment` (en later geen bijlage).
- **Werkelijk:** `type_code: "RAT_LEAVE"`, `comment: "lotte private reason"` en het volledige type-object worden teruggegeven.
- **Vermoedelijke plek:** `srv/absence-service.cds:17-20` (`grant: 'READ', to: 'LeadEmployee'` zonder veldbeperking); `srv/absence-service.js` filtert sinds `e0fa6f5` de rijen (`teamLeadUserId`), niet de velden. Volgens CLAUDE.md §6.2 hoort de Lead beschikbaarheid te lezen via de `Availability`-view, niet via `Absences`.
- **Tests:**
  - `lead.test.js` › Lead — afwezigheden van anderen … › `lijst bevat geen type of comment van andermans afwezigheden`
  - `lead.test.js` › … › `andermans afwezigheid op key bevat geen type of comment`
  - `lead.test.js` › … › `type is niet op te vragen via $expand=type`

## D2 — Admin heeft toegang tot afwezigheden

- **Prioriteit:** P1 (autorisatie; beslissing a: Admin = enkel gebruikers- en rollenbeheer)
- **Rol(len):** Admin
- **Beschrijving:** Admin heeft `*` op `Absences`: lezen (inclusief type en comment), goedkeuren, wijzigen en verwijderen.
- **Stappen:**
  1. Log in als `bram.peeters@example.test` (Admin).
  2. `GET /odata/v4/absence/Absences`; `PATCH …/Absences(<ID>)` met `{ "status_code": "APPROVED" }`; `DELETE …/Absences(<ID>)`.
- **Verwacht:** 403 op alle operaties.
- **Werkelijk:** lezen 200 (lijst en key), goedkeuren 200, wijzigen 200, verwijderen 204. Aanmaken geeft wel 403, maar enkel omdat Admin geen Employee-rij heeft (handler), niet door de `@restrict`.
- **Vermoedelijke plek:** `srv/absence-service.cds:21-27` (`grant: '*', to: ['HR', 'Admin']`), ongewijzigd in `e0fa6f5`.
- **Tests:** `admin.test.js` › D2 — Admin heeft geen toegang tot afwezigheden › `afwezigheden lezen wordt geweigerd`, `afwezigheid op key lezen wordt geweigerd`, `afwezigheid goedkeuren via status_code wordt geweigerd`, `afwezigheid wijzigen wordt geweigerd`, `afwezigheid verwijderen wordt geweigerd`

## D10 — Admin beheert medewerkergegevens

- **Prioriteit:** P2
- **Rol(len):** Admin
- **Beschrijving:** Admin heeft `*` op `AdminService.Employees` en `Departments`, inclusief DELETE. Volgens AGENTS.md §3 beheert Admin geen medewerkergegevens; HR beheert medewerkers (en verwijdert niet — teams en mensen worden gearchiveerd).
- **Stappen:**
  1. Log in als `bram.peeters@example.test`.
  2. `DELETE /odata/v4/admin/Employees(<ID van Lotte>)`; `POST /odata/v4/admin/Departments` met `{ "name": "Hack" }`.
- **Verwacht:** 403 op beide.
- **Werkelijk:** DELETE 204 (employee is weg), POST 201.
- **Vermoedelijke plek:** `srv/admin-service.cds:6-9` en `:16-19` (`grant: '*', to: 'Admin'`).
- **Tests:** `admin.test.js` › D10 — Admin beheert geen medewerkergegevens › `employee verwijderen wordt geweigerd`, `departments aanmaken wordt geweigerd`

## D9 — Aanvraag namens een employee komt op naam van HR

- **Prioriteit:** P2 (functioneel; `registerOnBehalf` staat gepland in sprint 3)
- **Rol(len):** HR
- **Beschrijving:** als HR een afwezigheid aanmaakt met `employee_ID` van een employee, overschrijft de CREATE-handler `employee_ID` met de ingelogde HR-gebruiker. Ook de status wordt altijd `PENDING` (CLAUDE.md §4.4: namens iemand = direct `APPROVED` met `hrNote`).
- **Stappen:**
  1. Log in als `karen.dubois@example.test` (Employee + HR).
  2. `POST /odata/v4/absence/Absences` met `{ "type_code": "…", "startDate": "2027-01-11", "endDate": "2027-01-12", "employee_ID": "<ID van Lotte>" }`.
- **Verwacht:** 201 met `employee_ID` = Lotte.
- **Werkelijk:** 201 met `employee_ID` = Karen.
- **Vermoedelijke plek:** `srv/absence-service.js:128-129` (`req.data.employee_ID = employee.ID; req.data.status_code = 'PENDING'` voor elke rol).
- **Tests:** `hr.test.js` › HR — eigen en namens iemand aanvragen › `aanvraag namens een employee behoudt employee_ID van die employee (D9)`; `test.todo` voor `registerOnBehalf` (sprint 3).

## D4 — Intrekken is een fysieke DELETE

- **Prioriteit:** P2
- **Rol(len):** Employee, Lead
- **Beschrijving:** een eigen PENDING-aanvraag intrekken gebeurt met een DELETE; de rij verdwijnt. CLAUDE.md §4.4: intrekken = status `WITHDRAWN` (PENDING/INCOMPLETE → WITHDRAWN), zodat de historiek bewaard blijft.
- **Stappen:**
  1. Log in als `sam.peeters@example.test`.
  2. `DELETE /odata/v4/absence/Absences(<eigen PENDING-ID>)`.
- **Verwacht:** de aanvraag blijft bestaan met status `WITHDRAWN` (via `withdrawAbsence`).
- **Werkelijk:** sinds `e0fa6f5` krijgen Employee en Lead 403 op DELETE (zie D16); enkel HR/Admin kunnen nog verwijderen, en dat is een fysieke DELETE. Status `WITHDRAWN` en actie `withdrawAbsence` bestaan niet.
- **Vermoedelijke plek:** `srv/absence-service.cds:21-27` (DELETE enkel via `*` voor HR/Admin); `db/data/teamapp-ApprovalStatuses.csv` (geen WITHDRAWN).
- **Tests:** `employee.test.js` en `lead.test.js` › `eigen PENDING-aanvraag intrekken (DELETE) is toegestaan` (nu `test.failing` onder D16; aanpassen zodra `withdrawAbsence` er is); `test.todo` `withdrawAbsence: PENDING/INCOMPLETE → WITHDRAWN` (sprint 3).

## D5 — Lead ziet iedereen i.p.v. eigen teamleden

- **Status:** **deels opgelost op `main` `e0fa6f5` via `teamLeadUserId`, niet via het Team-model.** De Lead ziet nu enkel zichzelf en employees met `teamLeadUserId` = zijn userId. CLAUDE.md §4.1 beschrijft teams met `TeamMember` (een employee kan in meerdere teams zitten, met geplande dagen en periode); dat model bestaat nog niet (sprint 2). Zie ook het verschil in `docs/role-access-matrix.md`.

- **Prioriteit:** P2 (Team-model komt in sprint 2)
- **Rol(len):** Lead
- **Beschrijving:** de Lead mag enkel beschikbaarheid zien van leden van zijn eigen teams. De `@restrict` geeft LeadEmployee READ op alle afwezigheden van alle employees. Er bestaan nog geen `Team`/`TeamMember`, dus de beperking kan nu niet gebouwd of getest worden. Samen met D6 betekent dit dat een lead type en comment van iedereen in het bedrijf ziet.
- **Stappen:**
  1. Log in als `nora.vermeulen@example.test`.
  2. `GET /odata/v4/absence/Absences`.
- **Verwacht:** enkel (de status van) afwezigheden van leden van Nora's teams.
- **Werkelijk:** vóór `e0fa6f5`: alle afwezigheden van alle employees. Nu: enkel van employees met `teamLeadUserId` = Nora; Karen (zonder teamlead) is niet zichtbaar (404).
- **Vermoedelijke plek:** `srv/absence-service.js` (`before('READ', Absences)`, filter op `employee.teamLeadUserId`).
- **Tests:** `lead.test.js` › Lead — afwezigheden van anderen … › `Lead ziet geen afwezigheden van employees buiten het eigen team` (gewone test, slaagt); `test.todo` `D5: Lead ziet enkel afwezigheden/beschikbaarheid van leden van eigen teams (… sprint 2)`.

---

## Te bevestigen door het team

1. **HR keurt eigen aanvraag goed.** CLAUDE.md zegt niet of HR een eigen aanvraag mag goedkeuren. De test verwacht "nee" en staat op `test.failing` (nu: 200, status `APPROVED`). Bij "ja": test verwijderen of de verwachting omdraaien.
   Test: `hr.test.js` › D7 — HR kan eigen aanvraag niet zelf goedkeuren › `UPDATE status_code=APPROVED op eigen PENDING-aanvraag wordt geweigerd`.
2. **Beslissing a)** Admin = enkel gebruikers- en rollenbeheer (geen afwezigheden, geen medewerkergegevens). Ticket 91 (user story Admin) beschrijft ruimere rechten; graag ticket 91 en CLAUDE.md §3 op elkaar afstemmen.
3. **Beslissing b)** Lead "beheren" van afwezigheden = enkel bekijken (Available/Unavailable/Pending), niet wijzigen of goedkeuren. Graag de formulering in de user story aanpassen.
4. **Rolcombinatie.** Lead = `Employee` + `LeadEmployee`, HR = `Employee` + `HR`, Admin = enkel `Admin`. De code laat rollen niet erven (D1 in de matrix); dit moet dus in de rolcollecties (XSUAA) of in de eigen login van sprint 1 zo ingesteld worden. Of HR eigen afwezigheden aanvraagt (aanname A6) is hiermee impliciet "ja".
