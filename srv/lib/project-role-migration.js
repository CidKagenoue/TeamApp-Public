import cds from '@sap/cds';
import { PROJECT_LEAD } from './project-planning.js';

export const LEGACY_PROJECT_MANAGER = 'PROJECT_MANAGER';

const mergeEstimate = (lead, manager) => lead == null && manager == null ? null : Number(lead ?? 0) + Number(manager ?? 0);

export async function mergeProjectManagerRole() {
    const { ProjectRoles, ProjectRequirements, EmployeeProjectRoles, TeamAssignments } = cds.entities('teamapp');
    await cds.db.tx(async tx => {
        const legacyRole = await tx.run(SELECT.one.from(ProjectRoles, LEGACY_PROJECT_MANAGER).forUpdate());
        const requirements = await tx.run(SELECT.from(ProjectRequirements).where({ projectRole_code: LEGACY_PROJECT_MANAGER }));
        const functions = await tx.run(SELECT.from(EmployeeProjectRoles).where({ projectRole_code: LEGACY_PROJECT_MANAGER }));
        if (!legacyRole && !requirements.length && !functions.length) return;

        if (!await tx.run(SELECT.one.from(ProjectRoles, PROJECT_LEAD))) {
            await tx.run(INSERT.into(ProjectRoles).entries({
                code: PROJECT_LEAD, name: 'Project lead', descr: 'Project leadership and coordination'
            }));
        }

        for (const manager of requirements) {
            const lead = await tx.run(SELECT.one.from(ProjectRequirements)
                .where({ project_ID: manager.project_ID, projectRole_code: PROJECT_LEAD }));
            // Legacy bookings with no hours must not become lead periods.
            await tx.run(UPDATE(TeamAssignments).set({ hoursPerDay: 0 })
                .where({ requirement_ID: manager.ID, hoursPerDay: null }));
            if (!lead) {
                await tx.run(UPDATE(ProjectRequirements, manager.ID).with({ projectRole_code: PROJECT_LEAD }));
                continue;
            }
            const notes = [...new Set([lead.notes, manager.notes].filter(Boolean))].join('\n').slice(0, 500);
            await tx.run(UPDATE(ProjectRequirements, lead.ID).with({
                estimatedHours: mergeEstimate(lead.estimatedHours, manager.estimatedHours),
                daysPerWeek: mergeEstimate(lead.daysPerWeek, manager.daysPerWeek),
                notes: notes || null
            }));
            await tx.run(UPDATE(TeamAssignments).set({ requirement_ID: lead.ID }).where({ requirement_ID: manager.ID }));
            await tx.run(DELETE.from(ProjectRequirements, manager.ID));
        }

        for (const manager of functions) {
            const lead = await tx.run(SELECT.one.from(EmployeeProjectRoles)
                .where({ employee_ID: manager.employee_ID, projectRole_code: PROJECT_LEAD }));
            if (lead) {
                if (!lead.seniority_code && manager.seniority_code) {
                    await tx.run(UPDATE(EmployeeProjectRoles, lead.ID).with({ seniority_code: manager.seniority_code }));
                }
                await tx.run(DELETE.from(EmployeeProjectRoles, manager.ID));
            } else {
                await tx.run(UPDATE(EmployeeProjectRoles, manager.ID).with({ projectRole_code: PROJECT_LEAD }));
            }
        }
        if (legacyRole) await tx.run(DELETE.from(ProjectRoles, LEGACY_PROJECT_MANAGER));
    });
}
