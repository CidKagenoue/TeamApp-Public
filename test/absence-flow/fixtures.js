import cds from '@sap/cds';

// Testfixture voor ticket 145 / subtaak 146 — afwezigheidsflow.
// Zelfde aanpak als test/role-access/fixtures.js: eigen testdata, onafhankelijk van db/data.
// Personen en data uit CLAUDE.md §7; veldnamen en types zoals ze NU in de code bestaan (main 438f259).
// Referentieweek: ma 5 – vr 9 okt 2026. "Vandaag" in de demo = di 6 okt 2026.
//
// Dagdelen zoals de code ze nu modelleert (startDayPart/endDayPart, codes FULL/AM/PM):
//   één dag voormiddag = start FULL + einde AM; één dag namiddag = start PM + einde FULL.

// Login = mocked user in package.json → cds.requires.[test].auth.users (ticket 142)
export const USERS = {
  sam: 'sam.peeters@example.test',
  nora: 'nora.vermeulen@example.test',
  karen: 'karen.dubois@example.test'
};

export const EMP = {
  sam: 'e1000000-0000-0000-0000-000000000001',
  karen: 'e1000000-0000-0000-0000-000000000002',
  nora: 'e1000000-0000-0000-0000-000000000003'
};

// Nodig om termijnregels (ziekte binnen 24 u, te laat aangevraagd) te testen met een vaste klok
export const REFERENCE_TODAY = '2026-10-06';

// Bestaande type-codes. De ziekteregel in srv/absence-service.js hangt aan de code 'SICK'.
// Attribuutwaarden overgenomen uit db/data/teamapp-AbsenceTypes.csv op main 438f259.
// Open: officiële types, termijnen en tellers komen uit het document van Flexso.
// TODO(ticket 145): CLAUDE.md §4.5 verwacht STATUTORY en OTHER, en per type
//   counter (→ LeaveCounter), registerWithinHours, requestDaysAhead, certificateRequiredFromDays.
export const TYPES = {
  vacation: 'VACATION',
  adv: 'ADV',
  sick: 'SICK'
};

// Minimale geldige PDF (base64) als medisch attest
export const CERTIFICATE_PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n').toString('base64');

export const ABS = {
  samFullDay: 'b2000000-0000-0000-0000-000000000001',
  samHalfDayAM: 'b2000000-0000-0000-0000-000000000002',
  samHalfDayPM: 'b2000000-0000-0000-0000-000000000003',
  samMultiHalfStart: 'b2000000-0000-0000-0000-000000000004',
  samMultiHalfBoth: 'b2000000-0000-0000-0000-000000000005',
  samOverWeekend: 'b2000000-0000-0000-0000-000000000006',
  samSickOneDay: 'b2000000-0000-0000-0000-000000000007',
  samSickNoCertificate: 'b2000000-0000-0000-0000-000000000008',
  samSickWithCertificate: 'b2000000-0000-0000-0000-000000000009',
  samApprovedToChange: 'b2000000-0000-0000-0000-000000000010',
  samRejected: 'b2000000-0000-0000-0000-000000000011'
};

// Verwacht aantal dagen (weekends tellen niet, halve dag = 0,5)
export const EXPECTED_DAYS = {
  [ABS.samFullDay]: 1,
  [ABS.samHalfDayAM]: 0.5,
  [ABS.samHalfDayPM]: 0.5,
  [ABS.samMultiHalfStart]: 2.5,
  [ABS.samMultiHalfBoth]: 2,
  [ABS.samOverWeekend]: 3,
  [ABS.samSickOneDay]: 1,
  [ABS.samSickNoCertificate]: 2,
  [ABS.samSickWithCertificate]: 2,
  [ABS.samApprovedToChange]: 1.5,
  [ABS.samRejected]: 5
};

const absence = (ID, type_code, status_code, startDate, startDayPart_code, endDate, endDayPart_code, extra = {}) => ({
  ID, employee_ID: EMP.sam, type_code, status_code,
  startDate, startDayPart_code, endDate, endDayPart_code, ...extra
});

export const ABSENCES = [
  // Volledige dag (extra fixture-geval, niet in §7)
  absence(ABS.samFullDay, TYPES.vacation, 'PENDING', '2026-11-12', 'FULL', '2026-11-12', 'FULL'),

  // Eén halve dag voormiddag — §7: "Sam, OTHER, Fri 9 Oct AM, PENDING, comment training, submitted 2 Oct"
  // TODO(ticket 145): type OTHER bestaat niet in de code; ADV gebruikt als bestaand type
  absence(ABS.samHalfDayAM, TYPES.adv, 'PENDING', '2026-10-09', 'FULL', '2026-10-09', 'AM',
    { comment: 'training', createdAt: '2026-10-02T09:00:00Z' }),

  // Eén halve dag namiddag (extra fixture-geval)
  absence(ABS.samHalfDayPM, TYPES.adv, 'PENDING', '2026-10-26', 'PM', '2026-10-26', 'FULL'),

  // Meerdere dagen, halve eerste dag — §7: "Sam, STATUTORY, Wed 14 Oct PM – Fri 16 Oct, PENDING, submitted 6 Oct"
  absence(ABS.samMultiHalfStart, TYPES.vacation, 'PENDING', '2026-10-14', 'PM', '2026-10-16', 'FULL',
    { createdAt: '2026-10-06T09:00:00Z' }),

  // Meerdere dagen, halve eerste én laatste dag (extra fixture-geval): wo 21 PM – vr 23 AM
  absence(ABS.samMultiHalfBoth, TYPES.vacation, 'PENDING', '2026-10-21', 'PM', '2026-10-23', 'AM'),

  // Periode over een weekend (extra fixture-geval): vr 30 okt – di 3 nov = vr, ma, di
  absence(ABS.samOverWeekend, TYPES.vacation, 'PENDING', '2026-10-30', 'FULL', '2026-11-03', 'FULL'),

  // Ziekte van één dag: geen attest nodig → PENDING (extra fixture-geval op "vandaag" = di 6 okt)
  absence(ABS.samSickOneDay, TYPES.sick, 'PENDING', '2026-10-06', 'FULL', '2026-10-06', 'FULL'),

  // Ziekte van meerdere dagen zonder attest — §7: "Sam, SICK, Mon 28 – Tue 29 Sep, INCOMPLETE, geen attest"
  // TODO(ticket 145): status_code 'INCOMPLETE' bestaat nog niet; nu als PENDING opgeslagen
  absence(ABS.samSickNoCertificate, TYPES.sick, 'PENDING', '2026-09-28', 'FULL', '2026-09-29', 'FULL'),

  // Ziekte van meerdere dagen met attest — §7: "Sam, SICK, Mon 21 – Tue 22 Sep, APPROVED, met attest"
  // Bijlage via de velden attachment/attachmentType/attachmentName op Absences (sinds main ad80171).
  // TODO(ticket 145): CLAUDE.md §6.1 verwacht een aparte entiteit Attachment { absence, fileName, mediaType, content, uploadedAt }
  absence(ABS.samSickWithCertificate, TYPES.sick, 'APPROVED', '2026-09-21', 'FULL', '2026-09-22', 'FULL',
    { attachment: CERTIFICATE_PDF, attachmentType: 'application/pdf', attachmentName: 'medical-certificate.pdf' }),

  // APPROVED-aanvraag om te wijzigen of te annuleren — §7: "Sam, STATUTORY, Wed 7 Oct PM – Thu 8 Oct, APPROVED, approved 29 Sep"
  // TODO(ticket 145): decidedBy 'karen.dubois@example.test', decidedAt '2026-09-29T…' bestaan nog niet.
  // TODO(ticket 145): requestChange → status_code 'CHANGE_PENDING' met changeType 'MODIFY' (pendingChange met
  //   nieuwe periode) of changeType 'CANCEL'; status CHANGE_PENDING en die velden bestaan nog niet.
  absence(ABS.samApprovedToChange, TYPES.vacation, 'APPROVED', '2026-10-07', 'PM', '2026-10-08', 'FULL'),

  // Afgewezen aanvraag — §7: "Sam, STATUTORY, Mon 31 Aug – Fri 4 Sep, REJECTED, reden release week"
  // TODO(ticket 145): rejectReason 'release week', decidedBy, decidedAt bestaan nog niet
  absence(ABS.samRejected, TYPES.vacation, 'REJECTED', '2026-08-31', 'FULL', '2026-09-04', 'FULL')

  // TODO(ticket 145): hrNote (registerOnBehalf door HR) bestaat nog niet
];

// TODO(ticket 145): LeaveCounter en LeaveBalance bestaan nog niet. Mock-saldi 2026 voor Sam uit §7:
//   STATUTORY: total 20, used 10, pending 2.5 → 7.5 over
//   ADV:       total 12, used 4,  pending 0   → 8 over

export async function loadFixture() {
  const { Employees, AbsenceTypes, ApprovalStatuses, DayParts, Absences } = cds.entities('teamapp');

  await UPSERT.into(ApprovalStatuses).entries(
    { code: 'DRAFT', name: 'Draft' },
    { code: 'PENDING', name: 'Pending' },
    { code: 'APPROVED', name: 'Approved' },
    { code: 'REJECTED', name: 'Rejected' },
    { code: 'WITHDRAWN', name: 'Withdrawn' }
  );
  await UPSERT.into(DayParts).entries(
    { code: 'FULL', name: 'Full day' },
    { code: 'AM', name: 'Morning' },
    { code: 'PM', name: 'Afternoon' }
  );
  await UPSERT.into(AbsenceTypes).entries(
    { code: TYPES.vacation, name: 'Vacation', requestable: true, needsApproval: true, hasBalance: true,
      requiresAdvance: true, canRegisterAfterwards: false, minNoticeDays: 7, maxDaysPerYear: 20, carryOver: true },
    { code: TYPES.adv, name: 'ADV', requestable: true, needsApproval: true, hasBalance: true,
      requiresAdvance: false, canRegisterAfterwards: false, minNoticeDays: 0, maxDaysPerYear: null,
      maxDaysPerQuarter: 3, carryOver: false },
    { code: TYPES.sick, name: 'Sick leave', requestable: true, needsApproval: false, hasBalance: false,
      requiresAdvance: false, canRegisterAfterwards: true, minNoticeDays: 0, certificateAfterDays: 1,
      reportWithinDays: 1, carryOver: false }
  );
  await INSERT.into(Employees).entries(
    { ID: EMP.sam, userId: USERS.sam, firstName: 'Sam', lastName: 'Peeters', email: USERS.sam, role_code: 'EMPLOYEE' },
    { ID: EMP.karen, userId: USERS.karen, firstName: 'Karen', lastName: 'Dubois', email: USERS.karen, role_code: 'HR' },
    // Lead dient eigen afwezigheden in (IND-10)
    { ID: EMP.nora, userId: USERS.nora, firstName: 'Nora', lastName: 'Vermeulen', email: USERS.nora, role_code: 'LEAD' }
  );
  await INSERT.into(Absences).entries(ABSENCES);
}

// Elke request geeft de response terug, ook bij 4xx/5xx, zodat we de status kunnen controleren
export const as = (user) => ({ auth: { username: user, password: '' }, validateStatus: () => true });
