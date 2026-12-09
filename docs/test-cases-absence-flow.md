# Testgevallen afwezigheidsflow — ticket 145 / subtaak 146

Status: **concept**, voorbereid vóór de flow (tickets 95–98) gemerged is. Gebaseerd op `main` `438f259` (eerste versie: `1f78ee1`), CLAUDE.md §4–§9 en de teststrategie (CLAUDE.md §9).

Testdata: `test/absence-flow/fixtures.js` (Sam Peeters = Employee, Nora Vermeulen = Employee + LeadEmployee, Karen Dubois = HR; referentieweek ma 5 – vr 9 okt 2026, "vandaag" = `REFERENCE_TODAY` = di 6 okt 2026). Afwezigheden in de fixture worden hieronder aangeduid met hun naam in `ABS` (bv. `samMultiHalfStart`). Termijntests draaien met een vaste klok op `REFERENCE_TODAY`.

Kolommen:
- **Prio**: P1 = rekent of schermt af (teststrategie: altijd geautomatiseerd) · P2 = belangrijke functionaliteit · P3 = randgeval/comfort
- **Test**: **Service** = geautomatiseerd met `cds.test` (wordt `test.todo` in stap 4) · **UI** = manueel in de browser · **Mobiel** = manueel op 390 px
- **Nu**: ✅ bestaat in de code · ⚠️ bestaat maar gedraagt zich anders dan verwacht (zie "Verschillen") · ⏳ bestaat nog niet (TODO ticket 145)
- **Open: …** = hangt af van een open vraag van Flexso of het team (CLAUDE.md §11)

Rechten per rol (wie mag indienen/bewerken/goedkeuren) zijn al gedekt door ticket 142 (`test/role-access/`); hier enkel waar de flow ze raakt.

---

## 1. Indienen

| ID | Scenario | Rol | Stappen | Testdata | Verwacht | Prio | Test | Nu |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| IND-01 | Volledige dag aanvragen | Employee | POST `Absences` met type, start = einde, `startDayPart` FULL, `endDayPart` FULL | Sam, VACATION, ma 19 okt | 201; status PENDING; `employee_ID` = Sam; `days` = 1 | P1 | Service | ✅ |
| IND-02 | Meerdere dagen, halve eerste en laatste dag | Employee | POST met start PM en einde AM | Sam, VACATION, wo 21 okt PM – vr 23 okt AM (zoals `samMultiHalfBoth`) | 201; `days` = 2 | P1 | Service | ✅ |
| IND-03 | Meerdere dagen, halve eerste dag | Employee | POST met start PM, einde FULL | zoals `samMultiHalfStart` (wo 14 okt PM – vr 16 okt) | 201; `days` = 2,5 | P1 | Service | ✅ |
| IND-04 | Eén halve dag — Morning | Employee | POST start = einde, `startDayPart` FULL, `endDayPart` AM | zoals `samHalfDayAM` (vr 9 okt AM) | 201; `days` = 0,5 | P1 | Service | ✅ (UI: ⏳ dagdeel hardcoded FULL) |
| IND-05 | Eén halve dag — Afternoon | Employee | POST start = einde, `startDayPart` PM, `endDayPart` FULL | zoals `samHalfDayPM` (ma 26 okt PM) | 201; `days` = 0,5 | P1 | Service | ✅ (UI: ⏳) |
| IND-06 | Aanvraag met commentaar | Employee | POST met `comment` | Sam, comment "training" | 201; comment bewaard en zichtbaar voor Sam en HR (niet voor Lead, zie D6 ticket 142) | P2 | Service | ✅ |
| IND-07 | Aanvraag met bijlage | Employee | POST aanvraag + bijlage (camera of bestand) | Sam, VACATION + PDF | 201; bijlage hoort bij dezelfde aanvraag (`attachment`, `attachmentType`, `attachmentName`) | P2 | Service | ✅ velden op `Absences` (sinds `ad80171`; zie V17) |
| IND-08 | Bevestiging na indienen | Employee | Formulier invullen en Submit | Sam, VACATION | MessageToast "Request sent to HR"; formulier leeg; terug naar My Absences; nieuwe aanvraag staat bovenaan met Pending | P2 | UI | ✅ |
| IND-09 | Server zet employee en status | Employee | POST met `employee_ID` van een ander en `status_code` APPROVED | Sam | aanvraag op naam van Sam, status PENDING (al getest in ticket 142) | P1 | Service | ✅ |
| IND-10 | Lead dient eigen afwezigheid in | Lead | POST `Absences` zoals IND-01 | Nora (Employee + LeadEmployee), VACATION, ma 19 okt | 201; status PENDING; `employee_ID` = Nora (user story ticket 145) | P1 | Service | ✅ |

## 2. Validatie

| ID | Scenario | Rol | Stappen | Testdata | Verwacht | Prio | Test | Nu |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| VAL-01 | Einddatum vóór startdatum | Employee | POST met einde < start; idem in formulier | Sam, VACATION, 20 okt → 19 okt | 400 `END_BEFORE_START` op `endDate`; UI: foutstatus op End date met tekst | P1 | Service + UI | ✅ |
| VAL-02 | Geen type | Employee | POST zonder `type_code`; formulier zonder type | Sam | 400 `TYPE_REQUIRED`; UI: foutstatus op Type | P2 | Service + UI | ✅ |
| VAL-03 | Geen start- of einddatum | Employee | POST zonder `startDate` / `endDate` | Sam | 400 `START_DATE_REQUIRED` / `END_DATE_REQUIRED` | P2 | Service | ✅ |
| VAL-04 | Type niet aanvraagbaar | Employee | POST met type waarvoor `requestable` = false | fixture uitbreiden met een niet-aanvraagbaar type | 400 `TYPE_NOT_ALLOWED` | P2 | Service | ✅ |
| VAL-05 | Ongeldige dagdeelcombinatie | Employee | Meerdere dagen met eerste dag AM of laatste dag PM; één dag met start AM | Sam, VACATION | 400 met duidelijke melding (CLAUDE.md §4.2: eerste dag FULL/PM, laatste dag FULL/AM) | P2 | Service | ⚠️ geen validatie |
| VAL-06 | Bijlage te groot | Employee | Bijlage van meer dan 10 MB toevoegen (en een van precies 10 MB) | Sam + PDF van 10 MB + 1 byte, PDF van 10 MB | > 10 MB geweigerd met melding en volgende stap; 10 MB toegelaten (user story ticket 145) | P2 | Service + UI | ⚠️ enkel in de UI (`attachmentTooLarge`); de service controleert de grootte niet (enkel body-limiet 15 MB) |
| VAL-07 | Bijlage verkeerd formaat | Employee | Bijlage met ander formaat dan PDF, JPG of PNG (bv. .docx, .exe); ook PDF, JPG en PNG elk één keer | Sam | ander formaat dan PDF/JPG/PNG geweigerd met melding; PDF, JPG en PNG toegelaten (user story ticket 145) | P2 | Service + UI | ⚠️ enkel in de UI (`attachmentWrongType`); de service controleert `attachmentType` niet |
| VAL-08 | Weekenddagen tellen niet mee | Employee | Aanvraag over een weekend lezen | `samOverWeekend` (vr 30 okt – di 3 nov) | `days` = 3 (vr, ma, di) | P1 | Service | ✅ |
| VAL-09 | Berekend aantal dagen in 0,5-stappen | Employee | Alle fixture-aanvragen lezen | alle `ABS`, verwachting in `EXPECTED_DAYS` | `days` = verwachte waarde voor elke aanvraag (1 · 0,5 · 0,5 · 2,5 · 2 · 3 · 1 · 2 · 2 · 1,5 · 5) | P1 | Service | ✅ |
| VAL-10 | Periode enkel in het weekend | Employee | POST za 10 – zo 11 okt | Sam, VACATION | **Open: blokkeren of toelaten met 0 dagen? (team)**; nu 201 met `days` = 0 | P3 | Service | ⚠️ |
| VAL-11 | Statutory/vakantie te laat aangevraagd | Employee | POST met start binnen de opzegtermijn of in het verleden | Sam, VACATION, start = `REFERENCE_TODAY` | 201 met **waarschuwing**, indienen blijft mogelijk (CLAUDE.md §4.5). **Open: termijnen (Flexso)** | P2 | Service + UI | ⚠️ verleden = harde blokkade `PAST_NOT_ALLOWED`; `minNoticeDays` niet gebruikt |
| VAL-12 | Overlap met eigen aanvraag | Employee | POST die overlapt met `samMultiHalfStart` | Sam, VACATION, do 15 okt | 201, niet geblokkeerd; eventueel info-melding (CLAUDE.md §4.5) | P3 | Service + UI | ✅ (geen info) |

## 3. Ziekte

Vaste klok op `REFERENCE_TODAY` (di 6 okt 2026).

| ID | Scenario | Rol | Stappen | Testdata | Verwacht | Prio | Test | Nu |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ZIE-01 | Ziekte vandaag melden | Employee | POST SICK met start = vandaag | Sam, SICK, di 6 okt | 201; PENDING | P1 | Service | ✅ |
| ZIE-02 | Ziekte binnen 24 u na de startdatum | Employee | POST SICK met start = gisteren | Sam, SICK, ma 5 okt | 201. **Open: termijn 24 u is een placeholder (Flexso)** | P1 | Service | ✅ |
| ZIE-03 | Ziekte na 24 u geblokkeerd | Employee | POST SICK met start 2 dagen terug; idem in formulier | Sam, SICK, za 3 / vr 2 okt | 400 `SICK_TOO_LATE`, melding met "Contact HR"; UI toont die melding. **Open: termijn (Flexso)** | P1 | Service + UI | ✅ |
| ZIE-04 | Grens van de 24 u | Employee | POST SICK met start gisteren, op verschillende uren van vandaag | Sam, SICK, ma 5 okt, klok 6 okt 08:00 en 23:00 | volgens de afgesproken definitie. **Open: telt 24 u vanaf begin of einde van de startdatum? (Flexso/team)** | P2 | Service | ⚠️ code vergelijkt per dag, niet per uur |
| ZIE-05 | Eén dag ziek zonder attest | Employee | POST SICK één dag zonder bijlage | zoals `samSickOneDay` | 201; **DRAFT** (attest nodig vanaf 1 dag, `certificateAfterDays` = 1; beslist 5 dec 2026) | P1 | Service | ⏳ |
| ZIE-06 | Meer dan één dag ziek zonder attest | Employee | POST SICK twee dagen zonder bijlage | zoals `samSickNoCertificate` (ma 28 – di 29 sep) | 201; **INCOMPLETE**. **Open: attestregel, formele bevestiging 27/10 (Flexso)** | P1 | Service | ⏳ INCOMPLETE |
| ZIE-07 | Attest achteraf toevoegen | Employee | `addAttachment` op een INCOMPLETE-aanvraag | `samSickNoCertificate` (als INCOMPLETE) + PDF | INCOMPLETE → **PENDING**; bijlage hoort bij dezelfde aanvraag | P1 | Service | ⏳ |
| ZIE-08 | Meer dan één dag ziek met attest bij indienen | Employee | POST SICK twee dagen + bijlage | zoals `samSickWithCertificate` | 201; PENDING (niet INCOMPLETE) | P2 | Service | ⏳ |
| ZIE-09 | HR kan INCOMPLETE niet goedkeuren | HR | `approveAbsence` op INCOMPLETE | Karen, `samSickNoCertificate` | geweigerd (4xx); status blijft INCOMPLETE; afwijzen en `requestCertificate` blijven mogelijk | P1 | Service | ⏳ (ook `test.todo` in ticket 142) |
| ZIE-10 | Drempel attest komt uit de data | Employee | Drempel van SICK in de fixture wijzigen en ZIE-05/06 herhalen | SICK met andere `certificateAfterDays` | gedrag volgt de data, niet een hardcoded waarde | P2 | Service | ⏳ |

## 4. Beheer

| ID | Scenario | Rol | Stappen | Testdata | Verwacht | Prio | Test | Nu |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BEH-01 | PENDING-aanvraag bewerken | Employee | Periode of comment van eigen PENDING-aanvraag wijzigen | `samMultiHalfStart` | toegestaan; `days` herberekend; status blijft PENDING | P1 | Service | ⚠️ Employee krijgt nu 403 op elke UPDATE |
| BEH-02 | PENDING-aanvraag intrekken | Employee | actie `withdraw` | `samFullDay` | PENDING → **WITHDRAWN**; rij blijft bestaan (historiek) | P1 | Service | ✅ |
| BEH-03 | INCOMPLETE-aanvraag intrekken | Employee | `withdrawAbsence` | `samSickNoCertificate` (als INCOMPLETE) | INCOMPLETE → WITHDRAWN | P2 | Service | ⏳ |
| BEH-04 | APPROVED niet rechtstreeks overschrijven | Employee | UPDATE van periode op eigen APPROVED-aanvraag | `samApprovedToChange` | geweigerd; goedgekeurde data ongewijzigd | P1 | Service | ✅ (403) |
| BEH-05 | Wijziging van APPROVED aanvragen (MODIFY) | Employee | `requestChange` met nieuwe periode | `samApprovedToChange` → nieuwe periode do 8 okt | status **CHANGE_PENDING**, `changeType` = MODIFY, nieuwe periode in `pendingChange`; **oude periode blijft gelden** (startDate/endDate ongewijzigd, telt in beschikbaarheid) | P1 | Service | ⏳ |
| BEH-06 | Annulatie van APPROVED aanvragen (CANCEL) | Employee | `requestChange` met `changeType` CANCEL | `samApprovedToChange` | CHANGE_PENDING, `changeType` = CANCEL; geen lege of ongeldige periode opgeslagen; oude periode blijft gelden | P1 | Service | ⏳ |
| BEH-07 | HR keurt wijziging goed | HR | `approveAbsence` op CHANGE_PENDING (MODIFY) | Karen, aanvraag uit BEH-05 | APPROVED met nieuwe periode; beslissing gelogd (`decidedBy`, `decidedAt`) | P2 | Service | ⏳ |
| BEH-08 | HR wijst wijziging af | HR | `rejectAbsence` op CHANGE_PENDING | Karen, aanvraag uit BEH-05 | terug APPROVED met **oude** periode; `pendingChange` vervalt; reden gelogd | P2 | Service | ⏳ |
| BEH-09 | HR keurt annulatie goed | HR | `approveAbsence` op CHANGE_PENDING (CANCEL) | Karen, aanvraag uit BEH-06 | afwezigheid telt niet meer mee. **Open: eindstatus na goedgekeurde annulatie niet gespecificeerd in CLAUDE.md §4.4 (team)** | P2 | Service | ⏳ |
| BEH-10 | Afgesloten aanvraag niet bewerken | Employee | UPDATE / withdraw op REJECTED of WITHDRAWN | `samRejected` | geweigerd | P2 | Service | ✅ (403) |

## 5. Weergave

| ID | Scenario | Rol | Stappen | Testdata | Verwacht | Prio | Test | Nu |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WRG-01 | Statusfilter in My Absences | Employee | Filter op Pending / Approved / Rejected / Incomplete; service: `$filter=status_code eq …` | alle `ABS` van Sam | enkel aanvragen met die status; aantal klopt met de fixture | P2 | Service + UI | ⏳ filter in UI |
| WRG-02 | Detail toont opmerking, bijlage en beslissing | Employee | Eigen aanvraag openen | `samHalfDayAM` (comment), `samSickWithCertificate` (bijlage), `samRejected` (reden) | comment, bijlage, beslisser, datum en afwijsreden zichtbaar | P2 | Service + UI | ⏳ detailscherm, bijlage, beslissingsvelden |
| WRG-03 | Eigen goedgekeurd verlof blauw met vinkje | Employee | My Absences / My Week bekijken | `samApprovedToChange` | APPROVED blauw met vinkje-icoon, **niet rood** (CLAUDE.md §4.8) | P2 | UI | ⚠️ nu groen (`Success`) |
| WRG-04 | Status nooit met kleur alleen | Employee | Alle statussen bekijken | alle `ABS` van Sam | elke status heeft tekst én icoon; Incomplete oranje met waarschuwingsicoon | P2 | UI | ⚠️ Incomplete bestaat nog niet |
| WRG-05 | Resterend saldo live in het formulier | Employee | Type VACATION kiezen, periode invullen | Sam, saldo STATUTORY 7,5 van 20 (§7, mock) | saldo van de gekozen teller na deze aanvraag, live bijgewerkt. **Open: tellers en bron saldi (Flexso)** | P2 | Service + UI | ⏳ LeaveCounter/LeaveBalance |
| WRG-06 | Aantal dagen live in het formulier | Employee | Periode en dagdelen invullen | Sam, wo 14 okt PM – vr 16 okt | toont 2,5 dagen vóór indienen | P2 | UI | ⏳ |
| WRG-07 | Saldo per teller in My Absences | Employee | My Absences openen | Sam (§7: STATUTORY 7,5 van 20, ADV 8 van 12) | één saldo per teller. **Open: tellers en bron saldi (Flexso)** | P2 | Service + UI | ⏳ |
| WRG-08 | Knop "Add certificate" bij INCOMPLETE | Employee | My Absences met een INCOMPLETE-aanvraag | `samSickNoCertificate` (als INCOMPLETE) | knop Add certificate zichtbaar enkel bij INCOMPLETE | P2 | UI | ⏳ |

## 6. Mobiel

| ID | Scenario | Rol | Stappen | Testdata | Verwacht | Prio | Test | Nu |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| MOB-01 | Afwezigheid indienen op 390 px | Employee | Browser op 390 px breedte (devtools of gsm), volledig indienen | Sam, VACATION, halve dag | geen horizontale scroll; alle velden en de Submit-knop bereikbaar zonder zoomen; type als knoppen (CLAUDE.md §5) | P2 | Mobiel | ⚠️ type is nu een Select |
| MOB-02 | My Absences op 390 px | Employee | My Absences openen op 390 px | alle `ABS` van Sam | lijst leesbaar, geen tabel die te smal wordt, status met tekst en icoon | P3 | Mobiel | ✅ |

---

## Overzicht automatisering

| Groep | Service (wordt `test.todo` in stap 4, P1/P2) | Enkel manueel (UI/Mobiel) |
| --- | --- | --- |
| Indienen | IND-01 t/m IND-07, IND-09, IND-10 | IND-08 |
| Validatie | VAL-01 t/m VAL-09, VAL-11 (P3: VAL-10, VAL-12 niet als todo) | — (UI-deel van VAL-01/02/06/07/11 manueel) |
| Ziekte | ZIE-01 t/m ZIE-10 | — (UI-deel van ZIE-03 manueel) |
| Beheer | BEH-01 t/m BEH-10 | — |
| Weergave | WRG-01, WRG-02, WRG-05, WRG-07 (servicedeel) | WRG-03, WRG-04, WRG-06, WRG-08 |
| Mobiel | — | MOB-01, MOB-02 |

## Open vragen

**Flexso** (CLAUDE.md §11, niet zelf beslissen):
- Attestregel en status INCOMPLETE (formele bevestiging 27 okt) → ZIE-06, ZIE-07, ZIE-08, ZIE-10, WRG-08
- Termijnen: ziekte 24 u, opzegtermijn statutory/vakantie → ZIE-02, ZIE-03, ZIE-04, VAL-11
- Officiële types → alle gevallen met VACATION/ADV/SICK
- Tellers en bron van de saldi → WRG-05, WRG-07
- Feestdagen in de dagberekening → VAL-08, VAL-09 (nu niet meegeteld; TODO in `countDays`)

**Team**:
- Periode enkel in het weekend: blokkeren of 0 dagen → VAL-10
- Referentiepunt van de 24 u (begin of einde van de startdatum) → ZIE-04
- Eindstatus na een goedgekeurde annulatie (CANCEL) → BEH-09

## Verschillen code vs. CLAUDE.md

Vastgesteld op `main` `1f78ee1`, bijgewerkt op `438f259`. Niet beslist welke versie klopt; de testgevallen gebruiken de veldnamen uit de code en beschrijven het verwachte gedrag uit CLAUDE.md.

| # | Onderwerp | Code | CLAUDE.md |
| --- | --- | --- | --- |
| V1 | Dagdelen | `startDayPart` / `endDayPart`, codes FULL/AM/PM voor beide | `startHalf` (FULL/PM) en `endHalf` (FULL/AM) (§4.2, §6.1) |
| V2 | Eén halve dag | start FULL + einde AM = voormiddag; start PM + einde FULL = namiddag | één veld Full day / Morning / Afternoon (§5) |
| V3 | Afwezigheidstypes | VACATION, ADV, SICK, EMERGENCY, FAMILY, HOLIDAY, EDUCATION, UNPAID | placeholders SICK, STATUTORY, ADV, OTHER (§4.5) |
| V4 | Type in §7 | — | §7 gebruikt **OTHER** voor "Fri 9 Oct AM, training"; OTHER bestaat niet in de code, daarom gebruikt de fixture **ADV** (`samHalfDayAM`). §7 gebruikt STATUTORY; de fixture gebruikt VACATION. |
| V5 | AbsenceType-velden | `canRegisterAfterwards`, `minNoticeDays`, `certificateAfterDays`, `hasBalance`, `maxDaysPerYear`, `carryOver` | `allowAfterwards`, `registerWithinHours`, `requestDaysAhead`, `certificateRequiredFromDays`, `counter` → LeaveCounter (§6.1) |
| V6 | Statussen | PENDING, APPROVED, REJECTED | + INCOMPLETE, WITHDRAWN, CHANGE_PENDING (§4.4) |
| V7 | Absence-velden | geen `hrNote`, `decidedBy`, `decidedAt`, `rejectReason`, `changeType`, `pendingChange` | aanwezig (§6.1) |
| V8 | Aantal dagen | `days` virtueel, berekend bij READ | `days` als veld van Absence, berekend (§6.1) |
| V9 | Entiteiten | geen `LeaveCounter`, `LeaveBalance`; geen aparte `Attachment` (zie V17) | aanwezig (§6.1) |
| V10 | Acties | enkel `me()` | `submitAbsence`, `addAttachment`, `withdrawAbsence`, `requestChange`, `approveAbsence`, `rejectAbsence`, `requestCertificate`, `registerOnBehalf` (§6.3) |
| V11 | Ziektetermijn | hardcoded op code `'SICK'`, start ≥ gisteren (per dag) | configureerbaar per type, 24 u (§4.5; AGENTS.md regel 16) |
| V12 | Te laat aangevraagd | start in het verleden → harde blokkade `PAST_NOT_ALLOWED` als `canRegisterAfterwards` = false; `minNoticeDays` niet gebruikt | statutory/ADV te laat = waarschuwing, indienen blijft mogelijk (§4.5) |
| V13 | Bewerken/intrekken door Employee | elke UPDATE en DELETE → 403 voor Employee | eigen aanvraag wijzigen en intrekken mag (§3) |
| V14 | Intrekken | fysieke DELETE (enkel HR/Admin) | status WITHDRAWN (§4.4) |
| V15 | Kleur eigen APPROVED | `Success` (groen) | blauw met vinkje (§4.8) |
| V16 | Namen codelijsten | ~~Nederlands in `db/data`~~ — sinds `438f259` Engels | UI in het Engels (§2) |
| V17 | Bijlage | velden `attachment` (LargeBinary), `attachmentType`, `attachmentName` op `Absences`: één bijlage per aanvraag; type- en groottecontrole enkel in de UI | aparte entiteit `Attachment` { absence, fileName, mediaType, content, uploadedAt }; toevoegen zet INCOMPLETE → PENDING (§6.1) |

## Afhankelijkheden

- **Testopzet**: het `[test]`-profiel, de mocked users en jest komen uit de PR van ticket 142 (`feature/role-access-tests`). Stap 4 (testskeletten) start pas nadat die PR gemerged is.
- **Flow**: de branches van tickets 95–98 staan niet op origin (25 okt 2026). Bij de start van ticket 145: veldnamen, statussen en acties uit die branches vergelijken met dit document en de fixture bijwerken.
