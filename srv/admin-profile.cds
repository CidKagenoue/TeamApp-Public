using { teamapp as db } from '../db/schema';
using { AdminService } from './admin-service';

// Skills en seniority beheren: HR en Admin, zelfde regels als Employees.
// Seniority hoort per functie: PATCH EmployeeFunctions { seniority_code }. Employees.seniority wordt niet meer gebruikt in de UI.
extend service AdminService with {
  // Nieuwe skill (enkel een naam): HR en Admin. Hernoemen en verwijderen blijft voor Admin (Admin settings).
  @restrict: [
    { grant: '*', to: 'Admin' },
    { grant: ['READ', 'CREATE'], to: 'HR' }
  ]
  entity Skills         as projection on db.Skills;

  @restrict: [{ grant: '*', to: ['Admin', 'HR'] }]
  entity Seniorities    as projection on db.Seniorities;

  @restrict: [{ grant: '*', to: ['Admin', 'HR'] }]
  entity EmployeeSkills as projection on db.EmployeeSkills;

  // Functies van een medewerker (zelfde koppeling als "Edit functions"):
  // lezen, en enkel de seniority per functie wijzigen. Functies zelf blijven via setEmployeeProjectRoles.
  @restrict: [{ grant: ['READ', 'UPDATE'], to: ['Admin', 'HR'] }]
  entity EmployeeFunctions as projection on db.EmployeeProjectRoles {
    ID, employee, projectRole, seniority
  };
}

annotate AdminService.EmployeeFunctions with {
  employee    @readonly;
  projectRole @readonly;
};
