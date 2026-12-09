using { teamapp as db } from '../db/schema';

@path: '/odata/v4/project'
@requires: ['HR', 'LeadEmployee']
service ProjectService {
    // Leesregel voor LeadEmployee: de vroegere where 'ownerUserId = $user.id' staat nu in project-service.js
    // (before READ Projects) en is enkel uitgebreid met projecten waar de lead een toewijzing op de
    // Project lead-requirement heeft of had (vroegere leads: alleen-lezen). Bewerken blijft enkel voor de owner.
    @readonly
    @restrict: [
        { grant: 'READ', to: 'HR' },
        { grant: 'READ', to: 'LeadEmployee' }
    ]
    entity Projects as projection on db.Teams {
        ID, name, description, startDate, endDate, status, projectType,
        owner.userId as ownerUserId,
        owner.ID as ownerID,
        owner.active as ownerActive,
        owner.role.code as ownerRoleCode
    };

    @readonly
    entity ProjectRoles as projection on db.ProjectRoles;

    type RequirementInput {
        roleCode       : String(20);
        estimatedHours : Decimal(10, 2);
        daysPerWeek    : Decimal(10, 2);
        notes          : String(500);
    }

    type RequirementInfo {
        ID             : UUID;
        roleCode       : String(20);
        roleName       : String;
        notes          : String(500);
        estimatedHours : Decimal(10, 2);
        daysPerWeek    : Decimal(10, 2);
        allocatedHours : Decimal(12, 2);
    }

    type Qualification {
        roleCode      : String(20);
        roleName      : String;
        seniorityCode : String(20);
        seniorityName : String;
    }

    type EmployeeInfo {
        ID          : UUID;
        name        : String;
        accessRole  : String(20);
        roles       : array of String;
        qualifications : array of Qualification;
    }

    type StaffingCandidate {
        ID            : UUID;
        name          : String;
        qualification : Qualification;
    }

    type ProjectInfo {
        ID          : UUID;
        name        : String(100);
        description : String(1000);
        startDate   : Date;
        endDate     : Date;
        status      : db.TeamStatus;
        projectType : db.ProjectType;
        ownerID     : UUID;
        ownerName   : String;
        ownerActive : Boolean;
        ownerRoleCode : String(20);
        modifiedAt  : Timestamp;
        canEdit     : Boolean; // HR of de huidige owner; vroegere leads lezen enkel
        leadActive  : Boolean; // owner is nog actief en heeft de rol Lead
    }

    // Leadperiode op de Project lead-requirement (overdrachtsrecord), voor de historiek
    type LeadPeriod {
        employeeName : String;
        startDate    : Date;
        endDate      : Date; // laatste dag als lead; leeg = nog lead
        state        : String(10); // CURRENT, FORMER of UPCOMING
        hours        : Decimal(12, 2); // geboekt op de Project lead-rij binnen de eigen periode
        days         : Decimal(12, 2);
    }

    // Overdracht: geboekte dagen van een vorige lead vanaf de nieuwe startdatum (tellen daarna niet meer)
    type HandoverImpact {
        employeeName : String;
        days         : Integer;
    }

    type AssignmentInfo {
        ID            : UUID;
        employeeName  : String;
        roleName      : String;
        seniorityName : String;
        qualificationRoleName : String;
        startDate     : Date;
        endDate       : Date;
        dayPart       : db.ProjectDayPart;
        hoursPerDay   : Decimal(6, 2);
        plannedHours  : Decimal(12, 2);
        plannedDays   : Decimal(12, 2);
        selectedDates : array of Date;
        endedAt       : Date;
        canEnd        : Boolean;
        // Beëindigd: periode die meetelt, en geboekte dagen vanaf endedAt die niet meer tellen
        workedStartDate  : Date;
        workedEndDate    : Date;
        skippedDays      : Integer;
        skippedStartDate : Date;
        skippedEndDate   : Date;
        afterHandover    : Boolean; // boeking op de Project lead-rij
        dayParts         : array of db.ProjectDayPart; // dagdelen die voorkomen (per dag kan het verschillen)
    }

    type ProjectPlan {
        project      : ProjectInfo;
        requirements : array of RequirementInfo;
        assignments  : array of AssignmentInfo;
        leadHistory  : array of LeadPeriod;
    }

    type ProjectBooking {
        name    : String;
        dayPart : db.ProjectDayPart;
    }

    type ConflictDay {
        date     : Date;
        am       : String;
        pm       : String;
        duplicate : Boolean;
        projects : array of ProjectBooking;
    }

    type CandidatePreview {
        workdays     : Integer;
        plannedHours : Decimal(12, 2);
        duplicate    : Boolean;
        conflicts    : array of ConflictDay;
    }

    type BookingDay {
        date    : Date;
        dayPart : db.ProjectDayPart;
    }

    type BookingResult {
        plannedHours : Decimal(12, 2);
        plannedDays  : Decimal(12, 2);
    }

    function projectPlan(projectID: UUID) returns ProjectPlan;

    function nonWorkingDates(startDate: Date, endDate: Date) returns array of Date;

    @requires: 'HR'
    function planningEmployees() returns array of EmployeeInfo;

    function staffingCandidates(requirementID: UUID) returns array of StaffingCandidate;

    action saveProject(projectID: UUID, name: String(100), description: String(1000),
                       startDate: Date, endDate: Date, status: db.TeamStatus, ownerID: UUID, projectType: db.ProjectType,
                       modifiedAt: Timestamp, requirements: array of RequirementInput) returns UUID;

    function checkCandidate(requirementID: UUID, employeeID: UUID, startDate: Date, endDate: Date,
                            dayPart: db.ProjectDayPart, hoursPerDay: Decimal(6, 2)) returns CandidatePreview;

    @requires: 'HR'
    action assignEmployee(requirementID: UUID, employeeID: UUID, startDate: Date, endDate: Date,
                          dayPart: db.ProjectDayPart, hoursPerDay: Decimal(6, 2),
                          acceptConflicts: Boolean, selectedDates: array of Date) returns UUID;

    action assignCalendarDays(requirementID: UUID, employeeID: UUID, days: array of BookingDay,
                              acceptConflicts: Boolean) returns BookingResult;

    action endProjectAssignment(assignmentID: UUID) returns Boolean;

    // Project lead overdragen (enkel HR): beëindigt de huidige lead de dag vóór startDate en start de nieuwe
    @requires: 'HR'
    function leadHandoverImpact(projectID: UUID, employeeID: UUID, startDate: Date) returns array of HandoverImpact;

    @requires: 'HR'
    action handOverProjectLead(projectID: UUID, employeeID: UUID, startDate: Date) returns UUID;
}
