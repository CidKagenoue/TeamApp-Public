# TeamApp

TeamApp is een webapplicatie voor het beheren van afwezigheden, teams en projectplanning. De applicatie biedt inzicht in de beschikbaarheid en inzetbaarheid van medewerkers, zodat organisaties hun personeelscapaciteit beter kunnen plannen en samenwerken.

## Functionaliteiten

- **Afwezigheidsbeheer:** aanvragen indienen, wijzigen en intrekken, met beoordeling door HR.
- **Verlofsaldi:** jaarlijkse en kwartaalgebonden tegoeden, opgenomen dagen en openstaande aanvragen.
- **Teambeheer:** teams, medewerkers, toewijzingen en teamkalenders.
- **Projectplanning:** projectvereisten, projectrollen, geplande uren, werkdagen en dagdelen.
- **Medewerkersbeheer:** profielen, afdelingen, werklocaties, skills en functies.
- **Instellingen:** configureerbare verlofregels, referentiegegevens en bedrijfssluitingen.

## Gebruikersrollen

| Rol | Verantwoordelijkheid |
| --- | --- |
| `Employee` | Eigen afwezigheden indienen en opvolgen. |
| `LeadEmployee` | Teams en beschikbaarheid opvolgen, planning beheren en afwezigheden van teamleden registreren zonder de vertrouwelijke reden te zien. |
| `HR` | Afwezigheden beoordelen, corrigeren en verloftegoeden beheren. |
| `Admin` | Applicatie-instellingen en administratieve gegevens beheren. |

Productietoegang wordt beheerd via SAP XSUAA. Rollen kunnen gecombineerd worden. De backend gebruikt CAP-autorisatie om toegang tot services en acties te beperken.

## Technologie en architectuur

| Onderdeel | Technologie |
| --- | --- |
| Frontend | SAPUI5, JavaScript, XML views |
| Backend | SAP Cloud Application Programming Model (CAP), Node.js |
| API | OData V4 |
| Datamodel | Core Data Services (CDS) |
| Lokale database | SQLite (in-memory) |
| Productiedatabase | SAP HANA, HDI-container |
| Authenticatie | SAP XSUAA; lokale mock-authenticatie tijdens ontwikkeling |
| Deployment | SAP BTP, Cloud Foundry, MTA en SAP Application Router |
| Testing | Jest, CAP test tooling |

In productie verzorgt de Application Router de toegang tot de SAPUI5-interface en stuurt hij API-verzoeken met het authenticatietoken door naar de CAP-backend. De backend verwerkt de bedrijfslogica en communiceert met SAP HANA.

## Projectstructuur

```text
TeamApp/
├── app/teamapp/          # SAPUI5-frontend
│   └── webapp/           # Views, controllers en UI-configuratie
├── db/                   # CDS-datamodellen
├── srv/                  # CAP-services en bedrijfslogica
├── .deploy/app-router/   # Application Router
├── package.json          # Backenddependencies en scripts
├── mta.yaml              # Cloud Foundry deploymentconfiguratie
├── xs-security.json      # XSUAA-scopes en roltemplates
└── readme.md
```

## Lokaal ontwikkelen

### Vereisten

- Git
- Node.js en npm (een versie die compatibel is met CAP 10 en UI5 CLI 4)

### Installatie en opstarten

```bash
git clone https://github.com/CidKagenoue/TeamApp.git
cd TeamApp
npm ci
npm ci --prefix app/teamapp
npx cds watch
```

Open de lokale CAP-server via [http://localhost:4004](http://localhost:4004) en navigeer naar de applicatie. Selecteer een lokale ontwikkelgebruiker om de verschillende rollen te testen.

De ontwikkelconfiguratie gebruikt een in-memory SQLite-database en mock-authenticatie. Lokale gegevens zijn daardoor niet permanent en deze authenticatiemethode is uitsluitend bedoeld voor ontwikkeling.

## Tests

Voer vanuit de hoofdmap uit:

```bash
npm test
```

De testconfiguratie gebruikt Jest, een in-memory SQLite-database en gesimuleerde gebruikersrollen.

## Deployment naar SAP BTP

Voor deployment zijn een geschikte Cloud Foundry-omgeving, SAP HANA, XSUAA, Cloud Foundry CLI met MultiApps-plugin en de Cloud MTA Build Tool (MBT) vereist.

```bash
cf login
mbt build
cf deploy mta_archives/Team_App_1.0.0.mtar
```

De MTA-configuratie bouwt de CAP-backend en SAPUI5-frontend en voorziet de Application Router, XSUAA-service en HANA HDI-container. Wijs na deployment de vereiste rollen toe via de SAP BTP Cockpit.

## Instellingen voor de klant
- Wijs de eerste beheerder de Admin-rol toe in XSUAA. Die beheerder kan de app openen vóór er een eigen medewerkersprofiel bestaat.
- Open **Settings** met de Admin-rol om skills, senioriteitsniveaus, projectrollen, afdelingen en bedrijfssluitingen te beheren. Gebruikte lijstwaarden kun je hernoemen. Verwijderen kan zodra ze nergens meer gebruikt worden.
- Onder **Leave types and rules** beheer je aanvraagbare types, aanmeldtermijnen, waarschuwingen voor de aanvraagtermijn, de attestdrempel en de standaardtegoeden per jaar of kwartaal. HR blijft aanvragen beoordelen. De waarschuwing voor de aanvraagtermijn helpt bij die beoordeling.
- Onder **Employee leave allowances** selecteer je een medewerker en vul je het toegekende totaal vóór aftrek van opgenomen dagen in. Vakantie heeft standaard een jaartotaal. ADV werkt standaard per kwartaal. Een persoonlijk kwartaaltegoed krijgt voorrang op een eerder ingesteld jaartotaal voor dat type. Ziekte toont goedgekeurde en openstaande dagen en krijgt pas een resterend saldo als een persoonlijk tegoed is ingevuld. Standaardtegoeden worden als schatting aangeduid.
- **Company closures** telt ingevoerde dagen af van de werkdagen in afwezigheden en planning. Bestaande datums uit de technische instelling `teamapp.nonWorkingDates` blijven gelden. Klanten zonder zo'n technische instelling beheren hun sluitingsdagen volledig in het scherm.
- Open een medewerker in **Employees** om naam, afdeling, werklocatie, skills en functies te beheren. Aanmeldtoegang en toegangsrollen worden beheerd via XSUAA.
- Een medewerker die inactief wordt gezet voor de planning kan geen nieuwe team- of projecttoewijzingen krijgen. Aanmeldtoegang en toegangsrollen worden beheerd via XSUAA.

## Meer informatie

- [SAP CAP-documentatie](https://cap.cloud.sap/)
- [SAPUI5-documentatie](https://ui5.sap.com/)
- [SAP BTP-documentatie](https://help.sap.com/docs/btp)
