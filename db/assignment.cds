namespace teamapp;

using {
  cuid,
  managed
} from '@sap/cds/common';
using {teamapp.Employees} from './people';
using {teamapp.Teams} from './team';
using {teamapp.ProjectDayPart, teamapp.ProjectRequirements} from './project';

entity TeamAssignments : cuid, managed {
  employee    : Association to Employees @mandatory;
  team        : Association to Teams     @mandatory;
  startDate   : Date                     @mandatory;
  endDate     : Date                     @mandatory;
  requirement : Association to ProjectRequirements;
  dayPart     : ProjectDayPart default 'FULL';
  hoursPerDay : Decimal(6, 2);
  selectedDates : array of Date;

  // Ingeplande weekdagen (minstens één)
  onMonday    : Boolean default false;
  onTuesday   : Boolean default false;
  onWednesday : Boolean default false;
  onThursday  : Boolean default false;
  onFriday    : Boolean default false;

  // Beëindigd op: vanaf deze datum telt de toewijzing niet meer mee. Leeg = actief.
  endedAt     : Date;

  // Dagen met een ander dagdeel dan dayPart (bij samengevoegde boekingen). Leeg = elke dag dayPart (oude data).
  dayOverrides : array of {
    date    : Date;
    dayPart : ProjectDayPart;
  };
}
