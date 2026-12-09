using {teamapp as db} from '../db/schema';

@path                        : '/odata/v4/absence'
@requires                    : 'authenticated-user'
@cds.server.body_parser.limit: '15mb'
service AbsenceService {

  @restrict: [
    {
      grant: [
        'READ',
        'CREATE',
        'UPDATE',
        'submit',
        'withdraw'
      ],
      to   : [
        'Employee',
        'LeadEmployee'
      ]
    },
    {
      grant: 'READ',
      to   : 'LeadEmployee'
    },
    {
      grant: '*',
      to   : [
        'HR',
        'Admin'
      ]
    }
  ]
  entity Absences         as
    projection on db.Absences {
      *,
      null as days : Decimal(4, 1)
    } excluding { hrNote, rejectReason, changes }
    actions {
      action submit();
      action withdraw();
    };

  @readonly
  entity Employees        as
    projection on db.Employees
    excluding {
      password
    };

  @readonly
  entity Roles            as projection on db.Roles;

  @readonly
  entity Departments      as projection on db.Departments;

  @readonly
  entity AbsenceTypes     as projection on db.AbsenceTypes;

  @readonly
  entity ApprovalStatuses as projection on db.ApprovalStatuses;

  @readonly
  entity DayParts         as projection on db.DayParts;

  type MeInfo {
    userId    : String;
    firstName : String;
    lastName  : String;
    roles     : array of String;
  }

  function me() returns MeInfo;

  @requires: 'HR'
  @readonly
  entity HRAbsences as projection on db.Absences {
    ID, employee, type, status, startDate, endDate, startDayPart, endDayPart,
    knownUntil, modifiedAt, createdAt, comment, hrNote, rejectReason, changeKind, requestedStartDate, requestedEndDate,
    requestedStartDayPart, requestedEndDayPart, changeDecisionReason
  };

  @requires: 'HR'
  @readonly
  entity HRAbsenceChanges as projection on db.AbsenceChanges {
    ID, absence.ID as absenceID, event, previous, current, createdAt, createdBy
  };

  @requires: 'HR'
  entity LeaveEntitlements as projection on db.LeaveEntitlements;
  @requires: 'HR'
  entity QuarterlyLeaveEntitlements as projection on db.QuarterlyLeaveEntitlements;

  type HRAbsenceConflicts {
    absence  : Boolean;
    projects : array of String;
  }

  @requires: 'HR'
  function hrAbsenceConflicts(employeeID : UUID, startDate : Date, endDate : Date,
                              startDayPart : String(10), endDayPart : String(10),
                              absenceID : UUID) returns HRAbsenceConflicts;

  @requires: 'HR'
  action recordRejectionReason(absenceID : UUID, expectedModifiedAt : Timestamp, reason : String(500));

  @requires: 'HR'
  action decideAbsence(absenceID : UUID, expectedModifiedAt : Timestamp, approve : Boolean, reason : String(500));

  @requires: ['Employee', 'LeadEmployee', 'HR']
  action requestAbsenceChange(absenceID : UUID, expectedModifiedAt : Timestamp, kind : String(10),
                            startDate : Date, endDate : Date, startDayPart : String(10), endDayPart : String(10));

  function myRejectionReason(absenceID : UUID) returns String(500);

  @requires: 'HR'
  action registerOnBehalf(employeeID : UUID, registrationID : UUID, type : String(20), startDate : Date, endDate : Date,
                          startDayPart : String(10), endDayPart : String(10),
                          hrNote : String(500)) returns UUID;

  @requires: 'HR'
  action correctAbsence(absenceID : UUID, expectedModifiedAt : Timestamp, type : String(20),
                        startDate : Date, endDate : Date, startDayPart : String(10),
                        endDayPart : String(10), hrNote : String(500));

  // ---------- Registratie door een lead (feature/lead-registers-absence) ----------
  // Bewust zonder type, comment of bijlage: een lead ziet nooit de reden (AGENTS.md §6).
  type Registration {
    ID                : UUID;
    employeeID        : UUID;
    employeeName      : String;
    status            : String;
    startDate         : Date;
    startDayPart      : String;
    endDate           : Date;
    knownUntil        : Date;
    openEnded         : Boolean;
    needsConfirmation : Boolean; // vandaag is een werkdag en ligt na knownUntil
    confirmableToday  : Boolean; // false op zaterdag/zondag: dan niets te bevestigen
  }

  // endDate (optioneel): leeg = einde onbekend (open), ingevuld = bekend einde (gelijk aan startDate = één dag).
  // duration wordt niet meer gebruikt (blijft enkel staan voor compatibiliteit en wordt genegeerd).
  // startDayPart: FULL of PM · endDayPart: FULL of AM (enkel met een bekend einde)
  @(requires: 'LeadEmployee')
  action   registerForMember(employeeID : UUID, startDate : Date, startDayPart : String,
                             endDate : Date, endDayPart : String,
                             duration : String, comment : String) returns Registration;

  // "Still absent": knownUntil + 1 werkdag
  @(requires: 'LeadEmployee')
  action   extendAbsence(absenceID : UUID)                         returns Registration;

  // "Back at work": endDate = knownUntil; blijft INCOMPLETE tot employee/HR aanvult
  @(requires: 'LeadEmployee')
  action   closeAbsence(absenceID : UUID)                          returns Registration;

  // Open registraties van leden van de eigen teams ("Needs confirmation")
  @(requires: 'LeadEmployee')
  function openRegistrations()                                     returns array of Registration;

  // Employee vult zijn eigen INCOMPLETE-afwezigheid aan (of HR namens hem) → PENDING
  @(requires: ['Employee', 'HR'])
  action   completeAbsence(absenceID : UUID, endDate : Date, endDayPart : String, type : String,
                           startDayPart : String, // optioneel: FULL (standaard) of PM
                           comment : String, attachment : LargeBinary, attachmentType : String,
                           attachmentName : String)                returns Absences;

  // ---------- Context bij een aanvraag voor HR (#422) ----------
  // Enkel informatief: niets hiervan blokkeert de beslissing.
  type LeaveBalance {
    typeCode    : String(20);
    typeName    : String;
    periodStart : Date;
    periodEnd   : Date;
    allowance   : Decimal(6, 1);
    approved    : Decimal(6, 1);
    pending     : Decimal(6, 1);
    remaining   : Decimal(6, 1);
    isEstimate  : Boolean;
  }

  type RequestContext {
    submittedAt           : Timestamp;
    lateRequest           : Boolean;       // type vraagt voorafgaande aanvraag, minNoticeDays niet gehaald
    registeredAfterwards  : Boolean;       // ingediend na de startdatum
    days                  : Decimal(4, 1); // aantal dagen van deze aanvraag
    balanceAfterApproval  : Decimal(5, 1); // leeg als het type geen saldo heeft
    balanceIsEstimate     : Boolean;       // true wanneer het type-maximum als fallback dient
    teamColleaguesAbsent  : Integer;       // goedgekeurd, zelfde team, overlappende periode
    teamColleaguesPending : Integer;       // pending apart (AGENTS.md §4)
    ownOverlap            : Boolean;       // overlapt met een andere eigen afwezigheid (bug 1)
    hasAttachment         : Boolean;
    certificateMissing    : Boolean;
    attachmentName        : String;
    balances              : array of LeaveBalance;
    currentBalances       : array of LeaveBalance;
  }

  @(requires: 'HR')
  function requestContext(absenceID : UUID)                        returns RequestContext;
}
