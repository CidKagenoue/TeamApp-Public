namespace teamapp;

using {
    cuid,
    managed,
    sap.common.CodeList
} from '@sap/cds/common';
using {teamapp.Employees} from './people';

entity AbsenceTypes : CodeList {
    key code                  : String(20);
        requestable           : Boolean; // false = no request needed (public holidays)
        needsApproval         : Boolean;
        hasBalance            : Boolean;
        requiresAdvance       : Boolean; // must be requested before it starts
        canRegisterAfterwards : Boolean;
        minNoticeDays         : Integer;
        certificateAfterDays  : Integer; // certificate needed after this many days
        reportWithinDays      : Integer; // latest registration date after the start date
        maxDaysPerYear        : Integer;
        maxDaysPerQuarter     : Decimal(5, 1);
        carryOver             : Boolean; // balance can move to next year
}

entity OfficeClosures : managed {
    key date : Date;
    name     : String(100) not null;
}

entity ApprovalStatuses : CodeList {
    key code : String(20);
}

entity DayParts : CodeList {
    key code : String(10);
}

entity LeaveEntitlements : managed {
    key employee : Association to Employees @assert.target;
    key type     : Association to AbsenceTypes @assert.target;
    key year     : Integer;
    days         : Decimal(5, 1) not null @assert.range: [0, 366];
}

entity QuarterlyLeaveEntitlements : managed {
    key employee : Association to Employees @assert.target;
    key type     : Association to AbsenceTypes @assert.target;
    key year     : Integer;
    key quarter  : Integer @assert.range: [1, 4];
    days         : Decimal(5, 1) not null @assert.range: [0, 366];
}

entity Absences : cuid, managed {
    employee       : Association to Employees;
    type           : Association to AbsenceTypes;
    status         : Association to ApprovalStatuses default 'PENDING';
    startDate      : Date;
    endDate        : Date;
    startDayPart   : Association to DayParts default 'FULL';
    endDayPart     : Association to DayParts default 'FULL';
    comment        : String(500);
    hrNote         : String(500);
    rejectReason   : String(500);
    changeKind     : String(10);
    requestedStartDate : Date;
    requestedEndDate : Date;
    requestedStartDayPart : String(10);
    requestedEndDayPart : String(10);
    changeDecisionReason : String(500);
    changes        : Composition of many AbsenceChanges on changes.absence = $self;

    // Registratie door een lead (bv. na een ongeval). Status INCOMPLETE: endDate en type
    // mogen dan nog leeg zijn; de server eist ze vanaf PENDING/APPROVED.
    registeredBy   : Association to Employees;
    knownUntil     : Date;    // laatste dag die de lead bevestigd heeft
    openEnded      : Boolean default false; // einddatum nog onbekend

    // Optional attachment (v1: never required)
    attachment     : LargeBinary @Core.MediaType                  : attachmentType
                                 @Core.ContentDisposition.Filename: attachmentName;
    attachmentType : String(100) @Core.IsMediaType;
    attachmentName : String(255);
}

type AbsenceRevision {
    typeCode     : String(20);
    statusCode   : String(20);
    startDate    : Date;
    endDate      : Date;
    startDayPart : String(10);
    endDayPart   : String(10);
    knownUntil   : Date;
    comment      : String(500);
    hrNote       : String(500);
    rejectReason : String(500);
    changeKind   : String(10);
    requestedStartDate : Date;
    requestedEndDate : Date;
    requestedStartDayPart : String(10);
    requestedEndDayPart : String(10);
    changeDecisionReason : String(500);
}

entity AbsenceChanges : cuid, managed {
    absence  : Association to Absences @mandatory;
    event    : String(20) @mandatory;
    previous : AbsenceRevision;
    current  : AbsenceRevision;
}
