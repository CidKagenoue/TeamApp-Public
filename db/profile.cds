namespace teamapp;

using { cuid, managed, sap.common.CodeList } from '@sap/cds/common';
using { teamapp.Employees } from './people';
using { teamapp.EmployeeProjectRoles } from './project';

// Profiel van een medewerker: skills en seniority.
// Functies blijven het bestaande ProjectRoles-model (zie project.cds).

entity Seniorities : CodeList {
  key code : String(20); // voorbeeldwaarden: JUNIOR, MEDIOR, SENIOR
}

entity Skills : CodeList {
  key code : String(40); // voorbeeldwaarden: SAPUI5, CAP, SQL, ...
}

// TODO: niveau per skill (bv. 1-5) toevoegen zodra de schaal vastligt.
@assert.unique: { employeeSkill: [employee, skill] }
entity EmployeeSkills : cuid, managed {
  employee : Association to Employees not null;
  skill    : Association to Skills not null;
}

// Niet meer gebruikt in de UI: seniority staat nu per functie (zie hieronder).
// Bewust niet verwijderd.
extend Employees with {
  seniority : Association to Seniorities;
}

// Seniority per functie van een medewerker (bv. Senior Project lead, Junior Developer)
extend EmployeeProjectRoles with {
  seniority : Association to Seniorities;
}
