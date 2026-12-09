import cds from '@sap/cds';

export default class ProfileService extends cds.ApplicationService {
  init() {
    const db = cds.entities('teamapp');

    this.on('employeeProfiles', async () => {
      const [employees, functions, skills] = await Promise.all([
        SELECT.from(db.Employees).columns('ID').where`active = true or active is null`,
        SELECT.from(db.EmployeeProjectRoles).columns('employee_ID', 'projectRole_code', 'seniority_code'),
        SELECT.from(db.EmployeeSkills).columns('employee_ID', 'skill_code')
      ]);
      const group = (rows, toValue) => rows.reduce((map, row) => {
        if (!map.has(row.employee_ID)) map.set(row.employee_ID, []);
        map.get(row.employee_ID).push(toValue(row));
        return map;
      }, new Map());
      const functionsOf = group(functions, (row) => ({
        functionCode: row.projectRole_code, seniorityCode: row.seniority_code || null
      }));
      const skillsOf = group(skills, (row) => row.skill_code);
      return employees.map((e) => ({
        employeeID: e.ID,
        functions: functionsOf.get(e.ID) || [],
        skillCodes: skillsOf.get(e.ID) || []
      }));
    });

    return super.init();
  }
}
