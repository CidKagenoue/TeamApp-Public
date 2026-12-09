using {teamapp as db} from '../db/schema';

@path    : '/odata/v4/assignment'
@requires: [
    'HR',
    'Admin'
]
service AssignmentService {

    // Geen UPDATE/DELETE: historiek blijft bewaard, beëindigen gaat via de actie
    @restrict: [{
        grant: [
            'READ',
            'CREATE',
            'endAssignment'
        ],
        to   : [
            'HR',
            'Admin'
        ]
    }]
    entity TeamAssignments as projection on db.TeamAssignments excluding { requirement, dayPart, hoursPerDay, selectedDates }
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

    @readonly
    entity Teams           as
        projection on db.Teams {
            ID,
            name
        };

    type DayCheck {
        date     : Date;
        weekday  : String;
        am       : String; // AVAILABLE | UNAVAILABLE | PENDING
        pm       : String;
        overlaps : array of String; // teams waarop de medewerker die dag al staat.
    }

    // weekdays: bv. 'MON,WED,FRI'
    // teamID: het team waaraan je toewijst; wordt niet als overlap geteld
    function checkAvailability(employeeID: UUID, startDate: Date, endDate: Date, weekdays: String, teamID: UUID) returns array of DayCheck;
}
