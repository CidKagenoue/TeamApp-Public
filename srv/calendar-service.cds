@path    : '/odata/v4/calendar'
@requires: [
    'Employee',
    'LeadEmployee',
    'HR'
]
service CalendarService {

    type CalTeam {
        ID   : UUID;
        name : String;
    }

    type CalDay {
        date    : Date;
        weekday : String;
        planned : Boolean; // false = die dag niet in dit team
        am      : String; // AVAILABLE | UNAVAILABLE | PENDING (leeg als niet in team)
        pm      : String;
    }

    type CalRow {
        employeeID : UUID;
        name       : String;
        days       : array of CalDay;
        // Open lead-registratie: laatste bevestigde dag; gevuld als deze week binnen het
        // waarschuwingsvenster valt ("Absence not confirmed after <date>"). Nooit type of reden.
        unconfirmedAfter : Date;
    }

    // Aantallen in dagen: halve dag = 0,5. Available + Unavailable + Pending = planned
    type CalTotal {
        date        : Date;
        planned     : Decimal(8, 1);
        available   : Decimal(4, 1);
        unavailable : Decimal(4, 1);
        pending     : Decimal(4, 1);
    }

    type Calendar {
        teamName : String;
        rows     : array of CalRow;
        totals   : array of CalTotal;
    }

    type CalAssignment {
        teamName  : String;
        startDate : Date;
        endDate   : Date;
        weekdays  : array of String;
        dayPart   : String;
    }

    // Afwezigheid in de agenda van een andere medewerker (#450)
    type CalAbsence {
        status_code       : String; // PENDING | APPROVED | INCOMPLETE
        startDate         : Date;
        endDate           : Date;
        startDayPart_code : String;
        endDayPart_code   : String;
        typeName          : String; // enkel gevuld voor HR, leeg voor Lead
    }

    type EmployeeCalendar {
        name        : String;
        absences    : array of CalAbsence;
        assignments : array of CalAssignment;
    }

    // Teams die de ingelogde gebruiker mag zien: eigen teams en teams waarin hij zit
    function myTeams()                                   returns array of CalTeam;

    // Eigen teamplanning voor de persoonlijke agenda
    function myAssignments()                             returns array of CalAssignment;

    // weekStart = de maandag van de gekozen week
    function teamCalendar(teamID: UUID, weekStart: Date) returns Calendar;

    // Agenda van één medewerker (#450). HR: iedereen, Lead: enkel leden van eigen teams
    @requires: [
        'LeadEmployee',
        'HR'
    ]
    function employeeCalendar(employeeID: UUID)          returns EmployeeCalendar;
}
