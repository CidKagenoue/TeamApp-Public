@path    : '/odata/v4/occupancy'
@requires: [
    'LeadEmployee',
    'HR',
    'Admin'
]
service OccupancyService {

    type OccDay {
        date       : Date;
        weekday    : String;
        planned    : Boolean; // false = die dag niet ingepland voor dit project
        am         : String; // AVAILABLE | UNAVAILABLE | PENDING (leeg als niet ingepland)
        pm         : String;
        otherTeams : array of String; // andere teams op dezelfde dag; enkel gevuld voor HR/Admin
    }

    type OccRow {
        employeeID : UUID;
        name       : String;
        department : String;
        location   : String;
        days       : array of OccDay;
        roles      : array of OccRole;
    }

    type OccRole {
        roleName              : String;
        seniorityName         : String;
        qualificationRoleName : String;
    }

    // Aantallen in dagen: halve dag = 0,5. Available + Unavailable + Pending = planned
    type OccTotal {
        date        : Date;
        planned     : Decimal(8, 1);
        available   : Decimal(4, 1);
        unavailable : Decimal(4, 1);
        pending     : Decimal(4, 1);
    }

    type Occupancy {
        rows   : array of OccRow;
        totals : array of OccTotal;
    }

    function teamOccupancy(teamID: UUID,
                           weekStart: Date,
                           location: String,
                           department: String,
                           availability: String) returns Occupancy;
}
