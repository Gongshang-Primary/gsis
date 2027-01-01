// All display content is plain text. No search term leaves the browser.
const get = id => document.getElementById(id);
const main = get('article'), contents = get('contents'), query = get('query');
const drawer = get('drawer'), viewer = get('viewer'), pan = get('pan');
const pages = new Map(), sequence = [];
const packed = get('packed');
const offline = !!packed && location.protocol==='file:';
let privateImages, available;
let roots, firstResult;
const array = value => Array.isArray(value) ? value : value ? [value] : [];
const number = i => String(i+1).padStart(2,'0');

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function arrow() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  const path = document.createElementNS(svg.namespaceURI,'path');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  path.setAttribute('d','m9 6 6 6-6 6');
  svg.append(path);
  return svg;
}
function link(target, text) {
  const a = el('a',text);
  a.href = '#' + (target?.key || '');
  return a;
}
function catalogue(list, parents=[]) {
  return list.map(item=>{
    if (!/^[\w-]+$/.test(item.id) || !item.title) throw Error('Check manual headings.');
    const key = [...parents.map(p=>p.id),item.id].join('/');
    if (pages.has(key)) throw Error('Check duplicate manual headings.');
    const page = {...item,key,parents};
    pages.set(key,page);
    if (parents.length) sequence.push(page);
    page.fields = [
      item.title, item.intro, item.summary, item.path, item.role, ...array(item.keywords),
      ...array(item.steps), ...array(item.tips),
      ...array(item.images).flatMap(i=>[i.caption,i.alt,...array(i.callouts).map(c=>c.label)]),
      ...parents.map(p=>p.title)
    ].filter(Boolean).map(String);
    page.search = page.fields.join(' ').toLowerCase();
    page.children = catalogue(item.chapters || [],[...parents,page]);
    return page;
  });
}

function navigation(page, index) {
  if (!page.children.length) return link(page,page.title);
  const details = el('details'), summary = el('summary'), list = el('div');
  summary.append(el('span',number(index),'number'),page.title,arrow());
  list.append(link(page,page.parents.length ? page.title : 'Overview'),
    ...page.children.map(navigation));
  details.append(summary,list);
  return details;
}
function selectTopic(page, searching) {
  const old = contents.querySelector('[aria-current]');
  old?.removeAttribute('aria-current');
  if (searching) return;
  const current = contents.querySelector('a[href="#'+(page?.key || '')+'"]');
  if (!current) return;
  current.setAttribute('aria-current','page');
  for (let p=current.parentElement; p!==contents; p=p.parentElement) {
    if (p.tagName==='DETAILS') p.open=true;
  }
  if (!drawer.open) {
    const rail=get('sidebar');
    const rect=current.getBoundingClientRect(), area=rail.getBoundingClientRect();
    if (rect.top<area.top || rect.bottom>area.bottom)
      rail.scrollTop += rect.top-area.top-rail.clientHeight/3;
  }
}
function heading(title) {
  document.title=title+' · GSiS V2 manual';
  main.append(el('h1',title));
}
function highlight(node, value, pattern) {
  if (!pattern) { node.textContent=value; return; }
  // Only Unicode letters and numbers from the tokenizer reach this expression.
  String(value).split(pattern).forEach((part,i)=>node.append(i%2 ? el('mark',part) : part));
}
function directory(entries, pattern) {
  const list=el('ol',null,'directory');
  entries.forEach(({page,summary},i)=>{
    const row=el('li'), a=link(page), info=el('span'), title=el('strong');
    if (pattern) {
      const label=el('span',null,'label');
      highlight(label,page.parents.map(p=>p.title).join(' › ') || 'Module',pattern);
      info.append(label);
    } else a.append(el('span',number(i),'number'));
    highlight(title,page.title,pattern);
    info.append(title);
    if (summary) {
      const excerpt=el('span',null,'summary');
      highlight(excerpt,summary,pattern);
      info.append(excerpt);
    }
    a.append(info,arrow());
    row.append(a);
    list.append(row);
  });
  main.append(list);
}
function listPages(items) {
  directory(items.map(page=>({page,summary:page.summary || page.intro || page.path})));
}
function search(value) {
  // Accept both T_i and T_{i} without matching every chapter containing t and i.
  const query=value.toLowerCase().replace(/\b(of|[taswdobfhr])_(?:i\b|\{i\})/g,'$1ᵢ');
  const tokens=[...new Set(query.match(/[\p{L}\p{N}]+/gu) || [])];
  const hits=[];
  for (const page of pages.values()) {
    if (!tokens.length || !tokens.every(token=>page.search.includes(token))) continue;
    const title=page.title.toLowerCase();
    const score=Number(title===value.toLowerCase())*100 +
      tokens.reduce((n,t)=>n+Number(title.includes(t))*5+Number((page.path || '').toLowerCase().includes(t))*2,0);
    const text=page.fields.slice(1).reduce((best,field)=>{
      const lower=field.toLowerCase();
      const count=tokens.filter(token=>lower.includes(token)).length;
      return count>best.count ? {field,count} : best;
    },{field:page.intro || page.summary || page.path || '',count:0}).field;
    const positions=tokens.map(t=>text.toLowerCase().indexOf(t)).filter(i=>i>=0);
    const start=Math.max(0,Math.min(...positions,text.length>0 ? Math.max(0,text.length-1) : 0)-54);
    const from=positions.length ? start : 0;
    hits.push({page,score,summary:(from?'…':'')+text.slice(from,from+170)+(text.length>from+170?'…':'')});
  }
  hits.sort((a,b)=>b.score-a.score);
  firstResult=hits[0]?.page;
  const title=hits.length ? hits.length+(hits.length===1?' result':' results') : 'No matches';
  heading(title);
  get('announce').textContent=title;
  if (!hits.length) {
    main.append(el('p','Try a shorter term or browse the modules.','intro'));
    listPages(roots);
    return;
  }
  main.append(el('p',value,'intro'));
  directory(hits,new RegExp('('+tokens.sort((a,b)=>b.length-a.length).join('|')+')','giu'));
}

function figure(image, index) {
  if (!image?.src) return;
  let source;
  if (offline) {
    source=privateImages?.[image.src];
    if (!/^data:image\/(webp|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(source)) return;
  } else {
    let src;
    try { src=new URL(image.src,location.href); } catch { return; }
    if (src.origin!==location.origin || !src.pathname.startsWith('/v2/manual/images/') ||
        !available.has(src.pathname.slice('/v2/manual/images/'.length))) return;
    source=src.href;
  }
  const notes=array(image.callouts).filter(note=>note.label &&
    [note.x,note.y].every(n=>Number.isFinite(n) && n>=0 && n<=100));
  const box=el('figure'), frame=el('span',null,'image-frame'), img=el('img');
  const button=el('button',null,'image-button');
  const caption=el('figcaption',image.caption || image.alt);
  caption.id='caption-'+index;
  img.alt=image.alt || image.caption || '';
  img.loading='lazy';
  img.decoding='async';
  img.onerror=()=>{
    button.disabled=true;
    button.textContent='Image unavailable. Reload the page to try again.';
    button.removeAttribute('aria-label');
  };
  img.src=source;
  frame.append(img);
  button.type='button';
  button.setAttribute('aria-label','Enlarge screenshot '+(index+1)+' · '+img.alt);
  button.setAttribute('aria-describedby',caption.id);
  button.setAttribute('aria-haspopup','dialog');
  button.append(frame);
  if (notes.length) {
    const labels=el('ol',null,'legend');
    notes.forEach((note,i)=>{
      const {x,y,width,height}=note;
      if ([width,height].every(n=>Number.isFinite(n) && n>0)) {
        const area=el('span',null,'box');
        Object.assign(area.style,{left:x+'%',top:y+'%',width:Math.min(width,100-x)+'%',height:Math.min(height,100-y)+'%'});
        frame.append(area);
      }
      const pin=el('span',i+1,'pin');
      pin.setAttribute('aria-hidden','true');
      Object.assign(pin.style,{left:Math.min(x,94)+'%',top:Math.max(0,Math.min(y,95))+'%'});
      frame.append(pin);
      labels.append(el('li',note.label));
    });
    caption.append(labels);
  }
  button.onclick=()=>{
    pan.className='';
    const copy=frame.cloneNode(true);
    copy.querySelector('img').loading='eager';
    pan.replaceChildren(copy);
    get('description').replaceChildren(...Array.from(caption.childNodes,n=>n.cloneNode(true)));
    get('labels').hidden=!notes.length;
    get('labels').textContent='Hide annotations';
    get('zoom').textContent='Actual size';
    viewer.showModal();
    pan.scrollTo(0,0);
  };
  box.append(button,caption);
  main.append(box);
}
function pager(page) {
  const pos=sequence.indexOf(page), nav=el('nav',null,'pager');
  nav.setAttribute('aria-label','Chapter navigation');
  for (const [label,target] of [['Previous',sequence[pos-1]],['Next',sequence[pos+1]]]) {
    if (!target) continue;
    const a=link(target);
    a.className=label.toLowerCase();
    a.append(el('span',label,'label'),target.title);
    nav.append(a);
  }
  main.append(nav);
}
function article(page) {
  const crumbs=el('nav',null,'crumbs');
  crumbs.setAttribute('aria-label','Breadcrumb');
  if (!offline) {
    const home=el('a','GSiS');
    home.href='/';
    crumbs.append(home,arrow());
  }
  crumbs.append(link(null,'Manual'));
  for (const parent of page.parents) crumbs.append(arrow(),link(parent,parent.title));
  main.append(crumbs);
  heading(page.title);
  if (page.path || page.role) {
    const details=el('div',null,'meta');
    for (const [label,value] of [['Access',page.role],['Open',page.path]]) {
      if (!value) continue;
      const row=el('p');
      row.append(el('strong',label),value);
      details.append(row);
    }
    main.append(details);
  }
  if (page.intro || page.summary) main.append(el('p',page.intro || page.summary,'intro'));
  if (page.steps?.length) {
    const steps=el('ol',null,'steps');
    for (const step of array(page.steps)) steps.append(el('li',step));
    main.append(el('h2','Steps'),steps);
  }
  array(page.images).forEach(figure);
  if (page.tips?.length) {
    const hints=el('section',null,'tips');
    hints.append(el('h2','Keep in mind'),...array(page.tips).map(t=>el('p',t)));
    main.append(hints);
  }
  if (page.children.length) {
    main.append(el('h2','Chapters'));
    listPages(page.children);
  }
  const related=array(page.related).map(id=>pages.get(id)).filter(Boolean);
  if (related.length) {
    main.append(el('h2','Related chapters'));
    listPages(related);
  }
  if (page.parents.length) pager(page);
}

function render(focus=true) {
  const route=location.hash.slice(1), searching=route.startsWith('search?');
  const value=searching ? (new URLSearchParams(route.slice(7)).get('q') || '').slice(0,120) : '';
  const page=pages.get(route);
  if (viewer.open) viewer.close();
  if (drawer.open) drawer.close();
  firstResult=null;
  main.replaceChildren();
  get('announce').textContent='';
  if (query.value.trim()!==value) query.value=value;
  get('clear').hidden=!value;
  document.querySelector('kbd').hidden=!!value;
  selectTopic(page,searching);
  if (value) search(value);
  else if (page) article(page);
  else {
    if (route && route!=='article' && !searching) main.append(el('p','This chapter could not be found. Choose a module below.','intro'));
    main.append(el('p','GSiS V2','label lead'));
    heading('User manual');
    main.append(el('p','Choose a module or search for a task. This guide shows Admin controls so all staff can see how the system works. Your role determines which controls you can use.','intro'));
    listPages(roots);
  }
  window.scrollTo(0,0);
  if (focus) main.focus({preventScroll:true});
}

function changeSearch() {
  const q=query.value.trim(), searching=location.hash.startsWith('#search?');
  const back=searching ? history.state?.back || '' : location.hash;
  const hash=q ? '#search?'+new URLSearchParams({q}) : back;
  const url=new URL(location.href);
  url.hash=hash;
  if (!searching && q) history.pushState({back},'',url);
  else history.replaceState({back},'',url);
  render(false);
}
function clearSearch() {
  query.value='';
  changeSearch();
  query.focus();
}
function initialise(modules) {
  roots=catalogue(modules);
  contents.append(link(null,'All modules'),el('p','Modules','label'),...roots.map(navigation));
  if (offline) {
    const warning=el('p','Private copy. Anyone with this file can read it. Keep it in approved school storage.','private-copy');
    document.querySelector('.layout').before(warning);
  } else {
    const home=el('a','GSiS home','mobile-home');
    home.href='/';
    contents.append(home);
  }
  get('menu').onclick=()=>{drawer.append(contents);drawer.showModal();};
  drawer.querySelector('button').onclick=()=>drawer.close();
  drawer.addEventListener('close',()=>get('sidebar').append(contents));
  contents.addEventListener('click',e=>{
    if (drawer.open && e.target.closest('a')) drawer.close();
  });
  matchMedia('(min-width:781px)').addEventListener('change',e=>{if (e.matches && drawer.open) drawer.close();});
  get('close').onclick=()=>viewer.close();
  viewer.addEventListener('close',()=>pan.replaceChildren());
  get('zoom').onclick=()=>{
    const full=pan.classList.toggle('full');
    get('zoom').textContent=full?'Fit to window':'Actual size';
    pan.scrollTo(0,0);
  };
  get('labels').onclick=()=>{
    get('labels').textContent=pan.classList.toggle('plain')?'Show annotations':'Hide annotations';
  };
  get('clear').onclick=clearSearch;
  query.oninput=changeSearch;
  query.onkeydown=e=>{
    if (e.isComposing) return;
    if (e.key==='Escape') {e.preventDefault();clearSearch();}
    if (e.key==='ArrowDown' && firstResult) {e.preventDefault();main.querySelector('.directory a').focus();}
  };
  get('lookup').onsubmit=e=>{
    e.preventDefault();
    if (firstResult) location.hash=firstResult.key;
  };
  document.addEventListener('keydown',e=>{
    if (e.key==='/' && !e.ctrlKey && !e.altKey && !e.metaKey && e.target!==query && !viewer.open && !drawer.open) {
      e.preventDefault();query.focus();query.select();
    }
  });
  document.querySelector('.skip').onclick=e=>{e.preventDefault();main.focus();};
  window.addEventListener('hashchange',()=>render());
  render(false);
}

// Only a signed in school visitor needs the protected screenshot catalogue.
async function schoolSession() {
  const r=await fetch('/v2/api/session',{cache:'no-store',signal:AbortSignal.timeout(4000)});
  if (!r.ok) return false;
  return /^[^@\s]+@gsps\.edu\.sg$/i.test((await r.json()).email || '');
}
async function screenshots() {
  try {
    if (await schoolSession()) return (await import('./image-set.js')).installed;
  } catch { /* The guide remains readable when session checks fail. */ }
  return [];
}
async function checkSession() {
  if (!available?.size) return;
  if (!await schoolSession().catch(()=>false)) {
    available.clear();
    viewer.close();
    pan.replaceChildren();
    render(false);
  }
}
async function start() {
  if (packed) {
    if (!offline) throw Error('Private copy requires a local file.');
    const book=JSON.parse(packed.textContent);
    privateImages=book.assets;
    packed.remove();
    return initialise(book.modules);
  }
  window.addEventListener('storage',event=>{
    if (event.key==='gsis-school-v2-session' && event.newValue?.startsWith('logout:')) {
      document.body.replaceChildren();
      location.reload();
    }
  });
  document.addEventListener('visibilitychange',()=>{if (!document.hidden) checkSession();});
  window.addEventListener('pageshow',event=>{if (event.persisted) checkSession();});
  const [{modules},installed]=await Promise.all([import('./chapters.js'),screenshots()]);
  available=new Set(installed);
  initialise(modules);
}

start().catch(()=>{
  main.replaceChildren(el('h1','Manual unavailable'));
  if (packed) main.append(el('p','Open the original file from school storage.'));
  else {
    const home=el('a','GSiS home');
    home.href='/';
    main.append(el('p','Reload the manual or return to GSiS home.'),home);
  }
});
