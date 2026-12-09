namespace teamapp;

using { cuid, managed, sap.common.CodeList } from '@sap/cds/common';
using { teamapp.Employees } from './people';
using { teamapp.Teams } from './team';

type ProjectDayPart : String(10) enum { FULL; AM; PM; }

entity ProjectRoles : CodeList {
    key code : String(20);
}

@assert.unique: { employeeRole: [employee, projectRole] }
entity EmployeeProjectRoles : cuid, managed {
    employee    : Association to Employees not null;
    projectRole : Association to ProjectRoles not null;
}

@assert.unique: { projectRole: [project, projectRole] }
entity ProjectRequirements : cuid, managed {
    project        : Association to Teams not null;
    projectRole    : Association to ProjectRoles not null;
    estimatedHours : Decimal(10, 2);
    daysPerWeek    : Decimal(10, 2);
    notes          : String(500);
}
