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
const ccaRoles = {
  ...standardRoles,
  boysOic: 'OIC (Boys)',
  girlsOic: 'OIC (Girls)',
  enrichment: 'Enrichment',
};
export const placementRoles = (kind) => (kind === 'ccas' ? ccaRoles : standardRoles);
