import cds from '@sap/cds';

// Testfixture voor ticket 142. Bewust los van db/data: die seeddata verandert nog.
// userId = login van de mocked user in package.json → cds.requires.[test].auth.users

export const USERS = {
  sam: 'sam.peeters@example.test',
  lotte: 'lotte.janssens@example.test',
  nora: 'nora.vermeulen@example.test',
  karen: 'karen.dubois@example.test',
  bram: 'bram.peeters@example.test'
};

export const EMP = {
  sam: 'e0000000-0000-0000-0000-000000000001',
  lotte: 'e0000000-0000-0000-0000-000000000002',
  nora: 'e0000000-0000-0000-0000-000000000003',
  karen: 'e0000000-0000-0000-0000-000000000004'
  // Bram (Admin) heeft bewust geen Employee-rij
};

export const TYPE = 'RAT_LEAVE';

export const ABS = {
  samPending: 'a1000000-0000-0000-0000-000000000001',
  samApproved: 'a1000000-0000-0000-0000-000000000002',
  lottePending: 'a1000000-0000-0000-0000-000000000003',
  lotteApproved: 'a1000000-0000-0000-0000-000000000004',
  noraPending: 'a1000000-0000-0000-0000-000000000005',
  karenPending: 'a1000000-0000-0000-0000-000000000006'
};

const absence = (ID, employee_ID, status_code, startDate, endDate, comment) => ({
  ID, employee_ID, type_code: TYPE, status_code, startDate, endDate,
  startDayPart_code: 'FULL', endDayPart_code: 'FULL', comment
});

export async function loadFixture() {
  const { Employees, AbsenceTypes, ApprovalStatuses, Absences } = cds.entities('teamapp');

  await UPSERT.into(ApprovalStatuses).entries(
    { code: 'PENDING', name: 'Pending' },
    { code: 'APPROVED', name: 'Approved' },
    { code: 'REJECTED', name: 'Rejected' }
  );
  await UPSERT.into(AbsenceTypes).entries({
    code: TYPE, name: 'Role access test leave', requestable: true,
    needsApproval: true, canRegisterAfterwards: false
  });
  await INSERT.into(Employees).entries(
    // Nora is teamlead van Sam en Lotte (CLAUDE.md §7); Karen valt buiten haar team
    { ID: EMP.sam, userId: USERS.sam, firstName: 'Sam', lastName: 'Peeters', email: USERS.sam, role_code: 'EMPLOYEE', teamLeadUserId: USERS.nora },
    { ID: EMP.lotte, userId: USERS.lotte, firstName: 'Lotte', lastName: 'Janssens', email: USERS.lotte, role_code: 'EMPLOYEE', teamLeadUserId: USERS.nora },
    { ID: EMP.nora, userId: USERS.nora, firstName: 'Nora', lastName: 'Vermeulen', email: USERS.nora, role_code: 'LEAD' },
    { ID: EMP.karen, userId: USERS.karen, firstName: 'Karen', lastName: 'Dubois', email: USERS.karen, role_code: 'HR' }
  );
  await INSERT.into(Absences).entries(
    absence(ABS.samPending, EMP.sam, 'PENDING', '2026-11-16', '2026-11-17', 'sam pending'),
    absence(ABS.samApproved, EMP.sam, 'APPROVED', '2026-11-02', '2026-11-03', 'sam approved'),
    absence(ABS.lottePending, EMP.lotte, 'PENDING', '2026-11-18', '2026-11-18', 'lotte private reason'),
    absence(ABS.lotteApproved, EMP.lotte, 'APPROVED', '2026-11-04', '2026-11-04', 'lotte approved'),
    absence(ABS.noraPending, EMP.nora, 'PENDING', '2026-11-23', '2026-11-23', 'nora pending'),
    absence(ABS.karenPending, EMP.karen, 'PENDING', '2026-11-25', '2026-11-25', 'karen pending')
  );
}

// Elke request geeft de response terug, ook bij 4xx/5xx, zodat we de status kunnen controleren
export const as = (user) => ({ auth: { username: user, password: '' }, validateStatus: () => true });
