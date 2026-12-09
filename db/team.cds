namespace teamapp;

using {
  cuid,
  managed
} from '@sap/cds/common';
using {teamapp.Employees} from './people';
using {teamapp.TeamAssignments} from './assignment';
using {teamapp.ProjectRequirements} from './project';

type TeamStatus : String(20) enum {
  ACTIVE;
  PLANNED;
  CLOSED;
}

type ProjectType : String(20) enum {
  FIXED_PRICE;
  TIME_AND_MATERIAL;
}

entity Teams : cuid, managed {
  name        : String(100) @mandatory;
  description : String(1000);
  owner       : Association to Employees; // wordt in de service ingevuld
  status      : TeamStatus default 'ACTIVE';
  projectType : ProjectType default 'FIXED_PRICE';
  startDate   : Date;
  endDate     : Date;
  assignments : Association to many TeamAssignments
                  on assignments.team = $self;
  requirements : Composition of many ProjectRequirements
                   on requirements.project = $self;
}
