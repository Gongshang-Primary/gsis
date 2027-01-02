// Deployment setting only. A form, URL or old client cannot enable operations.
// An absent binding preserves the installed behaviour. Unknown values stay safe.
export const intakeOnly = env => env?.ROSTER_MODE !== undefined && env.ROSTER_MODE !== 'full';
export const intakeMessage = 'Absence intake only. Use Classic for relief. Refresh Roster to review reports.';
