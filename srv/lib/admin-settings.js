const slug = name => name.normalize('NFD').replace(/\p{Diacritic}/gu, '').toUpperCase()
  .replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');

function keyValue(req, key) {
  return req.data[key] ?? req.params[0]?.[key];
}

export function registerSettingsHandlers(service, db) {
  const { Skills, Seniorities, ProjectRoles, Departments, AbsenceTypes, OfficeClosures } = service.entities;
  const catalogs = [
    [Skills, db.Skills, 'code', 40, [[db.EmployeeSkills, 'skill_code']]],
    [Seniorities, db.Seniorities, 'code', 20, [[db.EmployeeProjectRoles, 'seniority_code'], [db.Employees, 'seniority_code']]],
    [ProjectRoles, db.ProjectRoles, 'code', 20, [[db.EmployeeProjectRoles, 'projectRole_code'], [db.ProjectRequirements, 'projectRole_code']]],
    [Departments, db.Departments, 'ID', 0, [[db.Employees, 'department_ID']]],
    [AbsenceTypes, db.AbsenceTypes, 'code', 20, []]
  ];
  for (const [entity, table, key, length, references] of catalogs) {
    service.before(['CREATE', 'UPDATE'], entity, async req => {
      if (req.event === 'UPDATE' && !Object.hasOwn(req.data, 'name')) return;
      const name = req.data.name?.trim();
      if (!name) return req.reject(400, 'Enter a name.');
      const currentKey = keyValue(req, key);
      const rows = await SELECT.from(table).columns(key, 'name');
      if (rows.some(row => (req.event === 'CREATE' || row[key] !== currentKey)
        && row.name?.toLowerCase() === name.toLowerCase())) {
        return req.reject(409, 'An item with this name already exists.');
      }
      req.data.name = name;
      if (req.event === 'CREATE' && length) {
        const code = slug(req.data.code || name).slice(0, length);
        if (!code) return req.reject(400, 'Use at least one letter or digit in the name.');
        if (rows.some(row => row[key] === code)) return req.reject(409, 'This name is too similar to an existing item.');
        req.data.code = code;
      }
    });
    if (!references.length) continue;
    service.before('DELETE', entity, async req => {
      const id = keyValue(req, key);
      const linked = await Promise.all(references.map(([target, column]) =>
        SELECT.one.from(target).columns(column).where({ [column]: id })));
      if (linked.some(Boolean)) return req.reject(409, 'This item is in use. Its name and description can still be edited.');
    });
  }

  service.before(['CREATE', 'UPDATE'], AbsenceTypes, async req => {
    const previous = req.event === 'UPDATE' ? await SELECT.one.from(db.AbsenceTypes, keyValue(req, 'code')) : {};
    if (!previous) return req.reject(404, 'Leave type not found.');
    const policy = { ...previous, ...req.data };
    const limits = [policy.maxDaysPerYear, policy.maxDaysPerQuarter].filter(value => value != null);
    if (limits.length > 1 || limits.some(value => Number(value) < 0 || Number(value) > 366)) {
      return req.reject(400, 'Enter an annual or quarterly allowance between 0 and 366 days.');
    }
    for (const field of ['minNoticeDays', 'certificateAfterDays', 'reportWithinDays']) {
      if (policy[field] != null && (policy[field] < (field === 'certificateAfterDays' ? 1 : 0) || policy[field] > 366)) {
        return req.reject(400, 'Enter a valid number of days for each leave rule.');
      }
    }
    if (req.event === 'CREATE') {
      req.data.needsApproval = true;
      req.data.carryOver = false;
    }
  });

  service.before(['CREATE', 'UPDATE'], OfficeClosures, async req => {
    const name = req.data.name?.trim();
    if (!name) return req.reject(400, 'Enter a name for the closure.');
    req.data.name = name;
    if (req.event === 'CREATE' && await SELECT.one.from(db.OfficeClosures).columns('date').where({ date: req.data.date })) {
      return req.reject(409, 'There is already a closure on this date.');
    }
  });
}
