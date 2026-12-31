import { school } from './school.js';
import { operations } from './operations.js';
import { pictures } from './pictures.js';

const order = ['home','contacts','deploy','roster','calendar','venues','layout','lord','overlord','starlord'];
const byId = new Map([...school,...operations].map(item => [item.id,item]));
const terms = {
  'deploy/deploy-access': ['A Deploy reader can view all pages. The User role alone cannot change plans or access.'],
  'deploy/live-edit': ['concurrent editing', 'live update', 'live editing', 'collaboration', 'orange cell'],
  'deploy/pal': ['FT', 'form teacher', 'Year Head', 'YH', 'PAL editor'],
  'roster/relief-budget': [
    'SIUE preparation and marking rate sᵢ and periods Sᵢ',
    'Workload Wᵢ, teaching periods Tᵢ and weekly relief Rᵢ',
    'Offload rate OFᵢ and allowance Aᵢ, duty periods Dᵢ and other periods Oᵢ',
    'Budget Bᵢ, timetable factor fᵢ and remaining capacity Hᵢ',
  ],
  'overlord/inventory': ['Device types include iPad, Samsung Tablet, HP Acad Laptop and MacBook Neo.'],
  'starlord/board': ['Device thumbnails'],
  'roster/duty-roster': ['SMC on duty','duty group','lineup','duty schedule','rotation','handover','date range','relief team'],
  'lord/adhoc': ['adhoc', 'ad hoc', 'relief teacher', 'mobile number'],
  'contacts/filters': ['specialist', 'specialism', 'individual group', 'committees', 'CCAs', 'PLTs']
};
export const modules = order.map(id => {
  const group = byId.get(id);
  return {...group, chapters:group.chapters.map(page => {
    const key = id + '/' + page.id;
    return {...page, images:pictures[key] || [], keywords:[...(page.keywords || []), ...(terms[key] || [])]};
  })};
});
