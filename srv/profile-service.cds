using { teamapp as db } from '../db/schema';

// Alleen-lezen profielen voor teamsamenstelling (leads, HR, Admin).
// Bewust geen Employees-projectie: enkel functie, skills en seniority per medewerker-ID.
@path    : '/odata/v4/profile'
@requires: ['LeadEmployee', 'HR', 'Admin']
service ProfileService {
  @readonly entity Functions   as projection on db.ProjectRoles;
  @readonly entity Skills      as projection on db.Skills;
  @readonly entity Seniorities as projection on db.Seniorities;

  // Seniority hoort bij een functie, niet bij de persoon
  type FunctionProfile {
    functionCode  : String(20);
    seniorityCode : String(20);
  }

  type EmployeeProfile {
    employeeID : UUID;
    functions  : array of FunctionProfile;
    skillCodes : array of String;
  }

  // Enkel actieve medewerkers
  function employeeProfiles() returns array of EmployeeProfile;
}
