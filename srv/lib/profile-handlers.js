import cds from '@sap/cds';
import { PROJECT_LEAD } from './project-planning.js';
import { LEGACY_PROJECT_MANAGER } from './project-role-migration.js';

// Handlers voor skills en seniority in AdminService (zie srv/admin-profile.cds).

export function registerProfileHandlers(srv) {
  const { Employees, Skills, ProjectRoles, EmployeeSkills, EmployeeFunctions } = srv.entities;
  const db = cds.entities('teamapp');

  // Nieuwe skill: naam van 2 tot 60 tekens, beschrijving optioneel (de dubbelcontrole zit in admin-settings.js)
  srv.before('CREATE', Skills, (req) => {
    const name = req.data.name?.trim() || '';
    if (name.length < 2 || name.length > 60) return req.reject(400, 'SKILL_NAME_LENGTH');
  });

  // Nieuwe functie (ProjectRoles): zelfde regel als een nieuwe skill (dubbelcontrole en code zitten in admin-settings.js)
  srv.before('CREATE', ProjectRoles, (req) => {
    const name = req.data.name?.trim() || '';
    if (name.length < 2 || name.length > 60) return req.reject(400, 'FUNCTION_NAME_LENGTH');
  });

  srv.before(['CREATE', 'UPDATE'], ProjectRoles, (req) => {
    const name = req.data.name?.trim().toLowerCase().replace(/\s+/g, ' ');
    if (req.data.code?.toUpperCase() === LEGACY_PROJECT_MANAGER || name === 'project manager'
        || (name === 'project lead' && req.data.code !== PROJECT_LEAD)) {
      return req.reject(400, 'PROJECT_LEAD_ROLE_RESERVED');
    }
  });

  srv.before('DELETE', ProjectRoles, (req) => {
    if (req.data.code === PROJECT_LEAD) return req.reject(409, 'PROJECT_LEAD_ROLE_RESERVED');
  });

  // Skill koppelen aan een medewerker: beide moeten bestaan, elk paar maar één keer
  srv.before('CREATE', EmployeeSkills, async (req) => {
    const { employee_ID, skill_code } = req.data;
    if (!employee_ID || !skill_code) return req.reject(400, 'Choose an employee and a skill.');
    const [employee, skill, duplicate] = await Promise.all([
      SELECT.one.from(db.Employees).columns('ID').where({ ID: employee_ID }),
      SELECT.one.from(db.Skills).columns('code').where({ code: skill_code }),
      SELECT.one.from(db.EmployeeSkills).columns('ID').where({ employee_ID, skill_code })
    ]);
    if (!employee) return req.reject(404, 'Employee not found.');
    if (!skill) return req.reject(400, 'Choose a valid skill.');
    if (duplicate) return req.reject(409, 'This employee already has this skill.');
  });

  // Seniority zetten: leeg (null) mag, anders een bestaande waarde
  srv.before('UPDATE', Employees, async (req) => {
    if (!('seniority_code' in req.data)) return;
    if (!req.data.seniority_code) {
      req.data.seniority_code = null;
      return;
    }
    const exists = await SELECT.one.from(db.Seniorities).columns('code').where({ code: req.data.seniority_code });
    if (!exists) return req.reject(400, 'Choose a valid seniority.');
  });

  // Seniority per functie: leeg (null) mag, anders een bestaande waarde
  srv.before('UPDATE', EmployeeFunctions, async (req) => {
    if (!('seniority_code' in req.data)) return;
    if (!req.data.seniority_code) {
      req.data.seniority_code = null;
      return;
    }
    const exists = await SELECT.one.from(db.Seniorities).columns('code').where({ code: req.data.seniority_code });
    if (!exists) return req.reject(400, 'Choose a valid seniority.');
  });

  // Medewerker verwijderen: eerst de skills opruimen (na de bestaande controles in de before-handlers)
  srv.on('DELETE', Employees, async (req, next) => {
    await DELETE.from(db.EmployeeSkills).where({ employee_ID: req.data.ID });
    return next();
  });
}
