import cds from '@sap/cds';
import { HR_MAY_COMPLETE, todayIso } from './lib/incomplete-absence.js';
import { findHRAbsenceConflicts } from './lib/hr-absence-conflicts.js';
import { countDays, isWorkday, nextWorkday, previousWorkday, WorkCalendarService } from './lib/workdays.js';
import { balanceQuarter, leaveBalances } from './lib/leave-balances.js';

function userIdentifiers(user) {
  return [user.id, user.attr?.email].filter(Boolean);
}

function addWhere(query, expression) {
  const existing = query.SELECT.where;
  query.SELECT.where = existing?.length
    ? [...existing, 'and', ...expression]
    : expression;
}

// Bewust in kalenderdagen (ziekte loopt door in het weekend) en vanaf certificateAfterDays zelf:
// SICK = 1, dus ook één ziektedag vraagt een attest (beslist 5 dec 2026)
function certificateRequired(type, absence) {
  if (!type.certificateAfterDays) return false;
  const start = new Date(absence.startDate + 'T00:00:00Z');
  const end = new Date(absence.endDate + 'T00:00:00Z');
  const days = Math.floor((end - start) / 86400000) + 1;
  return days >= type.certificateAfterDays;
}

const allowsAttachment = type => type.code === 'SICK' || !!type.certificateAfterDays;

const HR_CORRECTABLE = ['PENDING', 'INCOMPLETE', 'APPROVED'];
const CHANGE_COLUMNS = ['changeKind', 'requestedStartDate', 'requestedEndDate', 'requestedStartDayPart', 'requestedEndDayPart'];
const REVISION_FIELDS = {
  typeCode: 'type_code', statusCode: 'status_code', startDate: 'startDate', endDate: 'endDate',
  startDayPart: 'startDayPart_code', endDayPart: 'endDayPart_code', knownUntil: 'knownUntil',
  comment: 'comment', hrNote: 'hrNote', rejectReason: 'rejectReason',
  ...Object.fromEntries([...CHANGE_COLUMNS, 'changeDecisionReason'].map(column => [column, column]))
};
const revisionColumns = Object.values(REVISION_FIELDS);

function revision(absence) {
  return absence && Object.fromEntries(Object.entries(REVISION_FIELDS)
    .map(([key, column]) => [key, absence[column] ?? null]));
}

function revisionValues(side, values) {
  return Object.fromEntries(Object.entries(values || {}).map(([field, value]) => [`${side}_${field}`, value]));
}

function isCalendarDate(value) {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function timestamp(value) {
  return value ? new Date(value).getTime() : null;
}

function hrPeriod(req, { startDate, endDate, startDayPart = 'FULL', endDayPart = 'FULL' } = req.data) {
  if (!isCalendarDate(startDate) || !isCalendarDate(endDate)) return req.reject(400, 'HR_ABSENCE_DATES_REQUIRED');
  if (endDate < startDate) return req.reject(400, 'END_BEFORE_START');
  if (!['FULL', 'PM'].includes(startDayPart) || !['FULL', 'AM'].includes(endDayPart)
    || (startDate === endDate && startDayPart === 'PM' && endDayPart === 'AM')) {
    return req.reject(400, 'HR_ABSENCE_DAY_PART_INVALID');
  }
  return { startDate, endDate, startDayPart_code: startDayPart, endDayPart_code: endDayPart };
}

function hrAbsenceFields(req) {
  const period = hrPeriod(req);
  const { type } = req.data;
  const hrNote = req.data.hrNote?.trim();
  if (!type) return req.reject(400, 'TYPE_REQUIRED');
  if (!hrNote || hrNote.length > 500) return req.reject(400, 'HR_ABSENCE_NOTE_REQUIRED');
  return { ...period, type_code: type, hrNote };
}

// Actieve toewijzing (vandaag) in een actief team dat de lead zelf beheert (D20: nooit
// vertrouwen op employee_ID van de client zonder deze controle)
async function isMemberOfLeadTeam(leadID, employeeID) {
  const { TeamAssignments } = cds.entities('teamapp');
  const today = todayIso();
  const row = await SELECT.one.from(TeamAssignments).columns('ID').where`
    employee_ID = ${employeeID} and team.owner_ID = ${leadID} and team.status = 'ACTIVE'
    and startDate <= ${today} and endDate >= ${today}
    and (endedAt is null or endedAt > ${today})`;
  return !!row;
}

// Wat een lead over een registratie te zien krijgt: nooit type, comment of bijlage.
// Bevestigen is enkel nodig op een werkdag, en enkel als knownUntil vóór vandaag ligt.
function toRegistration(a, employee) {
  const today = todayIso();
  const confirmableToday = isWorkday(today);
  return {
    ID: a.ID,
    employeeID: a.employee_ID,
    employeeName: employee
      ? [employee.firstName, employee.lastName].filter(Boolean).join(' ') || employee.userId
      : null,
    status: a.status_code,
    startDate: a.startDate,
    startDayPart: a.startDayPart_code,
    endDate: a.endDate ?? null,
    knownUntil: a.knownUntil,
    openEnded: !!a.openEnded,
    needsConfirmation: confirmableToday && !!(a.openEnded && !a.endDate && a.knownUntil < today),
    confirmableToday
  };
}

export default class AbsenceService extends WorkCalendarService {
  init() {
    const { Absences, AbsenceTypes, Employees } = this.entities;
    const db = () => cds.entities('teamapp');
    const currentEmployee = (req) => SELECT.one.from(db().Employees).where({ userId: { in: userIdentifiers(req.user) } });
    const priorUpdates = new WeakMap();
    const loadForDecision = (ID) => SELECT.one.from(db().Absences, ID)
      .columns('employee_ID', ...revisionColumns, 'modifiedAt');
    const audit = async (ID, event, previous, updated) => {
      const before = revision(previous);
      const after = revision(updated);
      if (before && Object.keys(after).every(key => before[key] === after[key])) return;
      await INSERT.into(db().AbsenceChanges).entries({
        absence_ID: ID, event, ...revisionValues('previous', before), ...revisionValues('current', after)
      });
    };

    this.on('hrAbsenceConflicts', (req) => {
      const { employeeID, absenceID } = req.data;
      if (!employeeID) return req.reject(400, 'HR_ABSENCE_EMPLOYEE_REQUIRED');
      return findHRAbsenceConflicts(db(), employeeID, hrPeriod(req), absenceID);
    });

    this.on('myRejectionReason', async (req) => {
      const employee = await currentEmployee(req);
      if (!employee || !req.data.absenceID) return req.reject(404, 'HR_ABSENCE_NOT_FOUND');
      const row = await SELECT.one.from(db().Absences).columns('rejectReason')
        .where({ ID: req.data.absenceID, employee_ID: employee.ID, status_code: 'REJECTED' });
      if (!row) return req.reject(404, 'HR_ABSENCE_NOT_FOUND');
      return row.rejectReason;
    });

    this.on('requestAbsenceChange', async (req) => {
      const { absenceID, expectedModifiedAt, kind } = req.data;
      if (!absenceID || !['MODIFY', 'CANCEL'].includes(kind)) return req.reject(400, 'ABSENCE_CHANGE_INVALID');
      const employee = await currentEmployee(req);
      const current = await loadForDecision(absenceID);
      if (!employee || current?.employee_ID !== employee.ID) return req.reject(404, 'HR_ABSENCE_NOT_FOUND');
      if (current.status_code !== 'APPROVED' || current.changeKind) return req.reject(409, 'HR_ABSENCE_STATUS_NOT_EDITABLE');
      if (timestamp(current.modifiedAt) !== timestamp(expectedModifiedAt)) return req.reject(409, 'HR_ABSENCE_CHANGED');
      const changes = { changeKind: kind, changeDecisionReason: null };
      if (kind === 'MODIFY') {
        const period = hrPeriod(req);
        if (!countDays(period)) return req.reject(400, 'ABSENCE_WORKDAY_REQUIRED');
        if (Object.entries(period).every(([field, value]) => current[field] === value)) {
          return req.reject(400, 'ABSENCE_CHANGE_INVALID');
        }
        const type = await SELECT.one.from(db().AbsenceTypes, current.type_code);
        if (type && certificateRequired(type, period)) {
          const certificate = await SELECT.one.from(db().Absences).columns('ID')
            .where`ID = ${absenceID} and attachment is not null`;
          if (!certificate) return req.reject(400, 'ABSENCE_CHANGE_CERTIFICATE_REQUIRED');
        }
        Object.assign(changes, {
          requestedStartDate: period.startDate, requestedEndDate: period.endDate,
          requestedStartDayPart: period.startDayPart_code, requestedEndDayPart: period.endDayPart_code
        });
      }
      const updated = await UPDATE(db().Absences).set(changes)
        .where({ ID: absenceID, status_code: 'APPROVED', changeKind: null, modifiedAt: current.modifiedAt ?? null });
      if (!updated) return req.reject(409, 'HR_ABSENCE_CHANGED');
      await audit(absenceID, 'CHANGE_REQUESTED', current, { ...current, ...changes });
    });

    this.on('decideAbsence', async (req) => {
      const { absenceID, expectedModifiedAt, approve } = req.data;
      const reason = req.data.reason?.trim();
      if (!absenceID || typeof approve !== 'boolean') return req.reject(400, 'HR_ABSENCE_REQUIRED');
      if (!approve && (!reason || reason.length > 500)) return req.reject(400, 'HR_REJECTION_REASON_REQUIRED');
      const current = await loadForDecision(absenceID);
      if (!current) return req.reject(404, 'HR_ABSENCE_NOT_FOUND');
      const changePending = current.status_code === 'APPROVED' && current.changeKind;
      if (current.status_code !== 'PENDING' && !changePending) return req.reject(409, 'HR_ABSENCE_ALREADY_DECIDED');
      if (timestamp(current.modifiedAt) !== timestamp(expectedModifiedAt)) return req.reject(409, 'HR_ABSENCE_CHANGED');
      const changes = changePending
        ? { ...Object.fromEntries(CHANGE_COLUMNS.map(column => [column, null])), changeDecisionReason: approve ? null : reason }
        : { status_code: approve ? 'APPROVED' : 'REJECTED', rejectReason: approve ? null : reason };
      if (approve && changePending) {
        if (current.changeKind === 'CANCEL') changes.status_code = 'CANCELLED';
        else Object.assign(changes, {
          startDate: current.requestedStartDate, endDate: current.requestedEndDate,
          startDayPart_code: current.requestedStartDayPart, endDayPart_code: current.requestedEndDayPart
        });
      }
      if (approve && (!(changes.endDate ?? current.endDate) || !current.type_code)) {
        return req.reject(400, 'HR_ABSENCE_DATES_REQUIRED');
      }
      const updated = await UPDATE(db().Absences).set(changes)
        .where({ ID: absenceID, modifiedAt: current.modifiedAt ?? null, status_code: current.status_code, changeKind: current.changeKind ?? null });
      if (!updated) return req.reject(409, 'HR_ABSENCE_CHANGED');
      const event = changePending ? (approve ? 'CHANGE_APPROVED' : 'CHANGE_REJECTED') : 'DECISION';
      await audit(absenceID, event, current, { ...current, ...changes });
    });

    this.on('recordRejectionReason', async (req) => {
      const { absenceID, expectedModifiedAt } = req.data;
      const rejectReason = req.data.reason?.trim();
      if (!absenceID) return req.reject(400, 'HR_ABSENCE_REQUIRED');
      if (!rejectReason || rejectReason.length > 500) return req.reject(400, 'HR_REJECTION_REASON_REQUIRED');
      const current = await SELECT.one.from(db().Absences, absenceID).columns(...revisionColumns, 'modifiedAt');
      if (!current) return req.reject(404, 'HR_ABSENCE_NOT_FOUND');
      if (current.status_code !== 'REJECTED') return req.reject(409, 'HR_ABSENCE_STATUS_NOT_EDITABLE');
      if (timestamp(current.modifiedAt) !== timestamp(expectedModifiedAt)) return req.reject(409, 'HR_ABSENCE_CHANGED');
      if (current.rejectReason === rejectReason) return;

      const updated = await UPDATE(db().Absences).set({ rejectReason })
        .where({ ID: absenceID, modifiedAt: current.modifiedAt ?? null, status_code: 'REJECTED' });
      if (!updated) return req.reject(409, 'HR_ABSENCE_CHANGED');
      await audit(absenceID, 'REASON_UPDATED', current, { ...current, rejectReason });
    });

    this.on('registerOnBehalf', async (req) => {
      const { employeeID, registrationID } = req.data;
      if (!employeeID) return req.reject(400, 'HR_ABSENCE_EMPLOYEE_REQUIRED');
      const fields = hrAbsenceFields(req);
      if (registrationID) {
        const previous = await SELECT.one.from(db().Absences, registrationID)
          .columns('employee_ID', 'status_code', 'createdBy', ...Object.keys(fields));
        if (previous) {
          const matches = previous.employee_ID === employeeID && previous.status_code === 'APPROVED'
            && previous.createdBy === req.user.id && Object.entries(fields).every(([key, value]) => previous[key] === value);
          if (matches) return registrationID;
          return req.reject(409, 'HR_ABSENCE_REGISTRATION_CONFLICT');
        }
      }
      const employee = await SELECT.one.from(db().Employees, employeeID).columns('ID');
      if (!employee) return req.reject(404, 'HR_ABSENCE_EMPLOYEE_NOT_FOUND');
      const type = await SELECT.one.from(AbsenceTypes, fields.type_code).columns('requestable');
      if (!type?.requestable) return req.reject(400, 'TYPE_NOT_ALLOWED');

      const ID = registrationID || cds.utils.uuid();
      const absence = { ...fields, ID, employee_ID: employeeID, status_code: 'APPROVED' };
      await INSERT.into(db().Absences).entries(absence);
      await audit(ID, 'REGISTERED', null, absence);
      return ID;
    });

    this.on('correctAbsence', async (req) => {
      const { absenceID, expectedModifiedAt } = req.data;
      if (!absenceID) return req.reject(400, 'HR_ABSENCE_REQUIRED');
      const fields = hrAbsenceFields(req);
      const current = await SELECT.one.from(db().Absences, absenceID)
        .columns(...revisionColumns, 'modifiedAt', 'registeredBy_ID');
      if (!current) return req.reject(404, 'HR_ABSENCE_NOT_FOUND');
      if (!HR_CORRECTABLE.includes(current.status_code)) return req.reject(409, 'HR_ABSENCE_STATUS_NOT_EDITABLE');
      if (current.changeKind) return req.reject(409, 'HR_ABSENCE_STATUS_NOT_EDITABLE');
      if (timestamp(current.modifiedAt) !== timestamp(expectedModifiedAt)) {
        return req.reject(409, 'HR_ABSENCE_CHANGED');
      }
      const type = await SELECT.one.from(AbsenceTypes, fields.type_code);
      if (!type?.requestable) return req.reject(400, 'TYPE_NOT_ALLOWED');

      const changes = { ...fields, openEnded: false };
      if (current.registeredBy_ID) changes.knownUntil = fields.endDate;
      if (current.status_code === 'INCOMPLETE') {
        const needsCertificate = certificateRequired(type, fields)
          && !await SELECT.one.from(db().Absences).columns('ID').where`ID = ${absenceID} and attachment is not null`;
        changes.status_code = needsCertificate ? 'DRAFT' : 'PENDING';
      }
      const updated = await UPDATE(db().Absences).set(changes)
        .where({ ID: absenceID, modifiedAt: current.modifiedAt ?? null, status_code: current.status_code });
      if (!updated) return req.reject(409, 'HR_ABSENCE_CHANGED');
      await audit(absenceID, 'CORRECTED', current, { ...current, ...changes });
    });

    this.before('DELETE', Absences, (req) => {
      if (!req.user.is('HR') && !req.user.is('Admin')) {
        return req.reject(403, 'Absence deletion is not available');
      }
    });

    // Calculate the number of days when reading
    this.after('READ', Absences, (rows) => {
      for (const a of [].concat(rows || [])) a.days = countDays(a);
    });

    this.before('READ', Absences, async (req) => {
      if (req.user.is('HR') || req.user.is('Admin')) return;

      const identifiers = userIdentifiers(req.user);
      const employee = await SELECT.one.from(Employees).where({
        userId: { in: identifiers }
      });
      if (!employee) return req.reject(403, 'No employee linked to this user');

      addWhere(req.query, [{ ref: ['employee_ID'] }, '=', { val: employee.ID }]);
    });

    // Employees only see themselves, leads themselves and their team members (D18)
    this.before('READ', Employees, async (req) => {
      if (req.user.is('HR') || req.user.is('Admin')) return;

      const employee = await SELECT.one.from(Employees).where({
        userId: { in: userIdentifiers(req.user) }
      });
      if (!employee) return req.reject(403, 'No employee linked to this user');

      const ownEmployee = [{ ref: ['ID'] }, '=', { val: employee.ID }];
      if (!req.user.is('LeadEmployee')) {
        addWhere(req.query, ownEmployee);
        return;
      }

      addWhere(req.query, [{
        xpr: [
          ...ownEmployee,
          'or',
          { ref: ['teamLeadUserId'] }, '=', { val: employee.userId }
        ]
      }]);
    });

    // Validation and defaults on submit
    this.before('CREATE', Absences, async (req) => {
      const { startDate, endDate, type_code } = req.data;
      if ([...CHANGE_COLUMNS, 'changeDecisionReason'].some(column => Object.hasOwn(req.data, column))) {
        return req.reject(400, 'ABSENCE_CHANGE_INVALID');
      }

      if (!startDate) return req.error(400, 'START_DATE_REQUIRED', 'startDate');
      if (!endDate) return req.error(400, 'END_DATE_REQUIRED', 'endDate');
      if (!type_code) return req.error(400, 'TYPE_REQUIRED', 'type_code');
      if (endDate < startDate) return req.error(400, 'END_BEFORE_START', 'endDate');
      const period = hrPeriod(req, { startDate, endDate, startDayPart: req.data.startDayPart_code,
        endDayPart: req.data.endDayPart_code });
      if (type_code !== 'SICK' && !countDays(period)) return req.reject(400, 'ABSENCE_WORKDAY_REQUIRED');

      const type = await SELECT.one.from(AbsenceTypes).where({ code: type_code });
      if (!type || !type.requestable) return req.error(400, 'TYPE_NOT_ALLOWED', 'type_code');
      if (!allowsAttachment(type) && req.data.attachment) {
        return req.error(400, 'ATTACHMENT_NOT_ALLOWED', 'attachment');
      }

      // Rule comes from the data: may this type be registered afterwards?
      const today = todayIso();
      if (startDate < today && !type.canRegisterAfterwards) {
        return req.error(400, 'PAST_NOT_ALLOWED', 'startDate');
      }

      const reportingWindow = type.reportWithinDays;
      if (reportingWindow != null) {
        const limit = new Date(today + 'T00:00:00Z');
        limit.setUTCDate(limit.getUTCDate() - reportingWindow);
        if (startDate < limit.toISOString().slice(0, 10)) {
          return req.error(400, 'REPORTING_WINDOW_EXPIRED', 'startDate', [reportingWindow]);
        }
      }

      const employee = await SELECT.one.from(Employees).where({
        userId: { in: userIdentifiers(req.user) }
      });
      if (!employee) return req.reject(403, 'No employee linked to this user');

      req.data.employee_ID = employee.ID;
      req.data.status_code = certificateRequired(type, req.data) && !req.data.attachment
        ? 'DRAFT'
        : 'PENDING';
    });

    this.before('UPDATE', Absences, async (req) => {
      if ([...CHANGE_COLUMNS, 'changeDecisionReason'].some(column => Object.hasOwn(req.data, column))) {
        return req.reject(400, 'ABSENCE_CHANGE_INVALID');
      }
      if (req.user.is('HR') || req.user.is('Admin')) {
        const next = req.data.status_code;
        if (next === 'REJECTED') return req.reject(400, 'HR_REJECTION_REASON_REQUIRED');
        if (!revisionColumns.some(column => Object.hasOwn(req.data, column))) return;
        const current = await SELECT.one.from(db().Absences, req.data.ID)
          .columns(...revisionColumns, 'modifiedAt');
        if (!current) return req.reject(404, 'Absence not found');
        if (current.changeKind || current.status_code === 'CANCELLED' || next === 'CANCELLED') {
          return req.reject(409, 'HR_ABSENCE_STATUS_NOT_EDITABLE');
        }
        // Ingetrokken door de employee: afgesloten, HR kan niet meer beslissen
        if (next && current.status_code === 'WITHDRAWN') {
          return req.reject(409, 'A withdrawn absence cannot be changed');
        }
        // Een lead-registratie moet eerst aangevuld worden (employee of HR)
        if (current.status_code === 'INCOMPLETE' && next === 'APPROVED') {
          return req.reject(409, 'An incomplete absence cannot be approved');
        }
        // PENDING en APPROVED vereisen altijd een einddatum en een type
        if (next === 'PENDING' || next === 'APPROVED') {
          const endDate = 'endDate' in req.data ? req.data.endDate : current.endDate;
          const type = 'type_code' in req.data ? req.data.type_code : current.type_code;
          if (!endDate || !type) return req.reject(400, 'End date and type are required');
        }
        req.query.where({ modifiedAt: current.modifiedAt ?? null });
        priorUpdates.set(req, current);
        return;
      }

      const absence = await loadForDecision(req.data.ID);
      if (!absence) return req.reject(404, 'Absence not found');
      const employee = await SELECT.one.from(Employees).where({
        userId: { in: userIdentifiers(req.user) }
      });
      if (!employee || absence.employee_ID !== employee.ID) {
        return req.reject(403, 'You can only update your own absence');
      }
      if (absence.status_code === 'PENDING') {
        const allowed = ['ID', 'startDate', 'endDate', 'startDayPart_code', 'endDayPart_code', 'comment'];
        if (Object.keys(req.data).some(field => !allowed.includes(field))) {
          return req.reject(400, 'ABSENCE_CHANGE_INVALID');
        }
        const updated = { ...absence, ...req.data };
        const period = hrPeriod(req, { ...updated, startDayPart: updated.startDayPart_code, endDayPart: updated.endDayPart_code });
        if (absence.type_code !== 'SICK' && !countDays(period)) return req.reject(400, 'ABSENCE_WORKDAY_REQUIRED');
        const type = await SELECT.one.from(db().AbsenceTypes, absence.type_code);
        if (type && period.startDate !== absence.startDate && period.startDate < todayIso() && !type.canRegisterAfterwards) {
          return req.reject(400, 'PAST_NOT_ALLOWED');
        }
        if (type && certificateRequired(type, period)) {
          const certificate = await SELECT.one.from(db().Absences).columns('ID')
            .where`ID = ${req.data.ID} and attachment is not null`;
          if (!certificate) return req.reject(400, 'ABSENCE_CHANGE_CERTIFICATE_REQUIRED');
        }
        req.query.where({ status_code: 'PENDING', modifiedAt: absence.modifiedAt ?? null });
        priorUpdates.set(req, absence);
        return;
      }
      if (absence.status_code !== 'DRAFT') {
        return req.reject(403, 'Only incomplete absences waiting for a certificate can be updated');
      }

      const editable = new Set(['ID', 'attachment', 'attachmentType', 'attachmentName']);
      if (Object.keys(req.data).some((field) => !editable.has(field))) {
        return req.reject(400, 'Only the certificate can be changed on an incomplete absence');
      }
    });

    this.after('UPDATE', Absences, async (_result, req) => {
      const previous = priorUpdates.get(req);
      if (!previous) return;
      const current = await SELECT.one.from(db().Absences, req.data.ID).columns(...revisionColumns);
      if (!current) return;
      const statusChanged = current.status_code !== previous.status_code;
      if (statusChanged && current.rejectReason) {
        await UPDATE(db().Absences, req.data.ID).set({ rejectReason: null });
        current.rejectReason = null;
      }
      await audit(req.data.ID, statusChanged ? 'DECISION' : 'CORRECTED', previous, current);
    });

    this.on('submit', Absences, async (req) => {
      const ID = req.params[0]?.ID;
      const absence = await SELECT.one.from(Absences)
        .columns('ID', 'employee_ID', 'type_code', 'status_code', 'startDate', 'endDate', 'attachment')
        .where({ ID });
      if (!absence) return req.reject(404, 'Absence not found');
      if (absence.status_code !== 'DRAFT') return req.reject(409, 'Only incomplete absences waiting for a certificate can be sent to HR');

      const employee = await SELECT.one.from(Employees).where({
        userId: { in: userIdentifiers(req.user) }
      });
      if (!employee || absence.employee_ID !== employee.ID) {
        return req.reject(403, 'You can only submit your own absence');
      }

      const type = await SELECT.one.from(AbsenceTypes).where({ code: absence.type_code });
      if (certificateRequired(type, absence) && !absence.attachment) {
        return req.reject(400, 'A medical certificate is required before submitting this absence');
      }
      await UPDATE(Absences).set({ status_code: 'PENDING' }).where({ ID });
    });

    // Employee trekt een eigen aanvraag in: PENDING, INCOMPLETE of DRAFT -> WITHDRAWN
    this.on('withdraw', Absences, async (req) => {
      const ID = req.params[0]?.ID;
      const absence = await SELECT.one.from(Absences)
        .columns('ID', 'employee_ID', 'status_code')
        .where({ ID });
      if (!absence) return req.reject(404, 'Absence not found');

      const employee = await SELECT.one.from(Employees).where({
        userId: { in: userIdentifiers(req.user) }
      });
      if (!employee || absence.employee_ID !== employee.ID) {
        return req.reject(403, 'You can only withdraw your own absence');
      }
      if (!['PENDING', 'INCOMPLETE', 'DRAFT'].includes(absence.status_code)) {
        return req.reject(409, 'Only pending or incomplete absences can be withdrawn');
      }

      // status_code in de where: niet overschrijven als HR intussen besliste
      const updated = await UPDATE(Absences).set({ status_code: 'WITHDRAWN' }).where({ ID, status_code: absence.status_code });
      if (!updated) return req.reject(409, 'HR_ABSENCE_CHANGED');
    });

    // ---------- Registratie door een lead ----------


    // Gemeenschappelijk voor extendAbsence / closeAbsence
    const openAbsenceForLead = async (req) => {
      const lead = await currentEmployee(req);
      if (!lead) return req.reject(403, 'No employee linked to this user');
      const absence = await SELECT.one.from(db().Absences).where({ ID: req.data.absenceID });
      if (!absence) return req.reject(404, 'Absence not found');
      if (!await isMemberOfLeadTeam(lead.ID, absence.employee_ID)) {
        return req.reject(403, 'This employee is not in one of your active teams');
      }
      if (absence.status_code !== 'INCOMPLETE' || !absence.openEnded || absence.endDate) {
        return req.reject(409, 'Only open absences without an end date can be confirmed');
      }
      return absence;
    };

    const registrationResult = async (ID) => {
      const absence = await SELECT.one.from(db().Absences).where({ ID });
      const employee = await SELECT.one.from(db().Employees).where({ ID: absence.employee_ID });
      return toRegistration(absence, employee);
    };

    this.on('registerForMember', async (req) => {
      const { employeeID, startDate, endDate, comment } = req.data;
      // Een lead kiest geen dagdeel: altijd volledige dagen. Dagdelen van de client worden genegeerd;
      // de employee of HR past ze aan bij het aanvullen (completeAbsence / correctAbsence).
      const startDayPart = 'FULL';
      const endDayPart = 'FULL';

      if (!employeeID) return req.reject(400, 'Select a team member');
      if (!startDate) return req.reject(400, 'Start date is required');
      if (!isWorkday(startDate)) return req.error(400, 'START_ON_WEEKEND', 'startDate');
      if (endDate && !isWorkday(endDate)) return req.error(400, 'END_ON_WEEKEND', 'endDate');
      if (endDate && endDate < startDate) return req.reject(400, 'End date cannot be before start date');
      // De duur volgt enkel uit de einddatum (een eventuele "duration" van de client wordt genegeerd):
      // leeg = einde onbekend (open, de lead bevestigt per dag); ingevuld = bekend einde (= startdag: één dag)
      const openEnded = !endDate;
      const end = endDate || null;

      const lead = await currentEmployee(req);
      if (!lead) return req.reject(403, 'No employee linked to this user');
      if (!await isMemberOfLeadTeam(lead.ID, employeeID)) {
        return req.reject(403, 'This employee is not in one of your active teams');
      }

      const ID = cds.utils.uuid();
      await INSERT.into(db().Absences).entries({
        ID,
        employee_ID: employeeID,
        registeredBy_ID: lead.ID,
        // TODO(open vraag): ook met een bekend einde blijft het INCOMPLETE tot de employee het type kiest
        //   (teambeslissing: PENDING vereist een type).
        status_code: 'INCOMPLETE',
        startDate,
        startDayPart_code: startDayPart,
        endDate: end,
        endDayPart_code: endDayPart,
        // Bekend einde: de lead bevestigt de hele periode; anders enkel de startdag
        knownUntil: end || startDate,
        openEnded,
        comment: comment || null
      });
      return registrationResult(ID);
    });

    this.on('extendAbsence', async (req) => {
      const absence = await openAbsenceForLead(req);
      if (!absence) return;
      // "Still absent": altijd de volgende werkdag (vrijdag → maandag), nooit een weekenddag
      await UPDATE(db().Absences)
        .set({ knownUntil: nextWorkday(absence.knownUntil) })
        .where({ ID: absence.ID });
      return registrationResult(absence.ID);
    });

    this.on('closeAbsence', async (req) => {
      const absence = await openAbsenceForLead(req);
      if (!absence) return;
      // "Back at work": einddatum nooit in het weekend → laatste werkdag ervoor (niet vóór de start)
      let endDate = isWorkday(absence.knownUntil) ? absence.knownUntil : previousWorkday(absence.knownUntil);
      if (endDate < absence.startDate) endDate = absence.startDate;
      await UPDATE(db().Absences)
        .set({ endDate, endDayPart_code: 'FULL', openEnded: false })
        .where({ ID: absence.ID });
      return registrationResult(absence.ID);
    });

    this.on('openRegistrations', async (req) => {
      const lead = await currentEmployee(req);
      if (!lead) return req.reject(403, 'No employee linked to this user');
      const { TeamAssignments } = db();
      const today = todayIso();
      const members = await SELECT.from(TeamAssignments).columns('employee_ID').where`
        team.owner_ID = ${lead.ID} and team.status = 'ACTIVE'
        and startDate <= ${today} and endDate >= ${today}
        and (endedAt is null or endedAt > ${today})`;
      const ids = [...new Set(members.map((m) => m.employee_ID))];
      if (!ids.length) return [];

      const absences = await SELECT.from(db().Absences).where({
        employee_ID: { in: ids }, status_code: 'INCOMPLETE', openEnded: true, endDate: null
      }).orderBy('knownUntil');
      const employees = await SELECT.from(db().Employees).where({ ID: { in: ids } });
      const byId = new Map(employees.map((e) => [e.ID, e]));
      return absences.map((a) => toRegistration(a, byId.get(a.employee_ID)));
    });

    this.on('completeAbsence', async (req) => {
      const { absenceID, endDate, type, comment, attachment, attachmentType, attachmentName } = req.data;
      const endDayPart = req.data.endDayPart || 'FULL';

      const absence = await SELECT.one.from(db().Absences).where({ ID: absenceID });
      // Eerste dag: de lead registreert altijd een volledige dag; bij het aanvullen mag dat namiddag worden
      const startDayPart = req.data.startDayPart || absence?.startDayPart_code || 'FULL';
      if (!absence) return req.reject(404, 'Absence not found');

      // HR_MAY_COMPLETE: open vraag, default ja (zie srv/lib/incomplete-absence.js)
      const completedByHR = HR_MAY_COMPLETE && req.user.is('HR');
      if (!completedByHR) {
        const me = await currentEmployee(req);
        if (!me || absence.employee_ID !== me.ID) {
          return req.reject(403, 'You can only complete your own absence');
        }
      }
      if (absence.status_code !== 'INCOMPLETE') return req.reject(409, 'Only incomplete absences can be completed');

      if (!endDate) return req.error(400, 'END_DATE_REQUIRED', 'endDate');
      if (!type) return req.error(400, 'TYPE_REQUIRED', 'type');
      if (endDate < absence.startDate) return req.error(400, 'END_BEFORE_START', 'endDate');
      if (!['FULL', 'AM'].includes(endDayPart)) return req.error(400, 'END_DAY_PART_INVALID', 'endDayPart');
      if (!['FULL', 'PM'].includes(startDayPart)
        || (endDate === absence.startDate && startDayPart === 'PM' && endDayPart === 'AM')) {
        return req.error(400, 'HR_ABSENCE_DAY_PART_INVALID', 'startDayPart');
      }

      const absenceType = await SELECT.one.from(AbsenceTypes).where({ code: type });
      if (!absenceType || !absenceType.requestable) return req.error(400, 'TYPE_NOT_ALLOWED', 'type');
      if (!allowsAttachment(absenceType) && attachment) return req.error(400, 'ATTACHMENT_NOT_ALLOWED', 'attachment');
      // Termijnregels (te laat, vooraf aanvragen) gelden hier niet: de lead registreerde op tijd.

      const changes = {
        startDayPart_code: startDayPart,
        endDate,
        endDayPart_code: endDayPart,
        type_code: type,
        openEnded: false
      };
      if (comment !== undefined && comment !== null) changes.comment = comment;
      if (attachment) Object.assign(changes, { attachment, attachmentType, attachmentName });
      // Zelfde attestregel als bij een gewone aanvraag (DRAFT tot het attest er is)
      changes.status_code = certificateRequired(absenceType, { ...absence, endDate }) && !attachment
        && !absence.attachment ? 'DRAFT' : 'PENDING';

      const updated = await UPDATE(db().Absences).set(changes)
        .where({ ID: absenceID, status_code: 'INCOMPLETE', modifiedAt: absence.modifiedAt ?? null });
      if (!updated) return req.reject(409, 'HR_ABSENCE_CHANGED');
      if (completedByHR) await audit(absenceID, 'CORRECTED', absence, { ...absence, ...changes });
      const result = await SELECT.one.from(Absences).where({ ID: absenceID });
      result.days = countDays(result);
      return result;
    });

    // ---------- Context bij een aanvraag voor HR (#422) ----------
    // Enkel informatief: niets hiervan blokkeert de beslissing.
    this.on('requestContext', async (req) => {
      const { Absences: All, AbsenceTypes: Types, TeamAssignments } = db();
      const absence = await SELECT.one.from(All)
        .columns('ID', 'employee_ID', 'type_code', 'startDate', 'endDate',
          'startDayPart_code', 'endDayPart_code', 'createdAt', 'attachmentName')
        .where({ ID: req.data.absenceID });
      if (!absence) return req.reject(404, 'Absence not found');

      const start = absence.startDate || todayIso();
      const end = absence.endDate || absence.startDate;
      const type = absence.type_code
        ? await SELECT.one.from(Types).where({ code: absence.type_code })
        : null;

      // Te laat / achteraf. Ingediend = createdAt (er is nog geen apart indienmoment)
      const submittedOn = String(absence.createdAt || '').slice(0, 10);
      const noticeDays = Math.round((Date.parse(start) - Date.parse(submittedOn)) / 86400000);
      const registeredAfterwards = submittedOn > start;
      const lateRequest = !!type?.requiresAdvance && !registeredAfterwards
        && noticeDays < (type.minNoticeDays || 0);

      const days = countDays(absence);
      const today = todayIso();
      const samePeriod = start.slice(0, 4) === today.slice(0, 4) && balanceQuarter(start) === balanceQuarter(today);
      const [balances, current] = await Promise.all([
        leaveBalances(db(), absence.employee_ID, start, absence),
        samePeriod ? null : leaveBalances(db(), absence.employee_ID, today)
      ]);

      // Collega's: zelfde team (TeamAssignments) in dezelfde periode
      const own = await SELECT.from(TeamAssignments).columns('team_ID').where`
        employee_ID = ${absence.employee_ID} and startDate <= ${end} and endDate >= ${start}
        and (endedAt is null or endedAt > ${start})`;
      const teamIDs = [...new Set(own.map((a) => a.team_ID))];
      let colleagueIDs = [];
      if (teamIDs.length) {
        const rows = await SELECT.from(TeamAssignments).columns('employee_ID').where`
          team_ID in ${teamIDs} and employee_ID != ${absence.employee_ID}
          and startDate <= ${end} and endDate >= ${start}
          and (endedAt is null or endedAt > ${start})`;
        colleagueIDs = [...new Set(rows.map((r) => r.employee_ID))];
      }

      // Goedgekeurd en pending apart tellen
      let teamColleaguesAbsent = 0;
      let teamColleaguesPending = 0;
      if (colleagueIDs.length) {
        const overlapping = await SELECT.from(All).columns('employee_ID', 'status_code').where`
          employee_ID in ${colleagueIDs} and status_code in ('APPROVED', 'PENDING')
          and startDate <= ${end} and endDate >= ${start}`;
        const absent = new Set(overlapping.filter((a) => a.status_code === 'APPROVED').map((a) => a.employee_ID));
        const pending = new Set(overlapping
          .filter((a) => a.status_code === 'PENDING' && !absent.has(a.employee_ID))
          .map((a) => a.employee_ID));
        teamColleaguesAbsent = absent.size;
        teamColleaguesPending = pending.size;
      }

      // Overlap met een andere eigen afwezigheid (pending, approved, incomplete): enkel ter info voor HR
      const { absence: ownOverlap } = await findHRAbsenceConflicts(db(), absence.employee_ID, {
        startDate: start, endDate: end,
        startDayPart_code: absence.startDayPart_code || 'FULL', endDayPart_code: absence.endDayPart_code || 'FULL'
      }, absence.ID);

      // Bijlage: enkel of ze bestaat; openen via Absences(<ID>)/attachment
      const withAttachment = await SELECT.one.from(All).columns('ID')
        .where`ID = ${absence.ID} and attachment is not null`;

      return {
        submittedAt: absence.createdAt,
        lateRequest,
        registeredAfterwards,
        days,
        ...balances,
        currentBalances: current?.balances || [],
        teamColleaguesAbsent,
        teamColleaguesPending,
        ownOverlap,
        hasAttachment: !!withAttachment,
        certificateMissing: !!(!withAttachment && type && absence.endDate && certificateRequired(type, absence)),
        attachmentName: withAttachment ? absence.attachmentName : null
      };
    });

    this.on('me', async (req) => {
      const employee = await SELECT.one.from(Employees).where({
        userId: { in: userIdentifiers(req.user) }
      });
      const roles = ['Admin', 'HR', 'LeadEmployee', 'Employee'].filter(role => req.user.is(role));
      if (!employee) {
        if (req.user.is('Admin')) return { userId: req.user.id, roles };
        return req.reject(403, 'No employee linked to this user');
      }

      return {
        userId: employee.userId,
        firstName: employee.firstName,
        lastName: employee.lastName,
        roles
      };
    });

    return super.init();
  }
}
