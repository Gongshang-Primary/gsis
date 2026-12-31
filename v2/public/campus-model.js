// Adapted from the Landmark v0.9.9 campus viewer. All dimensions and placement come from the original model.
'use strict';
const SOURCE_VENUES=[{"id":"A1-24B","name":"Conference Room","short":"ConfRm","uses":[]},{"id":"A1-24A","name":"Sick Bay","short":"Sickbay","uses":[]},{"id":"A1-24","name":"General Office","short":"GO","uses":[]},{"id":"A1-30","name":"Bookshop","short":"BkShop","uses":[]},{"id":"A1-27","name":"Vice-Principal (Admin)","short":"VPA","uses":[]},{"id":"A1-26","name":"Principal Room","short":"P","uses":[]},{"id":"A1-29","name":"Vice-Principal 1","short":"VP1","uses":[]},{"id":"A1-25","name":"Vice-Principal 2","short":"VP2","uses":[]},{"id":"A1-28","name":"Server Room","short":"LANSER","uses":[]},{"id":"A3-18","name":"Sound Room","short":"SoundRm","uses":[]},{"id":"A2-01","name":"Hall","short":"Hall","uses":[]},{"id":"B1-01","name":"Dental Clinic","short":"Dental","uses":[]},{"id":"B1-01A","name":"Mtg Room","short":"B1-Mtg","uses":[]},{"id":"B1-01B","name":"Janitor Room","short":"Janitor","uses":[]},{"id":"B1-02","name":"PE Store","short":"PEStore","uses":[]},{"id":"B1-03","name":"Scouts /PSG Room","short":"Scouts/PSG","uses":[]},{"id":"B1-04","name":"Ideas @Work","short":"Ideas","uses":[]},{"id":"B1-05A","name":"LSM","short":"LSM","uses":[]},{"id":"B1-05B","name":"LSP","short":"LSP","uses":[]},{"id":"B2-05","name":"Flexi Room","short":"Flexi","uses":[]},{"id":"B2-05A","name":"Family Room","short":"FamRm","uses":[]},{"id":"B2-05B","name":"Meeting Room 1","short":"Mtg Rm1","uses":[]},{"id":"B2-05C","name":"Meeting Room 2","short":"Mtg Rm2","uses":[]},{"id":"B2-03","name":"Oracle 2","short":"Oracle 2","uses":[]},{"id":"B2-04","name":"Oracle 1","short":"Oracle 1","uses":[]},{"id":"B2-02","name":"EL Rm","short":"ELRes","uses":[]},{"id":"B2-01","name":"TL Room","short":"TLRes","uses":[]},{"id":"B3-01","name":"Classroom","short":"","uses":[]},{"id":"B3-02B","name":"Classroom","short":"","uses":[]},{"id":"B3-02A","name":"Classroom","short":"","uses":[]},{"id":"B3-03","name":"Classroom","short":"","uses":[]},{"id":"B3-04","name":"Classroom","short":"","uses":[]},{"id":"B3-05","name":"Classroom","short":"","uses":[]},{"id":"B4-01","name":"Classroom","short":"","uses":[]},{"id":"B4-02","name":"Classroom","short":"","uses":[]},{"id":"B4-03","name":"Classroom","short":"","uses":[]},{"id":"B4-04","name":"Classroom","short":"","uses":[]},{"id":"B4-05","name":"Classroom","short":"","uses":[]},{"id":"C1-19","name":"HOD Room","short":"HODRm","uses":[]},{"id":"C1-19A","name":"HOD Meeting Rm","short":"HODMtg","uses":[]},{"id":"C1-18A","name":"Learning and Behavioural Support 1","short":"LBS1","uses":[]},{"id":"C1-18B","name":"Learning and Behavioural Support 2","short":"LBS2","uses":[]},{"id":"C1-17","name":"Counselling Room","short":"Rainbow","uses":[]},{"id":"C1-21","name":"SH/LH Room","short":"SHRm","uses":[]},{"id":"C1-20","name":"Printing Room","short":"C1-20","uses":[]},{"id":"C2-17","name":"Staff Room","short":"StaffRm","uses":[]},{"id":"C3-17","name":"Library","short":"MRL","uses":[]},{"id":"C3-18","name":"ICT Workroom","short":"ICT Wkrm","uses":[]},{"id":"C4-20","name":"PAL Room 1","short":"PAL1","uses":[]},{"id":"C4-19","name":"PAL Room 2","short":"PAL2","uses":[]},{"id":"C4-18","name":"Classroom","short":"MCL2","uses":[]},{"id":"C4-17","name":"Classroom","short":"MCL1","uses":[]},{"id":"C5-17","name":"Observation Room","short":"Obsv","uses":[]},{"id":"C5-18","name":"Teaching Lab","short":"T/Lab","uses":[]},{"id":"C5-19","name":"Art Room 2","short":"Art2","uses":[]},{"id":"D1-06A","name":"EAS Room","short":"EAS","uses":[]},{"id":"D1-06B","name":"EAS Store","short":"EA/Store","uses":[]},{"id":"D1-06C","name":"Pump Room","short":"P&E","uses":[]},{"id":"D1-07","name":"Classroom","short":"","uses":[]},{"id":"D1-08","name":"Classroom","short":"","uses":[]},{"id":"D1-09","name":"Classroom","short":"","uses":[]},{"id":"D2-09","name":"Classroom","short":"","uses":[]},{"id":"D2-08","name":"Classroom","short":"","uses":[]},{"id":"D2-07","name":"Classroom","short":"","uses":[]},{"id":"D2-06","name":"Oasis Staff Lounge","short":"Oasis","uses":[]},{"id":"D3-06","name":"Classroom","short":"","uses":[]},{"id":"D3-07","name":"Classroom","short":"","uses":[]},{"id":"D3-08","name":"Classroom","short":"","uses":[]},{"id":"D3-09","name":"Classroom","short":"","uses":[]},{"id":"D4-09","name":"Classroom","short":"","uses":[]},{"id":"D4-08","name":"Classroom","short":"","uses":[]},{"id":"D4-07","name":"Classroom","short":"","uses":[]},{"id":"D4-06","name":"Classroom","short":"","uses":[]},{"id":"E1-10A","name":"Store","short":"Store","uses":[]},{"id":"E1-10","name":"Art Room 1","short":"Art1","uses":[]},{"id":"E1-11","name":"Science Room 1","short":"Sci1","uses":[]},{"id":"E1-12","name":"Science Room 2","short":"Sci2","uses":[]},{"id":"E1-12A","name":"Store","short":"Store","uses":[]},{"id":"E2-12A","name":"Music Store","short":"MUS/Store","uses":[]},{"id":"E2-12B","name":"LAN4","short":"LAN4","uses":[]},{"id":"E2-11","name":"Music Room 2","short":"MUS2","uses":[]},{"id":"E2-10","name":"Music Room 1","short":"MUS1","uses":[]},{"id":"E2-UT1","name":"Utility Room","short":"Utility","uses":[]},{"id":"E2-UT2","name":"Utility Room","short":"Utility","uses":[]},{"id":"E3-UT1","name":"Utility Room","short":"Utility","uses":[]},{"id":"E3-10","name":"Classroom","short":"","uses":[]},{"id":"E3-11","name":"Classroom","short":"","uses":[]},{"id":"E3-12","name":"Classroom","short":"","uses":[]},{"id":"E3-UT2","name":"Utility Room","short":"Utility","uses":[]},{"id":"E4-UT2","name":"Utility Room","short":"Utility","uses":[]},{"id":"E4-12","name":"Classroom","short":"","uses":[]},{"id":"E4-11","name":"Classroom","short":"","uses":[]},{"id":"E4-10","name":"Classroom","short":"","uses":[]},{"id":"E4-UT1","name":"Utility Room","short":"Utility","uses":[]},{"id":"J1-ISH1","name":"Indoor Sports Hall 1","short":"ISH1","uses":[]},{"id":"J4-ISH4","name":"Indoor Sports Hall 4","short":"ISH4","uses":[]},{"id":"F1-13","name":"Classroom","short":"","uses":[]},{"id":"F1-14","name":"Classroom","short":"","uses":[]},{"id":"F1-15","name":"Classroom","short":"","uses":[]},{"id":"F1-16","name":"Classroom","short":"","uses":[]},{"id":"F2-13","name":"Classroom","short":"","uses":[]},{"id":"F2-14","name":"Classroom","short":"","uses":[]},{"id":"F2-15","name":"Classroom","short":"","uses":[]},{"id":"F2-16","name":"Classroom","short":"","uses":[]},{"id":"F3-13","name":"Classroom","short":"","uses":[]},{"id":"F3-14","name":"Classroom","short":"","uses":[]},{"id":"F3-15","name":"Classroom","short":"","uses":[]},{"id":"F3-16","name":"Classroom","short":"","uses":[]},{"id":"F4-13","name":"Classroom","short":"","uses":[]},{"id":"F4-14","name":"Classroom","short":"","uses":[]},{"id":"F4-15","name":"Classroom","short":"","uses":[]},{"id":"F4-16","name":"Classroom","short":"","uses":[]},{"id":"K1-01","name":"Heritage Gallery","short":"","uses":[]},{"id":"K1-02","name":"Student Care","short":"","uses":[]},{"id":"K2-01","name":"LAN Room 5","short":"LAN5","uses":[]},{"id":"K2-02A","name":"Band Room 1","short":"Band1","uses":[]},{"id":"K2-02B","name":"Band Room 2","short":"Band2","uses":[]},{"id":"K2-03","name":"Dance Studio","short":"Dance","uses":[]},{"id":"K2-04A","name":"Classroom","short":"","uses":[]},{"id":"K2-04B","name":"Classroom","short":"","uses":[]},{"id":"K3-01","name":"MK Admin Office*","short":"","uses":[]},{"id":"K3-03A","name":"CL1","short":"","uses":[]},{"id":"K3-03B","name":"CL2","short":"","uses":[]},{"id":"K3-04A","name":"CL3","short":"","uses":[]},{"id":"K3-04B","name":"CL4","short":"","uses":[]},{"id":"K4-01A","name":"Music and Movt Rm 1","short":"Mu/Mvt1","uses":[]},{"id":"K4-01B","name":"Music and Movt Rm 2","short":"Mu/Mvt2","uses":[]},{"id":"K4-02A","name":"CL7","short":"","uses":[]},{"id":"K4-02B","name":"CL8","short":"","uses":[]},{"id":"K4-03A","name":"CL9","short":"","uses":[]},{"id":"K4-03B","name":"CL10","short":"","uses":[]},{"id":"K5-01","name":"KCare Admin Office","short":"KCare^","uses":[]},{"id":"K5-03","name":"Staff Resource","short":"Stf/Res","uses":[]},{"id":"K5-04A","name":"CL11","short":"","uses":[]},{"id":"K5-04B","name":"CL12","short":"","uses":[]},{"id":"K5-05A","name":"CL13","short":"","uses":[]},{"id":"K5-05B","name":"CL14","short":"","uses":[]},{"id":"K6-01A","name":"CL15","short":"","uses":[]},{"id":"K6-01B","name":"CL16","short":"","uses":[]},{"id":"K6-02A","name":"CL17","short":"","uses":[]},{"id":"K6-02B","name":"CL18","short":"","uses":[]},{"id":"K6-03A","name":"CL19","short":"","uses":[]},{"id":"K6-03B","name":"CL20","short":"","uses":[]}];
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const S={floor:0,block:'all',cut:false,labels:true,grounds:true,selected:null,plan:false,query:'',invertVertical:true};
try{const saved=localStorage.getItem('gsis-invert-vertical-orbit');if(saved==='true'||saved==='false')S.invertVertical=saved==='true';}catch(_){}
const colors={learn:0xcddbe2,special:0xc5d5cb,hall:0xd4bac3,mk:0xe4d3ba,service:0xdddcd5,circulation:0x969fa3,wall:0xf2f0e9,trim:0xb4bfc0,roof:0xc7cecb};
const blockNames={A:'Canteen & main hall',B:'Learning spaces',C:'Staff & specialist rooms',D:'North classroom wing',E:'Science, music & classrooms',F:'South classroom wing',G:'North service core',H:'South service core',J:'Indoor sports halls',K:'MK & specialist spaces'};
const rooms=[],groups=[],pickables=[],labels=[],batch=new Map();let scene,camera,renderer,groundGroup,selectionMesh,interiorGroup,sun,skyLight;const materials=new Map();
const unitBox=new THREE.BoxGeometry(1,1,1);const tempMatrix=new THREE.Matrix4();const camTarget=new THREE.Vector3(0,0,0);let theta=.62,phi=.80,distance=225;let renderQueued=false,dragging=false;let lastPointer=null;
// Plan-space coordinates use the supplied first-storey drawing; north is negative Z.
const coord=(px,pz)=>[(px-820)/7.45,(pz-680)/7.45];
// The existing K hall-side lift is rotated 180 degrees: its west wall is one
// plan unit west of its anchor. Align the A railing with that wall centre.
const K_HALL_LIFT_POSITION=[855,781];
const HALL_EAST_EDGE=K_HALL_LIFT_POSITION[0]-1;
const HALL_EAST_SHIFT=HALL_EAST_EDGE-829;
const rect=(x,z,w,d)=>{const p=coord(x+w/2,z+d/2);return {x:p[0],z:p[1],w:w/7.45,d:d/7.45};};
function mat(color){if(!materials.has(color))materials.set(color,new THREE.MeshLambertMaterial({color}));return materials.get(color);}
// Glass is explicit: dark metal, doors, louvers and other solid finishes stay opaque.
const glassMaterial=new THREE.MeshLambertMaterial({color:0x9fb8c0,transparent:true,opacity:.42,depthWrite:false,side:THREE.DoubleSide});
const glassPanels=[],glassFacades=[];
function glassRect(parent,r,y,h,kind='window'){glassPanels.push({parent,r,y,h,kind,axis:r.w>r.d?'z':'x'});}
function windowBackingRect(parent,r,y,h,color,role='upper'){boxRect(parent,r,y,h,color,role);batch.get(parent.userData.key+'|'+role+'|'+color).items.at(-1).windowBacking=true;}
function glassFacade(parent,r,y,h,color){windowBackingRect(parent,r,y,h,color);glassFacades.push({parent,r,y,h,axis:r.w>r.d?'z':'x'});}
function finishGlazing(){
 const same=(a,b)=>a.parent.userData.block===b.parent.userData.block&&a.parent.userData.level===b.parent.userData.level;
 const intersects=(a,b)=>a[0]<b[1]-.001&&a[1]>b[0]+.001;
 const span=p=>p.axis==='z'?[p.r.x-p.r.w/2,p.r.x+p.r.w/2]:[p.r.z-p.r.d/2,p.r.z+p.r.d/2];
 // Photo-specific facade windows replace the older generic window bands beneath them.
 const panes=glassPanels.filter(p=>p.kind!=='room'||!glassFacades.some(f=>same(p,f)&&p.axis===f.axis&&Math.abs(p.r[p.axis]-f.r[f.axis])<.45&&intersects(span(p),span(f))&&intersects([p.y,p.y+p.h],[f.y,f.y+f.h])));
 let cuts=0;
 for(const b of batch.values()){
  if(!b.items.some(it=>it.windowBacking))continue;
  const windows=panes.filter(p=>same(p,b));
  const result=[];
  for(const original of b.items){
   if(!original.windowBacking){result.push(original);continue;}
   let pieces=[original];
   for(const p of windows){
    const along=p.axis==='z'?'x':'z',dimension=along==='x'?'w':'d',thickness=p.axis==='z'?'d':'w',cut=span(p);
    pieces=pieces.flatMap(it=>{
     if(it.q||it[thickness]>.35||Math.abs(it[p.axis]-p.r[p.axis])>.45)return [it];
     const lo=it[along]-it[dimension]/2,hi=it[along]+it[dimension]/2,bottom=it.y-it.h/2,top=it.y+it.h/2;
     const left=Math.max(lo,cut[0]),right=Math.min(hi,cut[1]),low=Math.max(bottom,p.y),high=Math.min(top,p.y+p.h);
     if(right-left<.001||high-low<.001)return [it];
     const out=[];const piece=(a,z,y0,y1)=>{if(z-a>.001&&y1-y0>.001)out.push({...it,[along]:(a+z)/2,[dimension]:z-a,y:(y0+y1)/2,h:y1-y0});};
     piece(lo,left,bottom,top);piece(right,hi,bottom,top);piece(left,right,bottom,low);piece(left,right,high,top);cuts++;return out;
    });
   }
   result.push(...pieces);
  }
  b.items=result;
 }
 // Separate thin panes allow camera-depth sorting and avoid double-tinted box faces.
 for(const p of panes){
  const width=p.axis==='z'?p.r.w:p.r.d,mesh=new THREE.Mesh(new THREE.PlaneGeometry(width,p.h),glassMaterial);
  mesh.position.set(p.r.x,p.y+p.h/2,p.r.z);if(p.axis==='x')mesh.rotation.y=Math.PI/2;
  mesh.name='Translucent glass pane';mesh.userData={role:'upper',glass:true,kind:p.kind,aperture:{axis:p.axis,r:p.r,y:p.y,h:p.h}};p.parent.add(mesh);
 }
 return {rectangularPanes:panes.length,backingCuts:cuts,opacity:glassMaterial.opacity};
}
function addBox(parent,x,y,z,w,h,d,color,role='solid'){
 const key=parent.userData.key+'|'+role+'|'+color;
 if(!batch.has(key))batch.set(key,{parent,role,color,items:[]});
 batch.get(key).items.push({x,y,z,w,h,d});
}
function boxRect(parent,r,y,h,color,role='solid'){addBox(parent,r.x,y+h/2,r.z,r.w,h,r.d,color,role);}
function group(block,level){const key=block+':'+level;let g=groups.find(g=>g.userData.key===key);if(!g){g=new THREE.Group();g.userData={key,block,level};scene.add(g);groups.push(g);}return g;}
function makeMesh(parent,r,y,h,color){const m=new THREE.Mesh(unitBox,mat(color));m.position.set(r.x,y+h/2,r.z);m.scale.set(r.w,h,r.d);parent.add(m);return m;}
function classify(v){if(v.block==='K')return 'mk';if(v.block==='J'||v.id==='A2-01')return 'hall';if(v.name==='Classroom'||/^CL\d/.test(v.name))return 'learn';if(/Toilet|Store|Utility|LAN|Janitor|Pump|Telecom|Stall|Wash/.test(v.name))return 'service';return 'special';}
function venue(id,geometry,options={}){
 const v=SOURCE_VENUES.find(v=>v.id===id&&!v._used);if(!v)return null;v._used=true;return buildRoom({...v,...options},geometry);
}
function extra(id,name,geometry,options={}){return buildRoom({id,name,short:'',uses:[],supplement:true,...options},geometry);}
// Wall panels are split around actual door openings, including both classroom doors.
function buildRoom(v,r){
 v.block=v.block||v.id[0];v.level=v.level||Number(v.id[1])||1;v.key=v.id+'~'+rooms.length;v.r=r;v.y=(v.level-1)*3.6;v.height=v.height||3.6;v.type=v.type||classify(v);
 if(v.unlocated){v.doorOpenings=[];v.wallPanels=[];v.twoDoors=false;rooms.push(v);return v;}
 const g=group(v.block,v.level);
 const points=v.outline?v.outline.map(([x,z])=>coord(x,z)):[[r.x-r.w/2,r.z-r.d/2],[r.x+r.w/2,r.z-r.d/2],[r.x+r.w/2,r.z+r.d/2],[r.x-r.w/2,r.z+r.d/2]];
 const surface=(y,h,color)=>{if(!v.outline)return makeMesh(g,r,y,h,color);const contour=points.map(p=>new THREE.Vector2(...p)),tri=THREE.ShapeUtils.triangulateShape(contour,[]),a=[];for(const t of tri)for(const i of t)a.push(points[i][0],y+h,points[i][1]);const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(a,3));geo.computeVertexNormals();const mesh=new THREE.Mesh(geo,new THREE.MeshLambertMaterial({color,side:THREE.DoubleSide}));g.add(mesh);return mesh;};
 const floor=surface(v.y+.04,.17,colors[v.type]);floor.userData.room=v;pickables.push(floor);v.floorMesh=floor;
 const ceiling=surface(v.y+v.height-.15,.18,['C','D','E','F'].includes(v.block)?0x737b7c:colors.roof);ceiling.userData.room=v;ceiling.userData.roof=true;if(v.id==='A2-01'){ceiling.userData.noCeiling=true;ceiling.visible=false;}pickables.push(ceiling);
 v.doorOpenings=[];v.wallPanels=[];
 if(v.passage){ceiling.visible=false;ceiling.userData.noCeiling=true;rooms.push(v);return v;}
 const wallH=v.open?.8:v.height-.24,t=.14,base=v.y+.21;
 if(v.block==='K'&&v.level>=3&&!v.supplement){
  const west=Math.round((r.x-r.w/2)*7.45+820),east=Math.round((r.x+r.w/2)*7.45+820);
  v.openPartitionSides=[...(west>927?['w']:[]),...(east<1233?['e']:[])];
  v.partition={movable:true,defaultOpen:true};v.doors=[...(west===927?[{side:'w',pos:794,width:1.5}]:[]),...(east===1233?[{side:'e',pos:794,width:1.5}]:[])];
  if(east<1233){const folded=feature('K',v.level,`${v.id} folded movable partition`);
   for(let n=0;n<4;n++)boxRect(folded,rect(east-.9+n*.45,857+n*.5,.32,9),base,2.9,0xaaa48f,'upper');
   folded.userData.partition={movable:true,open:true,axis:east,room:v.id};
  }
 }
 const doorSide=v.door||(['D','B'].includes(v.block)?'s':v.block==='F'?'n':v.block==='E'?'e':v.block==='K'?'n':'e');
 const twoDoors=v.twoDoors??((v.name==='Classroom'&&['B','D','E','F'].includes(v.block))||(v.block==='C'&&v.level>=4));
 v.twoDoors=twoDoors;
 for(let k=0;k<points.length;k++){
  const a=points[k],b=points[(k+1)%points.length],along=Math.abs(b[0]-a[0])>.01,length=Math.hypot(b[0]-a[0],b[1]-a[1]),side=along?(b[0]>a[0]?'n':'s'):(b[1]>a[1]?'e':'w'),cx=(a[0]+b[0])/2,cz=(a[1]+b[1])/2;
  if(v.openPartitionSides?.includes(side)){v.wallPanels.push({side,movable:true,open:true});continue;}
  const specs=v.doors?v.doors.filter(d=>d.side===side):side===doorSide?[{side}]:[];
  const gaps=[];
  for(const d of specs){const gap=Math.min(d.width||1.12,length*.45);let offsets=d.pos!==undefined?[(d.pos-(along?820:680))/7.45-(along?cx:cz)]:twoDoors?[-length/2+gap/2+.58,length/2-gap/2-.58]:[0];for(const off of offsets)if(Math.abs(off)+gap/2<length/2-.08)gaps.push({lo:off-gap/2,hi:off+gap/2,off,gap});}
  gaps.sort((a,b)=>a.lo-b.lo);
  const panel=(lo,hi,y,h,color,role)=>{if(hi-lo<.005||h<=0)return;const rr={x:cx+(along?(lo+hi)/2:0),z:cz+(along?0:(lo+hi)/2),w:along?hi-lo:t,d:along?t:hi-lo};if(color===colors.wall)windowBackingRect(g,rr,y,h,color,role);else boxRect(g,rr,y,h,color,role);if(role==='upper')v.wallPanels.push({side,r:rr,y,h,color});};
  const solid=(lo,hi)=>{const low=Math.min(1.02,wallH);panel(lo,hi,base,low,colors.wall,'low');panel(lo,hi,base+low,wallH-low,colors.wall,'upper');if(hi-lo>1.7&&!v.open&&!v.blankWalls&&!v.blankWindowSides?.includes(side)){const inset=(hi-lo)*.13,rr={x:cx+(along?(lo+hi)/2:0),z:cz+(along?0:(lo+hi)/2),w:along?hi-lo-inset*2:t+.03,d:along?t+.03:hi-lo-inset*2};glassRect(g,rr,base+1.18,1.25,'room');v.wallPanels.push({side,r:rr,y:base+1.18,h:1.25,color:0x424f54});}};
  let last=-length/2;
  for(const d of gaps){solid(last,d.lo);const dh=Math.min(2.3,wallH);panel(d.lo,d.hi,base+dh,wallH-dh,colors.wall,'upper');const dx=cx+(along?d.off:0),dz=cz+(along?0:d.off),out={n:[0,-1],s:[0,1],e:[1,0],w:[-1,0]}[side];v.doorOpenings.push({side,x:dx,z:dz,width:d.gap,bottom:base,height:dh,out});
   // Thin jambs and an inward-open leaf show the entrance without sealing the opening.
   for(const off of [d.lo,d.hi])panel(off-.035,off+.035,base,dh,0x53615f,'upper');panel(d.lo,d.hi,base+dh-.06,.06,0x53615f,'upper');
   const leaf=new THREE.Mesh(unitBox,mat(v.doorColor||0x566a69));leaf.scale.set(along?.06:d.gap*.78,dh-.06,along?d.gap*.78:.06);leaf.position.set(cx+(along?d.lo+.025:-out[0]*d.gap*.39),base+dh/2,cz+(along?-out[1]*d.gap*.39:d.lo+.025));leaf.userData.role='upper';leaf.userData.doorLeaf=true;g.add(leaf);
   last=d.hi;
  }solid(last,length/2);
 }
 if(v.type==='learn'&&r.w>3){const bw=Math.min(3.2,r.w*.65);addBox(g,r.x,v.y+1.55,r.z-r.d/2+.10,bw,1.13,.08,0x5d7670,'upper');}
 rooms.push(v);return v;
}
function standardRow(prefix,level,ids,x,z,w,d,reverse=false){const width=w/ids.length;ids.forEach((id,i)=>venue(`${prefix}${level}-${id}`,rect(x+(reverse?ids.length-1-i:i)*width,z,width,d)));}
function rail(g,x,z,w,d,y){
 const r=rect(x,z,w,d),along=w>=d,len=along?r.w:r.d,n=Math.max(2,Math.ceil(len/.65));
 addBox(g,r.x,y+1.1,r.z,along?r.w:.05,.055,along?.05:r.d,0x59636a,'low');
 for(let i=0;i<=n;i++){const t=-len/2+i*len/n;addBox(g,r.x+(along?t:0),y+.62,r.z+(along?0:t),.035,.96,.035,0x697278,'low');}
}
function corridor(block,l,x,z,w,d){
 const g=group(block,l),r=rect(x,z,w,d),y=(l-1)*3.6;boxRect(g,r,y,.18,colors.circulation);
 if(l<=1)return;
 if(block==='E'){rail(g,x+w-1,594,1,215,y+.18);return;}
 if(block==='D'){rail(g,210,z+d-1,l===3?196:306,1,y+.18);return;}
 if(block==='F'){const junction=20;rail(g,x+junction,z,(l===3?216:w)-junction,1,y+.18);g.userData.feJunction={level:l,open:[190,809,20,21],outerRail:[210,z,(l===3?216:w)-junction,1],internalRailRemoved:true};return;}
 if(block==='D'&&l===3){rail(g,x,z+d-1,216,1,y+.18);return;}
 if(block==='B'&&l===2){
  // Hall / C-side floor meets B at this level: the two crossed rail bays are open.
  g.userData.hallOpening=[699,z+d-1,130,1];
  return;
 }
 if(block==='B'&&l===3){rail(g,699,z+d-1,x+w-699,1,y+.18);return;}
 if(block==='G'){rail(g,x,z,w,1,y+.18);return;}
 if(w>=d)rail(g,x,z+d-1,w,1,y+.18);else rail(g,x+1,z,1,d,y+.18);
}
function buildCampus(){
 // D, E and F wrap the open garden; C forms its eastern edge.
 for(let l=1;l<=4;l++){
  standardRow('D',l,['09','08','07'],210,493,216,80);if(l===1){venue('D1-06A',rect(426,493,72,39));venue('D1-06B',rect(426,532,36,41));venue('D1-06C',rect(462,532,36,41));}else venue(`D${l}-06`,rect(426,493,72,80));
  corridor('D',l,190,573,326,20);
  standardRow('F',l,['13','14','15','16'],210,830,288,80);corridor('F',l,190,809,326,21);
  const eIds=l===1?['10','11','12']:l===2?['10','11','12A']:['10','11','12'];
  eIds.forEach((id,i)=>venue(`E${l}-${id}`,rect(110,594+i*71,80,71),{door:'e'}));
  if(l===1){venue('E1-10A',rect(128,574,62,20));venue('E1-12A',rect(128,807,62,20));}
  else{venue(`E${l}-UT1`,rect(128,574,62,20));venue(`E${l}-UT2`,rect(128,807,62,20));if(l===2)venue('E2-12B',rect(110,786,24,21));}
  corridor('E',l,190,573,20,257);
  if(l===1||l===3)corridor('C',l,406,594,20,215);
  corridor('B',l,l===1?632:648,574,l===1?424:408,43);
 }
 // B's order follows the supplied plan, from west (05) to east (01).
 for(let l=1;l<=4;l++){
  const x=648,z=520,w=71.6,d=54;
  if(l===1){venue('B1-05A',rect(x,z,w,d/2));venue('B1-05B',rect(x,z+d/2,w,d/2));}
  else if(l===2){venue('B2-05',rect(x,z,w*.55,d));venue('B2-05A',rect(x+w*.55,z,w*.45,d/3));venue('B2-05B',rect(x+w*.55,z+d/3,w*.45,d/3));venue('B2-05C',rect(x+w*.55,z+d*2/3,w*.45,d/3));}
  else venue(`B${l}-05`,rect(x,z,w,d));
  venue(`B${l}-04`,rect(x+w,z,w,d));venue(`B${l}-03`,rect(x+2*w,z,w,d));
  if(l===3){venue('B3-02A',rect(x+3*w,z,w/2,d),{partition:true});venue('B3-02B',rect(x+3.5*w,z,w/2,d),{partition:true});}else venue(`B${l}-02`,rect(x+3*w,z,w,d));
  if(l===1){venue('B1-01',rect(x+4*w,z,w*.65,d));venue('B1-01A',rect(x+4.65*w,z,w*.35,d/2));venue('B1-01B',rect(x+4.65*w,z+d/2,w*.35,d/2));}else venue(`B${l}-01`,rect(x+4*w,z,w,d));
 }
 // C: office partitions on L1, larger shared venues above.
 venue('C1-19A',rect(426,594,71,31));venue('C1-19',rect(426,625,71,60));venue('C1-18A',rect(426,685,71,29));venue('C1-18B',rect(426,714,71,29));venue('C1-17',rect(426,743,71,66));venue('C1-21',rect(519,630,66,54));venue('C1-20',rect(519,684,66,48));extra('C1-Coaxial','Coaxial',rect(519,594,66,36));extra('C1-WC','Staff washrooms',rect(519,732,66,77));
 venue('C2-17',rect(406,594,179,215));
 venue('C3-17',rect(426,594,159,215),{outline:[[426,594],[544,594],[544,665],[585,665],[585,809],[426,809]],doors:[{side:'e',pos:670},{side:'w',pos:689,width:1.55},{side:'w',pos:701,width:1.55}]});venue('C3-18',rect(544,594,41,56),{door:'s'});
 for(let l=4;l<=5;l++){const ids=l===4?['17','18','19','20']:['17','18','19'];const weights=l===4?[.25,.25,.25,.25]:[.18,.42,.40];let zz=594;ids.forEach((id,i)=>{const dd=215*weights[i];venue(`C${l}-${id}`,rect(406,zz,159,dd),{blankWindowSides:l===5?(i===0?['n']:i===ids.length-1?['s']:[]):[]});zz+=dd;});}
 // A: offices in front of the canteen, with a continuous hall volume above.
 venue('A1-24B',rect(614,665,68,40));venue('A1-24A',rect(682,665,51,40));venue('A1-24',rect(614,705,119,68));venue('A1-29',rect(733,665,38,37));venue('A1-26',rect(771,665,58,42));venue('A1-25',rect(733,702,38,35));venue('A1-27',rect(771,707,58,34));venue('A1-28',rect(733,737,38,36));venue('A1-30',rect(771,741,58,32),{doors:[{side:'s',pos:817,width:1.3}]});
 extra('A1-Canteen','Canteen',rect(614,791,215,134),{type:'hall',passage:true});
 for(let i=0;i<8;i++)extra('A1-Stall'+(i+1),'Canteen stall '+(i+1),rect(647+i*22.6,925,22.6,41),{door:'n'});
 extra('A1-FoodStore','Food store',rect(643,978,46,39));extra('A1-Wash','Wash area',rect(689,978,38,39));extra('A1-Furniture','Furniture store',rect(727,978,102,39));
 venue('A2-01',rect(614,665,195,352),{height:7.2,door:'n'});venue('A3-18',rect(657,637,42,27),{door:'w',blankWindowSides:['e','s']});corridor('A',1,614,773,215,18);hallBSlab(group('A',2),686,617,143,48,3.6,.18,colors.circulation);boxRect(group('A',2),rect(637,655,49,10),3.6,.18,colors.circulation);boxRect(group('A',2),rect(614,617,23,38),3.6,.18,colors.circulation);corridor('A',2,614,650,23,15);
 // Internal stage is kept inside the hall, with no intermediate floor.
 boxRect(group('A',2),rect(630,946,179,51),3.82,.65,0xbfae95);
 // J: separate indoor sports volumes on L1 and L4, not six stacked rooms.
 venue('J1-ISH1',rect(154,271,279,154),{height:10.8,doors:[{side:'e',pos:307},{side:'e',pos:360},{side:'w',pos:379.5},{side:'w',pos:303,width:1.55}]});venue('J4-ISH4',rect(154,271,279,154),{height:7.2,doors:[{side:'e',pos:307},{side:'e',pos:360},{side:'w',pos:379.5}]});
 for(const l of [1,4]){extra(`J${l}-Store`,'Sports store',rect(433,271,33,72),{height:l===1?10.8:7.2,door:'w',blankWalls:true,exteriorFacade:'solid',entranceFaces:'hall interior'});extra(`J${l}-WC`,'Sports hall washrooms',rect(122,334,32,91),{height:l===1?10.8:7.2,door:'e',blankWalls:true,exteriorFacade:'solid',entranceFaces:'hall interior'});court(group('J',l),rect(170,289,247,116),(l-1)*3.6+.235,0xf5f2e8);}
 buildISHBridge();buildISHEastStair();
 // K rooms run west-to-east in reverse ID order, matching the layout slides.
 venue('K1-02',rect(927,780,95,87));venue('K1-01',rect(1022,780,211,87),{passage:true});
 const kx=927,kz=780,kw=306,kd=87;
 venue('K2-04B',rect(kx,800,kw/6,67));venue('K2-04A',rect(kx+kw/6,800,kw/6,67));
 // L2 solid boundaries are offset from the upper classroom stack; LAN5 has its own footprint.
 venue('K2-03',rect(1029,800,90,67),{blankWindowSides:['e']});
 venue('K2-02B',rect(1119,800,47,67),{blankWindowSides:['w'],openPartitionSides:['e'],partition:{movable:true,defaultOpen:true,adjoins:'K2-02A'}});
 venue('K2-02A',rect(1166,800,42,67),{blankWindowSides:['e'],openPartitionSides:['w'],partition:{movable:true,defaultOpen:true,adjoins:'K2-02B'}});
 venue('K2-01',rect(1208,800,25,67),{blankWalls:true});
 const folded=feature('K',2,'Band room movable partition — open');boxRect(folded,rect(1165,856,2,10),3.81,2.9,0xaaa48f,'upper');folded.userData.partition={open:true,defaultOpen:true,movable:true,rooms:['K2-02A','K2-02B'],axis:1166,solidBoundaries:[1119,1208]};
 standardRow('K',3,['04B','04A','03B','03A'],kx,kz,kw*2/3,kd);venue('K3-01',rect(kx+kw*2/3,kz,kw/3,kd));
 standardRow('K',4,['03B','03A','02B','02A','01B','01A'],kx,kz,kw,kd);
 standardRow('K',5,['05B','05A','04B','04A'],kx,kz,kw*2/3,kd);venue('K5-03',rect(kx+kw*2/3,kz,kw/6,kd));venue('K5-01',rect(kx+kw*5/6,kz,kw/6,kd));
 standardRow('K',6,['03B','03A','02B','02A','01B','01A'],kx,kz,kw,kd);
 for(let l=1;l<=6;l++){
  if(l===1)corridor('K',l,881,755,389,25);
  if(l===2){const g=group('K',l);boxRect(g,rect(927,780,306,20),3.6,.18,colors.circulation);rail(g,927,780,306,1,3.78);}
  // This former supplementary room volume was the marked stairwell, not a glazed room.
  extra(`K${l}-Access`,'Accessible toilet',rect(1233,831,34,36),{unlocated:true});
  // Both court-facing stairwells share the same facade and flight pattern.
  stairs('K',l,1233,814,37,53,{entrance:'n',mirror:true,facadeColor:0x737983,openSide:true});stairs('K',l,881,814,39,53,{entrance:'n',facadeColor:0x737983});
  const approach=feature('K',l,`K east stair corridor L${l}`),y=(l-1)*3.6;
  // Purple reference: a level corridor from the lift door to the stair landing, no flights.
  boxRect(approach,rect(1233,780,37,34),y,.18,colors.circulation);
  boxRect(approach,rect(1233,780,37,34),y+3.4,.16,colors.roof,'upper');
  if(l>1){if(l>=4)parapet(approach,1270,780,1,34,y);else rail(approach,1270,780,1,34,y+.18);boxRect(approach,rect(1270,780,1,34),y-.55,.55,0x858b94,'low');}
  for(const zz of [780,814])boxRect(approach,rect(1268.5,zz,1.5,1.5),y,3.6,0xe9ece7,'upper');
  approach.userData.corridor={level:l,footprint:[1233,780,37,34],joins:['foyer lift','east stair landing'],flights:0,glass:false,outerGuard:l>=4?'solid parapet':'metal railing'};
  if(l>=4){const infill=feature('K',l,`K east marked parapet L${l}`);parapet(infill,1233,780,18.5,1,y);infill.userData.parapet={edge:[1233,780,18.5,1],height:1.05,markedGapOnly:true,levels:[4,5,6]};}
 }
 // Open ground foyer and L3 play deck. The three-storey stair stands at its northwest corner.
 extra('K1-Arrival','Arrival & covered concourse',rect(1270,606,108,126),{height:7.2,passage:true});
 boxRect(group('K',1),rect(1233,732,145,23),0,.18,colors.circulation);
 extra('K3-Play','MK outdoor play area',rect(1270,606,108,126),{open:true,passage:true});
 // G/H circulation and toilet cores use descriptive model IDs.
 for(let l=1;l<=4;l++){
  extra(`G${l}-Girls`,'Girls’ toilet',rect(539,493,46,38),{door:'e',blankWalls:true});extra(`G${l}-Boys`,'Boys’ toilet',rect(539,531,46,43),{door:'e',blankWalls:true});stairs('G',l,515,493,24,81,{entrance:'s',pentagonal:false});corridor('G',l,498,574,87,20);extra(`H${l}-Girls`,'Girls’ toilet',rect(539,881,27,52),{door:'n',doorColor:0xc99598,blankWalls:true});extra(`H${l}-Boys`,'Boys’ toilet',rect(512,881,27,52),{door:'n',doorColor:0x417d9b,blankWalls:true});stairs('H',l,516,830,48,38,{entrance:'w',number:6,max:5});
  stairs('E',l,126,540,64,32,{entrance:'e',number:4});stairs('E',l,126,832,64,33,{entrance:'e',number:5});stairs('B',l,1008,520,46,54,{entrance:'s',number:1});
 }
 extra('H5-Girls','Girls’ toilet',rect(539,881,27,52),{door:'n',doorColor:0xc99598,blankWalls:true});extra('H5-Boys','Boys’ toilet',rect(512,881,27,52),{door:'n',doorColor:0x417d9b,blankWalls:true});stairs('H',5,516,830,48,38,{entrance:'w',number:6,max:5});
 for(let l=1;l<=5;l++)stairs('C',l,595,574,37,39,{entrance:'w',number:3});
 for(let l=1;l<=2;l++)stairs('A',l,637,617,49,38,{max:2,pentagonal:false,number:2,entrance:'e',mirror:true,openHallSide:true});
}
function stairs(block,l,x,z,w,d,options={}){
 return revisedStairs(block,l,x,z,w,d,options);
}

function line(parent,points,color=0xffffff){const geo=new THREE.BufferGeometry().setFromPoints(points.map(p=>new THREE.Vector3(...p)));const o=new THREE.Line(geo,new THREE.LineBasicMaterial({color}));parent.add(o);return o;}
function court(parent,r,y,color){line(parent,[[r.x-r.w/2,y,r.z-r.d/2],[r.x+r.w/2,y,r.z-r.d/2],[r.x+r.w/2,y,r.z+r.d/2],[r.x-r.w/2,y,r.z+r.d/2],[r.x-r.w/2,y,r.z-r.d/2]],color);line(parent,[[r.x,y,r.z-r.d/2],[r.x,y,r.z+r.d/2]],color);const p=[];for(let i=0;i<=48;i++){const a=i/48*Math.PI*2;p.push([r.x+Math.cos(a)*r.d*.15,y,r.z+Math.sin(a)*r.d*.15]);}line(parent,p,color);}
function grounds(){
 groundGroup=new THREE.Group();groundGroup.userData.key='ground';scene.add(groundGroup);
 boxRect(groundGroup,rect(47,458,1537,667),-.8,.5,0xe3e2d9);boxRect(groundGroup,rect(47,186,456,272),-.8,.5,0xe3e2d9);
 boxRect(groundGroup,rect(80,1142,1510,52),-.8,.15,0xc7ccc9);boxRect(groundGroup,rect(1591,456,43,677),-.8,.15,0xc7ccc9);
 photoGrounds();
}
function tree(px,pz,size=1){const [x,z]=coord(px,pz);addBox(groundGroup,x,1.3*size,z,.26*size,2.6*size,.26*size,0x7b7965);const c=new THREE.Mesh(new THREE.IcosahedronGeometry(1,0),mat(0x66865b));c.position.set(x,3.1*size,z);c.scale.set(1.7*size,1.9*size,1.65*size);groundGroup.add(c);}
function photoGrounds(){
 const g=groundGroup;
 boxRect(g,rect(218,604,198,196),-.25,.17,0x91af76);
 // The marked narrow strip is the existing ground floor finish, not lawn.
 // Leave the larger courtyard lawn open beyond the corrected A corridor edge.
 boxRect(g,rect(HALL_EAST_EDGE,640,1212-HALL_EAST_EDGE,101),-.25,.17,0x87a968);
 for(const [x,z] of [[227,610],[393,692],[223,795],[393,668]])tree(x,z,1.1);
 for(const [x,z] of [[1187,672],[1160,675],[1205,710]])tree(x,z,.65);
 boxRect(g,rect(1255,540,280,300),-.27,.15,0x929999);
 // One court only; lane geometry follows the photo outline approximately.
 revisedSportsGrounds(g);
 // Playground on the outside of E/F, separated from the facade by lawn.
 boxRect(g,rect(110,927,390,63),-.25,.17,0x91ad77);
 const play=feature('F',1,'East-shifted outdoor playground');play.userData.grounds=true;play.position.x=90/7.45;play.userData.translation=[90,0];play.userData.footprint=[222,1000,314,111];
 boxRect(play,rect(238,1000,208,97),-.25,.16,0x527d79);
 boxRect(play,rect(238,1000,105,97),-.075,.015,0x606889);
 for(const x of [261,299,330])for(const z of [1024,1057])boxRect(play,rect(x,z,2,2),0,2.3,0x8b989c);
 boxRect(play,rect(261,1024,71,34),1.1,.12,0xbb8d42);
 for(const x of [263,301])boxRect(play,rect(x,1025,27,1),1.22,.85,0xe9be38);
 boxRect(play,rect(329,1032,10,58),.1,.13,0x974c40);
 boxRect(play,rect(132,1010,75,63),0,3.4,0x9ba8ab);
 for(let x=134;x<207;x+=15)boxRect(play,rect(x,1009,1,64),0,3.5,0xc0c9c8);
 for(let y=.4;y<3.4;y+=.8)boxRect(play,rect(132,1009,75,1),y,.05,0xc0c9c8);
 boxRect(play,rect(174,1081,67,30),0,1.8,0xb46042);rail(play,170,1077,75,1,0);
 boxRect(g,rect(76,958,51,44),0,2.6,0xe1e6dd);
 for(const [x,z,t] of [[122,937,1.4],[223,951,1.3],[399,951,1.4],[490,966,1.2],[713,1110,1.5],[1250,1140,1.3],[1450,1140,1.5],[1545,955,1.5],[1545,1070,1.4]])tree(x,z,t);
 boxRect(g,rect(841,1026,9,32),-.2,.16,0x8aab71);
 for(let z=1033;z<1058;z+=23)tree(845,z,.35);
 // Entrance safety bollards are visual landmarks only.
 const bollards=feature('K',1,'Inset foyer bollards');bollards.userData.grounds=true;bollards.userData.footprint=[1284,618,3,103];bollards.userData.translation=[-106,0];
 for(let z=618;z<730;z+=20){const r=rect(1284,z,3,3);boxRect(bollards,r,0,.75,0x414a4e);boxRect(bollards,{...r,w:r.w+.015,d:r.d+.015},.5,.12,0xe7b833);}
}
function basketball(g,r,y){court(g,r,y,0xeff1ec);for(const sign of [-1,1]){
 const xx=r.x+sign*r.w*.36;
 line(g,[[r.x+sign*r.w/2,y,r.z-r.d*.21],[xx,y,r.z-r.d*.21],[xx,y,r.z+r.d*.21],[r.x+sign*r.w/2,y,r.z+r.d*.21]],0xeff1ec);
 addBox(g,r.x+sign*r.w*.48,1.15,r.z,.07,2.3,.07,0x71818a);
 addBox(g,r.x+sign*r.w*.45,2.1,r.z,.08,.65,1,0xe8ebe3);
}}
// Restrained colour study from the supplied architecture photograph: the court-facing A/K façades.
function buildISHEastStair(){
 const g=feature('J',4,'ISH east covered metal Z stair');g.userData.visibleFromLevels=[1,4];
 // Q39: both flights rise south along the east facade, stacked in one bay.
 // A separate, level outer lane returns north to the next flight's foot.
 const steel=0x59686c,roof=0xa8b2b4,width=1.8,rise=5.4,base=pt(441.8,360,.21),lane=width+.18;
 // Q50: trim the south end in place. The outer roof edge finishes at the ISH south wall.
 const southWall=pt(433,425,0).z,run=southWall-base.z-width-.09;
 const x=base.x,x0=x-width/2,x1=x+lane+width/2,z0=base.z,z1=z0+run;
 const guard=(A,B,height=2.6)=>{
  for(const h of [.12,1.05,height])beam(g,A.clone().add(new THREE.Vector3(0,h,0)),B.clone().add(new THREE.Vector3(0,h,0)),h===height?.07:.045,steel,'low');
  const n=Math.ceil(A.distanceTo(B)/.15);for(let i=0;i<=n;i++){const P=A.clone().lerp(B,i/n);beam(g,P,P.clone().add(new THREE.Vector3(0,height,0)),.028,steel,'low');}
 };
 const roofRect=(cx,cz,w,d,y)=>addBox(g,cx,y+2.73,cz,w,.1,d,roof,'upper');
 const deck=(cx,cz,w,d,y,covered=true)=>{addBox(g,cx,y-.07,cz,w,.14,d,steel,'low');if(covered)roofRect(cx,cz,w+.18,d+.18,y);};
 function flight(y,upper=false){
  const start=upper?z0:pt(433,375,y).z,flightRun=z1-start,A=new THREE.Vector3(x,y,start),B=new THREE.Vector3(x,y+rise,z1),count=30;
  for(let i=0;i<count;i++)addBox(g,x,y+(i+1)*rise/count-.05,start+(i+.5)*flightRun/count,width,.1,flightRun/count,steel,'low');
  for(const side of [-1,1]){const offset=new THREE.Vector3(side*(width/2+.04),0,0),lo=A.clone().add(offset),hi=B.clone().add(offset);beam(g,lo.clone().add(new THREE.Vector3(0,-.12,0)),hi.clone().add(new THREE.Vector3(0,-.12,0)),.12,steel,'low');guard(lo,hi);}
  if(!upper)face(g,[new THREE.Vector3(x-width/2-.15,y+2.72,start),new THREE.Vector3(x+width/2+.15,y+2.72,start),new THREE.Vector3(x+width/2+.15,y+rise+2.72,z1),new THREE.Vector3(x-width/2-.15,y+rise+2.72,z1)],roof,'upper');
 }
 flight(base.y);flight(base.y+rise,true);
 // Full-width end platforms join the ascending bay to the flat return lane.
 function returnLanding(y,top=false){
  // Doorway link keeps clear headroom above the shortened upper flight.
  const doorZ=pt(433,385,y).z,gap=top?.8:width/2;
  for(const zz of [z0-width/2,z1+width/2])deck((x0+x1)/2,zz,x1-x0,width,y,!top);
  deck(x+lane,(z0+z1)/2,width,run,y,!top);
  guard(new THREE.Vector3(x0,y,z0-width),new THREE.Vector3(x1,y,z0-width));
  guard(new THREE.Vector3(x0,y,z1+width),new THREE.Vector3(x1,y,z1+width));
  guard(new THREE.Vector3(x1,y,z0-width),new THREE.Vector3(x1,y,z1+width));
  for(const [a,b] of [[z0-width,z0],[z1,z1+width]])guard(new THREE.Vector3(x0,y,a),new THREE.Vector3(x0,y,b));
  const inner=x+lane-width/2;
  for(const [a,b] of top?[[z0,doorZ-gap],[doorZ+gap,z1]]:[[z0,z1]])guard(new THREE.Vector3(inner,y,a),new THREE.Vector3(inner,y,b));
  if(top){
   const door=pt(433,385,y);deck((door.x+x1)/2,door.z,x1-door.x,gap*2,y,false);
   roofRect((door.x+x1)/2,(z0+z1)/2,x1-door.x+.18,run+2*width+.18,y);
   for(const zz of [door.z-gap,door.z+gap])guard(new THREE.Vector3(door.x,y,zz),new THREE.Vector3(inner,y,zz));
  }
 }
 returnLanding(base.y+rise);returnLanding(base.y+rise*2,true);
 // Ground approach and vertical frame stay within the compact tower footprint.
 addBox(g,(pt(433,360,base.y).x+x+width/2)/2,base.y-.07,(z0-width+pt(433,375,base.y).z)/2,x+width/2-pt(433,360,base.y).x,.14,pt(433,375,base.y).z-(z0-width),steel,'low');
 for(const xx of [x0-.05,x+width/2+.05,x1+.05])for(const zz of [z0-width,z1+width]){const h=base.y+rise*2+2.68;addBox(g,xx,h/2,zz,.1,h,.1,steel,'low');}
 g.userData.stair={from:1,to:4,flights:2,clearWidth:width,midpointAccess:false,groundDoorClear:true,groundFlightStart:pt(433,375,base.y).toArray(),flatUpperCanopy:true,topLandingFlush:true,arrangement:'stacked southbound flights, clear ground approach and level outer return walkway',direction:'south along east facade',base:base.toArray(),rise,run,lane,southWall,footprint:[x0,x1,z0-width,z1+width],door:pt(433,385,base.y+rise*2).toArray()};
}
// Q40 supplements the existing Hall stair without editing its treads or direction.
// Q77: approximate marked opening, plan units (7.45 units = 1 metre).
const HALL_B_OPENING=[738,632,30,20];
function hallBSlab(g,x,z,w,d,y,h,color,role='low'){
 const [hx,hz,hw,hd]=HALL_B_OPENING,a=Math.max(x,hx),b=Math.min(x+w,hx+hw),c=Math.max(z,hz),e=Math.min(z+d,hz+hd);
 if(a>=b||c>=e){boxRect(g,rect(x,z,w,d),y,h,color,role);return;}
 for(const r of [[x,z,a-x,d],[b,z,x+w-b,d],[a,z,b-a,c-z],[a,e,b-a,z+d-e]])if(r[2]>0&&r[3]>0)boxRect(g,rect(...r),y,h,color,role);
}
function hallBOpeningParapet(){
 const g=feature('A',2,'Hall Block B L2 rectangular floor opening'),[x,z,w,d]=HALL_B_OPENING,t=1.2;
 for(const r of [[x-t,z-t,w+2*t,t],[x-t,z+d,w+2*t,t],[x-t,z,t,d],[x+w,z,t,d]])parapet(g,...r,3.6,1.05);
 g.userData.opening={footprint:HALL_B_OPENING.slice(),floorTop:3.78,through:true,parapetHeight:1.05,solid:true,approximate:true,stairsUnchanged:true};
}
function hallStairMidFloor(){
 const g=feature('A',2,'Hall C stair mid-floor and metal rails');g.userData.visibleFromLevels=[1,2];
 const steel=0x4e5960,deck=1.98,west=628.805,east=644.45,north=617,south=655;
 const guard=(A,B)=>{for(const h of [.25,.55,.85,1.1])beam(g,A.clone().add(new THREE.Vector3(0,h,0)),B.clone().add(new THREE.Vector3(0,h,0)),.045,steel,'low');const n=Math.ceil(A.distanceTo(B)/1.1);for(let i=0;i<=n;i++){const P=A.clone().lerp(B,i/n);beam(g,P,P.clone().add(new THREE.Vector3(0,1.1,0)),.04,steel,'low');}};
 boxRect(g,rect(west,north,east-west,south-north),deck-.18,.18,colors.circulation,'low');
 guard(pt(west,north,deck),pt(west,south,deck));
 guard(pt(west,north,deck),pt(east,north,deck));guard(pt(west,south,deck),pt(east,south,deck));
 // Outer sloping guards follow the unchanged west-rising / east-rising flights.
 guard(pt(678.55,north,.18),pt(east,north,deck));guard(pt(east,south,deck),pt(678.55,south,3.78));
 // Short upper return joins the existing L2 edge rail without crossing its entry.
 guard(pt(678.55,south,3.78),pt(686,south,3.78));
 g.userData.addition={from:1,to:2,stepsUnchanged:true,midFloor:[west,north,east-west,south-north],height:deck,rail:'horizontal metal rails',removedParapet:[614,650,1,15]};
}
// Q59: two full-height grilles at the Hall / Block B two-floor stairwell.
// Plan X runs E–W; negative Z is north. Keep the southern half of the
// upper landing open for the ascending flight and its Hall-side exit.
function hallBlockBStairGrilles(){
 const g=feature('A',2,'Hall Block B stair full-height grilles');
 g.userData.visibleFromLevels=[1,2];
 const steel=0x566269,frame=0x4e5960,top=6.9;
 const west=637,turn=644.45,landing=678.55,north=617,south=655;
 // End the return at the existing central divider, before the upper flight.
 const divider=635.775;
 const panels=[
  {name:'south EW',start:[west,south],end:[landing,south],
   bottom:x=>1.98+Math.max(0,(x-turn)/(landing-turn))*1.8},
  {name:'north landing NS return',start:[landing,north],end:[landing,divider],bottom:()=>3.78}
 ];
 const segment=(a,b,width,color)=>{
  // Keep low guards in cutaway mode; upper grille infill follows upper walls.
  const cut=4.88;
  if(a.y<cut&&b.y>cut){const mid=a.clone().lerp(b,(cut-a.y)/(b.y-a.y));beam(g,a,mid,width,color,'low');beam(g,mid,b,width,color,'upper');}
  else beam(g,a,b,width,color,Math.max(a.y,b.y)<=cut?'low':'upper');
 };
 for(const panel of panels){
  const A=pt(...panel.start,panel.bottom(panel.start[0])),B=pt(...panel.end,panel.bottom(panel.end[0]));
  const n=Math.ceil(A.clone().setY(0).distanceTo(B.clone().setY(0))/.18);
  beam(g,A.clone().setY(top-.025),B.clone().setY(top-.025),.05,frame,'upper');
  for(let i=0;i<=n;i++){
   const t=i/n,x=panel.start[0]+(panel.end[0]-panel.start[0])*t,z=panel.start[1]+(panel.end[1]-panel.start[1])*t;
   const width=i===0||i===n ? .045 : .025;
   segment(pt(x,z,panel.bottom(x)),pt(x,z,top-.05),width,i===0||i===n?frame:steel);
  }
 }
 g.userData.grilles={panels:panels.map(p=>({name:p.name,start:p.start,end:p.end,baseAtStart:p.bottom(p.start[0]),baseAtEnd:p.bottom(p.end[0]),top})),colour:steel,frameColour:frame,stepsUnchanged:true,upperFlightEntryOpen:true};
}
function buildISHBridge(){
 // User-confirmed L4 connection; location follows P5041 fourth-storey plan.
 const g=new THREE.Group();g.name='J4-link-bridge';g.userData={key:'J:4:bridge',block:'J',level:4,from:'E/D northwest corner',to:'J4-ISH4',kind:'bridge'};groups.push(g);scene.add(g);
 const y=10.8;
 boxRect(g,rect(190,425,20,148),y,.22,0xc9c9bf);
 for(const px of [190,210]){
  boxRect(g,rect(px,425,.8,148),y+1.13,.09,0x9aa5a7,'low');
  boxRect(g,rect(px,425,.55,148),y+.36,.06,0x9aa5a7,'low');
  for(let pz=427;pz<573;pz+=11)boxRect(g,rect(px,pz,.7,.7),y+.22,1.0,0xafb7b5,'low');
  for(const pz of [430,472,515,568])boxRect(g,rect(px,pz,1,1),y+.22,2.63,0x35414a,'upper');
 }
 boxRect(g,rect(186,421,28,155),y+2.84,.16,0xbac2c7,'upper');
}
function facadeAccents(){
 const gold=0xe2ac12,pale=0xeee7b3,white=0xf3f1e8,graphite=0x343c3e,band=0x919898;
 // K's south-facing elevation: painted panels alternate with tall dark window bays.
 // Thin instanced colour surfaces keep the existing room geometry and floor layout intact.
 for(let level=1;level<=6;level++){
  const g=group('K',level),y=(level-1)*3.6;
  const front=rect(927,867.7,level===1?204:306,1.3);
  glassFacade(g,front,y+.2,3.22,white);
  const bays=6,bw=306/bays;
  for(let i=0;i<bays;i++){
   const px=927+i*bw;
   if(level===1&&i>=4)continue;
   if(level>=3){
    boxRect(g,rect(px+2,869.2,bw*.24,.5),y+.26,3.05,i%2?pale:gold,'upper');
    boxRect(g,rect(px+bw*.29,869.2,bw*.16,.5),y+.26,3.05,i%2?gold:pale,'upper');
   }
   glassRect(g,rect(px+bw*.49,869,bw*.43,.45),y+(level>=3?.84:1.2),level>=3?2.25:1.7,'facade');
   // A single grey mullion and head shade imply glazing without adding detailed fittings.
   boxRect(g,rect(px+bw*.70,869.4,.8,.35),y+(level>=3?.84:1.2),level>=3?2.25:1.7,0x686f70,'upper');
   boxRect(g,rect(px+bw*.47,869,bw*.47,3),y+3.08,.1,0x626c6e,'upper');
  }
  boxRect(g,rect(927,869.6,306,1.2),y+3.36,.22,band,'upper');
  if(level===1){for(const x of [1131,1182,1233])boxRect(g,rect(x,867.7,1.5,1.5),0,3.36,white);g.userData.heritageOpening={x:1131,z:867.7,width:102,decorativeTimberRetained:true};}
  // Grey stair core adjacent to the classroom façade.

 }
 // Courtyard photo: dark grey roofs, dark glazing and small ochre panels by the cores.
 for(let level=1;level<=4;level++){
  const y=(level-1)*3.6;
  for(const [block,x,z,w,d] of [['E',109,594,.5,18],['E',109,787,.5,18],['D',210,492,19,.5],['F',210,911,19,.5],['C',level===1||level===3?425:405,594,.5,18]]){
   boxRect(group(block,level),rect(x,z,w,d),y+.31,2.82,block==='D'||block==='C'?colors.wall:(level%2?0xd7b274:0xe4cf9e),'upper');
  }
 }
 // A keeps its white body, with the photograph's broad grey hall fascia.
 const a=group('A',2);
 boxRect(a,rect(615,1018,214,1.3),6.65,.92,0x858e94,'upper');
 boxRect(a,rect(829.7,665,1.3,353),6.65,.92,0x858e94,'upper');
 boxRect(a,rect(615,1018,214,1.3),10.37,.39,0xe5e7e3,'upper');
 boxRect(a,rect(829.7,665,1.3,353),10.37,.39,0xe5e7e3,'upper');
 for(const px of [635,711,787])boxRect(a,rect(px,1019,24,.5),4.2,2.1,0xe4b732,'upper');
}
// September photo revision. Facades are low-detail visual cues, not survey measurements.
function photoArchitecture(){
 const white=0xf3f4ed,gold=0xe2ac16,pale=0xeee8b8,dark=0x303b43,grey=0x7a858f;
 // Rear classroom elevations: taller dark glazing, white piers and charcoal spandrels.
 for(let l=1;l<=4;l++){
  const y=(l-1)*3.6;
  for(const side of [{b:'F',x:210,z:911,w:288,d:1,n:8},{b:'E',x:109,z:594,w:1,d:213,n:6}]){
   const g=group(side.b,l),horizontal=side.w>side.d,total=horizontal?side.w:side.d,step=total/side.n;
   glassFacade(g,rect(side.x,side.z,side.w,side.d),y+.2,3.25,white);
   for(let i=0;i<side.n;i++){
    const x=side.x+(horizontal?i*step+2:-.7),z=side.z+(horizontal?.7:i*step+2),w=horizontal?step-4:.5,d=horizontal?.5:step-4;
    glassRect(g,rect(x,z,w,d),y+.8,2.1,'facade');
    for(let j=1;j<=3;j++)boxRect(g,rect(x+(horizontal?j*w/4:-.08),z+(horizontal?.08:j*d/4),horizontal?.5:.7,horizontal?.7:.5),y+.8,2.1,grey,'upper');
    boxRect(g,rect(x-(horizontal?0:2),z,w+(horizontal?0:2),d+(horizontal?2:0)),y+.7,.10,white,'upper');
   }
   boxRect(g,rect(side.x-(horizontal?0:1),side.z,side.w+(horizontal?0:1),side.d+(horizontal?1:0)),y+3.07,.36,grey,'upper');
  }
 }
 // K's north-facing windows are set back on L2; upper floors keep the deeper rooms.
 for(let l=2;l<=6;l++){
  const k=group('K',l),y=(l-1)*3.6,z=l===2?799:779;
  // Room geometry supplies L2 door openings; do not seal them with facade strips.
  if(l>=3){
   glassFacade(k,rect(927,z,306,.7),y+.2,3.25,pale);
   for(let i=0;i<6;i++){
    const x=931+i*51;glassRect(k,rect(x,z-.7,42,.6),y+.82,2.17,'facade');
    for(let j=1;j<4;j++)boxRect(k,rect(x+j*10,z-1,.5,.5),y+.82,2.17,0x747e83,'upper');
    for(let j=0;j<9;j++)boxRect(k,rect(x,z-1-j*1.1,42,.45),y+3.02,.07,dark,'upper');
    for(const xx of [x+2,x+40])boxRect(k,rect(xx,z-10,.6,10),y+2.95,.10,grey,'upper');
   }
  }
 }
 // Ground-level rain shelter remains beneath the open B L2 approach.
 const b1=group('B',1);hallBSlab(b1,686,616,547,28,3.1,.16,0xb6bbb7,'upper');
 for(let x=700;x<=1230;x+=50)boxRect(b1,rect(x,639,2.4,2.4),0,3.1,white);
 const k1=feature('K',1,'Extended K ground rain shelter');boxRect(k1,rect(829,769,404,10),2.85,.13,0xb7bfbc,'upper');k1.userData.shelter={floor:[829,769,404,10],height:2.85,gap:[829,755,98,14]};
 // Arrival: open space beneath the L3 deck, with columns and a dark slatted soffit.
 const arrival=group('K',1),deck=group('K',3);
 for(const x of [1272,1374])for(const z of [610,650,690,728])boxRect(arrival,rect(x,z,3,3),0,7.2,white);
 boxRect(deck,rect(1270,606,108,126),7.04,.12,0x303a3f,'upper');
 for(let z=610;z<733;z+=10)boxRect(deck,rect(1270,z,108,1.6),6.93,.10,0xb59857,'upper');
 for(const x of [1378]){
  rail(deck,x,606,1,126,7.45);
  for(let i=0;i<5;i++)boxRect(deck,rect(x,606+i*25.2,1,24),7.45,1.2,i%2?gold:white,'low');
 }
 rail(deck,1270,606,108,1,7.45);rail(deck,1270,732,108,1,7.45);
 // Simple shade sail above the play deck.
 const pts=[[1280,618,10.3],[1367,618,9.8],[1367,714,10.3],[1280,714,9.8]];
 const v=[];for(const i of [0,1,2,0,2,3]){const [x,z]=coord(pts[i][0],pts[i][1]);v.push(x,pts[i][2],z);}
 const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(v,3));geo.computeVertexNormals();const sail=new THREE.Mesh(geo,new THREE.MeshLambertMaterial({color:0xdcd5b9,side:THREE.DoubleSide}));sail.userData.role='upper';deck.add(sail);
 for(const [x,z,h] of pts)boxRect(deck,rect(x,z,1,1),7.45,h-7.45,grey,'upper');
 // Stair enclosure beside the elevated arrival deck, with a sheltered two-flight core.
 arrivalStair();
 // Arrival wall, benches and the long clear lawn remain simple orientation cues.

 for(const z of [660,703]){boxRect(arrival,rect(1252,z,5,22),.42,.12,0x8e7352);for(const zz of [z+2,z+18])boxRect(arrival,rect(1253,zz,3,2),0,.42,0x5a625e);}
 // Hall, stairs and canteen are authored from the later photo set.

}

// Landmark v0.9.9 / geometry revision 0.19 — supplied school photographs and user-confirmed connectivity.
// Plan units retained from the original model; all dimensions remain illustrative.
const REVISION={version:'0.9.9',suiteVersion:'0.9.9',layoutVersion:'0.9.9',hallBlockBFullHeightGrilles:true,appliedCorrections:7,modelOnlyRelease:true,ishCompactZ:true,hallMidFloorAdded:true,ishToiletFacades:'solid exterior; doors face hall interior',ishEastMetalStair:[1,4],ishWestL1Door:true,cL4NorthSealed:true,cL3FloorInfill:true,soundroomBlankSides:['e','s'],soundroomParapet:true,hToiletBlankFacades:true,cL5SolidEndWalls:true,gardenAngularPond:true,cGL5MetalLink:true,flagPlatformFacing:'half-turn from 0.13; approach east',liftAbutsB:true,gBlankFacades:true,hallFlatSouthFacade:true,unlocatedVenueIds:[],corridorColor:0x969fa3,cJunctionVoid:'remaining gaps outside L1–L4 links',cEndEnclosureLevels:[4,5],kInsetCorridorLevel:2,kUpperFacade:'window covers',cdStairFacing:'w',basketballCourts:1,stair2Levels:[1,2],arrivalStairLevels:[1,3],ishBridgeLevels:[4],directHallKLink:false,hallRoofTop:21.6,infiniteGround:true,roofFootprint:'square with lower northern flat roof',trackReference:'82aaf1e0-8df6-4e7f-9916-4600c0b69134.png',classroomDoors:2,cGardenCorridorLevels:[1,3],cDFLinks:[1,2,3,4],cHallAccessLevels:[2,3],hLevels:5,openAreas:['L3 terrace','front planted skywell','H–hall narrow skywell']};
function feature(block,l,name){const g=new THREE.Group();g.name=name;g.userData={key:`${block}:${l}:${name}`,block,level:l};scene.add(g);groups.push(g);return g;}
function pt(x,z,y){const p=coord(x,z);return new THREE.Vector3(p[0],y,p[1]);}
function beam(g,a,b,width,color,role='upper'){const delta=b.clone().sub(a),pos=a.clone().add(b).multiplyScalar(.5),q=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),delta.clone().normalize());addBox(g,pos.x,pos.y,pos.z,width,delta.length(),width,color,role);batch.get(g.userData.key+'|'+role+'|'+color).items.at(-1).q=q;}
function face(g,points,color,role='upper'){const arr=[];for(let i=1;i<points.length-1;i++)for(const p of [points[0],points[i],points[i+1]])arr.push(p.x,p.y,p.z);const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(arr,3));geo.computeVertexNormals();const material=mat(color).clone();material.side=THREE.DoubleSide;const m=new THREE.Mesh(geo,material);m.userData.role=role;g.add(m);return m;}
function slab(g,points,y,color,role='solid'){return face(g,points.map(p=>pt(p[0],p[1],y)),color,role);}
function plaque(g,text,x,z,y,w,h,rot=0,color='#243c48',bg=null){const c=document.createElement('canvas');c.width=1024;c.height=256;const ctx=c.getContext('2d');if(bg){ctx.fillStyle=bg;ctx.fillRect(0,0,1024,256);}ctx.fillStyle=color;ctx.font='bold 74px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(text,512,128,990);const tx=new THREE.CanvasTexture(c);tx.colorSpace=THREE.SRGBColorSpace;const m=new THREE.Mesh(new THREE.PlaneGeometry(w,h),new THREE.MeshBasicMaterial({map:tx,transparent:true,side:THREE.DoubleSide}));m.position.copy(pt(x,z,y));m.rotation.y=rot;m.userData.role='upper';g.add(m);return m;}
function column(g,x,z,y,h,r=.15,color=0xf1f0e9){const m=new THREE.Mesh(new THREE.CylinderGeometry(r,r,h,10),mat(color));m.position.copy(pt(x,z,y+h/2));g.add(m);return m;}
function bench(g,x,z,y=0,w=22){boxRect(g,rect(x,z,w,4),y+.43,.13,0x795c41);boxRect(g,rect(x,z+3,w,1),y+.56,.48,0x795c41);for(const xx of [x+2,x+w-3])boxRect(g,rect(xx,z,1.4,4),y,.43,0x4a514e);}
function shelter(g,x,z,w,d,y,h=3.25){boxRect(g,rect(x,z,w,d),y+h,.16,0xc6cdcc,'upper');const horizontal=w>d,n=Math.ceil(Math.max(w,d)/45);for(let i=0;i<=n;i++){const xx=x+(horizontal?w*i/n:1),zz=z+(horizontal?d-2:d*i/n);column(g,xx,zz,y,h,.14);}}
function foliage(g,x,z,y=0,size=.4,purple=false){const m=new THREE.Mesh(new THREE.IcosahedronGeometry(size,0),mat(purple?0x663c50:0x477246));m.position.copy(pt(x,z,y+size*.7));m.scale.set(1,.65,1);g.add(m);}
function plantedStrip(g,x,z,w,d){boxRect(g,rect(x,z,w,d),-.13,.13,0x566b42);for(let xx=x+2;xx<x+w;xx+=7)for(let zz=z+2;zz<z+d;zz+=7)foliage(g,xx,zz,0,.45,((xx+zz)%4===0));}
function buildSky(){
 const sky=new THREE.Mesh(new THREE.SphereGeometry(800,32,16),new THREE.ShaderMaterial({side:THREE.BackSide,depthWrite:false,vertexShader:`varying vec3 vDir;void main(){vDir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,fragmentShader:`precision highp float;varying vec3 vDir;
 float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}float fbm(vec2 p){float f=0.,a=.5;for(int i=0;i<5;i++){f+=a*noise(p);p=p*2.03+11.7;a*=.5;}return f;}
 void main(){vec3 d=normalize(vDir);float h=max(d.y,0.);vec3 col=mix(vec3(.79,.90,.97),vec3(.19,.53,.84),pow(h,.4));{vec2 uv=d.xz/(h+.22)*2.1;float n=fbm(uv);float c=smoothstep(.49,.73,n)*smoothstep(0.,.14,h);col=mix(col,vec3(.99,.995,1.),c*.94);}if(d.y<0.)col=vec3(.8902,.8863,.8510);gl_FragColor=vec4(col,1.);}`}));sky.name='Blue sky with clouds';sky.renderOrder=-100;sky.frustumCulled=false;sky.onBeforeRender=(_r,_s,c)=>{sky.position.copy(c.position);sky.updateMatrixWorld();};scene.add(sky);
 // An opaque horizon plane independent of the campus-grounds control.
 const ground=new THREE.Mesh(new THREE.PlaneGeometry(12000,12000),new THREE.MeshBasicMaterial({color:0xe3e2d9,side:THREE.DoubleSide}));ground.rotation.x=-Math.PI/2;ground.position.y=-.82;ground.name='Continuous ground plane';ground.userData.environment=true;ground.frustumCulled=false;scene.add(ground);
 ground.onBeforeRender=(_r,_s,c)=>{ground.position.x=c.position.x;ground.position.z=c.position.z;ground.updateMatrixWorld();};
}
// Entrance directions are explicit: the faceted end is opposite the corridor.
function revisedStairs(block,l,x,z,w,d,o={}){
 const max=o.max||({K:6,C:5,A:2}[block]||4),pent=o.pentagonal??['B','C','E','H'].includes(block),entrance=o.entrance||'s',number=o.number||null;
 const g=feature(block,l,`Stairwell ${block}-${number||x} L${l}`),r=rect(x,z,w,d),y=(l-1)*3.6;
 if(block==='A'&&l===1)g.userData.visibleFromLevels=[1,2];
 const outward={n:[0,1],s:[0,-1],e:[-1,0],w:[1,0]}[entrance],ux=(o.mirror?1:-1)*outward[1],uz=(o.mirror?-1:1)*outward[0],L=outward[0]?r.w:r.d,W=outward[0]?r.d:r.w;
 const V=(u,v,h)=>new THREE.Vector3(r.x+u*ux+v*outward[0],h,r.z+u*uz+v*outward[1]);
 const B=(u,v,h,ww,hh,ll,c,role='solid')=>{const p=V(u,v,h);addBox(g,p.x,p.y,p.z,outward[0]?ll:ww,hh,outward[0]?ww:ll,c,role);};
 const cut=pent?Math.min(W*.25,L*.22):0,landing=Math.max(cut+.28,Math.min(1.0,L*.24)),run=L-landing*2,fw=(W-.18)/2;
 const outline=pent?[[-W/2,-L/2],[W/2,-L/2],[W/2,L/2-cut],[W*.25,L/2],[-W*.25,L/2],[-W/2,L/2-cut]]:[[-W/2,-L/2],[W/2,-L/2],[W/2,L/2],[-W/2,L/2]];
 // Entry landing remains open to the corridor; no slab spans the flight void.
 B(0,-L/2+landing/2,y+.09,W,.18,landing,colors.circulation,'low');
 if(l<max){
  for(let f=0;f<2;f++){
   for(let i=0;i<10;i++){const rise=(i+1)*.18,u=(f===0?-1:1)*(fw+.06)/2,v=f===0?-L/2+landing+(i+.5)*run/10:L/2-landing-(i+.5)*run/10;if(block==='K'){B(u,v,y+f*1.8+rise-.07,fw,.14,run/10,0xb5b9b6);B(u,v,y+f*1.8+rise+.01,fw*.065,.018,run/10,0xeac643,'low');}else{B(u,v,y+.18+f*1.8+rise/2,fw,rise,run/10,0xb5b9b6);B(u,v,y+.19+f*1.8+rise,fw*.065,.018,run/10,0xeac643,'low');}}
   const shift=block==='K'?-.18:0;const u=(f===0?-1:1)*.035,A=V(u,f===0?-L/2+landing:L/2-landing,y+1.15+f*1.8+shift),BB=V(u,f===0?L/2-landing:-L/2+landing,y+2.95+f*1.8+shift);if(block==='K'){const center=(f===0?-1:1)*(fw+.06)/2;for(const edge of [-1,1])beam(g,V(center+edge*fw*.42,f===0?-L/2+landing:L/2-landing,y+f*1.8-.12),V(center+edge*fw*.42,f===0?L/2-landing:-L/2+landing,y+(f+1)*1.8-.12),.12,0x969e9e,'low');}beam(g,A,BB,.055,0x424e58,'low');
   for(let i=0;i<=7;i++){const P=A.clone().lerp(BB,i/7);beam(g,P.clone().add(new THREE.Vector3(0,-.86,0)),P,.025,0x626d76,'low');}
  }
  const half=[[-W/2,L/2-landing],[W/2,L/2-landing],...outline.slice(2)];face(g,half.map(([u,v])=>V(u,v,y+(block==='K'?1.8:1.98))),colors.circulation,'low');
 }
 // Enclosed outer sides; three distinct windows in the faceted end.
 const pane=(a,b,bottom,top,color,role='upper')=>face(g,[V(...a,bottom),V(...b,bottom),V(...b,top),V(...a,top)],color,role);
 for(let i=1;i<outline.length;i++){
  const a=outline[i],b=outline[(i+1)%outline.length],isWindow=pent&&i>=2&&i<=4;
  if(block==='C'&&l<5&&i===outline.length-1){
   const end=[b[0],b[1]+8/7.45];pane(a,end,y,y+.85,0xe9ece7,'low');pane(a,end,y+.85,y+3.6,0xf1f2ed);beam(g,V(...end,y+3.35),V(...b,y+3.35),.18,0xe4e8e5);continue;
  }
  if(block==='C'&&l===5&&i>=outline.length-2){
   // The green metal link crosses the former north wall into the top landing.
   beam(g,V(...a,y+3.4),V(...b,y+3.4),.16,0xe4e8e5);
   continue;
  }
  if(block==='A'){
   const A=V(...a,y+.18),B=V(...b,y+.18);
   const hallOpening=o.openHallSide&&l===2&&i===1;
   if(!hallOpening)beam(g,A.clone().setY(y+1.28),B.clone().setY(y+1.28),.055,0x4e5960,'low');
   const n=Math.ceil(A.distanceTo(B)/.18);
   if(!hallOpening)for(let j=0;j<=n;j++){const P=A.clone().lerp(B,j/n);beam(g,P,P.clone().setY(y+1.28),.022,0x566269,'low');}
   beam(g,A,A.clone().setY(y+3.6),.2,0xe9ece7,'upper');
   beam(g,A.clone().setY(y+3.4),B.clone().setY(y+3.4),.2,0xe9ece7,'upper');
   // A side grille retains the reference's open stairwell character.
   if(l===2&&i===(o.openHallSide?3:1))for(let j=1;j<n;j++){const P=A.clone().lerp(B,j/n);beam(g,P.clone().setY(y+1.28),P.clone().setY(y+3.4),.025,0x566269,'upper');}
   continue;
  }
  if(block==='K'&&(i===2||(o.openSide&&i===1))){
   const bayCount=1;
   for(let bay=0;bay<bayCount;bay++){
    const lo=a[0]+(b[0]-a[0])*bay/bayCount,hi=a[0]+(b[0]-a[0])*(bay+1)/bayCount;
    const at=t=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];const edge0=at(bay/bayCount),edge1=at((bay+1)/bayCount),aa=at((bay+.13)/bayCount),bb=at((bay+.87)/bayCount);
    pane(edge0,aa,y,y+3.6,o.facadeColor??0x929b9f);pane(bb,edge1,y,y+3.6,o.facadeColor??0x929b9f);
    // One shared Hall-end opening/rail template, reflected at the east end; no glass.
    const openings=[[.8,2.95]];
    let end=0;
    for(const [bottom,top] of openings){
     if(bottom>end)pane(aa,bb,y+end,y+bottom,o.facadeColor??0x919ba4,'low');
     const base=y+bottom,cap=Math.min(y+top,base+1.05),A=V(...aa,cap),B=V(...bb,cap);
     beam(g,A,B,.05,0x4e5960,'low');const n=Math.ceil(A.distanceTo(B)/.17);
     for(let j=0;j<=n;j++){const t=j/n,P=V(aa[0]+(bb[0]-aa[0])*t,aa[1]+(bb[1]-aa[1])*t,base);beam(g,P,P.clone().setY(cap),.022,0x566269,'low');}
     end=top;
    }
    if(end<3.6)pane(aa,bb,y+end,y+3.6,o.facadeColor??0x929ca4);
   }
   continue;
  }
  pane(a,b,y,y+.85,0xe9ece7,'low');
  if(isWindow){
   const aa=[a[0]+(b[0]-a[0])*.17,a[1]+(b[1]-a[1])*.17],bb=[a[0]+(b[0]-a[0])*.83,a[1]+(b[1]-a[1])*.83];
   pane(a,aa,y+.85,y+3.6,0xf1f2ed);pane(bb,b,y+.85,y+3.6,0xf1f2ed);pane(aa,bb,y+3.15,y+3.6,0xf1f2ed);const glass=face(g,[V(...aa,y+.85),V(...bb,y+.85),V(...bb,y+3.15),V(...aa,y+3.15)],0x9fb8c0);glass.material=glassMaterial;glass.name='Translucent stair glass';glass.userData.glass=true;
   const A=V(...aa,y+.85),BB=V(...bb,y+.85);beam(g,A,BB,.065,0x252f35);beam(g,A.clone().add(new THREE.Vector3(0,2.3,0)),BB.clone().add(new THREE.Vector3(0,2.3,0)),.065,0x252f35);beam(g,A,A.clone().add(new THREE.Vector3(0,2.3,0)),.06,0x252f35);beam(g,BB,BB.clone().add(new THREE.Vector3(0,2.3,0)),.06,0x252f35);beam(g,A.clone().add(new THREE.Vector3(0,1.5,0)),BB.clone().add(new THREE.Vector3(0,1.5,0)),.05,0x252f35);
  }else pane(a,b,y+.85,y+3.6,0xf1f2ed);
  beam(g,V(...a,y+3.4),V(...b,y+3.4),.16,0xe4e8e5);
 }
 // The straight back edge has only a header above the corridor opening.
 beam(g,V(-W/2,-L/2,y+3.35),V(W/2,-L/2,y+3.35),.24,0xe6e9e4);
 if(l===max)face(g,outline.map(([u,v])=>V(u,v,y+3.6)),0xcbd0cb,'upper');
 if(block==='K')g.userData.midLanding={height:l<max?y+1.8:null,openUnder:true};
 const entry=V(0,-L/2,y+.18),outer=V(0,L/2,y+.18);
 g.userData.stairs=[{x,z,w,d,flights:l<max?2:0,mirrored:!!o.mirror,sheltered:true,pentagonal:pent,from:l,to:l<max?l+1:null,number,max,entrance,facadeColor:o.facadeColor??null,openSide:!!o.openSide,facade:['K','A'].includes(block)?'open railed bays':'enclosed',entry:entry.toArray(),outer:outer.toArray()}];
 // Western corner entries join the E/D and E/F corridor junctions at each level.
 if(block==='E'){
  const zz=z<700?540:809,dd=z<700?54:56;
  boxRect(g,rect(190,zz,20,dd),y,.18,colors.circulation,'low');
  if(l===max)boxRect(g,rect(190,zz,20,dd),y+3.35,.18,0xcbd0cb,'upper');
  if(l>1&&!(l===4&&z<700))rail(g,190,z<700?540:864,20,1,y+.18); // L4 opens onto the ISH bridge.
 }
 if(block==='H')boxRect(g,rect(498,809,18,59),y,.18,colors.circulation,'low');
 if(block==='C'){g.userData.rotation={degrees:90,pivot:[599.5,598.5],faces:'Block C'};}
}
function arrivalStair(){
 const g=feature('K',1,'Arrival stair L1 to L3'),x=1233,z=527,w=37,d=78,yTop=7.2;
 g.userData.visibleFromLevels=[1,2,3];
 const r=rect(x,z,w,d),fw=(r.w-.2)/2,run=(d-24)/7.45;
 for(let f=0;f<2;f++)for(let i=0;i<20;i++){
  const h=(i+1)*.18,zz=f===0?z+12+(i+.5)*(d-24)/20:z+d-12-(i+.5)*(d-24)/20;
  addBox(g,r.x+(f===0?1:-1)*r.w/4,f*3.6+h/2,coord(x,zz)[1],fw,h,run/20,0xb7bdba);
 }
 boxRect(g,rect(x,z+d-12,w,12),3.6,.18,0xb7bdba);
 boxRect(g,rect(x,z,w,12),0,.18,0xb7bdba);
 for(const level of [1,2,3]){
  const y=(level-1)*3.6;
  // Full-height exposed L2 landing bay, protected only by a metal guard.
  if(level===2){boxRect(g,rect(x,z,1,d-12),y,3.6,0xeff2ef,'upper');rail(g,x,z+d-12,1,12,y+.18);}
  else {boxRect(g,rect(x,z+18,1,d-18),y,3.6,0xeff2ef,'upper');if(level===1)boxRect(g,rect(x,z,1,18),y+3.1,.5,0xeff2ef,'upper');}
  if(level===3){boxRect(g,rect(x+w/2,z,w/2,1),y,3.6,0xeff2ef,'upper');}
  else boxRect(g,rect(x,z,w,1),y,3.6,0xeff2ef,'upper');
  boxRect(g,rect(x,z+d,level===3?w/2:w,1),y,3.6,0xeff2ef,'upper');
  boxRect(g,rect(x+w,z,1,d),y,3.6,0xeff2ef,'upper');
 }
 for(let f=0;f<2;f++){
  const A=pt(x+w/2,f===0?z+12:z+d-12,f*3.6+1),B=pt(x+w/2,f===0?z+d-12:z+12,f*3.6+4.6);
  beam(g,A,B,.055,0x4c5960,'low');for(let i=0;i<=12;i++){const P=A.clone().lerp(B,i/12);beam(g,P.clone().add(new THREE.Vector3(0,-.9,0)),P,.025,0x67727a,'low');}
 }
 // Independent roof; the northwest corner is deliberately open to sky.
 rail(g,x,z,1,18,yTop+.18);rail(g,x,z,w/2,1,yTop+.18);
 g.userData.upperCornerRails={level:3,edges:[[x,z,1,18],[x,z,w/2,1]],metal:true};
 boxRect(g,rect(x+w/2,z,w/2,d),10.8,.18,0xc9cfca,'upper');boxRect(g,rect(x,z+18,w/2,d-18),10.8,.18,0xc9cfca,'upper');
 g.userData.stairs=[{from:1,to:3,servedLevels:[1,3],flights:2,sheltered:true,footprint:[x,z,w,d],translation:[0,-27],entrance:'west-north',lowerFlight:'south',upperFlight:'north',eastGroundOpening:false,eastTopOpening:true,noL2Access:true,roofSeparate:true,skyOpening:[x,z,w/2,18],l2LandingBay:[x,z+d-12,1,12]}];
 const top=feature('K',3,'Arrival stair upper landing');
 for(const rr of [[x,z,w,12],[x+w/2,z,w/2,d],[x,z+d-12,w,12],[x,z+d,w,13],[x,618,w,19]])boxRect(top,rect(...rr),yTop,.18,0xb7bdba);
 // Preserve floors at the removed wall locations; rail the exposed return and deck edge.
 rail(top,x,605,1,32,yTop+.18);
 // The L3 landing flows into the playground-side corridor without an interior cross-rail.
 const gate=feature('K',3,'Playground metal gate — open');
 for(const h of [0,1.85])boxRect(gate,rect(1270,605.5,12,.4),7.38+h,.06,0x43545b,'low');
 for(let dx=0;dx<=12;dx+=1.5)boxRect(gate,rect(1270+dx,605.5,.3,.4),7.38,1.9,0x43545b,'low');
 gate.userData.gate={defaultOpen:true,open:true,hinge:[1270,606],closedAlong:'south',rotationDegrees:90,opening:[1270,606,1,12]};
 top.userData.connection={level:3,to:'Foyer play deck',floor:[x,605,w,32],gate:gate.userData.gate};
}
// Image-space tracing keeps the long, offset eastern return from the supplied aerial.
const TRACK_AERIAL={scale:1.28,sourceOrigin:[578,322],planOrigin:[874,913]};
function trackPoint(x,z){const xx=874+(x-578)*1.28,t=Math.max(0,Math.min(1,(946-xx)/72)),shift=36*t*t*(3-2*t);return [xx+shift,913+(z-322)*1.28];}
function trackOutline(){
 const p=new THREE.Path();p.moveTo(602,328);p.lineTo(780,328);p.bezierCurveTo(795,328,805,332,812,340);p.bezierCurveTo(817,348,809,363,809,376);p.bezierCurveTo(809,387,819,391,833,391);p.lineTo(995,391);p.bezierCurveTo(1012,391,1022,395,1034,398);p.bezierCurveTo(1045,401,1043,420,1043,437);p.bezierCurveTo(1043,458,1041,464,1028,467);p.bezierCurveTo(1000,474,951,474,919,474);p.lineTo(823,474);p.bezierCurveTo(811,474,804,461,798,444);p.bezierCurveTo(795,434,795,429,788,429);p.lineTo(657,429);p.bezierCurveTo(637,429,612,426,599,424);p.bezierCurveTo(586,422,583,417,583,405);p.lineTo(583,351);p.bezierCurveTo(583,331,587,328,602,328);
 const points=p.getPoints(18).map(v=>trackPoint(v.x,v.y));points.pop();return points;
}
function offsetContour(points,d){return points.map((p,i)=>{const a=points[(i+points.length-1)%points.length],b=points[(i+1)%points.length];let ax=p[0]-a[0],az=p[1]-a[1],bx=b[0]-p[0],bz=b[1]-p[1];const al=Math.hypot(ax,az),bl=Math.hypot(bx,bz);ax/=al;az/=al;bx/=bl;bz/=bl;let nx=-az-bz,nz=ax+bx;const nn=Math.hypot(nx,nz);nx/=nn;nz/=nn;const k=d/Math.max(.4,nx*(-az)+nz*ax);return [p[0]+nx*k,p[1]+nz*k];});}
function polygonGround(g,points,y,color){
 const contour=points.map(p=>new THREE.Vector2(...p)),tri=THREE.ShapeUtils.triangulateShape(contour,[]),verts=[];
 for(const t of tri)for(const i of t){const P=pt(...points[i],y);verts.push(P.x,P.y,P.z);}
 const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(verts,3));geo.computeVertexNormals();const m=new THREE.Mesh(geo,new THREE.MeshLambertMaterial({color,side:THREE.DoubleSide}));g.add(m);return m;
}
function revisedSportsGrounds(){
 const sport=feature('A',1,'Aerial-traced court and field circuit');sport.userData.grounds=true;
 const outline=trackOutline();sport.userData.track={...TRACK_AERIAL,outline,source:'user aerial highlight',laneSpacingApproximate:true};
 polygonGround(sport,offsetContour(outline,-9),-.16,0x92938c);
 polygonGround(sport,offsetContour(outline,7),-.145,0xa2a18f);
 // Eastern infield, visible inside the offset extension.
 const field=[trackPoint(826,403),trackPoint(1027,403),trackPoint(1032,412),trackPoint(1032,454),trackPoint(1018,462),trackPoint(827,462),trackPoint(818,447)];polygonGround(sport,field,-.12,0x80a964);
 const [,cz]=trackPoint(594,338),[ex,ez]=trackPoint(798,417),cx=946;
 sport.userData.court={footprint:[cx,cz,ex-cx,ez-cz],westEdgeReduced:true};
 boxRect(sport,rect(cx,cz,ex-cx,ez-cz),-.12,.08,0x7f91ad);basketball(sport,rect(cx+5,cz+5,ex-cx-10,ez-cz-10),.005);
 for(const d of [-6,-2,2,6]){const points=offsetContour(outline,d);points.push(points[0]);const lane=line(sport,points.map(p=>pt(...p,-.075).toArray()),0xece9df);lane.name='Traced track marking';}
 // Revision 0.13: a quarter-turn and westward shift place the assembly beside the Hall.
 const flags=feature('A',1,'Relocated flagpole platform');flags.userData.grounds=true;
 const platform=rect(909,943,27,25);boxRect(flags,platform,0,.55,0xbdbab0);
 for(let i=0;i<4;i++)boxRect(flags,rect(907-i*2,968+i*2,29+i*2,2),0,.55-i*.11,0xbdbab0);
 for(const x of [916,929]){column(flags,x,953,.55,8,.047,0xb9bec1);const ball=new THREE.Mesh(new THREE.SphereGeometry(.11,8,6),mat(0xd9dcdd));ball.position.copy(pt(x,953,8.6));flags.add(ball);}
 const oldCentre=pt(918.5,959.5,0),newCentre=pt(877.5,970.5,0);
 flags.rotation.y=Math.PI/2;
 flags.position.copy(newCentre.clone().sub(oldCentre.clone().applyAxisAngle(new THREE.Vector3(0,1,0),Math.PI/2)));
 flags.userData.footprint=[861,953,33,35];flags.userData.translation=[24,-7];
 flags.userData.rotation={degrees:90,deltaFromRevision13:180,pivot:[918.5,959.5],newCentre:[877.5,970.5]};
 flags.userData.poles=[[871,973],[871,960]];flags.userData.approach='east / track side';
 flags.position.x+=HALL_EAST_SHIFT/7.45;
 flags.userData.footprint[0]+=HALL_EAST_SHIFT;flags.userData.translation[0]+=HALL_EAST_SHIFT;
 flags.userData.rotation.newCentre[0]+=HALL_EAST_SHIFT;
 flags.userData.poles.forEach(p=>p[0]+=HALL_EAST_SHIFT);
 flags.userData.eastCorridorShift=HALL_EAST_SHIFT;
}
function hallRoof(){
 const g=feature('A',2,'Pyramidal hall roof'),eave=10.8,peak=19.5;
 const corners=[[606,794],[838,794],[838,1026],[606,1026]],top=[[706,894],[738,894],[738,926],[706,926]];
 g.userData.footprint={x:606,z:794,w:232,d:232};
 const north=feature('A',2,'Lower northern flat hall roof');boxRect(north,rect(606,656,232,138),10.35,.24,0x73808c,'upper');north.userData.footprint={x:606,z:656,w:232,d:138};north.userData.roofTop=10.59;north.userData.finish='dark ribbed metal, matching pyramid';for(let x=606;x<=838;x+=4.84)beam(north,pt(x,656,10.63),pt(x,794,10.63),.023,0x9ba6ae);
 // Low parapets keep the flat northern volume distinct without covering the L3 terrace.
 for(const [x,z,w,d] of [[606,656,232,1],[606,656,1,138],[838,656,1,138]])boxRect(north,rect(x,z,w,d),10.59,.25,0xdbded6,'upper');
 for(let i=0;i<4;i++){const j=(i+1)%4;face(g,[pt(...corners[i],eave),pt(...corners[j],eave),pt(...top[j],peak),pt(...top[i],peak)],i%2?0x65717b:0x73808c);const n=Math.ceil(pt(...corners[i],0).distanceTo(pt(...corners[j],0))/.65);for(let k=0;k<=n;k++){const t=k/n;beam(g,pt(...corners[i],eave+.07).lerp(pt(...corners[j],eave+.07),t),pt(...top[i],peak+.07).lerp(pt(...top[j],peak+.07),t),.023,0x9ba6ae);}}
 boxRect(g,rect(706,894,32,32),peak,1.4,0x45665f,'upper');boxRect(g,rect(706,894,32,32),20.9,.7,0x477287,'upper');
 g.userData.roofTop=21.6;
 // A matching interior lining makes the pitched space visible from inside the hall.
 const inside=feature('A',2,'Hall ceiling and stage');for(let i=0;i<4;i++){const j=(i+1)%4;face(inside,[pt(...corners[i],eave-.1),pt(...corners[j],eave-.1),pt(...top[j],peak-.15),pt(...top[i],peak-.15)],0xc3c8c6);}
 for(const z of [724,816,908]){const h=z<794?10.15:10.55;beam(inside,pt(615,z,h),pt(829,z,h),.22,0xdde2df);for(const x of [650,720,790]){column(inside,x,z,h-.75,.65,.016,0x626a70);const lamp=new THREE.Mesh(new THREE.SphereGeometry(.14,8,6),mat(0xf8f0d4));lamp.position.copy(pt(x,z,h-.75));lamp.userData.role='upper';inside.add(lamp);}fan(inside,722,z,h-.65,1.6);}
 boxRect(inside,rect(636,965,151,4),4.35,5.0,0x25232c,'upper');boxRect(inside,rect(615,966,22,4),3.8,5.55,0xd5aa25,'upper');boxRect(inside,rect(787,966,22,4),3.8,5.55,0xd5aa25,'upper');
 boxRect(inside,rect(617,667,189,279),3.815,.025,0x816442);court(inside,rect(636,690,159,241),3.86,0xc9b677);
 for(const x of [614,808])for(let z=686;z<951;z+=45){glassRect(inside,rect(x,z,.8,33),4.0,2.6,'hall window');boxRect(inside,rect(x-.1,z,.95,33),8.4,1.15,0x75697d,'upper');for(const zz of [z,z+11,z+22,z+33])boxRect(inside,rect(x-.2,zz,1.2,.65),4,2.6,0xdadfdc,'upper');}
}
function fan(g,x,z,y,size=.7){const c=pt(x,z,y);for(let i=0;i<3;i++){const a=i*Math.PI*2/3,tip=c.clone().add(new THREE.Vector3(Math.cos(a)*size,-.05,Math.sin(a)*size));beam(g,c,tip,.10,0x818b88);}column(g,x,z,y,.38,.025,0x7c8584);}
function openStair(g,x,z,w,d,rise,y=0,openUnder=false){const r=rect(x,z,w,d),n=20;for(let i=0;i<n;i++){const h=rise*(i+1)/n;boxRect(g,rect(x,z+i*d/n,w,d/n),openUnder?y+h-.14:y,openUnder?.14:h,0xb9bdb8);boxRect(g,rect(x+w/2-.5,z+i*d/n,1,d/n),y+h+.01,.015,0xe1bc38);}if(openUnder)for(const xx of [x+1,x+w-1])beam(g,pt(xx,z,y-.08),pt(xx,z+d,y+rise-.08),.16,0x969e9e,'low');for(const xx of [x,x+w]){const a=pt(xx,z,y+1),b=pt(xx,z+d,y+rise+1);beam(g,a,b,.07,0x4c5a64,'low');for(let i=0;i<=n;i++){const t=i/n,p=a.clone().lerp(b,t);beam(g,p.clone().add(new THREE.Vector3(0,-.9,0)),p,.03,0x58656d,'low');}}}
function parapet(g,x,z,w,d,y,h=1.05){boxRect(g,rect(x,z,w,d),y+.18,h,0xe9ece5,'low');boxRect(g,rect(x-.2,z-.2,w+.4,d+.4),y+.18+h,.065,0xd1d6d0,'low');}
function hallStairsAndCorridors(){
 const west=feature('A',1,'Exposed playground stair');openStair(west,564,942,23,62,1.8,0,true);boxRect(west,rect(564,1004,49,13),1.8,.18,0xb9bdb8);const gg=new THREE.Group();gg.userData.key='A:1:westReturn';west.add(gg);openStair(gg,590,942,23,62,1.8,0,true);
 gg.rotation.y=Math.PI;const c=pt(601.5,973,0);gg.position.set(c.x*2,1.8,c.z*2);
 for(const x of [565,612])column(west,x,1013,0,1.8,.14);west.userData.openUnder=true;
 rail(west,564,1017,49,1,1.98);rail(west,564,1004,1,13,1.98);rail(west,613,1004,1,13,1.98);
 const upper=feature('A',2,'Playground stair landing');boxRect(upper,rect(590,930,23,12),3.6,.18,0xb9bdb8);rail(upper,590,930,1,12,3.8);rail(upper,613,930,1,12,3.8);
 const east=feature('A',1,'Exposed straight court stair');openStair(east,829,871,23,75,3.6,0,true);east.userData.footprint=[829,871,23,88];east.userData.translation=[-8,1];east.userData.openUnder=true;east.userData.northShift=58;const el=feature('A',2,'Court stair landing');boxRect(el,rect(809,946,43,13),3.6,.18,colors.circulation);rail(el,852,946,1,13,3.8);rail(el,809,959,43,1,3.8);column(east,851,956,0,3.6,.14);
 // Move the complete stair and landing together; preserve all rises and treads.
 for(const g of [east,el]){g.position.x+=HALL_EAST_SHIFT/7.45;g.userData.eastCorridorShift=HALL_EAST_SHIFT;}
 east.userData.footprint[0]+=HALL_EAST_SHIFT;east.userData.translation[0]+=HALL_EAST_SHIFT;
 for(const g of [west,east])g.userData.stairs=[{from:1,to:2,sheltered:false,flights:g===west?2:1}];
 const a=group('A',1);shelter(a,614,650,23,141,0);corridor('A',1,614,650,23,141);shelter(a,585,650,29,140,0);corridor('A',1,585,650,29,140);
 for(const l of [2,3]){
  const y=(l-1)*3.6,g=feature('A',l,`Hall west corridor L${l}`);
  boxRect(g,rect(585,650,29,280),y,.18,colors.circulation);shelter(g,585,665,29,265,y,3.35);
  // The C-side edge is the library/staff-room wall. H-side rails stop at the through link.
  rail(g,585,830,1,100,y+.18);
  if(l===3)rail(g,585,930,29,1,y+.18);
  const link=feature('C',l,`Hall–F link L${l}`);boxRect(link,rect(498,809,116,21),y,.18,colors.circulation);parapet(link,564,830,21,1,y);parapet(link,516,829,48,1,y);shelter(link,498,809,116,21,y,3.35);
  link.userData.connection={from:'Hall corridor',to:'F corridor',level:l,parapet:'H side',floor:[498,809,116,21]};
 }
 const terrace=feature('A',3,'Open L3 library terrace');boxRect(terrace,rect(614,617,85,48),7.2,.18,colors.circulation);boxRect(terrace,rect(585,650,39,15),7.2,.18,colors.circulation);
 // Open northern edge meets B at z617. Only the exposed side edges have parapets.
 // Landmark v0.9.9: the remaining marked C-side recess is solid L3 floor.
 boxRect(terrace,rect(585,631,29,19),7.2,.18,colors.circulation);
 terrace.userData.floorInfill=[585,631,29,19];
 // Continue the sound-room east wall north to the B edge with a low parapet.
 // The west-side door and the B approach at x652 stay open.
 parapet(terrace,699,617,1,20,7.2);
 terrace.userData.soundroomParapet=[699,617,1,20];
 terrace.userData.openToSky=true;terrace.userData.connection={from:'B',to:'Library approach',level:3,barrier:false};
 const link=feature('C',3,'ICT to library corridor');boxRect(link,rect(544,650,80,15),7.2,.18,colors.circulation);shelter(link,544,650,70,15,7.2,3.3);link.userData.floor=[544,650,80,15];
 // No bench or free-standing columns occupy the exposed terrace / new connection.
}
function lockerBank(g,x,z,w,d,y){
 boxRect(g,rect(x,z,w,d),y+.18,.9,0x9c917d,'low');const along=w>d;
 for(let row=0;row<3;row++)for(let col=0;col<4;col++)boxRect(g,rect(x+(along?col*w/4:0),z+(along?0:col*d/4),along?w/4-.4:w,along?d:d/4-.4),y+.2+row*.29,.27,[0xa55458,0xbdaa50,0x4f9a9c][row],'low');
}
function schoolCorridors(){
 for(let l=1;l<=4;l++)for(const [b,x,z,w,d] of [['D',210,573,288,20],['E',190,594,20,215],['F',210,809,288,21],['B',648,574,358,43]]){
  const g=feature(b,l,`${b} classroom corridor details L${l}`),y=(l-1)*3.6,along=w>d,edge=b==='F'?z:z+d;
  boxRect(g,rect(x,z,b==='B'?408:w,d),y+3.35,.16,0xc6cdcc,'upper');
  for(let i=0;i<=Math.ceil((along?w:d)/48);i++){const n=Math.ceil((along?w:d)/48),xx=along?x+w*i/n:x+w,zz=along?edge:z+d*i/n;if(!(b==='B'&&l===3&&xx<700))column(g,xx,zz,y,3.35,.14);}
  // Lockers occupy the wall between door openings; they never sit across a door.
  const rs=rooms.filter(v=>v.block===b&&v.level===l&&v.r.x*7.45+820>=x-2&&v.r.x*7.45+820<=x+w+2&&v.doorOpenings.length);
  for(const v of rs){const ds=v.doorOpenings.filter(d=>d.side===({D:'s',F:'n',E:'e',B:'s'})[b]);if(!ds.length)continue;const center=along?v.r.x*7.45+820:v.r.z*7.45+680;let length=24;if(ds.length===2){const mid=(along?ds[1].x-ds[0].x:ds[1].z-ds[0].z)*7.45;length=Math.min(26,mid-12);}else length=12;if(length<4)continue;
   const off=ds.length===1?-(along?v.r.w:v.r.d)*7.45*.3:0;
   lockerBank(g,along?center+off-length/2:x+1,along?(b==='F'?z+d-5:z+1):center+off-length/2,along?length:4,along?4:length,y);
  }
  for(let j=0;j<5;j++)boxRect(g,rect(along?x:x+w,along?edge:z,along?w:1,along?1:d),y+2.55+j*.12,.045,0xb49d67,'upper');
  g.userData.corridor={outerEdge:b==='F'?'north':b==='E'?'east':'south',lockers:'classroom wall'};
 }
 for(const l of [1,3]){const g=feature('C',l,`C garden corridor L${l}`);shelter(g,406,594,20,215,(l-1)*3.6,3.35);g.userData.gardenCorridor=true;}
 const c=group('C',1);boxRect(c,rect(497,726,20,1),0,3.4,0xe8e9e3,'upper');boxRect(c,rect(497,726,20,1),0,1,0x989e9d,'low');
 for(const l of [2,4,5]){
  const y=(l-1)*3.6,g=feature('C',l,`C hall-facing corridor L${l}`);
  boxRect(g,rect(l>=4?565:585,650,l>=4?49:29,159),y,.18,colors.circulation);if(l>=4)boxRect(g,rect(565,594,20,56),y,.18,colors.circulation);boxRect(g,rect(585,631,l>=4?29:52,19),y,.18,colors.circulation);
  boxRect(g,rect(l>=4?565:585,631,l>=4?49:29,178),y+3.4,.16,0xc6cdcc,'upper');if(l>=4)boxRect(g,rect(565,594,20,37),y+3.4,.16,0xc6cdcc,'upper');for(let z=650;z<=809;z+=31.8)column(g,614,z,y,3.4,.14);parapet(g,614,l===2?665:650,1,l===2?144:159,y,.78);
  if(l===4){boxRect(g,rect(614,650,1,159),y+3.18,.25,0xe9ece5,'upper');for(let z=650;z<809;z+=26){const d=Math.min(24,809-z);glassRect(g,rect(614,z,1,d),y+1.05,2.13,'louvred window');for(let h=1.18;h<3.15;h+=.22)boxRect(g,rect(614.4,z,1,d),y+h,.04,0x768181,'upper');}}
  else if(l===5){rail(g,614,650,1,139,y+.56);for(let z=655;z<800;z+=36)fan(g,600,z,y+3.0,.45);}
  else rail(g,614,665,1,144,y+.3);
  g.userData.connection={overlooks:'Hall',hallAccess:l===2,sheltered:true,enclosure:l===4?'louvred windows':l===5?'open bays with rails':'sheltered'};
 }
 for(const l of [4,5]){
  const y=(l-1)*3.6,north=feature('C',l,`C north end enclosure L${l}`),south=feature('C',l,`C H-end enclosure L${l}`);
  const wall=(g,x,z,w,d)=>{boxRect(g,rect(x,z,w,d),y+.18,1.05,colors.wall,'low');boxRect(g,rect(x,z,w,d),y+1.23,2.17,colors.wall,'upper');};
  wall(north,614,613,1,37);wall(north,595,613,19,1);
  boxRect(north,rect(585,613,29,18),y+3.4,.16,0xc6cdcc,'upper');
  north.userData.enclosure={level:l,faces:['east','north'],hallAccess:false,removedOverhang:[614,617,18,33]};
  boxRect(south,rect(585,809,29,21),y,.18,colors.circulation);
  boxRect(south,rect(585,809,29,21),y+3.4,.16,0xc6cdcc,'upper');
  wall(south,614,l===5?789:809,1,l===5?41:21);wall(south,564,830,50,1);
  south.userData.enclosure={level:l,faces:['east','south'],hallAccess:false,internalLink:'C / H return'};
 }
 // C's north and south junctions link D/F at L1–L4. The L5 ends only serve C/H.
 for(let l=1;l<=5;l++){
  const y=(l-1)*3.6,g=feature('C',l,`C end connections L${l}`);
  boxRect(g,rect(585,574,10,57),y,.18,colors.circulation);boxRect(g,rect(585,613,l>=4?29:47,18),y,.18,colors.circulation);
  boxRect(g,rect(498,574,87,20),y,.18,colors.circulation);boxRect(g,rect(498,809,87,21),y,.18,colors.circulation);shelter(g,498,809,87,21,y,3.4);
  if(l===5){boxRect(g,rect(498,574,1,20),y+.18,3.3,0xf2f0e9,'upper');boxRect(g,rect(498,809,1,21),y+.18,3.3,0xf2f0e9,'upper');}
  g.userData.connection={blocks:l<=4?['C','D','F']:['C','H'],level:l};
 }
 for(let l=1;l<=5;l++){
  const y=(l-1)*3.6,g=feature('H',l,`H toilet corridor L${l}`);
  boxRect(g,rect(498,830,18,51),y,.18,colors.circulation);boxRect(g,rect(512,868,54,13),y,.18,colors.circulation);
  // Blue wall surrounds the orange circulation strip, with north-facing toilet entrances.
  boxRect(g,rect(512,881,1,52),y+.18,1.05,0x9ba09f,'low');boxRect(g,rect(512,881,1,52),y+1.23,2.15,0xf0f1ec,'upper');
  shelter(g,498,830,18,51,y,3.4);shelter(g,512,868,54,13,y,3.4);
  if(l>1){parapet(g,498,830,1,51,y);parapet(g,498,881,14,1,y);}
  boxRect(g,rect(566,868,1,13),y+.18,3.2,0xf0f1eb,'upper');g.userData.connection={level:l,corridor:[512,868,54,13],toilets:'north-facing doors',noCrossRouteRails:true};
 }
 // Block G opens from the south corridor into an internal passage.
 for(let l=1;l<=4;l++){const g=feature('G',l,`G internal service passage L${l}`),y=(l-1)*3.6;boxRect(g,rect(585,493,10,81),y,.21,colors.circulation);boxRect(g,rect(585,493,10,81),y+3.45,.18,colors.roof,'upper');for(const [x,z,w,d] of [[595,493,1,81],[585,493,10,1]]){boxRect(g,rect(x,z,w,d),y+.21,1.02,colors.wall,'low');boxRect(g,rect(x,z,w,d),y+1.23,2.13,colors.wall,'upper');}g.userData.passage={entry:'south',floor:[585,493,10,81],blankFacades:['north','east']};}
}
function canteenAndHeritage(){
 const g=group('A',1);boxRect(g,rect(614,791,215,134),.215,.03,0xb9bcb9);boxRect(g,rect(614,791,215,134),3.4,.18,0xe3d8a6,'upper');
 for(let x=615;x<=827;x+=53)for(const z of [793,850,921]){boxRect(g,rect(x,z,2.7,2.7),0,3.4,0xebe6d8);boxRect(g,rect(x-.1,z-.1,2.9,2.9),.75,.25,0xc4a1a3);}
 for(let x=618;x<829;x+=14)boxRect(g,rect(x,791,.25,134),.25,.004,0x949b98);
 for(let z=792;z<925;z+=14)boxRect(g,rect(614,z,215,.25),.25,.004,0x949b98);
 for(let i=0;i<8;i++){const x=647+i*22.6;boxRect(g,rect(x+1,924.7,20,.5),.9,1.5,0x9caba7,'upper');boxRect(g,rect(x+1,922,20,4),.85,.1,0xd7d7c9);for(let j=0;j<8;j++)boxRect(g,rect(x+1,924.3,20,.3),1+j*.15,.026,0x7a8884,'upper');plaque(g,String(i+1),x+11,924,2.75,1.2,.6,0,'#463f32','#e5cf72');boxRect(g,rect(x+6,905,.65,17),.255,.01,0xe0b72e);}
 for(let row=0;row<3;row++)for(let col=0;col<4;col++){const x=630+col*45,z=808+row*32,c=[0x68959a,0xab5555,0x5f9268,0xd1a740][col];boxRect(g,rect(x,z,31,10),.74,.09,c);for(const zz of [z-4,z+13]){boxRect(g,rect(x,zz,31,3),.43,.08,c);for(const xx of [x+3,x+26])boxRect(g,rect(xx,zz,1,3),.0,.43,0x57625f);}fan(g,x+15,z,3.02,.5);}
 // Non-stall side: shutter, dark door, long basin, clear passage in front.
 boxRect(g,rect(614,799,.7,23),.3,2.6,0x969d99,'upper');for(let z=800;z<822;z+=2)boxRect(g,rect(613.8,z,.8,.3),.3,2.6,0x767e7a,'upper');boxRect(g,rect(614,827,.8,10),.2,2.4,0x34464a,'upper');boxRect(g,rect(614,846,5,48),.65,.16,0xc5ccca);plaque(g,'Bookshop',613,810,2.95,2,.5,Math.PI/2);
 for(let z=850;z<891;z+=8)column(g,617,z,.81,.19,.025,0x8d9fa5);
 const k=group('K',1);boxRect(k,rect(1022,780,211,87),3.4,.18,0xece9da,'upper');for(let x=1030;x<1220;x+=35){boxRect(k,rect(x,825,22,4),0,1.6,0x927e5b);boxRect(k,rect(x+3,824,9,1),.4,.6,0x6c8c62);bench(k,x,844);fan(k,x,812,3.1,.5);}for(let x=1070;x<1130;x+=3)boxRect(k,rect(x,836,1,13),.2,2.6,0xefeee4,'upper');
 // SCC windows and shoe shelves along the covered frontage.
 glassRect(k,rect(928,779.2,92,.5),.8,1.85,'SCC window');for(let x=931;x<1018;x+=20){boxRect(k,rect(x,778.9,.7,.8),.8,1.85,0xa8b1ac,'upper');boxRect(k,rect(x,773,13,4),.1,.6,0x8b8878,'low');}
}
function skywells(){
 const f=feature('C',1,'Planted front skywell');f.userData.openToSky=true;plantedStrip(f,588,626,19,22);plantedStrip(f,617,626,18,22);boxRect(f,rect(607,626,10,22),-.02,.10,0xaaa896);for(let z=631;z<645;z+=7){const m=new THREE.Mesh(new THREE.CylinderGeometry(.22,.22,.06,12),mat(0xc7b993));m.position.copy(pt(595,z,.06));f.add(m);}for(const [x,z] of [[590,628],[632,631]])foliage(f,x,z,.35,.75,true);
 const h=feature('H',1,'Narrow H hall skywell');h.userData.openToSky=true;plantedStrip(h,585,839,23,87);boxRect(h,rect(608,839,4,87),-.01,.08,0x434d4e);for(let z=840;z<926;z+=3)boxRect(h,rect(608,z,4,.3),.08,.025,0x929b93);
 for(let z=850;z<920;z+=25){column(h,596,z,0,2.9,.06,0x847863);for(let i=0;i<6;i++){const a=i*Math.PI/3;beam(h,pt(596,z,2.85),pt(596+Math.cos(a)*10,z+Math.sin(a)*10,2.4),.12,0x638656,'low');}}
}
function garden(){
 const g=feature('C',1,'Outdoor experiential garden');g.userData.grounds=true;boxRect(g,rect(216,596,187,208),-.12,.12,0x749360);
 // Revision 0.15: two circular edges traced from the supplied OneMap annotation.
 // Image proportions place the long axis north–south, nearer C and the south end.
 // The red/orange marks identify geometry, not finish colours.
 const arc=(cx,cz,r,start,end,n)=>Array.from({length:n+1},(_,i)=>{const a=(start+(end-start)*i/n)*Math.PI/180;return [cx+r*Math.cos(a),cz+r*Math.sin(a)];});
 const large=arc(297.735795,736.683367,79.083665,-84.981593,29.523887,48);
 const small=arc(313.284647,730.802343,56.794549,40.238758,260.436714,64);
 const outline=[...large,...small],pond=[[291.83,735.55],[282.45,716.36],[292.23,702.25],[307.6,704.43],[302.96,717.43],[323.34,745.57],[313.65,767.77],[289.11,769.78],[287.79,736.72]];
 const surface=(name,outer,holes,y,color)=>{
  const rings=[outer,...holes].map(r=>r.map(([x,z])=>{const p=pt(x,z,y);return new THREE.Vector2(p.x,p.z);}));
  const points=rings.flat(),triangles=THREE.ShapeUtils.triangulateShape(rings[0],rings.slice(1)),vertices=[];
  for(const triangle of triangles)for(const index of triangle){const p=points[index];vertices.push(p.x,y,p.y);}
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));geometry.computeVertexNormals();
  const material=mat(color).clone();material.side=THREE.DoubleSide;
  const mesh=new THREE.Mesh(geometry,material);mesh.name=name;mesh.userData.role='low';g.add(mesh);return mesh;
 };
 surface('Garden wood deck',outline,[pond],.45,0x69584a);
 surface('Garden angular pond',pond,[],.24,0x354e3e);
 // Both the deck opening and the recessed water follow the same straight polygon.
 for(let i=0;i<pond.length;i++){
  const a=pond[i],b=pond[(i+1)%pond.length];
  face(g,[pt(...a,.08),pt(...b,.08),pt(...b,.45),pt(...a,.45)],0x777f78,'low');
  beam(g,pt(...a,.465),pt(...b,.465),.075,0xa4aaa0,'low');
 }
 for(let i=0;i<outline.length;i++){
  const a=outline[i],b=outline[(i+1)%outline.length];
  face(g,[pt(...a,0),pt(...b,0),pt(...b,.45),pt(...a,.45)],0x5a4d41,'low');
 }
 // Photo facing C: glass barriers enclose the pond, not the outer deck.
 const glass=new THREE.MeshLambertMaterial({color:0x8ba59d,transparent:true,opacity:.32,side:THREE.DoubleSide,depthWrite:false});
 for(let i=0;i<pond.length;i++){
  const a=pond[i],b=pond[(i+1)%pond.length];
  boxRect(g,rect(a[0]-1.3,a[1]-1.3,2.6,2.6),.45,1.0,0x899979,'low');
  const pane=face(g,[pt(...a,.56),pt(...b,.56),pt(...b,1.35),pt(...a,1.35)],0x8ba59d,'low');pane.material=glass;
  beam(g,pt(...a,1.36),pt(...b,1.36),.025,0x9fa9a3,'low');
 }
 // Low planted island inside the angular pond.
 surface('Pond planted island',[[294,719],[299,717],[310,735],[307,741],[298,733]],[],.49,0x6c7958);
 for(const [x,z] of [[297,722],[303,729],[306,735]])foliage(g,x,z,.5,.28);
 // Curved concrete seating behind the pond, towards block C.
 // Keep the traced deck perimeter; seating occupies its eastern crescent.
 for(let tier=0;tier<3;tier++){
  const outer=arc(300,736,59+tier*6,-65,57,24),inner=arc(300,736,53+tier*6,57,-65,24);
  surface('Garden seating tier '+(tier+1),[...outer,...inner],[],.45+(tier+1)*.32,0xbcbdb0);
  for(let i=0;i<outer.length-1;i++)face(g,[pt(...outer[i],.45),pt(...outer[i+1],.45),pt(...outer[i+1],.45+(tier+1)*.32),pt(...outer[i],.45+(tier+1)*.32)],0xa8aca1,'low');
 }
 const rail=arc(300,736,72,-65,57,24);
 for(let i=0;i<rail.length;i++){
  if(i)beam(g,pt(...rail[i-1],2.25),pt(...rail[i],2.25),.035,0x9ea9a9,'low');
  beam(g,pt(...rail[i],1.38),pt(...rail[i],2.25),.022,0x9ea9a9,'low');
 }
 for(let i=0;i<4;i++)boxRect(g,rect(291.6+i*3.2,662,3.2,10),0,.1125*(i+1),0xb8b4a5,'low');
 // Board joints run along the new long axis and stop at every pond edge.
 const crossings=(ring,x)=>{const zz=[];for(let i=0;i<ring.length;i++){const a=ring[i],b=ring[(i+1)%ring.length];if((a[0]>x)!==(b[0]>x))zz.push(a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0]));}return zz.sort((a,b)=>a-b);};
 const inside=(ring,x,z)=>crossings(ring,x).filter(zz=>zz>z).length%2===1;
 for(let x=257;x<377;x+=1.6){
  const stops=[...crossings(outline,x),...crossings(pond,x)].sort((a,b)=>a-b);
  for(let i=0;i<stops.length-1;i++){const a=stops[i],b=stops[i+1],z=(a+b)/2;if(inside(outline,x,z)&&!inside(pond,x,z))line(g,[pt(x,a,.456).toArray(),pt(x,b,.456).toArray()],0x51483f);}
 }
 g.userData.deck={outline,pond,height:.45,waterHeight:.24,arcs:[{center:[297.735795,736.683367],radius:79.083665},{center:[313.284647,730.802343],radius:56.794549}],orientation:'north–south',source:'2026-10-13 garden photograph; original overhead deck outline retained'};
 // Long tentage edges run parallel to Block D; keep the agreed centre and dimensions.
 // Local point transform keeps this change entirely inside the garden group.
 const tent={center:[279,626],length:110,width:43,yaw:0,eaves:2.65,ridge:4.25};
 const tp=(x,z,y)=>pt(tent.center[0]+x*Math.cos(tent.yaw)-z*Math.sin(tent.yaw),tent.center[1]+x*Math.sin(tent.yaw)+z*Math.cos(tent.yaw),y);
 const half=tent.length/2,wide=tent.width/2;
 for(const side of [-1,1]){
  face(g,[tp(-half,side*wide,tent.eaves),tp(half,side*wide,tent.eaves),tp(half,0,tent.ridge),tp(-half,0,tent.ridge)],side<0?0xaeb8bf:0x9eaab3,'upper');
  beam(g,tp(-half,side*wide,tent.eaves),tp(half,side*wide,tent.eaves),.1,0x41494b);
 }
 for(let x=-half+2;x<=half-2;x+=26.5){
  for(const z of [-wide+2,wide-2])beam(g,tp(x,z,0),tp(x,z,tent.eaves),.1,0x444d4c);
  for(const z of [-wide,wide])beam(g,tp(x,z,tent.eaves),tp(x,0,tent.ridge),.06,0x41494b);
 }
 for(let x=-half;x<=half;x+=5.5)for(const z of [-wide,wide])beam(g,tp(x,z,tent.eaves+.02),tp(x,0,tent.ridge+.02),.022,0xd2d8db);
 for(const z of [-11,5])for(const offset of [-1.6,1.6]){
  beam(g,tp(-45,z+offset,.48),tp(45,z+offset,.48),.28,0x715744,'low');
  for(const x of [-42,0,42])beam(g,tp(x,z+offset,0),tp(x,z+offset,.48),.06,0x4b514b,'low');
 }
 g.userData.tentage=tent;
 const gc=pt(242,764,0);for(let i=0;i<8;i++){const a=i*Math.PI/4;column(g,242+Math.cos(a)*15,764+Math.sin(a)*15,0,2.1,.065,0x514f45);}const cone=new THREE.Mesh(new THREE.ConeGeometry(2.3,2,8),mat(0x5c5d56));cone.position.set(gc.x,3.1,gc.z);g.add(cone);
 for(const [x,z] of [[228,626],[399,665],[226,788],[393,782]])foliage(g,x,z,0,1.3);
 for(const x of [342,372])hydroponicsShelter(g,x,609,18,45);
 g.userData.elements={pavilion:[224,604.5,110,43],gazebo:[242,764],hydroponics:[[342,609,18,45],[372,609,18,45]]};

}
function hydroponicsShelter(g,x,z,w,d){
 const cover=new THREE.MeshLambertMaterial({color:0xc4d6d7,transparent:true,opacity:.6,side:THREE.DoubleSide});
 for(let i=0;i<12;i++){const a=Math.PI*i/12,b=Math.PI*(i+1)/12;const P=(t,zz)=>pt(x+w/2+Math.cos(t)*w/2,zz,1.3+Math.sin(t)*.65);const m=face(g,[P(a,z),P(a,z+d),P(b,z+d),P(b,z)],0xc4d6d7,'upper');m.material=cover;}
 for(let zz=z;zz<=z+d;zz+=d/3){const pts=[];for(let i=0;i<=16;i++){const a=Math.PI*i/16;pts.push(pt(x+w/2+Math.cos(a)*w/2,zz,1.3+Math.sin(a)*.65).toArray());}line(g,pts,0x879494);for(const xx of [x,x+w])column(g,xx,zz,0,1.3,.035,0x879494);}
 for(const xx of [x+2,x+10]){boxRect(g,rect(xx,z+2,5,d-4),.68,.14,0xe2e4d7);for(let zz=z+5;zz<z+d-2;zz+=7)foliage(g,xx+2,zz,.83,.17);}
}
function pitchedShelter(g,x,z,w,d,h){const top=h+1.9;face(g,[pt(x,z,h),pt(x+w,z,h),pt(x+w,z+d/2,top),pt(x,z+d/2,top)],0xb5bfc6,'upper');face(g,[pt(x,z+d,h),pt(x+w,z+d,h),pt(x+w,z+d/2,top),pt(x,z+d/2,top)],0xa4b0ba,'upper');for(const xx of [x+2,x+w-2])for(const zz of [z+2,z+d-2])column(g,xx,zz,0,h,.085,0x414e53);for(let xx=x;xx<x+w;xx+=6){beam(g,pt(xx,z,h+.025),pt(xx,z+d/2,top+.025),.027,0xd7dee0);beam(g,pt(xx,z+d,h+.025),pt(xx,z+d/2,top+.025),.027,0xd7dee0);}}
function playgroundShelters(){
 const g=feature('F',1,'Playground covered paths');g.userData.grounds=true;
 const roofs=[[433,984,82,16],[488,925,16,75],[433,1000,16,97],[488,933,94,16]];
 g.userData.shelters={removedRoof:[225,984,208,16],retainedGroundPath:[225,984,290,16],roofs};
 boxRect(g,rect(225,984,290,16),0,.1,colors.circulation);
 for(const [x,z,w,d] of roofs){boxRect(g,rect(x,z,w,d),0,.1,colors.circulation);const along=w>d;
  for(let i=0;i<12;i++){const a=i/12*Math.PI,b=(i+1)/12*Math.PI;const section=t=>({off:(1-Math.cos(t))*(along?d:w)/2,h:2.6+Math.sin(t)*.5});const A=section(a),B=section(b);const points=along?[pt(x,z+A.off,A.h),pt(x+w,z+A.off,A.h),pt(x+w,z+B.off,B.h),pt(x,z+B.off,B.h)]:[pt(x+A.off,z,A.h),pt(x+A.off,z+d,A.h),pt(x+B.off,z+d,B.h),pt(x+B.off,z,B.h)];face(g,points,0x8e9eaa,'upper');}
  const n=Math.ceil(Math.max(w,d)/38);for(let i=0;i<=n;i++){const xx=x+(along?w*i/n:1),zz=z+(along?1:d*i/n);column(g,xx,zz,0,2.7,.065,0x43515a);boxRect(g,rect(xx-1,zz-1,3,3),0,.27,0xd3ac2b);}}
 // The ground path and its seating survive the shelter removal.
 for(let x=231;x<405;x+=38)bench(g,x,988,0,23);
}
function liftStack(block,x,z,max){
 // Cyan reference: an enclosed lift shaft, opening south into the purple corridor.
 if(block==='K'&&x>1200){
  const west=x+18.5,width=18.5;
  for(let l=1;l<=max;l++){
   const g=feature('K',l,`K Foyer-side lift shaft L${l}`),y=(l-1)*3.6;
   boxRect(g,rect(west,z,width,25),y,.18,colors.circulation);boxRect(g,rect(west,z,width,25),y+3.4,.2,0xd7dbd4,'upper');
   for(const rr of [[west,z,width,1],[west,z,1,25],[x+36,z,1,25],[west,z+24,3.75,1],[west+14.75,z+24,3.75,1]])boxRect(g,rect(...rr),y+.18,3.22,0xe9ece7,'upper');
   boxRect(g,rect(west+3.75,z+24,11,1),y+2.75,.65,0xe9ece7,'upper');
   boxRect(g,rect(west+3.75,z+24.2,11,.4),y+.18,2.57,0x92999e,'upper');boxRect(g,rect(west+9.15,z+24.5,.2,.2),y+.18,2.57,0x515b64,'upper');
   plaque(g,String(l),west+16,z+25.1,y+2.2,.28,.36,0,'#34434b','#f7f7f2');
   g.userData.lift={servedLevels:Array.from({length:max},(_,i)=>i+1),level:l,plan:[west,z,width,25],entrance:'s',enclosed:true,glass:false,joins:[1233,780,37,34],eastEdge:1270};
   if(l<=3){const path=feature('K',l,`K lift accessible bypass L${l}`);boxRect(path,rect(x,z,18.5,25),y,.18,colors.circulation);if(l>1)mixedGuard(path,x,z,1,25,y);
    path.userData.connection={floor:[x,z,18.5,25],clearWidth:17.5/7.45,route:l===3?[[1260.75,781],[1260.75,792],[1242.25,792],[1242.25,732]]:null};
   }
  }
  return;
 }
 for(let l=1;l<=max;l++){
  const g=feature(block,l,`${block}${block==='K'?(x<1000?' Hall-side':' Foyer-side'):''} lift lobby L${l}`),y=(l-1)*3.6;
  boxRect(g,rect(x,z,22,27),y,.18,colors.circulation);const sideAccess=(block==='K'&&x<1000&&l>=2);for(const [xx,zz,w,d] of [[x,z,22,1],[x,z,1,sideAccess?10:27],[x+22,z,1,27]]){boxRect(g,rect(xx,zz,w,d),y+.18,1.15,0x999e9f,'low');boxRect(g,rect(xx,zz,w,d),y+1.33,2.1,0xf0f1eb,'upper');}boxRect(g,rect(x,z,22,27),y+3.4,.17,0xd7dbd4,'upper');
  windowBackingRect(g,rect(x+4,z+1,14,.6),y+.18,2.7,0xa5afb0);for(const dx of [6,13])glassRect(g,rect(x+dx,z+.6,2.2,.3),y+1,1.15,'lift vision panel');boxRect(g,rect(x+11,z+.4,.25,.4),y+.18,2.7,0x697477,'upper');plaque(g,String(l),x+18,z+25,y+2.5,.3,.45,0,'#f7f7f2','#34434b');
  for(let i=0;i<4;i++)boxRect(g,rect(x+i*5.5,z,.15,27),y+.185,.008,0xa9aaa2);
  g.userData.lift={servedLevels:Array.from({length:max},(_,i)=>i+1),level:l,plan:[x,z,22,27],entrance:block==='K'&&x<1000?'n':'s'};
  if(block==='K'&&x<1000){const c=pt(x+11,z+13.5,0);g.rotation.y=Math.PI;g.position.set(c.x*2,0,c.z*2);g.name=`K Hall-side lift lobby L${l}`;g.userData.lift.rotationDegrees=180;g.userData.lift.sideAccess=l>=2?'east':null;}
  if(block==='G')g.userData.lift.solidWestWall=[x,z,1,27];
  if(block==='G'&&l===5)g.userData.lift.connection='C L5 sheltered metal link';
 }
}
// Revision 0.11: connected floor surfaces and guards, authored from the marked photo boundaries.
function mixedGuard(g,x,z,w,d,y){
 const along=w>=d,len=along?w:d,n=Math.max(1,Math.ceil(len/22));
 for(let i=0;i<n;i++){const span=len/n,xx=x+(along?i*span:0),zz=z+(along?0:i*span);
  if(i%2)rail(g,xx,zz,along?span:1,along?1:span,y+.18);
  else boxRect(g,rect(xx,zz,along?span:1,along?1:span),y+.18,1.05,i%4===0?0xd1a123:0x79858f,'low');
 }
}
function revision11Connections(){
 // 26 Sep markup: red edge open, cyan metal rails, green alternating guards; rain cover retained.
 const b=feature('B',2,'B L2 rain cover and open corridor');
 const floors=[[686,617,HALL_EAST_EDGE-686,27],[1056,617,177,27]];
 for(const [x,z,w,d] of floors)hallBSlab(b,x,z,w,d,3.6,.18,colors.circulation);
 const cover=feature('B',2,'B L2 non-walkable rain cover');
 // The marked blue bay continues the yellow rain shelter, at the same height and finish.
 const rainCover=[HALL_EAST_EDGE,617,1056-HALL_EAST_EDGE,27];
 boxRect(cover,rect(...rainCover),3.48,.10,0xc6cdcc,'low');
 cover.userData.rainCover={footprint:rainCover,walkable:false};
 // Retain existing slabs. The marked B doorway crosses a short level threshold at the end of the rain cover.
 boxRect(b,rect(1032,616.75,24.25,27.25),3.6,.18,colors.circulation);
 // The exposed A approach shares the straight east edge with its sheltered run.
 rail(b,HALL_EAST_EDGE,617,1,27,3.78);
 rail(b,HALL_EAST_EDGE,617,1032-HALL_EAST_EDGE,1,3.78);
 mixedGuard(b,1032,617,1,27,3.6);
 mixedGuard(b,1032,644,201,1,3.6);mixedGuard(b,1056,617,177,1,3.6);
 // The crossed south edge is open. Metal rails protect the cover; the eastern return joins the existing alternating guard.
 b.userData.connection={level:2,from:'B corridor',to:'Under foyer L3 deck',floors,rainCover,rainCoverWalkable:false,threshold:[1032,617,24,27],blockBOpening:[1032,617,24,1],removedWalls:[[829,644,98,1],[1032,617,24,1],[1056,617,1,27]],metalRails:[[HALL_EAST_EDGE,617,1032-HALL_EAST_EDGE,1],[HALL_EAST_EDGE,617,1,27]],alternatingGuards:[[1032,617,1,27],[1032,644,201,1]],noPlaygroundStairAccess:true};
 for(const l of [2,3]){
  const y=(l-1)*3.6,g=feature('K',l,`Foyer link L${l}`);
  const north=l===2?617:637,depth=755-north;
  boxRect(g,rect(1233,north,37,depth),y,.18,colors.circulation);
  if(l===2){
   mixedGuard(g,1233,644,1,111,y);mixedGuard(g,1270,617,1,138,y);mixedGuard(g,1233,617,37,1,y);
  }else{
   // Shift the play-deck parapet west, around the continuous link floor.
   parapet(g,1233,637,1,118,y,.85);rail(g,1233,637,1,118,y+.38);
   rail(g,1270,732,1,23,y+.18);
  }
  g.userData.connection={level:l,floor:[1233,north,37,depth],underDeck:l===2,stairAccess:false,parapetX:l===3?1233:null,rectangularCorner:l===2?[1233,617,37,27]:null};
 }
 // End landings remain at K. Upper classroom windows no longer imply external circulation.
 for(let l=1;l<=6;l++){
  const y=(l-1)*3.6,g=feature('K',l,`K Hall-side core approach L${l}`);
  const north=l>=2?780:755;
  boxRect(g,rect(855,north,72,781-north),y,.18,colors.circulation);
  boxRect(g,rect(877,780,50,34),y,.18,colors.circulation);
  boxRect(g,rect(855,808,22,6),y,.18,colors.circulation);
  if(l>1){rail(g,855,north,72,1,y+.18);}
  boxRect(g,rect(855,780,72,34),y+3.4,.16,0xc9cfca,'upper');
  g.userData.connection={level:l,northEdge:north,flushWithClassrooms:l>=3,liftApproach:l>=2?'east':'north'};
  const infill=feature('K',l,`K Hall-side stair solid infill L${l}`);
  // Close the six-unit seam back to the lift stack on every storey.
  for(const rr of [[877,808,4,59],[920,814,7,53]])boxRect(infill,rect(...rr),y,3.6,0x737983,'upper');
  infill.userData.walls={footprints:[[877,808,4,59],[920,814,7,53]],liftSeam:[877,808,4,6],entranceRetained:[881,814,39,1]};

 }
 // Extend the existing sheltered walkway and its cover, keeping the hall wall fixed.
 const hall=feature('A',2,'Hall L2 inset east corridor'),width=HALL_EAST_EDGE-809;
 boxRect(hall,rect(809,665,width,352),3.6,.18,colors.circulation);
 boxRect(hall,rect(809,665,width,352),6.75,.18,0xcbd0c9,'upper');
 // The northern blue section stays exposed. Its B-side floor already reaches x927.
 boxRect(hall,rect(829,644,HALL_EAST_SHIFT,21),3.6,.18,colors.circulation);
 rail(hall,HALL_EAST_EDGE,644,1,302,3.78);rail(hall,HALL_EAST_EDGE,959,1,58,3.78);
 for(const z of [670,725,780,835,890,970])column(hall,HALL_EAST_EDGE,z,3.78,2.97,.12);
 hall.userData.connection={level:2,inset:true,floors:[[809,665,width,352],[829,644,HALL_EAST_SHIFT,21]],sheltered:true,cover:[809,665,width,352],exposedExtension:[829,644,HALL_EAST_SHIFT,21],directHallKLink:false,stairOpening:[HALL_EAST_EDGE,946,13],southFacade:'flat wall',eastEdge:HALL_EAST_EDGE,eastShift:HALL_EAST_SHIFT,kWestWallCentre:HALL_EAST_EDGE+.5};

}

function revision12Details(){
 for(const l of [2,3,4]){
  const g=feature('B',l,`B stair landing parapet L${l}`),y=(l-1)*3.6;
  parapet(g,1056,574,1,43,y);
  // The B west edge now meets the covered lift-return corridor.
  g.userData.parapet={edge:[1056,574,1,43],height:1.05,openAbove:true};
 }
}
// Revision 0.13: the purple C5 end corridor meets a railed steel link to G.
function revision13CGLink(){
 const y=14.4,front=feature('C',5,'C L5 enclosed G-side corridor');
 const wall=(x,z,w,d)=>{boxRect(front,rect(x,z,w,d),y+.18,1.05,colors.wall,'low');boxRect(front,rect(x,z,w,d),y+1.23,2.17,colors.wall,'upper');};
 wall(498,574,97,1);
 boxRect(front,rect(498,574,97,20),y+3.4,.16,0xc6cdcc,'upper');
 // Roof the short return to the existing C corridor without closing its doors.
 boxRect(front,rect(585,594,10,19),y+3.4,.16,0xc6cdcc,'upper');
 front.userData.enclosure={level:5,face:'north',floor:[498,574,97,20],return:[585,594,10,19],to:'C stair / G metal link'};
 const link=feature('G',5,'G L5 sheltered metal landing'),x=595,z=573,w=53,d=17,deck=y+.18;
 boxRect(link,rect(x,z,w,d),y,.18,0x818b91,'low');
 // Repeated shallow diagonal ribs give a chequered metal-sheet finish.
 for(let xx=x+1;xx<x+w-1;xx+=1.4)for(let zz=z+1;zz<z+d-1;zz+=1.4){
  const flip=(Math.round((xx-x)/1.4)+Math.round((zz-z)/1.4))%2;
  beam(link,pt(xx-.35,zz+(flip?-.3:.3),deck+.006),pt(xx+.35,zz+(flip?.3:-.3),deck+.006),.012,0xa7afb2,'low');
 }
 for(const xx of [x,x+w])boxRect(link,rect(xx,z,.8,d),y-.12,.16,0x47565e,'low');
 const guard=(ax,az,bx,bz)=>{
  const A=pt(ax,az,deck),B=pt(bx,bz,deck),n=Math.ceil(A.distanceTo(B)/.16);
  for(const h of [.12,.92,1.3])beam(link,A.clone().setY(deck+h),B.clone().setY(deck+h),h===.92?.045:.06,0x4b5a63,'low');
  for(let j=0;j<=n;j++){const P=A.clone().lerp(B,j/n);beam(link,P,P.clone().setY(deck+1.3),.025,0x5b6a72,'low');}
 };
 // Open at the G lift entrance and the C landing; guard the exposed edges.
 guard(595,573,626,573);guard(648,573,648,590);guard(603,590,648,590);
 boxRect(link,rect(x,z,w,d),y+2.8,.12,0xcdd0c9,'upper');
 for(const xx of [595,626,648]){
  beam(link,pt(xx,z,y+2.77),pt(xx,z+d,y+2.77),.10,0x35444e,'upper');
  if(xx!==626)for(const zz of [z,z+d])column(link,xx,zz,deck,2.62,.05,0x43515d);
 }
 for(const zz of [z,z+d])beam(link,pt(x,zz,y+2.73),pt(x+w,zz,y+2.73),.1,0x35444e,'upper');
 // A threshold warning stripe belongs at the lift-side end of the metal deck.
 boxRect(link,rect(627,573.3,20,1.3),deck+.01,.012,0xe2b22d,'low');
 link.userData.connection={level:5,from:'G lift lobby',to:'C north corridor and stair',floor:[x,z,w,d],surface:'chequered metal sheet',railing:'full metal balusters from deck with handrails',guardHeight:1.3,roofHeight:2.8,openings:[{edge:'north',from:626,to:648},{edge:'west',from:574,to:590}],removedWall:'C stair north face L5'};
}
function revision14LiftLinks(){
 for(let l=1;l<=4;l++){
  const y=(l-1)*3.6,g=feature('G',l,`G B sheltered lift links L${l}`);
  const floors=[[595,561,31,13],[632,573,16,44]];
  for(const r of floors){boxRect(g,rect(...r),y,.18,colors.circulation);boxRect(g,rect(...r),y+3.38,.16,0xc6cdcc,'upper');}
  // The last triangle follows the faceted stair end into its southern return.
  const turn=[[632,604.86],[648,604.86],[648,617],[623.86,617],[623.86,613]];slab(g,turn,y+.18,colors.circulation,'low');slab(g,turn,y+3.38,0xc6cdcc,'upper');
  if(l>1){rail(g,595,561,31,1,y+.18);rail(g,632,590,1,15,y+.18);rail(g,632,617,16,1,y+.18);}
  for(const [x,z] of [[600,562],[633,599],[638,616]])column(g,x,z,y,3.38,.1);
  g.userData.connection={level:l,from:'G south passage / C entry landing',via:'B lift landing',to:'B corridor',floors,lift:[626,546,22,27],sheltered:true};
 }
}
function campusPhotoRevision(){
 hallRoof();hallStairsAndCorridors();hallStairMidFloor();hallBlockBStairGrilles();hallBOpeningParapet();revision11Connections();revision12Details();schoolCorridors();canteenAndHeritage();skywells();garden();playgroundShelters();liftStack('G',626,546,5);liftStack('K',1233,755,6);liftStack('K',...K_HALL_LIFT_POSITION,6);revision13CGLink();revision14LiftLinks();
 // ISH bridge uses a dark frame, open railings, grey roofing and anti-slip deck grooves.
 const bridge=scene.getObjectByName('J4-link-bridge');for(let z=427;z<573;z+=3){line(bridge,[pt(191,z,11.035).toArray(),pt(200,z+2,11.035).toArray(),pt(209,z,11.035).toArray()],0x7f8988);}for(const x of [190,210])for(let z=430;z<573;z+=35){boxRect(bridge,rect(x,z,1,1),10.8,2.84,0x34414a,'upper');beam(bridge,pt(190,z,13.58),pt(210,z,13.58),.12,0x34414a);}
 // Existing B/K end linkways remain. No bridge crosses directly from K to the hall.
 const ground=groundGroup;for(let x=930;x<1225;x+=45)bench(group('K',1),x,739,0,29);
 window.GSIS_REVISION=REVISION;
}


function finishBatches(){for(const b of batch.values()){const mesh=new THREE.InstancedMesh(unitBox,mat(b.color),b.items.length);b.items.forEach((it,i)=>{tempMatrix.compose(new THREE.Vector3(it.x,it.y,it.z),it.q||new THREE.Quaternion(),new THREE.Vector3(it.w,it.h,it.d));mesh.setMatrixAt(i,tempMatrix);});mesh.userData.role=b.role;b.parent.add(mesh);}batch.clear();}
function buildGeometry() {
  grounds();
  buildCampus();
  facadeAccents();
  photoArchitecture();
  campusPhotoRevision();
}
function init() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x8ac9f0);
  buildSky();
  camera = new THREE.PerspectiveCamera(40, 1, 0.3, 2000);
  renderer = new THREE.WebGLRenderer({
    canvas: $('canvas'),
    antialias: true,
    alpha: false,
    powerPreference: 'low-power',
  });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  skyLight = new THREE.HemisphereLight(0xffffff, 0xb8c8d2, 1.9);
  scene.add(skyLight);
  sun = new THREE.DirectionalLight(0xffffff, 1.65);
  sun.position.set(-70, 140, 85);
  scene.add(sun);
  scene.add(sun.target);
  buildGeometry();
  REVISION.glazing = finishGlazing();
  finishBatches();
  for (const v of rooms.filter((v) => v.open)) {
    const g = group(v.block, v.level);
    for (const obj of g.children) {
      if (obj.userData.room === v && obj.userData.roof) obj.visible = false;
    }
  }
  selectionMesh = new THREE.LineSegments(
    new THREE.EdgesGeometry(unitBox),
    new THREE.LineBasicMaterial({ color: 0x8c3449, depthTest: false }),
  );
  selectionMesh.renderOrder = 100;
  selectionMesh.visible = false;
  scene.add(selectionMesh);
  interiorGroup = new THREE.Group();
  scene.add(interiorGroup);
  // Explicit source reconciliation is available to reviewers in the file itself.
  window.GSIS = {
    state: S,
    scene,
    camera,
    rooms,
    sourceVenues: SOURCE_VENUES,
    unplaced: SOURCE_VENUES.filter((v) => !v._used),
    renderer,
    selectRoom: (key) => selectRoom(rooms.find((v) => v.id === key || v.key === key)),
    setFloor,
    fit,
    render: requestRender,
  };
  window.modelDebug = window.GSIS;
  buildLabels();
  bind();
  setupVisuals();
  resize();
  updateView(false);
  fit(false);
  window.GSIS.paths = window.installCampusPaths?.({
    THREE,
    scene,
    rooms,
    S,
    coord,
    requestRender,
    setFloor,
    campus,
    fit,
    updateView,
    setBlock,
    animateTo,
    camera,
    pauseShowcase,
    closeCompactControls,
    setControls,
  });
}
function isRoomVisible(v) {
  return (S.floor === 0 || v.level === S.floor) && (S.block === 'all' || v.block === S.block);
}
function updateView(focus = false) {
  shadowDirty = true;
  for (const g of groups) {
    // Three.js hides a group only on explicit false. Preserve shared stairs and landings.
    const { grounds, level, block, visibleFromLevels = [] } = g.userData;
    g.visible =
      (!grounds || S.grounds) &&
      (!S.floor || level === S.floor || visibleFromLevels.includes(S.floor)) &&
      (S.block === 'all' || block === S.block);
    for (const m of g.children) {
      if (m.userData.role === 'upper') m.visible = !S.cut;
      if (m.userData.roof) m.visible = !S.cut && !m.userData.room?.open && !m.userData.noCeiling;
    }
  }
  groundGroup.visible = S.grounds;
  $('campus').classList.toggle('active', S.floor === 0 && S.block === 'all');
  $('campus').setAttribute('aria-pressed', String(S.floor === 0 && S.block === 'all'));
  document.querySelectorAll('[data-floor]').forEach((b) => {
    const active = +b.dataset.floor === S.floor;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', String(active));
  });
  $('levelSlider').value = S.floor || 1;
  $('floorCaption').textContent = S.floor ? 'Level ' + S.floor : 'Choose a level';
  $('block').value = S.block;
  $('cutaway').checked = S.cut;
  $('sceneTitle').textContent =
    S.block === 'all' ? (S.floor ? 'Level ' + S.floor : 'A school, in perspective.') : 'Block ' + S.block;
  $('sceneSubtitle').textContent =
    S.block === 'all'
      ? S.floor
        ? 'Rooms and circulation · Upper levels hidden'
        : 'Whole campus · Select a block or choose a level'
      : blockNames[S.block] + ' · ' + (S.floor ? 'Level ' + S.floor : 'All levels');
  $('filterNote').textContent = S.query ? 'Search all levels' : S.floor ? 'Level ' + S.floor : 'All levels';
  renderList();
  updateSelection();
  requestRender();
  if (focus) fit();
  window.GSIS.paths?.syncView?.();
}
function setFloor(l) {
  pauseShowcase();
  if (phi > 1.3) phi = 0.85;
  S.floor = l;
  S.cut = !!l;
  S.selected = null;
  if (S.block !== 'all' && !groups.some((g) => g.userData.block === S.block && g.userData.level === l))
    S.block = 'all';
  updateView(true);
}
function setBlock(block) {
  pauseShowcase();
  S.block = block;
  S.selected = null;
  if (block !== 'all' && S.floor &&
      !groups.some((g) => g.userData.block === block && g.userData.level === S.floor)) S.floor = 0;
  updateView(true);
}
function campus() {
  pauseShowcase();
  camera.fov = 40;
  camera.updateProjectionMatrix();
  S.floor = 0;
  S.block = 'all';
  S.cut = false;
  S.selected = null;
  S.query = '';
  $('search').value = '';
  updateView(true);
}
function roomName(v) {
  return v.name === 'Classroom' && v.short ? v.short : v.name;
}
function filteredRooms() {
  const q = S.query.trim().toLowerCase();
  return rooms
    .filter((v) => {
      if (q) return [v.id, v.name, v.short].join(' ').toLowerCase().includes(q);
      return isRoomVisible(v);
    })
    .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
}
function renderList() {
  const rs = filteredRooms();
  $('resultCount').textContent = rs.length + (rs.length === 1 ? ' unit' : ' units');
  $('roomList').innerHTML = rs.length
    ? rs
        .map(
          (v) =>
            `<button class="room-item ${S.selected === v ? 'selected' : ''}" data-room="${esc(v.key)}"><span class="ri-top"><strong>${esc(v.id)}</strong></span><span class="ri-name">${esc(roomName(v))}</span></button>`,
        )
        .join('')
    : '<div class="empty">No units match. Try a unit number or venue name.</div>';
}

function selectRoom(v) {
  pauseShowcase();
  if (!v) return;
  closeCompactControls();
  S.selected = v;
  S.floor = v.level;
  S.block = v.block;
  S.cut = true;
  updateView();
  focusRoom(v);
}
function roomNote(v) {
  if (v.unlocated) return 'Position pending confirmation.';
  if (v.id === 'B3-02A' || v.id === 'B3-02B')
    return 'Half classroom paired with ' + (v.id === 'B3-02A' ? 'B3-02B' : 'B3-02A') + '.';
  if (v.partition?.movable)
    return v.partition.adjoins ? 'Movable partition with ' + v.partition.adjoins + '.' : 'Movable partition.';
  return v.supplement ? 'Descriptive model reference.' : '';
}
function updateSelection() {
  const v = S.selected;
  interiorGroup.clear();
  selectionMesh.visible = !!v && !v.unlocated;
  if (v && !v.unlocated && S.cut && !v.open && !v.passage) restoreInterior(v);
  if (!v) {
    $('detail').hidden = true;
    return;
  }
  selectionMesh.position.set(v.r.x, v.y + 0.78, v.r.z);
  selectionMesh.scale.set(v.r.w + 0.15, 1.3, v.r.d + 0.15);
  $('detail').hidden = false;
  $('detail').innerHTML =
    `<button class="detail-close" id="closeDetail" aria-label="Clear selected unit">×</button><div class="eyebrow">Block ${v.block} · Level ${v.level}</div><h2>${esc(v.id)}</h2><div class="name">${esc(roomName(v))}</div><p class="detail-note">${esc(roomNote(v))}</p><div class="row"><button id="roomFit">Focus room</button><button id="blockFit">Show block</button></div>`;
  $('closeDetail').onclick = () => {
    S.selected = null;
    updateSelection();
    renderList();
    requestRender();
  };
  $('roomFit').onclick = () => focusRoom(v);
  $('blockFit').onclick = () => fit();
  document.dispatchEvent(
    new CustomEvent('landmark:select', { detail: { unitNumber: v.id, modelKey: v.key } }),
  );
}

function restoreInterior(v) {
  for (const side of ['n', 's', 'e', 'w']) {
    const gr = new THREE.Group();
    gr.userData.side = side;
    // Folded partitions have an opening marker, not a wall rectangle.
    for (const p of v.wallPanels || []) {
      if (p.side === side && !p.open) makeMesh(gr, p.r, p.y, p.h, p.color);
    }
    interiorGroup.add(gr);
  }
}
function updateInterior() {
  if (!interiorGroup) return;
  interiorGroup.visible = !!S.selected && S.cut;
  const v = S.selected;
  if (!v) return;
  for (const g of interiorGroup.children) {
    const side = g.userData.side;
    g.visible =
      side === 'n'
        ? camera.position.z >= v.r.z
        : side === 's'
          ? camera.position.z < v.r.z
          : side === 'w'
            ? camera.position.x >= v.r.x
            : camera.position.x < v.r.x;
  }
}
function buildLabels() {
  for (const block of Object.keys(blockNames)) {
    const vs = rooms.filter((v) => v.block === block);
    const bounds = new THREE.Box3();
    vs.forEach((v) => bounds.expandByPoint(new THREE.Vector3(v.r.x, v.y + v.height, v.r.z)));
    const center = bounds.getCenter(new THREE.Vector3());
    const el = document.createElement('button');
    el.className = 'map-label block';
    el.setAttribute('aria-description', blockNames[block]);
    el.title = blockNames[block];
    el.innerHTML =
      '<span>Block </span>' +
      block +
      ' <small>' +
      {
        A: 'Hall / Canteen',
        B: 'Learning',
        C: 'Staff / Specialist',
        D: 'Classrooms',
        E: 'Learning',
        F: 'Classrooms',
        G: 'Services',
        H: 'Services',
        J: 'Sports halls',
        K: 'MK / Specialist',
      }[block] +
      '</small>';
    el.onclick = () => setBlock(block);
    $('labels').append(el);
    labels.push({ el, block, position: center, type: 'block' });
  }
  for (const v of rooms.filter((v) => !v.unlocated)) {
    const el = document.createElement('button');
    el.className = 'map-label room';
    el.innerHTML = esc(v.id);
    el.onclick = () => selectRoom(v);
    $('labels').append(el);
    labels.push({ el, v, position: new THREE.Vector3(v.r.x, v.y + 0.35, v.r.z), type: 'room' });
  }
}
function placeLabels() {
  const w = $('viewport').clientWidth,
    h = $('viewport').clientHeight;
  const compact = w < 940 || h < 675,
    initials = w < 600 || h < 430;
  $('labels').classList.toggle('compact', compact);
  $('labels').classList.toggle('initials', initials);
  const used = [];
  const ordered = S.selected
    ? labels.slice().sort((a, b) => (b.v === S.selected) - (a.v === S.selected))
    : labels;
  for (const l of ordered) {
    const block = l.type === 'block';
    const show = block
      ? !S.floor && S.block === 'all'
      : S.floor > 0 && isRoomVisible(l.v) && (S.cut || l.v === S.selected);
    if (!S.labels || !show) {
      l.el.style.display = 'none';
      continue;
    }
    const projected = l.position.clone();
    if (block) projected.y += 3;
    projected.project(camera);
    const x = (projected.x * 0.5 + 0.5) * w,
      y = (-projected.y * 0.5 + 0.5) * h;
    let visible = projected.z < 1 && projected.z > -1 && x > 20 && x < w - 20 && y > 60 && y < h - 45;
    let position = { x, y };
    if (block) {
      // Keep the labels close to their blocks. At steep orbit angles hide occluded labels.
      const dx = initials ? 27 : compact ? 57 : 80,
        dy = compact ? 27 : 37;
      const offsets = [
        [0, 0],
        [0, -7],
        [0, 7],
        [9, 0],
        [-9, 0],
        [12, -9],
        [-12, 9],
        [0, 15],
        [0, -15],
        [21, 0],
        [-21, 0],
        [24, -9],
        [-24, 9],
        [0, -24],
        [0, 24],
        [18, 18],
        [-18, -18],
        [28, -16],
        [-28, 16],
      ];
      position = offsets
        .map(([a, b]) => ({ x: x + a, y: y + b }))
        .find((point) => !used.some((u) => Math.abs(u.x - point.x) < dx && Math.abs(u.y - point.y) < dy));
      visible = visible && !!position;
    } else if (l.v !== S.selected) {
      const size = (l.v.r.w * w) / (camera.position.distanceTo(l.position) * 0.78);
      visible =
        visible &&
        size >= 28 &&
        used.length < 44 &&
        !used.some((b) => Math.abs(x - b.x) < 55 && Math.abs(y - b.y) < 24);
    }
    l.el.style.display = visible ? 'block' : 'none';
    if (!visible) continue;
    l.el.style.left = position.x + 'px';
    l.el.style.top = position.y + 'px';
    l.el.classList.toggle('selected', l.v === S.selected);
    used.push(position);
  }
}
function updateCamera() {
  $('plan').setAttribute('aria-pressed', String(S.plan));
  $('perspective').setAttribute('aria-pressed', String(!S.plan));
  camera.position.set(
    camTarget.x + distance * Math.sin(phi) * Math.sin(theta),
    Math.max(0.45, camTarget.y + distance * Math.cos(phi)),
    camTarget.z + distance * Math.sin(phi) * Math.cos(theta),
  );
  camera.lookAt(camTarget);
  camera.updateMatrixWorld();
  updateInterior();
  $('northArrow').style.transform = 'rotate(' + (-theta * 180) / Math.PI + 'deg)';
}
// The tour writes the same orbit state used by manual navigation, so takeover preserves the pose.
const tour = {
  running: false,
  elapsed: 0,
  lastTime: null,
  curve: null,
  look: null,
  baseline: null,
  baselineTime: 0,
  quietUntil: 0,
  slowFrames: 0,
  stalledFrames: 0,
  sampleFrames: 0,
};
// Layout moves this same select into the outer toolbar. Keep its live reference
// so automatic quality changes (including Showcase) update the visible control.
const qualitySelect = $('visualQuality');
let visualQuality = 'cinematic',
  shadowDirty = true;
const showcaseStops = [
  ['Campus overview', [1770, 1130, 155], [780, 730, 8]],
  ['East perimeter', [1820, 580, 130], [790, 710, 8]],
  ['North perimeter', [1050, 10, 125], [720, 650, 8]],
  ['West perimeter', [-220, 360, 110], [530, 680, 8]],
  ['Southern perimeter', [180, 1240, 95], [610, 810, 8]],
  ['Hall roof', [530, 1200, 55], [722, 905, 13]],
  ['Hall roof and academic blocks', [440, 970, 42], [715, 835, 11]],
  ['Garden approach', [75, 1030, 64], [310, 727, 3]],
  ['Outdoor Experiential Garden', [135, 815, 50], [305, 735, 2]],
  ['Ground-level playground approach', [180, 910, 12], [290, 805, 1.7]],
  ['Garden south approach', [200, 850, 2.2], [300, 755, 1.7]],
  ['Garden west walk', [207, 785, 2.2], [300, 745, 1.7]],
  ['Ground-level garden flythrough', [207, 720, 2.2], [310, 720, 1.7]],
  ['Garden north approach', [220, 680, 2.2], [300, 650, 1.7]],
  ['Pavilion approach', [235, 674, 10], [285, 625, 1.7]],
  ['West academic wing', [150, 600, 18], [325, 680, 6]],
  ['Academic blocks around the garden', [70, 575, 55], [325, 700, 6]],
  ['Northern academic wing', [200, 410, 65], [420, 650, 8]],
  ['Campus overview', [1050, 150, 135], [770, 700, 8]],
];
function tourStatus(text) {
  $('showcaseStatus').textContent = text;
}
function pauseShowcase(reason = 'Paused · drag, pan or scroll to explore') {
  if (!tour.running) return;
  advanceShowcase(performance.now());
  tour.running = false;
  tour.lastTime = null;
  tour.baseline = null;
  $('showcase').classList.remove('active');
  $('showcase').setAttribute('aria-pressed', 'false');
  $('showcase').textContent = '▶ Showcase';
  tourStatus(reason);
  requestRender();
}
function startShowcase() {
  if (tour.running) {
    pauseShowcase();
    return;
  }
  S.floor = 0;
  S.block = 'all';
  S.cut = false;
  S.grounds = true;
  S.selected = null;
  S.plan = false;
  $('context').checked = true;
  followFit = false;
  setControls(false);
  showNotes(false);
  $('plan').classList.remove('active');
  $('perspective').classList.add('active');
  updateView();
  updateCamera();
  camera.fov = 40;
  camera.updateProjectionMatrix();
  // A low manual/room view can be inside a building. Start safely at the overview in that case.
  if (camera.position.y < 28) {
    camTarget.copy(pt(...showcaseStops[0][2]));
    const d = pt(...showcaseStops[0][1]).sub(camTarget);
    distance = d.length();
    theta = Math.atan2(d.x, d.z);
    phi = Math.acos(d.y / distance);
    updateCamera();
  }
  const framing = Math.max(1, Math.min(2.4, 0.95 / camera.aspect));
  const eyes = showcaseStops.map((s) => {
      const look = pt(...s[2]),
        eye = pt(...s[1]);
      return eye.y < 28 ? eye : eye.sub(look).multiplyScalar(framing).add(look);
    }),
    looks = showcaseStops.map((s) => pt(...s[2]));
  tour.entryEye = camera.position.clone();
  tour.entryLook = camTarget.clone();
  tour.eyes = eyes;
  tour.looks = looks;
  tour.curve = new THREE.CatmullRomCurve3(eyes, true, 'centripetal');
  tour.look = new THREE.CatmullRomCurve3(looks, true, 'centripetal');
  tour.elapsed = 0;
  tour.lastTime = null;
  tour.running = true;
  tour.baseline = null;
  tour.baselineTime = 0;
  tour.quietUntil = performance.now() + 400;
  tour.slowFrames = 0;
  tour.stalledFrames = 0;
  tour.sampleFrames = 0;
  tour.label = null;
  $('showcase').classList.add('active');
  $('showcase').setAttribute('aria-pressed', 'true');
  $('showcase').textContent = 'Ⅱ Pause';
  tourStatus('Starting Showcase · move the mouse to take control');
  requestRender();
}
function showcasePose(t) {
  const n = showcaseStops.length,
    q = (((t % 1) + 1) % 1) * n,
    i = Math.floor(q),
    j = (i + 1) % n,
    f = q - i,
    e = f * f * f * (f * (f * 6 - 15) + 10),
    eye = tour.curve.getPoint(t % 1),
    look = tour.look.getPoint(t % 1);
  // Smooth bounded heights avoid spline overshoot through ground/floors.
  eye.y = THREE.MathUtils.lerp(tour.eyes[i].y, tour.eyes[j].y, e);
  look.y = THREE.MathUtils.lerp(tour.looks[i].y, tour.looks[j].y, e);
  return { eye, look };
}
function advanceShowcase(now) {
  if (!tour.running) return;
  if (tour.lastTime !== null) {
    const dt = now - tour.lastTime;
    tour.elapsed += Math.min(Math.max(0, dt), 100);
    if (dt > 0 && !document.hidden) {
      tour.stalledFrames = dt > 150 ? tour.stalledFrames + 1 : 0;
      tour.sampleFrames++;
      if (dt > 50) tour.slowFrames++;
    }
  }
  tour.lastTime = now;
  const duration = showcaseStops.length * 8000,
    p = (tour.elapsed % duration) / duration,
    { eye, look } = showcasePose(p),
    f = Math.min(1, tour.elapsed / 5000),
    ease = f * f * f * (f * (f * 6 - 15) + 10);
  if (f < 1) {
    eye.lerpVectors(tour.entryEye, eye.clone(), ease);
    look.lerpVectors(tour.entryLook, look.clone(), ease);
  }
  const delta = eye.clone().sub(look);
  camTarget.copy(look);
  distance = delta.length();
  theta = Math.atan2(delta.x, delta.z);
  phi = Math.acos(Math.max(-1, Math.min(1, delta.y / distance)));
  const index = Math.floor(p * showcaseStops.length);
  if (tour.label !== showcaseStops[index][0]) {
    tour.label = showcaseStops[index][0];
    tourStatus(tour.label + ' · move the mouse to take control');
  }
  // Avoid spending minutes collecting samples on a software renderer.
  if (visualQuality !== 'lite' && (tour.stalledFrames >= 6 || tour.sampleFrames >= 120)) {
    if (tour.stalledFrames >= 6 || tour.slowFrames > tour.sampleFrames * 0.6) {
      setVisualQuality('lite', false);
      tourStatus(tour.label + ' · lighter graphics enabled');
    }
    tour.sampleFrames = 0;
    tour.slowFrames = 0;
  }
}
function watchTourMouse(e) {
  if (e.pointerType !== 'mouse' || !tour.running || e.buttons) return;
  const now = performance.now();
  if (now < tour.quietUntil) return;
  // Compare displacement within a short window: small jitter and slow resting-hand drift are tolerated.
  if (!tour.baseline || now - tour.baselineTime > 650) {
    tour.baseline = { x: e.clientX, y: e.clientY };
    tour.baselineTime = now;
    return;
  }
  if (Math.hypot(e.clientX - tour.baseline.x, e.clientY - tour.baseline.y) >= 12) pauseShowcase();
}
function setupVisuals() {
  renderer.shadowMap.enabled = false;
  renderer.shadowMap.autoUpdate = false;
  try {
    const saved = localStorage.getItem('gsis-visual-quality');
    if (['cinematic', 'balanced', 'lite'].includes(saved)) visualQuality = saved;
  } catch (_) {}
  window.GSIS.effects = window.installCampusRender?.({
    THREE,
    scene,
    renderer,
    camera,
    sun,
    skyLight,
    groundGroup,
    state: S,
    requestRender,
    setVisualQuality,
    isMoving: () => tour.running || dragging,
  });
  setVisualQuality(visualQuality, false);
  window.GSIS.showcase = {
    start: startShowcase,
    pause: pauseShowcase,
    state: tour,
    stops: showcaseStops,
    pose: showcasePose,
  };
  window.GSIS.setVisualQuality = setVisualQuality;
}
function setVisualQuality(value, persist = true) {
  visualQuality = ['cinematic', 'lite'].includes(value) ? value : 'balanced';
  if (!window.GSIS.effects) {
    qualitySelect.querySelector('option[value="cinematic"]').disabled = true;
    if (visualQuality === 'cinematic') visualQuality = 'balanced';
  }
  qualitySelect.value = visualQuality;
  renderer.shadowMap.enabled = false;
  skyLight.intensity = 1.9;
  sun.intensity = 1.65;
  skyLight.color.set(0xffffff);
  sun.color.set(0xffffff);
  shadowDirty = false;
  window.GSIS.effects?.setEnabled(visualQuality === 'cinematic');
  if (persist)
    try {
      localStorage.setItem('gsis-visual-quality', visualQuality);
    } catch (_) {}
  resize();
}
function requestRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame((now) => {
    renderQueued = false;
    if (!renderer || renderer.getContext().isContextLost()) return;
    advanceShowcase(now);
    updateCamera();
    if (shadowDirty && renderer.shadowMap.enabled) {
      renderer.shadowMap.needsUpdate = true;
      shadowDirty = false;
    }
    if (!window.GSIS.effects?.render()) renderer.render(scene, camera);
    placeLabels();
    window.GSIS.paths?.project?.();
    if (tour.running) requestRender();
  });
}

// Refit on resize until the user moves the camera or chooses a route.
let followFit = false;
function resize() {
  const v = $('viewport'),
    w = v.clientWidth,
    h = v.clientHeight;
  if (!w || !h) return;
  const ratio = Math.min(devicePixelRatio, visualQuality === 'lite' ? 1 : 1.5);
  const size = renderer.getSize(new THREE.Vector2());
  const sameSize = size.width === w && size.height === h;
  if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
  if (!sameSize) renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (!sameSize && followFit && !tour.running) fit();
  requestRender();
}
function animateTo(target, dist) {
  followFit = false;
  camTarget.copy(target);
  distance = Math.max(12, Math.min(1500, dist));
  requestRender();
}

const featureBounds = new WeakMap();
function fit() {
  pauseShowcase();
  // Keep both near and far edges inside the perspective frustum as the viewport changes.
  const axis = new THREE.Vector3().setFromSphericalCoords(1, phi, theta);
  const right = new THREE.Vector3(Math.cos(theta), 0, -Math.sin(theta));
  const up = new THREE.Vector3().crossVectors(axis, right);
  const tan = Math.tan((camera.fov * Math.PI) / 360);
  const halfWidth = tan * camera.aspect * 0.92,
    halfHeight = tan * Math.max(0.52, Math.min(0.83, 1 - 110 / $('viewport').clientHeight));
  let left = Infinity,
    bottom = Infinity,
    top = -Infinity,
    end = -Infinity;
  const bounds = new THREE.Box3(),
    pt = new THREE.Vector3();
  function include(x, y, z) {
    pt.set(x, y, z);
    bounds.expandByPoint(pt);
    const u = pt.dot(right),
      v = pt.dot(up),
      depth = pt.dot(axis);
    left = Math.min(left, u - depth * halfWidth);
    end = Math.max(end, u + depth * halfWidth);
    bottom = Math.min(bottom, v - depth * halfHeight);
    top = Math.max(top, v + depth * halfHeight);
  }
  for (const v of rooms) {
    if (v.unlocated || !isRoomVisible(v)) continue;
    const { x, z, w, d } = v.r;
    for (const xx of [x - w / 2, x + w / 2])
      for (const zz of [z - d / 2, z + d / 2]) for (const y of [v.y, v.y + v.height]) include(xx, y, zz);
  }
  // Circulation features extend beyond the register, especially K's two end cores.
  for (const group of groups) {
    if (!group.visible || !/stair|lift|corridor|landing|link/i.test(group.name)) continue;
    if (!featureBounds.has(group)) featureBounds.set(group, new THREE.Box3().setFromObject(group));
    const box = featureBounds.get(group);
    if (box.isEmpty()) continue;
    for (const x of [box.min.x, box.max.x])
      for (const z of [box.min.z, box.max.z])
        for (const y of [box.min.y, box.max.y]) include(x, y, z);
  }
  if (S.floor <= 1 && S.block === 'all' && S.grounds) {
    for (const [px, pz] of [
      [47, 186],
      [503, 186],
      [1634, 456],
      [1634, 1194],
      [47, 1194],
    ]) {
      const [x, z] = coord(px, pz);
      include(x, -0.8, z);
    }
  }
  if (bounds.isEmpty()) return;
  const center = bounds.getCenter(pt).dot(axis);
  const target = axis
    .multiplyScalar(center)
    .addScaledVector(right, (left + end) / 2)
    .addScaledVector(up, (bottom + top) / 2);
  const dist = Math.max((end - left) / (2 * halfWidth), (top - bottom) / (2 * halfHeight));
  animateTo(target, dist - center);
  followFit = true;
}
function focusRoom(v) {
  pauseShowcase();
  if (v.unlocated) {
    fit();
    return;
  }
  phi = 0.85;
  S.plan = false;
  $('plan').classList.remove('active');
  $('perspective').classList.add('active');
  animateTo(
    new THREE.Vector3(v.r.x, v.y + 0.7, v.r.z),
    Math.max(v.r.w / Math.max(camera.aspect, 0.6), v.r.d) * 2.5 + 8,
  );
}

const compactControls = matchMedia('(max-width: 900px)');
function setControls(open) {
  $('sidebar').classList.toggle('open', open);
  $('menu').setAttribute('aria-expanded', String(open));
  resize();
}
function closeCompactControls() {
  if (compactControls.matches && $('sidebar').classList.contains('open')) {
    setControls(false);
    $('menu').focus({ preventScroll: true });
  }
}
function showNotes(show) {
  $('infoPanel').hidden = !show;
  $('infoButton').setAttribute('aria-expanded', String(show));
  if (show) $('closeInfo').focus({ preventScroll: true });
}
function bind() {
  setControls(!compactControls.matches);
  compactControls.addEventListener('change', () => setControls(!compactControls.matches));
  $('closeControls').onclick = () => {
    setControls(false);
    $('menu').focus({ preventScroll: true });
  };
  $('menu').onclick = () => {
    const open = !$('sidebar').classList.contains('open');
    setControls(open);
    if (open) $('closeControls').focus({ preventScroll: true });
  };

  $('showcase').onclick = startShowcase;
  qualitySelect.onchange = (e) => setVisualQuality(e.target.value);
  document.addEventListener('pointermove', watchTourMouse);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pauseShowcase('Paused while this tab is inactive');
  });
  window.addEventListener('blur', () => pauseShowcase());
  $('invertVertical').checked = S.invertVertical;
  $('invertVertical').onchange = (e) => {
    S.invertVertical = e.target.checked;
    try {
      localStorage.setItem('gsis-invert-vertical-orbit', String(S.invertVertical));
    } catch (_) {}
  };
  $('campus').onclick = () => {
    campus();
    closeCompactControls();
  };
  $('levels').onclick = (e) => {
    const b = e.target.closest('[data-floor]');
    if (b) {
      setFloor(+b.dataset.floor);
      closeCompactControls();
    }
  };
  $('levelSlider').oninput = (e) => setFloor(+e.target.value);
  $('block').onchange = (e) => {
    setBlock(e.target.value);
    closeCompactControls();
  };
  $('cutaway').onchange = (e) => {
    pauseShowcase();
    S.cut = e.target.checked;
    updateView();
  };
  $('context').onchange = (e) => {
    pauseShowcase();
    S.grounds = e.target.checked;
    updateView(followFit);
  };
  $('labelsToggle').onchange = (e) => {
    S.labels = e.target.checked;
    requestRender();
  };
  $('search').oninput = (e) => {
    S.query = e.target.value;
    renderList();
    $('filterNote').textContent = S.query ? 'Search all levels' : S.floor ? 'Level ' + S.floor : 'All levels';
  };
  $('roomList').onclick = (e) => {
    const b = e.target.closest('[data-room]');
    if (b) selectRoom(rooms.find((v) => v.key === b.dataset.room));
  };
  $('reset').onclick = () => fit();
  $('plan').onclick = () => {
    pauseShowcase();
    S.plan = true;
    theta = 0;
    phi = 0.001;
    $('plan').classList.add('active');
    $('perspective').classList.remove('active');
    fit();
  };
  $('perspective').onclick = () => {
    pauseShowcase();
    S.plan = false;
    theta = 0.62;
    phi = 0.8;
    $('perspective').classList.add('active');
    $('plan').classList.remove('active');
    fit();
  };
  $('infoButton').onclick = () => {
    closeCompactControls();
    showNotes($('infoPanel').hidden);
  };
  $('closeInfo').onclick = () => {
    showNotes(false);
  };
  window.addEventListener('resize', resize);
  new ResizeObserver(resize).observe($('viewport'));
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName))
      return;
    if (/^[1-6cf]$/i.test(e.key) || e.key === 'Escape') pauseShowcase();
    if (e.key >= '1' && e.key <= '6') setFloor(+e.key);
    if (e.key.toLowerCase() === 'c') campus();
    if (e.key.toLowerCase() === 'f') fit();
    if (e.key === 'Escape') {
      closeCompactControls();
      S.selected = null;
      updateSelection();
      requestRender();
      showNotes(false);
    }
  });
  const canvas = $('canvas'),
    pointers = new Map();
  canvas.addEventListener('webglcontextlost', () => {
    pauseShowcase();
    tourStatus('Graphics interrupted. Reload if the view stays blank.');
  });
  canvas.addEventListener('webglcontextrestored', () => {
    tourStatus('');
    requestRender();
  });
  canvas.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', '+', '=', '-'].includes(e.key)) return;
    e.preventDefault();
    pauseShowcase();
    followFit = false;
    if (e.key === '+' || e.key === '=') distance = Math.max(9, distance / 1.12);
    else if (e.key === '-') distance = Math.min(1500, distance * 1.12);
    else {
      const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft');
      const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp');
      if (S.plan || e.shiftKey) pan(dx * 30, dy * 30);
      else {
        theta -= dx * 0.12;
        phi = Math.max(0.08, Math.min(1.48, phi - dy * 0.1));
      }
    }
    requestRender();
  });
  let down = null,
    prevDist = 0;
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    pauseShowcase();
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    lastPointer = { x: e.clientX, y: e.clientY };
    down = { x: e.clientX, y: e.clientY, moved: false, button: e.button };
    if (pointers.size === 2) {
      const a = [...pointers.values()];
      prevDist = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    dragging = true;
    followFit = false;
    const old = pointers.get(e.pointerId),
      dx = e.clientX - old.x,
      dy = e.clientY - old.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) down.moved = true;
    if (pointers.size === 2) {
      const a = [...pointers.values()],
        d = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
      if (prevDist) distance = Math.min(1500, Math.max(9, (distance * prevDist) / d));
      prevDist = d;
      pan(dx * 0.5, dy * 0.5);
    } else if (e.buttons === 2 || e.shiftKey || S.plan) pan(dx, dy);
    else {
      theta -= dx * 0.006;
      phi = Math.max(
        0.08,
        Math.min(
          1.48,
          phi + dy * 0.006 * (S.invertVertical && e.pointerType === 'mouse' && down?.button === 0 ? -1 : 1),
        ),
      );
      S.plan = false;
      $('plan').classList.remove('active');
      $('perspective').classList.add('active');
    }
    requestRender();
  });
  canvas.addEventListener('pointerup', (e) => {
    pointers.delete(e.pointerId);
    if (down && !down.moved && down.button === 0 && pointers.size === 0) pick(e);
    if (!pointers.size) {
      down = null;
      prevDist = 0;
      finishDrag();
    }
  });
  function finishDrag() {
    if (dragging) {
      dragging = false;
      requestRender();
    }
  }
  canvas.addEventListener('pointercancel', (e) => {
    pointers.delete(e.pointerId);
    down = null;
    if (!pointers.size) finishDrag();
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      pauseShowcase();
      followFit = false;
      e.preventDefault();
      distance = Math.max(9, Math.min(1500, distance * Math.exp(e.deltaY * 0.001)));
      requestRender();
    },
    { passive: false },
  );
}
function pan(dx, dy) {
  const scale = distance * 0.0009;
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  camTarget.addScaledVector(right, -dx * scale);
  camTarget.addScaledVector(up, dy * scale);
}
function pick(e) {
  const r = $('canvas').getBoundingClientRect();
  const p = new THREE.Vector2(
    ((e.clientX - r.left) / r.width) * 2 - 1,
    (-(e.clientY - r.top) / r.height) * 2 + 1,
  );
  const ray = new THREE.Raycaster();
  ray.setFromCamera(p, camera);
  const visible = pickables.filter((m) => m.visible && m.parent.visible);
  const hit = ray.intersectObjects(visible, false)[0];
  if (hit) selectRoom(hit.object.userData.room);
}
try {
  init();
} catch (error) {
  console.error(error);
  document.querySelector('.app').classList.add('unavailable');
  $('error').hidden = false;
  // The embedded map still needs the model's doors and stair landings when
  // the browser cannot create a WebGL renderer. No camera or GPU is needed.
  if (!renderer && scene && window !== window.top && window.installCampusPaths?.data) {
    try {
      buildGeometry();
      window.campusRouteData = window.installCampusPaths.data(scene, rooms);
    } catch (routeError) {
      console.warn('Walking routes unavailable', routeError);
    }
  }
}
