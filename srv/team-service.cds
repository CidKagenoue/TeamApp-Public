using {teamapp as db} from '../db/schema';

@path    : '/odata/v4/team'
@requires: [
  'LeadEmployee',
  'HR',
  'Admin'
]
service TeamService {

  // Deleting a team is HR only; leads and admins archive instead (ticket 356)
  @restrict: [
    {
      grant: [
        'READ',
        'CREATE',
        'UPDATE',
        'archive'
      ],
      to   : 'LeadEmployee',
      where: 'owner.userId = $user.id'
    },
    {
      grant: [
        'READ',
        'CREATE',
        'UPDATE',
        'archive'
      ],
      to   : 'Admin'
    },
    {
      grant: '*',
      to   : 'HR'
    }
  ]
  entity Teams           as projection on db.Teams excluding { requirements }
    actions {
      action archive();
    };

  @restrict: [
    {
      grant: [
        'READ',
        'CREATE',
        'endAssignment'
      ],
      to   : 'LeadEmployee',
      where: 'team.owner.userId = $user.id'
    },
    {
      grant: '*',
      to   : [
        'HR',
        'Admin'
      ]
    }
  ]
  entity TeamAssignments as projection on db.TeamAssignments excluding { requirement, hoursPerDay }
    actions {
      action endAssignment();
    };

  @readonly
  entity Employees       as
    projection on db.Employees {
      ID,
      userId,
      firstName,
      lastName,
      department,
      active
    };

  // Preview voor Add member: enkel AVAILABLE/UNAVAILABLE/PENDING, nooit het afwezigheidstype
  type DayCheck {
    date     : Date;
    weekday  : String;
    am       : String;
    pm       : String;
    overlaps : array of String;
  }

  function checkAvailability(employeeID: UUID, startDate: Date, endDate: Date, weekdays: String, teamID: UUID) returns array of DayCheck;
}

annotate TeamService.TeamAssignments with { dayPart @readonly; selectedDates @readonly; };
annotate TeamService.Teams with { projectType @readonly; };
