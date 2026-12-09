using { teamapp as db } from '../db/schema';

@path: '/odata/v4/admin'
@requires: ['HR', 'Admin']
service AdminService {
  @restrict: [
    { grant: '*', to: 'Admin' },
    { grant: ['READ', 'CREATE', 'UPDATE', 'deactivate', 'reactivate'], to: 'HR' }
  ]
  entity Employees   as projection on db.Employees excluding { password }
  actions {
    action deactivate();
    action reactivate();
  };

  type TeamCount {
    employeeID : UUID;
    teams      : Integer;
  }
  @restrict: [{ grant: 'READ', to: ['HR', 'Admin'] }]
  function teamCounts() returns array of TeamCount;

  // Toewijzingen per medewerker met periode en weekdagen (#437)
  type TeamAssignmentInfo {
    employeeID : UUID;
    teamName   : String;
    startDate  : Date;
    endDate    : Date;
    weekdays   : array of String; // MON … FRI
  }
  @restrict: [{ grant: 'READ', to: ['HR', 'Admin'] }]
  function teamAssignments() returns array of TeamAssignmentInfo;

  @restrict: [
    { grant: 'READ', to: ['HR', 'Admin'] },
    { grant: ['CREATE', 'UPDATE', 'DELETE'], to: 'Admin' },
    { grant: 'CREATE', to: 'HR' } // nieuwe functie vanaf de medewerkerpagina; hernoemen/verwijderen blijft Admin
  ]
  entity ProjectRoles as projection on db.ProjectRoles;

  @restrict: [{ grant: ['READ', 'CREATE', 'UPDATE'], to: 'Admin' }]
  entity AbsenceTypes as projection on db.AbsenceTypes;

  @requires: 'Admin'
  entity LeaveEntitlements as projection on db.LeaveEntitlements;

  @requires: 'Admin'
  entity QuarterlyLeaveEntitlements as projection on db.QuarterlyLeaveEntitlements;

  @requires: 'Admin'
  entity OfficeClosures as projection on db.OfficeClosures;

  type ProjectRoleAssignment {
    employeeID : UUID;
    roleCode   : String(20);
  }
  function projectRoleAssignments() returns array of ProjectRoleAssignment;
  action setEmployeeProjectRoles(employeeID: UUID, roleCodes: array of String) returns Boolean;

  @restrict: [
    { grant: 'READ', to: 'HR' },
    { grant: '*', to: 'Admin' }
  ] //toewijzen naar team, of toewijzen naar soort rol like lead, ...
  entity Roles       as projection on db.Roles;
  @restrict: [
    { grant: 'READ', to: 'HR' },
    { grant: '*', to: 'Admin' }
  ]
  entity Departments as projection on db.Departments;
}
