export const programLists = {
  departments: 'Departments',
  committees: 'Committees',
  ccas: 'CCAs',
  plts: 'PLTs',
  events: 'Events',
  duties: 'Duties',
};
export const listKeys = Object.keys(programLists);

const standardRoles = { hod: 'HOD i/c', sh: 'SH i/c', oic: 'OIC', second: '2IC', members: 'Members' };
const departmentRoles = { ...standardRoles, deputy: 'Deputy' };
const ccaRoles = {
  ...standardRoles,
  boysOic: 'OIC (Boys)',
  girlsOic: 'OIC (Girls)',
  enrichment: 'Enrichment',
};
export function placementRoles(kind) {
  if (kind === 'departments') return departmentRoles;
  return kind === 'ccas' ? ccaRoles : standardRoles;
}
