// ===========================================================================
// app-core.js — Constants, date/permission helpers, shared components, App itself.
//
// index.html fetches these files and concatenates them in this fixed order:
//   core -> tenders -> schedule -> zone -> reports -> mount
// They share one scope, exactly as when everything lived in app.js.
// Function declarations hoist across the whole bundle, so the order only
// matters for the mount, which must come last.
// ===========================================================================

const {useState,useEffect,useRef,useCallback}=React;

class ErrorBoundary extends React.Component{
  constructor(props){super(props);this.state={err:null,info:null};}
  static getDerivedStateFromError(err){return{err,info:null};}
  componentDidCatch(err,info){this.setState({err,info});}
  render(){
    if(this.state.err){
      return React.createElement("div",{style:{padding:24,fontFamily:"monospace",color:"#b3302a",whiteSpace:"pre-wrap",fontSize:13,background:"#fff",minHeight:"100vh"}},
        "REACT RENDER ERROR:\n"+(this.state.err.message||String(this.state.err))+"\n\nComponent stack:\n"+(this.state.info&&this.state.info.componentStack||"no stack"));
    }
    return this.props.children;
  }
}

const KEYS_IMP="pp_improvements";
const KEYS_PINS="pp_user_pins";
const KEYS_PREFS="pp_user_prefs";

const KEYS_CORR="pp_correspondences";
const KEYS_AWN="pp_awn";
const KEYS_ROOMS="pp_rooms";
const KEYS_KPIS="pp_kpis";
const KEYS_MEETINGS="pp_meetings";
const KEYS_MOMS="pp_moms";
const KEYS_SCHEDULES="pp_schedules";
const KEYS_READINESS="pp_readiness";
// Steel module (app-steel.js). Three lists, each one Firestore document like every other key.
const KEYS_STEEL_DOCKETS="pp_steel_dockets";
const KEYS_STEEL_WBS="pp_steel_wbs";
const KEYS_STEEL_PERIODS="pp_steel_periods";   // Friday readiness answers, one entry per schedule task
// Inventory module (app-inventory.js). One document per register.
const KEYS_INV_ITEMS="pp_inv_items";
const KEYS_INV_POS="pp_inv_pos";
const KEYS_INV_DOCKETS="pp_inv_dockets";
const KEYS_INV_ISSUES="pp_inv_issues";
const KEYS_INV_COUNTS="pp_inv_counts";
// Concrete module (app-concrete.js).
const KEYS_CON_TYPES="pp_concrete_types";
const KEYS_CON_WBS="pp_concrete_wbs";
const KEYS_CON_POURS="pp_concrete_pours";
const KEYS_CON_CUTOFFS="pp_concrete_cutoffs";
// Manpower module (app-manpower.js): one entry per week (approved / planned / real hours by company).
const KEYS_MANPOWER="pp_manpower";
const KEYS_MANPOWER_PLAN="pp_manpower_plan";   // plan lines: workers × weeks × hours → planned hours
const KEYS_MANPOWER_META="pp_manpower_meta";   // € budget (one record, kind "budget") + overview notes (kind "note")
// A schedule is a weekly bar-chart plan for one zone.
// rows = [{id, kind:"category"|"task", label, cells:{ "<mondayISO>": "plan"|"actual"|"both" }}]
function newSchedule(overrides){return Object.assign({id:uuid(),zone:"",title:"New schedule",startDate:today(),weeks:12,rows:[],holidayWeeks:[],groups:[],createdAt:today(),updatedAt:today(),updatedBy:window._currentUser?window._currentUser.name:""},overrides||{});}
// Reference documents attached to a schedule: setting-out plans, sections, details.
// The file itself lives on SharePoint — we only keep the link, so there is no size limit
// and access stays governed by SharePoint permissions.
// ---------------------------------------------------------------------------
// Printable reports.
// Each one opens a standalone tab holding plain HTML: the browser's own print
// dialog turns it into a PDF. Keeping them out of the app DOM means the app's
// own print rules can never crop or reflow them.
// ---------------------------------------------------------------------------
function newMeeting(overrides){return Object.assign({id:uuid(),zone:"",date:today(),attendance:{},createdAt:today(),createdBy:window._currentUser?window._currentUser.name:""},overrides||{});}
const KEYS={
  tasks:"pp_tasks", trackers:"pp_trackers", tenders:"pp_tenders",
  contractors:"pp_contractors", people:"pp_people", tags:"pp_tags",
  packages:"pp_packages", groups:"pp_groups", tagrules:"pp_tagrules", pkgrules:"pp_pkgrules",
  pkgowners:"pp_pkgowners", zones:"pp_zones", zoneowners:"pp_zoneowners", pkgsubcontractors:"pp_pkgsubcontractors", pkgsubnames:"pp_pkgsubnames",
  tenderrules:"pp_tenderrules",
  peopleemails:"pp_people_emails", defaultcc:"pp_default_cc", peopleaccess:"pp_people_access",
  durations:"pp_durations"
};
const SEED_ZONES=["P2/P1","LO"];
// The app owner: only this profile can change global durations.
const APP_ADMIN="HORN, Philippe";
// Tolerant match: ignores commas, extra spaces, accents and word order ("HORN Philippe" == "Philippe HORN")
function _normName(s){
  return (s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"")
    .toLowerCase().replace(/[^a-z ]/g," ").split(/\s+/).filter(Boolean).sort().join(" ");
}
function isAppAdmin(name){return _normName(name)===_normName(APP_ADMIN);}
// zoneOwners[zone] may be a single name (legacy) or an array of names
function zoneLeadersOf(zoneOwners,zone){
  var v=(zoneOwners||{})[zone];
  if(!v)return[];
  return Array.isArray(v)?v:[v];
}
// A read-only person can open everything they are allowed to see and change nothing.
// The check is deliberately in one place: scattered ad-hoc tests are how a "view only"
// account ends up able to delete something.
function isReadOnly(){return !!window._ppReadOnly;}
function mayDelete(){return !!window._ppMayDelete;}
function blockIfReadOnly(){
  if(!window._ppReadOnly)return false;
  safeAlert("Your account is set to read only.\n\nYou can open and print everything, but not change it. Ask "+APP_ADMIN+" if you need to edit.");
  return true;
}
function canEditZoneSchedule(zoneOwners,zone,user){
  if(window._ppReadOnly)return false;          // read-only beats every other rule
  if(isAppAdmin(user))return true;
  return zoneLeadersOf(zoneOwners,zone).indexOf(user)>=0;
}
// All configurable lead times, in the unit shown to the user. Editable in Settings > Durations.
const DEFAULT_DURATIONS={
  // Every procurement duration is in CALENDAR days (they were working days until Nov 2026;
  // the defaults were converted: 14 working days ≈ 20 calendar days).
  accToRequest:5,          // calendar days: ACC/Aconex approved -> subcontract request to be sent
  requestToCirculate:10,   // calendar days: request sent -> contract to circulate
  circulateToSign:20,      // calendar days: circulated -> signed by all
  accToSigned:40,          // calendar days: ACC approval -> signed contract target
  accApproval:20,          // calendar days: ACC submitted -> approval expected
  clientResponse:14,       // calendar days: any document submitted to client -> response expected
  sdAfterContract:20,      // calendar days: contract signed -> SD submission
  sdApproval:20,           // calendar days: SD submitted -> SD approval
  contractSigning:40,      // calendar days: used by the procurement timeline
  wmsBeforeStart:28,       // calendar days: WMS must be submitted this long BEFORE the target start
  marAfterContract:14,     // calendar days: MAR is due this long AFTER the contract is signed
  itpBeforeStart:28,       // calendar days: ITP must be submitted this long BEFORE the target start
  purchaseAccMin:25000,    // €: a direct purchase goes to the client as an ACC from this amount (below: internal only)
  purchaseAconexMin:200000,// €: from this amount it goes as an Aconex instead of an ACC
  subAccMin:25000,         // €: a subcontract goes to the client as an ACC from this amount (below: internal only)
  subAconexMin:200000      // €: from this amount it goes as an Aconex instead of an ACC
};
function getDur(key){
  var d=(window._ppDurations||{});
  var v=Number(d[key]);
  // fall back to the default whenever the stored value is missing or not a usable number
  if(!isFinite(v)||v<0)v=Number(DEFAULT_DURATIONS[key]);
  return isFinite(v)?v:0;
}
// Contract circuit: the desks a subcontract goes through, in order. Editable in
// Settings > Durations > Contract circuit; stored in pp_durations under "contractCircuit".
// branch: start | internal | sub | join | end. Internal and sub stages run in parallel;
// the join stage opens only when both are complete. days = target time at that desk.
const CIRCUIT_BRANCHES=[
  {k:"start",   label:"Start"},
  {k:"internal",label:"Internal"},
  {k:"sub",     label:"With sub"},
  {k:"join",    label:"Join"},
  {k:"end",     label:"End"}
];
const DEFAULT_CONTRACT_CIRCUIT=[
  {id:"request", label:"Contract request sent to contract dept",branch:"start",   days:3,canReturn:false},
  {id:"prod",    label:"Circulation to Prod team",              branch:"internal",days:3,canReturn:true},
  {id:"finance", label:"Circulation to Finance",                branch:"internal",days:3,canReturn:true},
  {id:"maria",   label:"Circulation to Maria",                  branch:"internal",days:3,canReturn:true},
  {id:"jerome",  label:"Circulation to Jerome",                 branch:"internal",days:3,canReturn:true},
  {id:"draftsub",label:"Draft submitted to sub",                branch:"sub",     days:2,canReturn:false},
  {id:"subappr", label:"Sub approval",                          branch:"sub",     days:7,canReturn:true},
  {id:"signjv",  label:"Signed by Jerome / PGT",                branch:"join",    days:2,canReturn:false},
  {id:"signsub", label:"Signed by sub",                         branch:"end",     days:5,canReturn:false}
];
function getContractCircuit(){
  var c=(window._ppDurations||{}).contractCircuit;
  var src=Array.isArray(c)&&c.length?c:DEFAULT_CONTRACT_CIRCUIT;
  return src.map(function(s){return Object.assign({},s);});
}
// Problems shown under the editor; an empty list means the circuit is usable.
function circuitProblems(list){
  var p=[];
  if(!list.length)return["The circuit has no stage."];
  if(list[0].branch!=="start")p.push("The first stage should be a Start stage.");
  if(list[list.length-1].branch!=="end")p.push("The last stage should be an End stage.");
  if(list.filter(function(s){return s.branch==="join";}).length>1)p.push("Only one Join stage is allowed.");
  if(list.some(function(s){return !String(s.label||"").trim();}))p.push("A stage has no name.");
  return p;
}
// Project subcontractor list = names declared in Settings > Subcontractors, merged with
// every subcontractor created in the Subcontractors tab. Case-insensitive de-duplication.
// Shared subcontractor palette: same swatches in Settings and in the Schedule, so a colour
// means the same company everywhere. Blue is deliberately absent — it is the "actual" bar.
function tenderRuleFor(rules,group,zone){
  if(!group)return null;
  var g=String(group).toLowerCase();
  var exact=null,any=null;
  (rules||[]).forEach(function(r){
    if(!r||!r.tenderId||String(r.group||"").toLowerCase()!==g)return;
    if(r.zone&&r.zone===zone){if(!exact)exact=r;}
    else if(!r.zone){if(!any)any=r;}
  });
  return exact||any;
}
function allSubcontractors(subList,contractors){
  var out=[];var seen={};
  function push(n){
    var v=String(n||"").trim();
    if(!v)return;
    var k=v.toLowerCase();
    if(seen[k])return;
    seen[k]=1;out.push(v);
  }
  (subList||[]).forEach(push);
  (contractors||[]).forEach(function(c){push(c&&c.name);});
  return out.sort(function(a,b){return a.localeCompare(b);});
}
function newKPI(overrides){return Object.assign({id:uuid(),zone:"",name:"",unit:"",totalTarget:0,startDate:"",endDate:"",weeklyActuals:{},createdAt:today()},overrides||{});}
function uuid(){return"id_"+Math.random().toString(36).slice(2)+Date.now().toString(36);}
function qualityTag(pkg){
  if(!pkg)return"Quality External";
  var p=pkg.toLowerCase();
  if(p.includes("podium"))return"Quality Podium";
  if(p.includes("external")||p.includes("works"))return"Quality External";
  return"Quality Tower";
}
var APP_BUILD="2026-11-10-l";
window._appBuild=APP_BUILD;
console.log("Pilot Tracker build",APP_BUILD);
function today(){return toISO(new Date());}
function fmtDate(d){if(!d)return"—";const p=String(d).split("-");return p.length===3?p[2]+"/"+p[1]+"/"+p[0].slice(2):d;}
// A date is usable only if it parses AND lands in a sane project range — a typo like "20255-01-01"
// used to reach toISOString() and crash the whole render with "Invalid time value".
// "2026-10-05" passed to new Date() is read as UTC midnight: on a machine west of Greenwich
// every date slipped back one day. Plain AAAA-MM-JJ strings are now read as local midnight.
function parseISODate(d){
  if(d instanceof Date)return new Date(d.getTime());
  var m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d||""));
  if(m){
    var t=new Date(Number(m[1]),Number(m[2])-1,Number(m[3]));
    // reject 2026-13-40 instead of rolling it over to February 2027
    return(t.getMonth()===Number(m[2])-1&&t.getDate()===Number(m[3]))?t:new Date(NaN);
  }
  return new Date(d);
}
// Called tens of thousands of times per render on the same few hundred date strings:
// the answer for a string never changes, so it is remembered (bounded).
var _validDateCache={},_validDateN=0;
function isValidDate(d){
  if(!d)return false;
  if(typeof d==="string"){
    var c=_validDateCache[d];
    if(c!==undefined)return c;
    if(_validDateN>20000){_validDateCache={};_validDateN=0;}
    _validDateN++;
    return _validDateCache[d]=_isValidDate(d);
  }
  return _isValidDate(d);
}
function _isValidDate(d){
  var t=parseISODate(d);
  if(isNaN(t.getTime()))return false;
  var y=t.getFullYear();
  return y>=1990&&y<=2200;
}
// Safe replacement for new Date(x).toISOString().slice(0,10): returns "" instead of throwing
function toISO(dt){
  try{
    if(!dt)return"";
    var t=(dt instanceof Date)?dt:parseISODate(dt);
    if(isNaN(t.getTime()))return"";
    var y=t.getFullYear();
    if(y<1990||y>2200)return"";
    var m=String(t.getMonth()+1);if(m.length<2)m="0"+m;
    var dd=String(t.getDate());if(dd.length<2)dd="0"+dd;
    return y+"-"+m+"-"+dd;
  }catch(e){return"";}
}
// A date box that saves only a whole, sane date. A plain <input type="date" onChange=save>
// saves every keystroke: typing the year 2026 writes 0002, 0020, 0202 then 2026, and in a
// sorted list the row jumps away under the cursor after the first digit, so the next digits
// land in ANOTHER row. Here the typed value stays local and is saved on blur, Enter or after
// a short pause — and only when it is empty or a valid date (isValidDate, 1990–2200).
// Escape puts the saved value back. Props: value, onCommit(iso), plus any <input> prop.
function DraftDateInput(props){
  var value=props.value||"";
  const [v,setV]=useState(value);
  const focused=useRef(false);
  const timer=useRef(null);
  const last=useRef(value);
  const cancel=useRef(false);
  const cb=useRef(props.onCommit);cb.current=props.onCommit;   // latest callback: a delayed save never writes a stale list
  useEffect(function(){if(!focused.current)setV(value);last.current=value;},[value]);
  useEffect(function(){return function(){if(timer.current)clearTimeout(timer.current);};},[]);
  function commit(x){
    if(timer.current){clearTimeout(timer.current);timer.current=null;}
    if(x===last.current)return;
    if(x!==""&&!isValidDate(x))return;
    last.current=x;
    if(cb.current)cb.current(x);
  }
  var rest=Object.assign({},props);delete rest.value;delete rest.onCommit;
  return <input type="date" min="1990-01-01" max="2200-12-31" {...rest} value={v}
    onFocus={function(e){focused.current=true;if(props.onFocus)props.onFocus(e);}}
    onChange={function(e){
      var x=e.target.value;setV(x);
      if(timer.current)clearTimeout(timer.current);
      // the calendar picker gives a whole date at once: saved after a short pause
      timer.current=setTimeout(function(){timer.current=null;if(x===""||isValidDate(x))commit(x);},1200);
    }}
    onBlur={function(e){
      focused.current=false;
      if(cancel.current){cancel.current=false;setV(last.current);}
      else if(v===""||isValidDate(v))commit(v);else setV(last.current);
      if(props.onBlur)props.onBlur(e);
    }}
    onKeyDown={function(e){
      if(e.key==="Enter"){e.preventDefault();e.currentTarget.blur();}
      else if(e.key==="Escape"){if(timer.current){clearTimeout(timer.current);timer.current=null;}cancel.current=true;setV(last.current);e.currentTarget.blur();}
      if(props.onKeyDown)props.onKeyDown(e);
    }}/>;
}
function fmtMonthYear(d){if(!d)return"—";var p=d.split("-");return p.length>=2?p[1]+"/"+p[0].slice(2):d;}
function calcScore(i,u){return (i||1)*(u||1);}
function _simWords(s){return (s||"").toLowerCase().split(/[^a-z0-9]+/).filter(function(w){return w.length>2;});}
function _simSet(words){var o={};words.forEach(function(w){o[w]=true;});return o;}
// Share of the words of the longer text that the other one also has (words of 3+ letters).
function _simOf(wa,setA,wb){
  if(wa.length===0||wb.length===0)return 0;
  var common=0;for(var i=0;i<wb.length;i++)if(setA[wb[i]])common++;
  return common/Math.max(wa.length,wb.length);
}
function textSimilarity(a,b){var wa=_simWords(a);return _simOf(wa,_simSet(wa),_simWords(b));}
function scoreStyle(s){
  if(s>=7)return{bg:"#ffeaea",color:"#b3302a",label:"🔥 "+s};
  if(s>=4)return{bg:"#faf3e0",color:"#b35c00",label:"⚡ "+s};
  return{bg:"#f5f4f0",color:"#888",label:s>1?""+s:"—"};
}

const OWNER_COLORS=["#e8eaf6|#3949ab","#fbe6e8|#c2185b","#e0f2f1|#00796b","#fff3e0|#e65100","#f2f0ec|#4a4740","#e6f2e9|#1e6b3a","#faf3e0|#b35c00","#f4f6f9|#0f5299","#fbe9e7|#bf360c","#f9fbe7|#827717"];
// Automatic "Procurement late for: …" actions (created by the zone schedules) are an ALERT,
// not a blocking point: tagged Warning, never Blocking Point. ppProcLateUnblock(tasks) turns the
// Blocking Point tag of the open ones created before this rule into Warning → new array, or
// null when nothing changes (one write, never from a read-only account — callers check).
function isProcLateAuto(t){return !!t&&t.addedBy==="System"&&(String(t.autoKey||"").indexOf("proclate:")===0||String(t.text||"").indexOf("Procurement late for: ")===0);}
function ppProcLateUnblock(tasks){
  var n=0;
  var out=(tasks||[]).map(function(t){
    if(!isProcLateAuto(t)||t.status==="done"||(t.tags||[]).indexOf("Blocking Point")<0)return t;
    n++;
    var tg=(t.tags||[]).filter(function(x){return x!=="Blocking Point";});
    if(tg.indexOf("Warning")<0)tg.push("Warning");
    return Object.assign({},t,{tags:tg});
  });
  return n?out:null;
}
function ownerColor(n){let h=0;if(!n)return{bg:"#f5f4f0",accent:"#888"};for(let i=0;i<n.length;i++)h=(h*31+n.charCodeAt(i))%OWNER_COLORS.length;const p=OWNER_COLORS[h].split("|");return{bg:p[0],accent:p[1]};}
const TAG_COLORS=["#e8eaf6|#3949ab","#fbe6e8|#c2185b","#e0f2f1|#00796b","#fff3e0|#e65100","#f2f0ec|#4a4740","#e6f2e9|#1e6b3a","#faf3e0|#b35c00","#fbe9e7|#bf360c","#f4f6f9|#0f5299","#f9fbe7|#827717"];
function tagColor(t){
  if(t==="Blocking Point")return{bg:"#fbe6e8",color:"#b3302a"};
  if(t==="Warning")return{bg:"#fff3e0",color:"#ef6c00"};
  if(t==="Prerequisite")return{bg:"#faf3e0",color:"#b35c00"};
  let h=0;for(let i=0;i<t.length;i++)h=(h*31+t.charCodeAt(i))%TAG_COLORS.length;const p=TAG_COLORS[h].split("|");return{bg:p[0],color:p[1]};}
function getCCsForTags(tags,tagrules){return[...new Set((tags||[]).flatMap(t=>tagrules[t]||[]))];}
function getCCsForPkg(pkg,pkgrules){return pkgrules[pkg]||[];}
function getAllCCs(tags,pkg,owner,tagrules,pkgrules){
  const all=[...getCCsForTags(tags,tagrules),...getCCsForPkg(pkg,pkgrules)];
  const currentUserName=window._currentUser?window._currentUser.name:null;
  const prefs=window._ppUserPrefs||{};
  return[...new Set(all)].filter(function(p){
    if(p===owner)return false;

    var pref=(prefs[p]||{});
    if(pref.noPkgCC)return false;
    return true;
  });
}

// Tender step statuses
const SEED_PEOPLE=["BALLAS, Antonios","CHATZIROUMPIS, Vasilis","FYTOPOULOU, Katerina","KLEFTOSPYROU, Georgia","KOUTOULAKI, Anna","MAKROVASILI, Anastasia","NASIS, Athanasios","PLOUMISTOS, Georgios","ROSIOS, Irodion","ROUSSIN, Yanis","TSIAMPAOS, Konstantinos","VRETTOU, Eirini"];
const SEED_TAGS=["Blocking Point","Prerequisite","Warning","Contract","Design","FCR","HR","Letter","Procurement","Production","Quality External","Quality Podium","Quality Tower","RFI","Top Management"];
const SEED_PACKAGES=["Facade","Structure","MEP","Civil","Podium","External Works"];

const STATUS_OPTS=["pending","in progress","done","blocked"];
const STATUS_ICONS={pending:"⏳","in progress":"🔄",done:"✅",blocked:"🚫"};

function stampModified(task){var u=Object.assign({},task);u.lastModifiedBy=window._currentUser?window._currentUser.name:"";u.lastModifiedAt=today();return u;}
function newTask(overrides){var base={id:uuid(),text:"",owner:"",package:"",zone:"",blockedRooms:[],scheduleRowRef:"",materialDocRef:"",status:"pending",importance:1,urgence:1,due:"",note:"",tags:[],tenderRef:"",contractorRef:"",trackerRef:"",ownerDept:"",trackedBy:"",handedAt:"",createdAt:today(),rfiSubmission:"",rfiDue:"",rfiOverdue:false,addedBy:window._currentUser?window._currentUser.name:"",lastModifiedBy:"",lastModifiedAt:"",links:[]};return Object.assign(base,overrides||{});}
// ── Actions: departments, one-line entry, "who has the ball" ─────────
// Departments live in pp_departments as {list:["Procurement",...], members:{"NAME, First":"Procurement"}}.
// An action can be owned by a person OR by a department (owner = the department name).
// task.ownerDept  = department holding the ball (kept when the owner is refined to a person)
// task.trackedBy  = the person who follows the subject (site engineer); falls back to addedBy
// task.handedAt   = date the ball last went to a different department/person; falls back to createdAt
const KEYS_DEPTS="pp_departments";
function deptList(){var d=window._ppDepts;return (d&&Array.isArray(d.list))?d.list:[];}
function isDept(name){return !!name&&deptList().indexOf(name)>=0;}
function deptOf(name){
  if(!name)return"";
  if(isDept(name))return name;
  var d=window._ppDepts;return (d&&d.members&&d.members[name])||"";
}
function _qaFold(s){return String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();}
function _qaYmd(dt){return toISO(dt);}
function _qaLocalDate(iso){var p=String(iso).split("-");return new Date(+p[0],+p[1]-1,+p[2]);}
// Match "@token" against departments first, then people (last name, then any word of the name).
// Returns {name, kind:"dept"|"person"} or {ambiguous:[...]} or null.
function matchOwnerToken(tok,people,depts){
  var t=_qaFold(tok).replace(/[._]/g," ").trim();
  if(!t)return null;
  var dHits=(depts||[]).filter(function(d){return _qaFold(d)===t;});
  if(!dHits.length)dHits=(depts||[]).filter(function(d){return _qaFold(d).indexOf(t)===0;});
  if(dHits.length===1)return{name:dHits[0],kind:"dept"};
  var pl=people||[];
  var exact=pl.filter(function(p){return _qaFold(p.split(",")[0]).trim()===t;});
  if(exact.length===1)return{name:exact[0],kind:"person"};
  var pre=pl.filter(function(p){return _qaFold(p.split(",")[0]).trim().indexOf(t)===0;});
  if(pre.length===1)return{name:pre[0],kind:"person"};
  var word=pl.filter(function(p){return _qaFold(p).split(/[\s,]+/).some(function(w){return w&&w.indexOf(t)===0;});});
  if(word.length===1)return{name:word[0],kind:"person"};
  var all=dHits.concat(exact.length?exact:(pre.length?pre:word));
  if(all.length>1)return{ambiguous:all};
  return null;
}
var _QA_WD={sun:0,sunday:0,dim:0,dimanche:0,mon:1,monday:1,lun:1,lundi:1,tue:2,tues:2,tuesday:2,mar:2,mardi:2,
  wed:3,wednesday:3,mer:3,mercredi:3,thu:4,thur:4,thursday:4,jeu:4,jeudi:4,fri:5,friday:5,ven:5,vendredi:5,
  sat:6,saturday:6,sam:6,samedi:6};
// Friday of ISO week n of a given year
function _qaIsoWeekFriday(year,n){
  var jan4=new Date(year,0,4);var dow=(jan4.getDay()+6)%7;
  var mon1=new Date(year,0,4-dow);
  return new Date(mon1.getFullYear(),mon1.getMonth(),mon1.getDate()+(n-1)*7+4);
}
function _qaIsoWeekNo(dt){
  var d=new Date(dt.getFullYear(),dt.getMonth(),dt.getDate());var dow=(d.getDay()+6)%7;
  d.setDate(d.getDate()-dow+3);var y=d.getFullYear();
  var w1=new Date(y,0,4);return 1+Math.round(((d-w1)/864e5-3+((w1.getDay()+6)%7))/7);
}
// Read one token as a due date. Returns ISO "YYYY-MM-DD" or "".
function parseDueToken(tok,todayIso){
  var t=_qaFold(tok);var base=_qaLocalDate(todayIso||today());
  var m;
  if(t==="today"||t==="auj"||t==="aujourd'hui")return _qaYmd(base);
  if(t==="tomorrow"||t==="demain")return _qaYmd(new Date(base.getFullYear(),base.getMonth(),base.getDate()+1));
  if((m=t.match(/^\+(\d{1,3})([dwsj]?)$/))){
    var n=+m[1];var mult=(m[2]==="w"||m[2]==="s")?7:1;
    return _qaYmd(new Date(base.getFullYear(),base.getMonth(),base.getDate()+n*mult));
  }
  if((m=t.match(/^[sw](\d{1,2})$/))){
    var wn=+m[1];if(wn<1||wn>53)return"";
    var y=base.getFullYear();if(wn<_qaIsoWeekNo(base))y++;
    return _qaYmd(_qaIsoWeekFriday(y,wn));
  }
  if((m=t.match(/^(\d{1,2})[\/.](\d{1,2})(?:[\/.](\d{2}|\d{4}))?$/))){
    var dd=+m[1],mm=+m[2];if(mm<1||mm>12||dd<1||dd>31)return"";
    var yy=m[3]?(m[3].length===2?2000+(+m[3]):+m[3]):base.getFullYear();
    var dt=new Date(yy,mm-1,dd);
    if(dt.getMonth()!==mm-1)return"";               // 31/02 and friends
    if(!m[3]&&(base-dt)/864e5>60)dt=new Date(yy+1,mm-1,dd); // "15/01" typed in October = next January
    return _qaYmd(dt);
  }
  if(_QA_WD.hasOwnProperty(t)){
    var diff=(_QA_WD[t]-base.getDay()+7)%7;if(diff===0)diff=7;
    return _qaYmd(new Date(base.getFullYear(),base.getMonth(),base.getDate()+diff));
  }
  return"";
}
// One-line entry: "Valider méthode coffrage @Methods 20/10 !"
//   @name  owner (person or department)   date  due   !  blocking   ?  prerequisite   #tag  existing tag
// Returns {text, owner, ownerKind, due, tags, unknown:[tokens not understood], ambiguous:[names]}
function parseQuickAction(raw,ctx){
  ctx=ctx||{};
  var out={text:"",owner:"",ownerKind:"",due:"",tags:[],unknown:[],ambiguous:[]};
  var keep=[];
  String(raw||"").split(/\s+/).forEach(function(tok){
    if(!tok)return;
    if(tok==="!"||tok==="!!"){if(out.tags.indexOf("Blocking Point")<0)out.tags.push("Blocking Point");return;}
    if(tok==="?"){if(out.tags.indexOf("Prerequisite")<0)out.tags.push("Prerequisite");return;}
    if(tok.length>1&&tok[0]==="@"){
      var hit=matchOwnerToken(tok.slice(1),ctx.people,ctx.depts);
      if(hit&&hit.name){out.owner=hit.name;out.ownerKind=hit.kind;return;}
      if(hit&&hit.ambiguous){out.ambiguous=hit.ambiguous;keep.push(tok);return;}
      out.unknown.push(tok);keep.push(tok);return;
    }
    if(tok.length>1&&tok[0]==="#"){
      var tg=(ctx.tags||[]).filter(function(x){return _qaFold(x).replace(/\s+/g,"")===_qaFold(tok.slice(1));})[0];
      if(tg){if(out.tags.indexOf(tg)<0)out.tags.push(tg);return;}
      out.unknown.push(tok);keep.push(tok);return;
    }
    if(!out.due){var d=parseDueToken(tok,ctx.today);if(d){out.due=d;return;}}
    keep.push(tok);
  });
  out.text=keep.join(" ").trim();
  return out;
}
// Who follows the subject, guessed from where the action is created.
// zone → zone leader (me if I am one of them); tender/package → tender owner, then package owner; else me.
function guessTrackedBy(ctx){
  ctx=ctx||{};
  var me=ctx.me||(window._currentUser?window._currentUser.name:"");
  if(ctx.zone){
    var ld=zoneLeadersOf(ctx.zoneOwners||window._ppZoneOwners,ctx.zone);
    if(ld.length)return ld.indexOf(me)>=0?me:ld[0];
  }
  var tdr=ctx.tenderRef?((ctx.tenders||window._ppTenders||[]).find(function(t){return t.id===ctx.tenderRef;})):null;
  if(tdr&&tdr.ownerTender)return tdr.ownerTender;
  var pkg=ctx.package||(tdr&&tdr.package)||"";
  var po=(ctx.pkgOwners||window._ppPkgOwners||{})[pkg];
  if(pkg&&po)return po;
  return me;
}
// Ball position: who follows, who holds it, for how long
function ballInfo(task,todayIso){
  var tracker=task.trackedBy||task.addedBy||"";
  var holder=task.owner||"";
  var since=task.handedAt||task.createdAt||"";
  var days=0;
  if(since&&isValidDate(since))days=Math.max(0,Math.round((_qaLocalDate(todayIso||today())-_qaLocalDate(since))/864e5));
  return{tracker:tracker,holder:holder,away:!!holder&&!!tracker&&holder!==tracker,days:days,since:since};
}
// Fields to write when the owner changes. One object → one save (never two saves in a row).
// Refining "Procurement" → a person of Procurement keeps the clock running.
function ownerChangePatch(task,newOwner){
  var nd=deptOf(newOwner);
  var sameDept=!!nd&&nd===(task.ownerDept||deptOf(task.owner));
  return{owner:newOwner,ownerDept:nd,handedAt:sameDept?(task.handedAt||task.createdAt||today()):today()};
}

function newTracker(overrides){return Object.assign({id:uuid(),title:"",description:"",createdAt:today(),actions:[]},overrides||{});}
function newTrackerAction(){return{id:uuid(),text:"",owner:"",package:"",status:"pending",importance:1,urgence:1,due:"",tags:[],tenderRef:"",contractorRef:"",details:"",createdAt:today()};}
function newTender(overrides){return Object.assign({id:uuid(),title:"",package:"",ownerPackage:"",ownerTender:"",createdAt:today(),targetDate:"",steps:{bidders:"",pkg:"",process:"",acc:"",contract:"",mar:"",itp:"",wms:""},stepDates:{bidders:{target:"",done:""},pkg:{target:"",done:""},process:{target:"",done:""},acc:{target:"",done:"",approval:""},contract:{target:"",done:""},mar:{target:"",done:"",approval:""},itp:{target:"",done:"",approval:""},wms:{target:"",done:"",approval:""}},stepComments:{bidders:"",pkg:"",process:"",acc:"",contract:"",mar:"",itp:"",wms:""},stepLinks:{bidders:[],pkg:[],process:[],acc:[],contract:[],mar:[],itp:[],wms:[]},description:"",budget:"",instructionAmount:"",currency:"EUR",nextStep:""},overrides||{});}
function newContractor(overrides){return Object.assign({id:uuid(),name:"",package:"",owner:"",tenderRefs:[],contracts:[],createdAt:today(),advancePayment:{amount:"",date:"",note:""},notes:""},overrides||{});}
function newContract(){return{id:uuid(),number:"",sapNumber:"",instructionNumber:"",instructionAmount:0,startDate:"",endDate:"",amount:0,currency:"EUR",package:"",tenderRef:"",owner:"",closed:false,cacSigned:false,addendums:[],certifications:[],description:"",accSigned:false,accDate:"",accStatus:"",aconexSigned:false,aconexDate:"",aconexStatus:"",wbs:""};}
function newAddendum(){return{id:uuid(),number:"",instructionNumber:"",instructionAmount:0,date:"",amount:0,description:"",comment:"",accSigned:false,accDate:"",accStatus:"",aconexSigned:false,aconexDate:"",aconexStatus:""};}
function newCertification(){return{id:uuid(),number:"",date:"",amount:0,description:"",comment:""};}

// pp_pkgsubcontractors used to receive two different maps: subcontractor → schedule colour
// (Settings › Subcontractors) and package → subcontractor name (Settings › Pkg Owners).
// Each save overwrote the other. Names now live in pp_pkgsubnames; this splits an old mixed object.
function _looksLikeColour(v){return typeof v==="string"&&/^(#|rgb|hsl)/i.test(v.trim());}
function splitSubColourStore(obj,packages){
  var colours={},names={};
  Object.keys(obj||{}).forEach(function(k){
    var v=obj[k];
    if((packages||[]).indexOf(k)>=0&&!_looksLikeColour(v))names[k]=v;
    else colours[k]=v;
  });
  return{colours:colours,names:names};
}
function onlyColours(obj){var o={};Object.keys(obj||{}).forEach(function(k){if(_looksLikeColour(obj[k]))o[k]=obj[k];});return o;}
function _parseFirebaseVal(val){
  if(val===null||val===undefined)return null;
  if(typeof val==="string"){try{return JSON.parse(val);}catch(e){return null;}}
  return val;
}
// Firestore refuses any document above 1 MiB, and every pp_* key is ONE document. This
// records the size of each key on every read and write: type console.table(_ppDocSizes)
// in the console to see them. Above 700 KB the admin gets a single warning per session.
const DOC_WARN_BYTES=700*1024;
var _ppSizeWarned={};
function _noteDocSize(key,s){
  if(typeof s!=="string")s=JSON.stringify(s===undefined?null:s);
  var n;try{n=new TextEncoder().encode(s).length;}catch(e){n=s.length;}
  window._ppDocSizes=window._ppDocSizes||{};
  window._ppDocSizes[key]=Math.round(n/1024)+" KB ("+Math.round(n/10485.76)+"% of limit)";
  if(n>DOC_WARN_BYTES&&!_ppSizeWarned[key]){
    _ppSizeWarned[key]=true;
    console.warn("Pilot Tracker: "+key+" is "+Math.round(n/1024)+" KB. Firestore refuses documents above 1024 KB.");
    var u=window._currentUser;
    if(u&&isAppAdmin(u.name))alert("Storage warning: "+key+" is "+Math.round(n/1024)+" KB out of a 1024 KB limit.\nBeyond the limit, saving to this list will fail. Export a backup and plan the split of this key.");
  }
}
// True when the last read of key failed (network, offline, quota): its null is not "missing".
function _dbReadFailed(key){return !!(window._dbGetFailed&&window._dbGetFailed[key]);}
// Keys whose real content could not be read at start-up: saving them would write the defaults
// held in memory over the real list. Cleared as soon as a retry reads them.
var _ppUnloaded={};
function _ppBlockUnloaded(key,what){
  if(!_ppUnloaded[key])return false;
  safeAlert("The "+what+" list could not be loaded from the server yet, so it cannot be saved (that would erase it).\n\nCheck the connection and reload the page.");
  return true;
}
const cloudStore={
  get:async(key)=>{if(!window._db)return null;var raw=await window._db.get(key);_noteDocSize(key,raw);return _parseFirebaseVal(raw);},
  set:async(key,val)=>{if(!window._db)return;var str=typeof val==="string"?val:JSON.stringify(val);_noteDocSize(key,str);await window._db.set(key,str);}
};

// pp_tasks is one Firestore document holding every action. Writing the whole array
// meant the last person to save erased everything others had changed since their own
// last refresh. This computes only what THIS client changed (base -> next) and replays
// it on the server's current copy. Field-level: two people editing different fields of
// the same action both keep their change. An action deleted by someone else stays deleted.
// Returns {noop:true} | {list:[...]} ; list===null means "fall back to a full write of next".
// Save state of the list documents (see queuedListSave in App): per key, a save in flight,
// the changes waiting for the next one, and whether a server snapshot was held meanwhile.
var _ppSaves={},_ppListSetters={};
function _ppSaveBusy(key){var st=_ppSaves[key];return !!(st&&(st.busy||st.next));}
// Same idea for a plain map (the weekly quantities of a KPI: {monday: qty} or {monday: {zone: qty}}):
// only the entries this client changed are replayed, so two people can fill two weeks — or two
// zones of the same week — of one KPI at the same time.
function mergeMapChanges(b,x,r){
  function isMap(v){return !!v&&typeof v==="object"&&!Array.isArray(v);}
  b=isMap(b)?b:{};x=isMap(x)?x:{};
  var out=Object.assign({},isMap(r)?r:{});
  Object.keys(Object.assign({},b,x)).forEach(function(k){
    if(JSON.stringify(b[k])===JSON.stringify(x[k]))return;
    if(isMap(b[k])||isMap(x[k])){
      var m=mergeMapChanges(b[k],x[k],out[k]);
      if(Object.keys(m).length)out[k]=m;else delete out[k];
    }else if(x[k]===undefined)delete out[k];
    else out[k]=x[k];
  });
  return out;
}
function mergeListChanges(base,next,remote){
  base=base||[];next=next||[];
  if(!Array.isArray(remote))return{list:next};
  var hasIds=function(a){return a.every(function(x){return x&&x.id;});};
  if(!hasIds(base)||!hasIds(next)||!hasIds(remote))return{list:next};
  var J=function(v){return v===undefined?"\u0000undef":JSON.stringify(v);};
  var bMap={},nMap={};
  base.forEach(function(x){bMap[x.id]=x;});
  next.forEach(function(x){nMap[x.id]=x;});
  var added=next.filter(function(x){return !bMap[x.id];});
  var removed={};base.forEach(function(x){if(!nMap[x.id])removed[x.id]=true;});
  var patches={},nPatched=0;
  next.forEach(function(x){
    var b=bMap[x.id];if(!b||b===x)return;
    var p=[];
    Object.keys(Object.assign({},b,x)).forEach(function(k){
      if(J(b[k])!==J(x[k]))p.push(k);
    });
    if(p.length){patches[x.id]=p;nPatched++;}
  });
  if(!added.length&&!Object.keys(removed).length&&!nPatched){
    // Nothing changed item-wise. If only the order moved, keep the old behaviour.
    var sameOrder=base.length===next.length&&base.every(function(x,i){return x.id===next[i].id;});
    return sameOrder?{noop:true}:{list:next};
  }
  var rIds={};remote.forEach(function(x){rIds[x.id]=true;});
  var out=[];
  remote.forEach(function(r){
    if(removed[r.id])return;
    var p=patches[r.id];
    if(!p){out.push(r);return;}
    var b=bMap[r.id],x=nMap[r.id];
    var u=Object.assign({},r),kpiMaps=false;
    p.forEach(function(k){
      if(x[k]===undefined){delete u[k];return;}
      // A field that is itself a list of items with ids (schedule rows, contracts,
      // certifications, materials…) is merged the same way, one level down: two people
      // editing two rows of the same schedule both keep their change. Any other value
      // (text, dates, list of strings, cells) is replaced as before — last write wins.
      if(Array.isArray(b[k])&&Array.isArray(x[k])&&Array.isArray(r[k])){
        var inner=mergeListChanges(b[k],x[k],r[k]);
        u[k]=inner.noop?r[k]:inner.list;
      }else if(k==="weeklyActuals"||k==="weeklyByPart"){u[k]=mergeMapChanges(b[k],x[k],r[k]);kpiMaps=true;}
      else u[k]=x[k];
    });
    // KPI: a week typed by zone always totals its zones, whoever typed each of them.
    if(kpiMaps&&u.weeklyByPart){
      var wa=Object.assign({},u.weeklyActuals||{}),zIds={};
      (u.parts||[]).forEach(function(z){zIds[z.id]=true;});
      Object.keys(u.weeklyByPart).forEach(function(m){
        var wk=u.weeklyByPart[m]||{},ps=Object.keys(wk).filter(function(p){return zIds[p];});   // a zone deleted meanwhile no longer counts
        if(ps.length)wa[m]=ps.reduce(function(s,p){return s+(Number(wk[p])||0);},0);
      });
      u.weeklyActuals=wa;
    }
    out.push(u);
  });
  // New items go where this client put them: right after the item that precedes them in
  // its own list (a row added under "Wall A" stays under "Wall A"), or at the top if they
  // came first — which keeps the newest-first order of the action list unchanged.
  var front=0,prevId=null;
  next.forEach(function(x){
    if(added.indexOf(x)>=0&&!rIds[x.id]){
      var at=-1;
      if(prevId!==null)out.some(function(o,i){if(o.id===prevId){at=i+1;return true;}return false;});
      if(at<0)at=front++;
      out.splice(at,0,x);rIds[x.id]=true;prevId=x.id;
    }else if(rIds[x.id]&&!removed[x.id])prevId=x.id;
  });
  return{list:out};
}

function GlobalPdfModal({contractors,saveContractors,onClose}){
  const [cert,setCert]=useState({number:"",date:"",amount:"",sap:""});
  const [matched,setMatched]=useState(null);
  const [error,setError]=useState("");

  function set(f,v){
    var u=Object.assign({},cert);u[f]=v;setCert(u);

    if(f==="sap"){
      var found=null;
      (contractors||[]).forEach(function(ctr){
        (ctr.contracts||[]).forEach(function(ct){
          if((ct.sapNumber||"").trim()===v.trim()){found={ctr:ctr,ct:ct};}
        });
      });
      setMatched(found);
    }
  }

  function confirm(){
    if(!matched){setError("No contract matched this SAP number. Check the SAP # in the Subcontractors tab.");return;}
    var cf=newCertification();
    cf.number=cert.number;
    cf.date=cert.date?cert.date+"-01":"";
    cf.amount=Number(cert.amount)||0;
    var d=(contractors||[]).map(function(ctr){
      if(ctr.id!==matched.ctr.id)return ctr;
      return Object.assign({},ctr,{contracts:(ctr.contracts||[]).map(function(ct){
        if(ct.id!==matched.ct.id)return ct;
        return Object.assign({},ct,{certifications:[...(ct.certifications||[]),cf]});
      })});
    });
    saveContractors(d);
    onClose();
  }

  return <div className="overlay"><div className="modal" style={{maxWidth:460}}>
    <div className="modal-hdr">
      <div className="modal-title">📄 Add Certification</div>
      <button onClick={onClose} style={{background:"none",border:"none",fontSize:20,cursor:"pointer",color:"#bbb"}}>×</button>
    </div>
    <div className="modal-body">
      {error&&<div style={{padding:"8px 12px",background:"#fbe6e8",borderRadius:8,color:"#b3302a",fontSize:12,marginBottom:12}}>{error}</div>}
      <div className="fg">
        <label>SAP Contract # <span style={{color:"#888",fontWeight:400,textTransform:"none"}}>(auto-matches subcontractor)</span></label>
        <input type="text" value={cert.sap} onChange={function(e){set("sap",e.target.value);}} placeholder="e.g. 9001032541" autoFocus/>
        {matched&&<div style={{marginTop:5,padding:"5px 8px",background:"#e6f2e9",borderRadius:6,fontSize:11,color:"#1e6b3a",fontWeight:600}}>
          ✅ {matched.ctr.name} · {matched.ct.number||"(no contract number)"}
        </div>}
        {cert.sap&&!matched&&<div style={{marginTop:5,fontSize:11,color:"#b35c00"}}>⚠️ No contract found for this SAP number</div>}
      </div>
      <div style={{display:"flex",gap:10}}>
        <div className="fg" style={{flex:1}}>
          <label>Valuation #</label>
          <input type="text" value={cert.number} onChange={function(e){set("number",e.target.value);}} placeholder="003"/>
        </div>
        <div className="fg" style={{flex:1}}>
          <label>Period (MM/YY)</label>
          <input type="month" value={cert.date||""} onChange={function(e){set("date",e.target.value);}}/>
        </div>
      </div>
      <div className="fg">
        <label>Amount incl. tax (this period)</label>
        <input type="number" value={cert.amount} onChange={function(e){set("amount",e.target.value);}} placeholder="34249.84"/>
      </div>
    </div>
    <div className="modal-footer">
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn btn-pri" disabled={!matched||!cert.amount} onClick={confirm}>✓ Add Certification</button>
    </div>
  </div></div>;
}

// ---------------------------------------------------------------------------
// Phone. Below 768px the left rail and the right sidebar are hidden (index.html) and the
// app is driven by a bottom bar of 4 pinned tabs + a menu holding every tab, grouped.
// window._ppPhone mirrors the hook for code that renders without hooks.
// ---------------------------------------------------------------------------
var PHONE_MQ="(max-width:768px)";
function isPhone(){try{return window.matchMedia(PHONE_MQ).matches;}catch(e){return false;}}
function usePhone(){
  const [p,setP]=useState(isPhone);
  useEffect(function(){
    var m;try{m=window.matchMedia(PHONE_MQ);}catch(e){return;}
    function f(e){setP(e.matches);}
    if(m.addEventListener)m.addEventListener("change",f);else m.addListener(f);
    return function(){if(m.removeEventListener)m.removeEventListener("change",f);else m.removeListener(f);};
  },[]);
  window._ppPhone=p;
  return p;
}
// ---------------------------------------------------------------------------
// Navigation. ONE definition shared by the desktop rail (sections + favourites), the section
// tab bar above the content, the phone menu and the Ctrl+K search. View ids are the stored
// ones (pp_view, jumps between views): never rename an id, only its label.
// Interface renames: "tenders" = Package, "packages" (pp_packages) = Department.
// kw = extra words the Ctrl+K search matches (English and French).
// ---------------------------------------------------------------------------
var NAV_VIEWS={
  global:{icon:"🌐",label:"Actions",kw:"tasks to do my actions taches"},
  moms:{icon:"📝",label:"MoM",kw:"minutes of meeting reunion compte rendu cr"},
  notes:{icon:"🗒",label:"Notes",kw:"note point with"},
  submissions:{icon:"📬",label:"Client F-up",long:"Client follow-up",kw:"client follow up submissions suivi client"},
  trackers:{icon:"📊",label:"Trackers",kw:"tracker suivi"},
  timeline:{icon:"🗓",label:"Timeline",kw:"chronologie"},
  myprocurement:{icon:"📦",label:"My Procurement",kw:"my packages mes achats"},
  tenders:{icon:"📦",label:"Package",kw:"packages tender tenders sheet submissions achats appel offres procurement plan planning milestones jalons"},
  // Merged into Package (same table, Plan columns): kept so old links, pins and pp_view land there.
  procplan:{icon:"📅",label:"Proc. plan",long:"Procurement plan",kw:"procurement plan planning achats"},
  procflow:{icon:"🧭",label:"Proc. flow",long:"Procurement flow",kw:"procurement flow board"},
  materials:{icon:"🏗️",label:"Materials",kw:"material mar materiaux"},
  qadocs:{icon:"🛡️",label:"WMS/ITP",kw:"quality method statement itp wms qualite"},
  packages:{icon:"🗂️",label:"Department",kw:"departments departement"},
  zone:{icon:"🏢",label:"Zone",kw:"schedule planning rooms ppi kpi readiness pieces"},
  manpower:{icon:"👷",label:"Manpower",kw:"workers hours effectifs heures main oeuvre"},
  concrete:{icon:"🧱",label:"Concrete",kw:"pours beton coulage"},
  steel:{icon:"🔩",label:"Steel",kw:"rebar mesh dockets acier ferraillage"},
  inventory:{icon:"🗃️",label:"Inventory",kw:"stock inventaire"},
  contracts:{icon:"📋",label:"Contracts",kw:"contract contrats"},
  awn:{icon:"✉️",label:"Letters",kw:"awn letter courriers lettres"},
  contractors:{icon:"🤝",label:"Subcontractors",kw:"contractors companies sous traitants entreprises"},
  dashboard:{icon:"📈",label:"Dashboard",kw:"overview tableau de bord"},
  settings:{icon:"⚙️",label:"Settings",kw:"people access durations zones tags backup parametres"}
};
// Sections of the rail, views in order of use. A view listed in no section has no tab bar.
// color = the section's muted accent (section label and active tab of the top bar, phone menu);
// the rest of the chrome stays navy (--brand) with the gold accent.
var NAV_SECTIONS=[
  {id:"follow",icon:"✅",label:"Follow-up",color:"#2f6fb0",views:["global","moms","notes","submissions","trackers","timeline"]},
  {id:"proc",icon:"📦",label:"Procurement",color:"#a86f12",views:["myprocurement","tenders","procflow","materials","qadocs","packages"]},
  {id:"site",icon:"🏗️",label:"Site",color:"#2e7a57",views:["zone","manpower","concrete","steel","inventory"]},
  {id:"contract",icon:"📋",label:"Contract",color:"#74508f",views:["contracts","awn","contractors"]},
  {id:"dash",icon:"📈",label:"Dashboard",color:"#0f7584",views:["dashboard"]},
  {id:"settings",icon:"⚙️",label:"Settings",color:"#55657a",views:["settings"],bottom:true}
];
function navView(id,label){var v=NAV_VIEWS[id];return v?Object.assign({id:id},v,label?{label:label}:{}):null;}
function navSectionOf(view){
  for(var i=0;i<NAV_SECTIONS.length;i++)if(NAV_SECTIONS[i].views.indexOf(view)>=0)return NAV_SECTIONS[i];
  return null;
}
// Last view opened in each section (localStorage pp_nav_last): a click on a section in the
// rail goes back to it, so returning to a view stays one click.
function navLastGet(){try{var v=JSON.parse(localStorage.getItem("pp_nav_last")||"null");if(v&&typeof v==="object")return v;}catch(e){}return {};}
function navLastNote(view){
  var sec=navSectionOf(view);if(!sec)return;
  var m=navLastGet();if(m[sec.id]===view)return;
  m[sec.id]=view;try{localStorage.setItem("pp_nav_last",JSON.stringify(m));}catch(e){}
}
// Favourites: the same list on the phone bottom bar and at the top of the desktop rail.
var PHONE_DEFAULT_PINS=["global","zone","tenders","notes"];
var NAV_MAX_PINS=4;
function navPinsLoad(){
  try{var v=JSON.parse(localStorage.getItem("pp_phone_pins")||"null");
    // Proc. plan is now the Package view: an old pin points there, once.
    if(Array.isArray(v))return v.map(function(x){return x==="procplan"?"tenders":x;}).filter(function(x,i,a){return a.indexOf(x)===i;});}catch(e){}
  return PHONE_DEFAULT_PINS;
}
function _navNorm(x){return String(x||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");}
// Ctrl+K: every word typed must appear in the label, the section or the keywords.
// Items whose label starts with the text come first, then label matches, then the rest.
function navSearch(items,q){
  var words=_navNorm(q).split(/\s+/).filter(Boolean);
  if(!words.length)return items;
  var out=[];
  items.forEach(function(it,i){
    var lbl=_navNorm(it.label+" "+(it.long||"")),hay=lbl+" "+_navNorm((it.section||"")+" "+(it.kw||"")+" "+it.id);
    if(!words.every(function(w){return hay.indexOf(w)>=0;}))return;
    var score=lbl.indexOf(words[0])===0?0:words.every(function(w){return lbl.indexOf(w)>=0;})?1:2;
    out.push({it:it,score:score,i:i});
  });
  out.sort(function(a,b){return a.score-b.score||a.i-b.i;});
  return out.map(function(x){return x.it;});
}
function NavPalette({items,onClose}){
  const [q,setQ]=useState("");
  const [sel,setSel]=useState(0);
  const listRef=useRef(null);
  var res=navSearch(items,q);
  var cur=Math.min(sel,Math.max(0,res.length-1));
  useEffect(function(){
    var el=listRef.current&&listRef.current.children[cur];
    if(el&&el.scrollIntoView)try{el.scrollIntoView({block:"nearest"});}catch(e){}
  },[cur,q]);
  function pick(it){onClose();if(it)it.run();}
  function onKey(e){
    if(e.key==="ArrowDown"){e.preventDefault();setSel(Math.min(cur+1,res.length-1));}
    else if(e.key==="ArrowUp"){e.preventDefault();setSel(Math.max(cur-1,0));}
    else if(e.key==="Enter"){e.preventDefault();pick(res[cur]);}
    else if(e.key==="Escape"){e.preventDefault();onClose();}
  }
  return <div className="overlay nav-pal-ov" style={{zIndex:3000}} onMouseDown={function(e){if(e.target===e.currentTarget)onClose();}}>
    <div className="nav-pal">
      <input autoFocus value={q} placeholder="Go to… (view or tool)" onKeyDown={onKey}
        onChange={function(e){setQ(e.target.value);setSel(0);}}/>
      <div className="nav-pal-list" ref={listRef}>
        {res.length===0&&<div className="nav-pal-empty">Nothing matches “{q}”.</div>}
        {res.map(function(it,i){
          return <div key={it.key} className={"nav-pal-item"+(i===cur?" on":"")}
            onMouseMove={function(){if(i!==cur)setSel(i);}} onClick={function(){pick(it);}}>
            <span className="ico">{it.icon}</span>
            <span className="lbl">{it.long||it.label}</span>
            <span className="sec">{it.section||""}</span>
          </div>;
        })}
      </div>
      <div className="nav-pal-foot">↑ ↓ to move · Enter to open · Esc to close · Ctrl+K anywhere</div>
    </div>
  </div>;
}
function PhoneNav({nav,view,setView,currentUser,onChangeUser,syncStatus,extras,pins,togglePin}){
  const [open,setOpen]=useState(false);
  // Every reachable view once, children of a grouped entry included.
  var flat=[];
  (nav||[]).forEach(function(n){
    if(n.children)n.children.forEach(function(k){if(!flat.some(function(x){return x.id===k.id;}))flat.push(k);});
    else if(!flat.some(function(x){return x.id===n.id;}))flat.push(n);
  });
  function byId(id){return flat.find(function(x){return x.id===id;});}
  var bar=pins.map(byId).filter(Boolean).slice(0,4);
  if(bar.length<4)flat.forEach(function(n){if(bar.length<4&&bar.indexOf(n)<0)bar.push(n);});
  var inBar=bar.some(function(n){return n.id===view;});
  function go(id){setView(id);setOpen(false);try{document.querySelector(".content").scrollTop=0;}catch(e){}}
  var groups=NAV_SECTIONS.map(function(g){return [g.label,g.views.map(byId).filter(Boolean),g.color];}).filter(function(g){return g[1].length;});
  var listed=[];groups.forEach(function(g){g[1].forEach(function(n){listed.push(n.id);});});
  var other=flat.filter(function(n){return listed.indexOf(n.id)<0;});
  if(other.length)groups.push(["Other",other]);
  var cur=byId(view);
  return <React.Fragment>
    <nav className="phone-bar">
      {bar.map(function(n){
        return <button key={n.id} className={view===n.id?"on":""} onClick={function(){go(n.id);}}><span className="ico">{n.icon}</span>{n.label}</button>;
      })}
      <button className={!inBar?"on":""} onClick={function(){setOpen(true);}}>
        <span className="ico">{!inBar&&cur?cur.icon:"☰"}</span>{!inBar&&cur?cur.label:"Menu"}</button>
    </nav>
    {open&&<div className="phone-menu" onClick={function(e){if(e.target===e.currentTarget)setOpen(false);}}>
      <div className="sheet">
        <div style={{display:"flex",alignItems:"center",gap:8,margin:"0 4px 4px"}}>
          <span className={"sync-dot sync-"+syncStatus}/>
          <b style={{fontSize:14}}>{currentUser}</b>
          <button className="btn btn-sm" onClick={function(){setOpen(false);onChangeUser();}}>change</button>
          <span style={{marginLeft:"auto",fontFamily:"var(--font-mono)",fontSize:10,color:"var(--ink-4)"}}>{APP_BUILD}</span>
          <button className="btn btn-sm" onClick={function(){setOpen(false);}}>✕</button>
        </div>
        <div style={{fontSize:11,color:"var(--ink-3)",margin:"0 4px"}}>★ = favourite: on the bottom bar here, at the top of the left rail on a computer (4 max).</div>
        {groups.map(function(g){
          return <div key={g[0]}>
            <div className="grp" style={g[2]?{"--sec":g[2]}:null}>{g[0]}</div>
            <div className="grid">{g[1].map(function(n){
              var pinned=(pins||[]).indexOf(n.id)>=0;
              return <div key={n.id} className={"item"+(view===n.id?" on":"")} onClick={function(){go(n.id);}}>
                <button className={"pin"+(pinned?" on":"")} title={pinned?"Unpin from the bar":"Pin to the bar"} onClick={function(e){e.stopPropagation();togglePin(n.id);}}>{pinned?"★":"☆"}</button>
                <span className="ico">{n.icon}</span>{n.label}
              </div>;
            })}</div>
          </div>;
        })}
        {(extras||[]).length>0&&<div>
          <div className="grp">Tools</div>
          <div className="grid">{extras.map(function(x){
            return <div key={x.label} className="item" onClick={function(){setOpen(false);x.onClick();}}><span className="ico">{x.icon}</span>{x.label}</div>;
          })}</div>
        </div>}
      </div>
    </div>}
  </React.Fragment>;
}
function ImprovementBox({improvements,saveImprovements,currentPage,openSignal,phone}){
  const [open,setOpen]=useState(false);
  useEffect(function(){if(openSignal)setOpen(true);},[openSignal]);
  const [text,setText]=useState("");
  const ref=useRef();

  function submit(){
    if(!text.trim())return;
    var entry={id:uuid(),text:text.trim(),page:currentPage,date:today(),ts:Date.now()};
    saveImprovements([entry,...improvements]);
    setText("");setOpen(false);
  }

  // Opened from the 💡 of the top bar (desktop) or the phone menu: no floating button any more.
  if(!open)return null;
  return <div className="imp-btn-wrap" style={phone?{position:"fixed",left:10,right:10,bottom:84,zIndex:900}:{position:"fixed",top:54,right:276,zIndex:900}}>
    {open&&<div style={{position:"static",width:phone?"auto":300,background:"#fff",borderRadius:12,boxShadow:"0 8px 30px rgba(0,0,0,.18)",border:"1.5px solid #e8e6df",padding:14}}>
      <div style={{fontWeight:700,fontSize:13,marginBottom:8}}>💡 Improvement idea</div>
      <div style={{fontSize:11,color:"#aaa",marginBottom:6}}>Page: <strong>{currentPage}</strong></div>
      <textarea ref={ref} autoFocus value={text} onChange={function(e){setText(e.target.value);}}
        onKeyDown={function(e){if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();submit();}}}
        placeholder="Describe the improvement..." style={{width:"100%",minHeight:80,padding:"6px 8px",fontSize:12,border:"1.5px solid #e8e6df",borderRadius:7,fontFamily:"inherit",resize:"vertical",outline:"none",boxSizing:"border-box"}}/>
      <div style={{display:"flex",gap:6,marginTop:8}}>
        <button className="btn" style={{flex:1}} onClick={function(){setOpen(false);setText("");}}>Cancel</button>
        <button className="btn btn-gold" style={{flex:1}} onClick={submit}>✓ Add</button>
      </div>
    </div>}
  </div>;
}

// <option> list for an owner select: people, then departments
function OwnerOptions({people,emptyLabel}){
  var depts=deptList();
  return <React.Fragment>
    <option value="">{emptyLabel||"— none —"}</option>
    <optgroup label="People">{(people||[]).map(function(p){return <option key={p} value={p}>{p.split(",")[0]}{deptOf(p)?" · "+deptOf(p):""}</option>;})}</optgroup>
    {depts.length>0&&<optgroup label="Departments">{depts.map(function(d){return <option key={"d:"+d} value={d}>🏢 {d}</option>;})}</optgroup>}
  </React.Fragment>;
}

// What the one-line parser understood, shown under the input before Enter
function QuickChips({parsed,owner,due,tags,trackedBy,onTrackedBy,people}){
  var [pick,setPick]=useState(false);
  var chip={display:"inline-flex",alignItems:"center",gap:3,padding:"2px 8px",borderRadius:10,fontSize:11,fontWeight:700,whiteSpace:"nowrap"};
  return <div style={{display:"flex",flexWrap:"wrap",gap:4,alignItems:"center",marginTop:6}}>
    {owner
      ?<span style={Object.assign({},chip,{background:isDept(owner)?"#ede7f6":"#e8eaf6",color:isDept(owner)?"#5e35b1":"#3949ab"})}>{isDept(owner)?"🏢 "+owner:"👤 "+owner.split(",")[0]}</span>
      :<span style={Object.assign({},chip,{background:"#f5f4f0",color:"#aaa"})}>👤 no owner</span>}
    {due
      ?<span style={Object.assign({},chip,{background:"#f4f6f9",color:"#0f5299"})}>📅 {fmtDate(due)}</span>
      :<span style={Object.assign({},chip,{background:"#f5f4f0",color:"#aaa"})}>📅 no date</span>}
    {(tags||[]).map(function(t){return <TagChip key={t} tag={t}/>;})}
    {pick
      ?<select autoFocus value={trackedBy||""} onChange={function(e){onTrackedBy(e.target.value);setPick(false);}} onBlur={function(){setPick(false);}} style={{fontSize:11,padding:"1px 4px",borderRadius:6,border:"1px solid #c9a84c",fontFamily:"inherit"}}>
          <option value="">— nobody —</option>
          {(people||[]).map(function(p){return <option key={p} value={p}>{p.split(",")[0]}</option>;})}
        </select>
      :<button onClick={function(){setPick(true);}} title="Who follows this subject. Click to change." style={Object.assign({},chip,{background:"#faf3e0",color:"#8d6e00",border:"1px dashed #c9a84c",cursor:"pointer",fontFamily:"inherit"})}>📌 Tracked by {trackedBy?trackedBy.split(",")[0]:"—"}</button>}
    {parsed&&parsed.ambiguous.length>0&&<span style={Object.assign({},chip,{background:"#fff3e0",color:"#e65100"})}>⚠ which one? {parsed.ambiguous.map(function(n){return n.split(",")[0];}).join(" / ")}</span>}
    {parsed&&parsed.unknown.length>0&&<span style={Object.assign({},chip,{background:"#fff3e0",color:"#e65100"})}>⚠ unknown: {parsed.unknown.join(" ")}</span>}
  </div>;
}

// "Tracker ➜ Holder · 8 d": who follows the subject and where the ball is
function BallChip({task,onHandBack}){
  var b=ballInfo(task);
  if(!b.holder)return null;
  if(!b.away)return <OwnerChip owner={b.holder}/>;
  var open=task.status!=="done";
  var col=!open?"#bbb":b.days>14?"#b3302a":b.days>7?"#e65100":"#888";
  return <span style={{display:"inline-flex",alignItems:"center",gap:3,fontSize:11}}>
    <span style={{color:"#999",fontWeight:600}} title="Tracked by">{b.tracker.split(",")[0]}</span>
    <span style={{color:"#bbb"}}>➜</span>
    <OwnerChip owner={b.holder}/>
    {open&&<span style={{color:col,fontWeight:700}} title={"With "+b.holder+" since "+fmtDate(b.since)}>· {b.days} d</span>}
    {open&&onHandBack&&<button onClick={function(e){e.stopPropagation();onHandBack(b.tracker);}} title={"Answer received: give the ball back to "+b.tracker}
      style={{background:"none",border:"1px solid #ddd",borderRadius:8,cursor:"pointer",fontSize:10,padding:"0 5px",color:"#888",fontFamily:"inherit"}}>↩</button>}
  </span>;
}

function QuickAdd({people,packages,tenders,contractors,trackers,tags,zones,tasks,onAdd,improvements,saveImprovements,currentPage}){
  const [text,setText]=useState("");
  // Detail fields: "" means "use what the one-line parser understood"
  const [dueOv,setDueOv]=useState("");
  const [ownerOv,setOwnerOv]=useState("");
  const [trackedOv,setTrackedOv]=useState(null);   // null = guessed from context
  const [pkg,setPkg]=useState("");
  const [zone,setZone]=useState("");
  const [tenderRef,setTenderRef]=useState("");
  const [contractorRef,setContractorRef]=useState("");
  const [importance,setImportance]=useState(1);
  const [urgence,setUrgence]=useState(1);
  const [selTags,setSelTags]=useState([]);
  const [isInfo,setIsInfo]=useState(false);
  const [rfiSub,setRfiSub]=useState("");
  const [rfiDue,setRfiDue]=useState("");
  const [showDetails,setShowDetails]=useState(false);
  const inputRef=useRef();

  var parsed=parseQuickAction(text,{people:people,depts:deptList(),tags:tags});
  var owner=ownerOv||parsed.owner;
  var due=dueOv||parsed.due;
  var allTags=selTags.slice();parsed.tags.forEach(function(t){if(allTags.indexOf(t)<0)allTags.push(t);});
  var trackedBy=trackedOv!==null?trackedOv:guessTrackedBy({zone:zone,tenderRef:tenderRef,package:pkg,tenders:tenders});

  function resetAll(){
    setText("");setDueOv("");setOwnerOv("");setTrackedOv(null);setPkg("");setZone("");setTenderRef("");setContractorRef("");
    setImportance(1);setUrgence(1);setSelTags([]);setIsInfo(false);setRfiSub("");setRfiDue("");
  }
  function submit(){
    if(!parsed.text)return;
    var td={text:parsed.text,owner:owner,ownerDept:deptOf(owner),trackedBy:trackedBy,handedAt:today(),package:pkg,zone:zone,due:due,tenderRef:tenderRef,contractorRef:contractorRef,importance:importance,urgence:urgence,tags:allTags};
    if(isInfo)td.isInfo=true;
    if(allTags.includes("RFI")||allTags.includes("FCR")){td.rfiSubmission=rfiSub;td.rfiDue=rfiDue;}
    onAdd(newTask(td));
    resetAll();
    if(inputRef.current)inputRef.current.focus();
  }
  function toggleTag(t){setSelTags(function(prev){return prev.includes(t)?prev.filter(function(x){return x!==t;}):[...prev,t];});}
  function onTenderChange(tid){
    setTenderRef(tid);
    if(tid){var td2=(tenders||[]).find(function(t){return t.id===tid;});if(td2&&td2.package)setPkg(td2.package);}
  }

  var sc=calcScore(importance,urgence);
  var ss=scoreStyle(sc);

  var filteredTenders=(tenders||[]).filter(function(t){return !pkg||t.package===pkg;})
    .slice().sort(function(a,b){return (a.title||"").localeCompare(b.title||"");});
  var filteredContractors=(contractors||[]).filter(function(ctr){return !pkg||ctr.package===pkg||(ctr.contracts||[]).some(function(ct){return ct.package===pkg;});})
    .slice().sort(function(a,b){return (a.name||"").localeCompare(b.name||"");});

  var possibleDupes=[];
  if(parsed.text.length>6){
    possibleDupes=(tasks||[]).filter(function(t){
      if(t.status==="done"||t.isInfo)return false;
      if(pkg&&t.package===pkg)return true;
      if(zone&&t.zone===zone)return true;
      if(owner&&t.owner===owner)return true;
      return false;
    }).map(function(t){return{t:t,sim:textSimilarity(parsed.text,t.text)};})
      .filter(function(x){return x.sim>=0.45;})
      .sort(function(a,b){return b.sim-a.sim;})
      .slice(0,3);
  }

  return <div style={{display:"flex",flexDirection:"column",height:"100%"}}>
    <div style={{padding:"14px 14px 10px",borderBottom:"1.5px solid #e8e6df"}}>
      <div style={{fontFamily:"var(--font-display)",fontWeight:700,fontSize:15,marginBottom:2,color:"var(--brand-ink)"}}>Quick Add</div>
      <div style={{fontSize:11,color:"#bbb"}}>Enter to add · {today().split("-").reverse().join("/")}</div>
    </div>
    <div style={{flex:1,overflowY:"auto",padding:12}} className="sform">

      <div className="fg">
        <label>Action *</label>
        <textarea ref={inputRef} value={text} onChange={function(e){setText(e.target.value);}}
          onKeyDown={function(e){if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();submit();}}}
          placeholder="Check formwork method @Methods 20/10 !" style={{minHeight:60}}/>
        <div style={{fontSize:10,color:"#aaa",marginTop:3,lineHeight:1.5}}>
          <b>@</b>name or department · date <b>20/10</b> <b>fri</b> <b>+7</b> <b>s44</b> · <b>!</b> blocking · <b>?</b> prerequisite · <b>#</b>tag
        </div>
        {text.trim()&&<QuickChips parsed={parsed} owner={owner} due={due} tags={allTags} trackedBy={trackedBy} onTrackedBy={setTrackedOv} people={people}/>}
      </div>

      {possibleDupes.length>0&&<div style={{marginBottom:10,padding:"8px 10px",background:"#faf3e0",border:"1.5px solid #e6d9b4",borderRadius:8}}>
        <div style={{fontSize:11,fontWeight:700,color:"#b45309",marginBottom:4}}>⚠️ Similar action{possibleDupes.length!==1?"s":""} already open — check before adding a duplicate:</div>
        {possibleDupes.map(function(x){return <div key={x.t.id} style={{fontSize:11,color:"#555",padding:"3px 0",borderTop:"1px solid #fed7aa"}}>
          <strong>{x.t.text}</strong>{x.t.owner&&" — "+x.t.owner.split(",")[0]}{x.t.package&&" ("+x.t.package+")"}{x.t.zone&&" ["+x.t.zone+"]"}
        </div>;})}
      </div>}

      <div style={{display:"flex",gap:6,marginBottom:8}}>
        <button className="btn" onClick={function(){resetAll();}} style={{flex:"0 0 auto"}}>✕</button>
        <button className="btn btn-gold" style={{flex:1,justifyContent:"center"}} onClick={submit} disabled={!parsed.text}>＋ Add {isInfo?"Info":"Task"}</button>
      </div>

      <button onClick={function(){setShowDetails(!showDetails);}} style={{background:"none",border:"none",cursor:"pointer",fontFamily:"inherit",fontSize:11,fontWeight:700,color:"#888",padding:"2px 0",marginBottom:6}}>
        {showDetails?"▾":"▸"} Details{(pkg||zone||tenderRef||contractorRef||selTags.length||sc>1||isInfo)?" ●":""}
      </button>

      {showDetails&&<div>
        <div className="fg">
          <label>Date</label>
          <input type="date" min="1990-01-01" max="2200-12-31" value={due} onChange={function(e){setDueOv(e.target.value);}}/>
        </div>

        <div className="fg">
          <label>Owner</label>
          <select value={owner} onChange={function(e){setOwnerOv(e.target.value);}} style={{fontFamily:"inherit"}}>
            <OwnerOptions people={people}/>
          </select>
        </div>

        <label style={{display:"flex",alignItems:"center",gap:6,cursor:"pointer",textTransform:"none",letterSpacing:"normal",fontSize:11,fontWeight:600,marginBottom:8,color:isInfo?"#0f5299":"#888",background:isInfo?"#f4f6f9":"transparent",padding:"3px 8px",borderRadius:8,border:"1.5px solid "+(isInfo?"#0f5299":"#ddd"),alignSelf:"flex-start"}}>
          <input type="checkbox" checked={isInfo} onChange={function(e){setIsInfo(e.target.checked);setImportance(1);setUrgence(1);}} style={{width:13,height:13}}/>
          ℹ️ Info only
        </label>

        <div className="fg">
          <label>Tender</label>
          <select value={tenderRef} onChange={function(e){onTenderChange(e.target.value);}} style={{fontFamily:"inherit"}}>
            <option value="">— none —</option>
            {filteredTenders.map(function(t){return <option key={t.id} value={t.id}>{t.title}{t.package?" ("+t.package+")":""}</option>;})}
          </select>
        </div>

        <div className="fg">
          <label>Package</label>
          <select value={pkg} onChange={function(e){setPkg(e.target.value);if(tenderRef){var td2=(tenders||[]).find(function(t){return t.id===tenderRef;});if(td2&&td2.package!==e.target.value)setTenderRef("");}}} style={{fontFamily:"inherit"}}>
            <option value="">— none —</option>
            {(packages||[]).map(function(p){return <option key={p} value={p}>{p}</option>;})}
          </select>
        </div>

        <div className="fg">
          <label>Zone</label>
          <select value={zone} onChange={function(e){setZone(e.target.value);}} style={{fontFamily:"inherit",color:zone?"#4a4740":"inherit",fontWeight:zone?700:400}}>
            <option value="">— none —</option>
            {(zones||[]).map(function(z){return <option key={z} value={z}>{z}</option>;})}
          </select>
        </div>

        {!isInfo&&<div className="fg">
          <label>Score I×U {sc>1&&<span style={{padding:"1px 7px",borderRadius:10,background:ss.bg,color:ss.color,fontWeight:700,fontSize:10}}>{ss.label} [{sc}]</span>}</label>
          <div style={{display:"flex",gap:12,alignItems:"center",marginTop:2}}>
            <div>
              <div style={{fontSize:9,fontWeight:800,color:"#aaa",marginBottom:3}}>IMPACT</div>
              <div style={{display:"flex",gap:3}}>
                {[1,2,3].map(function(v){return <button key={v} onClick={function(){setImportance(v);}} style={{width:26,height:26,borderRadius:5,border:"1.5px solid "+(importance===v?"#1c1c1e":"#ddd"),background:importance===v?"#1c1c1e":"#fff",color:importance===v?"#fff":"#aaa",fontFamily:"inherit",fontSize:11,fontWeight:800,cursor:"pointer"}}>{v}</button>;})}
              </div>
            </div>
            <span style={{color:"#ccc",fontSize:16}}>×</span>
            <div>
              <div style={{fontSize:9,fontWeight:800,color:"#aaa",marginBottom:3}}>URGENCY</div>
              <div style={{display:"flex",gap:3}}>
                {[1,2,3].map(function(v){return <button key={v} onClick={function(){setUrgence(v);}} style={{width:26,height:26,borderRadius:5,border:"1.5px solid "+(urgence===v?"#1c1c1e":"#ddd"),background:urgence===v?"#1c1c1e":"#fff",color:urgence===v?"#fff":"#aaa",fontFamily:"inherit",fontSize:11,fontWeight:800,cursor:"pointer"}}>{v}</button>;})}
              </div>
            </div>
          </div>
        </div>}

        {(tags||[]).length>0&&<div className="fg">
          <label>Tags</label>
          <div style={{display:"flex",flexWrap:"wrap",gap:4,marginTop:2}}>
            {(tags||[]).map(function(t){var on=allTags.includes(t);var fromText=parsed.tags.includes(t);var tc=tagColor(t);return <button key={t} onClick={function(){if(!fromText)toggleTag(t);}} title={fromText?"Set by the text (! ? #)":""} style={{padding:"2px 9px",borderRadius:20,border:"1.5px solid "+(on?tc.color:"#ddd"),background:on?tc.bg:"#fff",color:on?tc.color:"#bbb",fontFamily:"inherit",fontSize:11,fontWeight:700,cursor:fromText?"default":"pointer"}}>{t}</button>;})}
          </div>
        </div>}
        {(allTags.includes("RFI")||allTags.includes("FCR"))&&<div className="fg">
          <label style={{color:"#b45309"}}>📋 {allTags.includes("FCR")?"FCR":"RFI"} Dates</label>
          <div style={{display:"flex",gap:6,padding:"8px",background:"#fff8f0",borderRadius:8,border:"1px solid #fed7aa"}}>
            <div style={{flex:1}}>
              <div style={{fontSize:9,fontWeight:800,color:"#b45309",marginBottom:2}}>SUBMISSION</div>
              <input type="date" min="1990-01-01" max="2200-12-31" value={rfiSub||""} onChange={function(e){setRfiSub(e.target.value);if(e.target.value){setRfiDue(addDur(e.target.value,"clientResponse"));}}} style={{padding:"3px 6px",fontSize:11,border:"1px solid #fed7aa",borderRadius:5}}/>
            </div>
            <div style={{flex:1}}>
              <div style={{fontSize:9,fontWeight:800,color:"#b45309",marginBottom:2}}>DUE (+14d)</div>
              <input type="date" min="1990-01-01" max="2200-12-31" value={rfiDue||""} onChange={function(e){setRfiDue(e.target.value);}} style={{padding:"3px 6px",fontSize:11,border:"1px solid #fed7aa",borderRadius:5}}/>
            </div>
          </div>
        </div>}

        <div className="fg">
          <label>Subcontractor</label>
          <select value={contractorRef} onChange={function(e){setContractorRef(e.target.value);}} style={{fontFamily:"inherit"}}>
            <option value="">— none —</option>
            {filteredContractors.map(function(ctr){return <option key={ctr.id} value={ctr.id}>{ctr.name}</option>;})}
          </select>
        </div>
      </div>}
    </div>
  </div>;
}

function ActionItem({task,onStatusChange,onUpdate,onDelete,people,packages,tags,tenders,contractors,showCreated,onNavTender,zones,onOpenRooms}){
  const [editMode,setEditMode]=useState(false);
  const [localTags,setLocalTags]=useState(task.tags||[]);
  const [localRfiSub,setLocalRfiSub]=useState(task.rfiSubmission||"");
  const [localRfiDue,setLocalRfiDue]=useState(task.rfiDue||"");
  const [localZone,setLocalZone]=useState(task.zone||"");
  useEffect(function(){setLocalZone(task.zone||"");},[task.id,task.zone]);
  const sc=calcScore(task.importance||1,task.urgence||1);

  useEffect(function(){setLocalTags(task.tags||[]);},[task.tags]);
  useEffect(function(){setLocalRfiSub(task.rfiSubmission||"");setLocalRfiDue(task.rfiDue||"");},[task.id]);
  const ss=scoreStyle(sc);
  const tdr=task.tenderRef?(tenders||[]).find(function(t){return t.id===task.tenderRef;}):null;
  const ctr=task.contractorRef?(contractors||[]).find(function(c){return c.id===task.contractorRef;}):null;

  function upd(field,val){if(onUpdate)onUpdate(field,val,true);}

  return <div className="ac-item" style={{background:editMode?"#f8f9ff":task.status==="done"?"#fafaf8":"#fff",borderColor:editMode?"#3949ab":"#e8e6df",flexDirection:"column",gap:0}}>
    <div style={{display:"flex",alignItems:"flex-start",gap:8,width:"100%"}}>
      <div className={"ac-check"+(task.status==="done"?" done":"")} style={{flexShrink:0,marginTop:3,cursor:"pointer"}}
        onClick={function(){if(onStatusChange)onStatusChange(task.status==="done"?"pending":"done");}}>
        {task.status==="done"&&<span style={{fontSize:11,color:"#fff",fontWeight:900}}>✓</span>}
      </div>
      <div style={{flex:1,minWidth:0}}>
        {editMode
          ?<div style={{display:"flex",flexDirection:"column",gap:6}}>
            <textarea value={task.text||""} autoFocus onChange={function(e){upd("text",e.target.value);}} style={{width:"100%",padding:"5px 8px",border:"1.5px solid #3949ab",borderRadius:6,fontFamily:"inherit",fontSize:13,resize:"vertical",outline:"none",minHeight:44,boxSizing:"border-box"}}/>
            <div style={{display:"flex",gap:6}}>
              <select value={task.status||"pending"} onChange={function(e){upd("status",e.target.value);}} style={{flex:1,padding:"4px 6px",fontSize:11,fontFamily:"inherit",borderRadius:5,border:"1px solid #ddd"}}>
                {STATUS_OPTS.map(function(s){return <option key={s} value={s}>{STATUS_ICONS[s]} {s}</option>;})}
              </select>
              <input type="date" min="1990-01-01" max="2200-12-31" value={task.due||""} onChange={function(e){upd("due",e.target.value);}} style={{flex:1,padding:"4px 6px",fontSize:11,borderRadius:5,border:"1px solid #ddd"}}/>
            </div>
            <div style={{display:"flex",gap:6}}>
              <select value={task.owner||""} title="Owner: who has to act" onChange={function(e){if(onUpdate)onUpdate(ownerChangePatch(task,e.target.value),null,true);}} style={{flex:1,padding:"4px 6px",fontSize:11,fontFamily:"inherit",borderRadius:5,border:"1px solid #ddd"}}>
                <OwnerOptions people={people} emptyLabel="No owner"/>
              </select>
              <select value={task.package||""} onChange={function(e){upd("package",e.target.value);}} style={{flex:1,padding:"4px 6px",fontSize:11,fontFamily:"inherit",borderRadius:5,border:"1px solid #ddd"}}>
                <option value="">No package</option>
                {(packages||[]).map(function(p){return <option key={p} value={p}>{p}</option>;})}
              </select>
            </div>
            <div style={{display:"flex",gap:6,alignItems:"center"}}>
              <span style={{fontSize:10,fontWeight:800,color:"#8d6e00",whiteSpace:"nowrap"}}>📌 TRACKED BY</span>
              <select value={task.trackedBy||task.addedBy||""} onChange={function(e){upd("trackedBy",e.target.value);}} style={{flex:1,padding:"4px 6px",fontSize:11,fontFamily:"inherit",borderRadius:5,border:"1px solid #e6d9a8"}}>
                <option value="">— nobody —</option>
                {(people||[]).map(function(p){return <option key={p} value={p}>{p.split(",")[0]}</option>;})}
              </select>
            </div>
            <label style={{display:"flex",alignItems:"center",gap:6,cursor:"pointer",textTransform:"none",letterSpacing:"normal",fontSize:11,fontWeight:600,color:task.isInfo?"#0f5299":"#888",background:task.isInfo?"#f4f6f9":"transparent",padding:"5px 8px",borderRadius:8,border:"1.5px solid "+(task.isInfo?"#0f5299":"#ddd"),alignSelf:"flex-start"}}>
              <input type="checkbox" checked={!!task.isInfo} onChange={function(e){upd("isInfo",e.target.checked);}} style={{width:13,height:13,cursor:"pointer"}}/>
              ℹ️ Info only (no action needed)
            </label>
            {!task.isInfo&&<div style={{display:"flex",gap:4,flexWrap:"wrap",alignItems:"center"}}>
              <span style={{fontSize:10,color:"#aaa"}}>I</span>
              {[1,2,3].map(function(v){return <button key={v} onClick={function(){upd("importance",v);}} style={{width:22,height:22,borderRadius:4,border:"1.5px solid "+((task.importance||1)===v?"#1c1c1e":"#ddd"),background:(task.importance||1)===v?"#1c1c1e":"#fff",color:(task.importance||1)===v?"#fff":"#aaa",fontFamily:"inherit",fontSize:10,fontWeight:800,cursor:"pointer"}}>{v}</button>;})}
              <span style={{fontSize:10,color:"#aaa",marginLeft:4}}>U</span>
              {[1,2,3].map(function(v){return <button key={v} onClick={function(){upd("urgence",v);}} style={{width:22,height:22,borderRadius:4,border:"1.5px solid "+((task.urgence||1)===v?"#1c1c1e":"#ddd"),background:(task.urgence||1)===v?"#1c1c1e":"#fff",color:(task.urgence||1)===v?"#fff":"#aaa",fontFamily:"inherit",fontSize:10,fontWeight:800,cursor:"pointer"}}>{v}</button>;})}
            </div>}
            <div style={{display:"flex",gap:4,flexWrap:"wrap"}}>
              {(tags||[]).map(function(tg){var on=(task.tags||[]).includes(tg);var tc=tagColor(tg);return <button key={tg} onClick={function(){var cur=task.tags||[];var newTags=on?cur.filter(function(x){return x!==tg;}):[...cur,tg];setLocalTags(newTags);upd("tags",newTags);}} style={{padding:"5px 7px",borderRadius:12,border:"1.5px solid "+(on?tc.color:"#ddd"),background:on?tc.bg:"#fff",color:on?tc.color:"#bbb",fontFamily:"inherit",fontSize:10,fontWeight:700,cursor:"pointer"}}>{tg}</button>;})}
            </div>
            <textarea value={task.note||""} onChange={function(e){upd("note",e.target.value);}} placeholder="Notes..." style={{minHeight:32,fontSize:11,padding:"4px 8px",borderRadius:5,border:"1px solid #ddd",fontFamily:"inherit",resize:"vertical"}}/>
            <div>
              <div style={{fontSize:11,fontWeight:800,color:"#aaa",marginBottom:4,textTransform:"uppercase",letterSpacing:".4px"}}>🔗 Links</div>
              {(task.links||[]).map(function(lk,li){return <div key={li} style={{display:"flex",gap:4,marginBottom:4,alignItems:"center"}}>
                <input type="text" value={lk.label||""} onChange={function(e){var ls=(task.links||[]).map(function(x,j){return j!==li?x:Object.assign({},x,{label:e.target.value});});upd("links",ls);}} placeholder="Label" style={{width:100,padding:"5px 6px",fontSize:11,border:"1px solid #e0ddd8",borderRadius:5}}/>
                <input type="url" value={lk.url||""} onChange={function(e){var ls=(task.links||[]).map(function(x,j){return j!==li?x:Object.assign({},x,{url:e.target.value});});upd("links",ls);}} placeholder="https://..." style={{flex:1,padding:"5px 6px",fontSize:11,border:"1px solid #e0ddd8",borderRadius:5}}/>
                <button onClick={function(){var ls=(task.links||[]).filter(function(_,j){return j!==li;});upd("links",ls);}} style={{background:"none",border:"none",cursor:"pointer",color:"#ddd",fontSize:13,flexShrink:0}} onMouseEnter={function(e){e.currentTarget.style.color="#b3302a";}} onMouseLeave={function(e){e.currentTarget.style.color="#ddd";}}>✕</button>
              </div>;})}
              <button className="btn btn-sm" onClick={function(){upd("links",[...(task.links||[]),{label:"",url:""}]);}} style={{fontSize:10,padding:"5px 8px"}}>＋ Add link</button>
            </div>
            {(localTags.includes("RFI")||localTags.includes("FCR"))&&<div style={{display:"flex",gap:8,padding:"8px",background:"#fff8f0",borderRadius:7,border:"1px solid #fed7aa"}}>
              <div style={{flex:1}}>
                <label style={{fontSize:11,fontWeight:800,color:"#b45309",textTransform:"uppercase",letterSpacing:".4px",display:"block",marginBottom:2}}>RFI Submission date</label>
                <input type="date" min="1990-01-01" max="2200-12-31" value={localRfiSub} onChange={function(e){
                  setLocalRfiSub(e.target.value);
                  upd("rfiSubmission",e.target.value);
                  if(e.target.value){var dd=addDur(e.target.value,"clientResponse");setLocalRfiDue(dd);upd("rfiDue",dd);}
                }} style={{padding:"5px 7px",fontSize:11,border:"1px solid #fed7aa",borderRadius:5,width:"100%"}}/>
              </div>
              <div style={{flex:1}}>
                <label style={{fontSize:11,fontWeight:800,color:"#b45309",textTransform:"uppercase",letterSpacing:".4px",display:"block",marginBottom:2}}>RFI Due date (+14 days)</label>
                <input type="date" min="1990-01-01" max="2200-12-31" value={localRfiDue} onChange={function(e){setLocalRfiDue(e.target.value);upd("rfiDue",e.target.value);}} style={{padding:"5px 7px",fontSize:11,border:"1px solid #fed7aa",borderRadius:5,width:"100%"}}/>
              </div>
            </div>}
            {localTags.includes("Blocking Point")&&<div style={{padding:"8px",background:"#fff5f7",borderRadius:7,border:"1px solid #ecc3c7"}}>
              <div style={{fontSize:11,fontWeight:800,color:"#b3302a",textTransform:"uppercase",letterSpacing:".4px",marginBottom:5}}>🚧 Blocking point — which rooms are affected?</div>
              <div style={{display:"flex",gap:8,alignItems:"flex-end",flexWrap:"wrap"}}>
                <div style={{flex:1,minWidth:130}}>
                  <label style={{fontSize:11,fontWeight:700,color:"#888",textTransform:"uppercase",display:"block",marginBottom:2}}>Zone</label>
                  <select value={localZone} onChange={function(e){var z=e.target.value;setLocalZone(z);if(onUpdate)onUpdate({zone:z,blockedRooms:[]},null,true);}} style={{padding:"5px 7px",fontSize:11,border:"1px solid #ecc3c7",borderRadius:5,width:"100%"}}>
                    <option value="">— pick a zone —</option>
                    {(zones||[]).map(function(z){return <option key={z} value={z}>{z}</option>;})}
                  </select>
                </div>
                {localZone&&<button className="btn btn-sm" onClick={function(){if(onOpenRooms)onOpenRooms(Object.assign({},task,{zone:localZone}));}}
                  style={{background:"#fbe6e8",color:"#b3302a",border:"1px solid #ecc3c7"}}>
                  🚪 {task.blockedRooms==="all"?"All rooms":((task.blockedRooms||[]).length||0)+" room"+(((task.blockedRooms||[]).length||0)!==1?"s":"")}
                </button>}
              </div>
              {!localZone&&<div style={{fontSize:10,color:"#888",marginTop:4}}>Pick a zone first — the action will then show up in that zone's report and turn the selected rooms red.</div>}
            </div>}
            <button className="btn btn-sm btn-pri" onClick={function(){setEditMode(false);}} style={{alignSelf:"flex-start"}}>✓ Done editing</button>
          </div>
          :<div onClick={function(){setEditMode(true);}} style={{cursor:"pointer"}}>
            <div className={"ac-text"+(task.status==="done"?" done":"")} style={{fontWeight:500}}>
              {task.isInfo&&<span style={{display:"inline-flex",alignItems:"center",gap:2,padding:"5px 6px",borderRadius:8,background:"#f4f6f9",color:"#0f5299",fontSize:10,fontWeight:700,marginRight:5}}>ℹ️ INFO</span>}
              {task.text||<span style={{color:"#ccc",fontStyle:"italic"}}>No text</span>}
            </div>
            {task.note&&<div style={{fontSize:11,color:"#888",fontStyle:"italic",marginTop:2}}>{task.note}</div>}
            <div className="ac-meta" style={{marginTop:4,display:"flex",flexWrap:"wrap",alignItems:"center",gap:4}}>
              {task.due&&<span style={{fontSize:11,color:task.due<today()&&task.status!=="done"?"#b3302a":"#bbb"}}>📅 {fmtDate(task.due)}</span>}
              <BallChip task={task} onHandBack={onUpdate?function(tr){onUpdate(ownerChangePatch(task,tr),null,true);}:null}/>
              {task.package&&<span className="badge" style={{background:"#f0ede6",color:"#555"}}>{task.package}</span>}
              {!task.isInfo&&sc>1&&<span className="chip" style={{background:ss.bg,color:ss.color,fontSize:10}}>{ss.label}</span>}
              {(task.tags||[]).map(function(tg){return <TagChip key={tg} tag={tg}/>;} )}
              {tdr&&(onNavTender?<button onClick={function(e){e.stopPropagation();onNavTender(tdr.id,"global");}} style={{background:"#fff8f0",color:"#b45309",border:"1px solid #fed7aa",fontSize:10,padding:"5px 8px",borderRadius:20,fontFamily:"inherit",cursor:"pointer",fontWeight:600}}>📑 {tdr.title}</button>:<span className="badge" style={{background:"#fff8f0",color:"#b45309",border:"1px solid #fed7aa",fontSize:10}}>📑 {tdr.title}</span>)}
              {ctr&&<span className="badge" style={{background:"#e8f0fe",color:"#0f5299",border:"1px solid #c5d8fc",fontSize:10}}>🤝 {ctr.name}</span>}
              {(task.noteRef||task.momRef)&&<span className="badge" style={{background:"#f5f4f0",color:"#777",border:"1px solid #e8e6df",fontSize:10}}>{_actionSource(task,window._ppNotes,tenders)}</span>}
            </div>
            {((task.tags||[]).includes("RFI")||(task.tags||[]).includes("FCR"))&&<div style={{fontSize:10,color:"#b45309",marginTop:3,background:"#fff8f0",padding:"5px 8px",borderRadius:5,display:"inline-block"}}>
              📋 {(task.tags||[]).includes("FCR")?"FCR":"RFI"} {task.rfiSubmission?"submitted: "+fmtDate(task.rfiSubmission):"⚠️ No submission date"} {task.rfiDue&&"· due: "+fmtDate(task.rfiDue)}
            </div>}
            {(task.links||[]).length>0&&<div style={{display:"flex",gap:5,flexWrap:"wrap",marginTop:3}}>
              {(task.links||[]).map(function(lk,li){return lk.url?<a key={li} href={lk.url} target="_blank" rel="noopener noreferrer" style={{fontSize:10,color:"#3949ab",textDecoration:"none",display:"inline-flex",alignItems:"center",gap:2,padding:"5px 6px",borderRadius:6,background:"#f0f0ff",border:"1px solid #d0d0f0"}} onMouseEnter={function(e){e.currentTarget.style.textDecoration="underline";}} onMouseLeave={function(e){e.currentTarget.style.textDecoration="none";}}>🔗 {lk.label||lk.url}</a>:null;})}
            </div>}
            {(showCreated!==false)&&<div style={{display:"flex",gap:4,flexWrap:"wrap",marginTop:3,alignItems:"center"}}>
              {task.addedBy&&<span style={{fontSize:11,color:"#bbb",display:"inline-flex",alignItems:"center",gap:2}}>
                <span style={{color:"#ddd"}}>✚</span>{task.addedBy.split(",")[0]}
                {task.createdAt&&<span style={{color:"#ddd"}}>{fmtDate(task.createdAt)}</span>}
              </span>}
              {task.lastModifiedBy&&task.lastModifiedAt&&<span style={{fontSize:11,color:"#bbb",display:"inline-flex",alignItems:"center",gap:2}}>
                <span style={{color:"#ddd"}}>✎</span>{task.lastModifiedBy.split(",")[0]}
                <span style={{color:"#ddd"}}>{fmtDate(task.lastModifiedAt)}</span>
              </span>}
            </div>}
          </div>}
      </div>
      {!editMode&&<div style={{display:"flex",gap:4,flexShrink:0}}>
        <select className="btn btn-sm" value={task.status||"pending"} onChange={function(e){if(onStatusChange)onStatusChange(e.target.value);}} style={{width:"auto",padding:"5px 6px",fontSize:10,border:"1px solid #ddd"}}>
          {STATUS_OPTS.map(function(s){return <option key={s} value={s}>{STATUS_ICONS[s]} {s}</option>;})}
        </select>
        <button className="btn btn-sm" onClick={function(){setEditMode(true);}} style={{padding:"5px 7px"}}>✏️</button>
        {onDelete&&<button className="btn btn-sm btn-danger" onClick={function(){onDelete();}} style={{padding:"5px 7px"}}>🗑</button>}
      </div>}
    </div>
  </div>;
}

function StatusChip({status}){
  const cls={"pending":"s-default","in progress":"s-pending","done":"s-approved-a","blocked":"s-notdone"}[status]||"s-default";
  return <span className={"chip "+cls}>{STATUS_ICONS[status]} {status}</span>;
}

function OwnerChip({owner}){
  if(!owner)return null;
  const c=ownerColor(owner);
  if(isDept(owner))return <span className="pill" title="Department" style={{background:"#ede7f6",color:"#5e35b1",fontSize:11,fontWeight:700}}>🏢 {owner}</span>;
  return <span className="pill" style={{background:c.bg,color:c.accent,fontSize:11,fontWeight:700}}>{owner.split(",")[0]}</span>;
}

function TagChip({tag}){
  if(tag==="Blocking Point")return <span className="tag" style={{background:"#b3302a",color:"#fff",fontWeight:800}}>🔴 {tag}</span>;
  const c=tagColor(tag);
  return <span className="tag" style={{background:c.bg,color:c.color}}>{tag}</span>;
}

// ── QuickAddTask: inline contextual task creation ─────────────────
function QuickAddTask({prefill,onAdd,people,tags,label}){
  const [open,setOpen]=useState(false);
  const [text,setText]=useState("");
  const [dueOv,setDueOv]=useState("");
  const [ownerOv,setOwnerOv]=useState(prefill.owner||"");
  const [trackedOv,setTrackedOv]=useState(null);
  const [selTags,setSelTags]=useState(prefill.tags||[]);
  const [importance,setImportance]=useState(1);
  const [urgence,setUrgence]=useState(1);
  const [isInfo,setIsInfo]=useState(false);
  const [rfiSub,setRfiSub]=useState("");
  const [rfiDue,setRfiDue]=useState("");
  const [showDetails,setShowDetails]=useState(false);
  const inputRef=useRef();

  useEffect(function(){
    setOwnerOv(prefill.owner||"");
    setSelTags(prefill.tags||[]);
    setTrackedOv(null);
  },[prefill.owner,prefill.tenderRef,prefill.contractorRef,prefill.zone]);

  var ppl=people||window._ppPeople||[];
  var tagList=tags||window._ppTags||[];
  var parsed=parseQuickAction(text,{people:ppl,depts:deptList(),tags:tagList});
  // A name typed with @ wins over the owner pre-filled by the context
  var owner=parsed.owner||ownerOv;
  var due=dueOv||parsed.due;
  var allTags=selTags.slice();parsed.tags.forEach(function(t){if(allTags.indexOf(t)<0)allTags.push(t);});
  var trackedBy=trackedOv!==null?trackedOv:guessTrackedBy({zone:prefill.zone,tenderRef:prefill.tenderRef,package:prefill.package});

  function reset(){setText("");setDueOv("");setOwnerOv(prefill.owner||"");setTrackedOv(null);setSelTags(prefill.tags||[]);setImportance(1);setUrgence(1);setIsInfo(false);setRfiSub("");setRfiDue("");setShowDetails(false);setOpen(false);}
  function submit(){
    if(!parsed.text)return;
    var td=Object.assign({},prefill,{text:parsed.text,due:due,owner:owner,ownerDept:deptOf(owner),trackedBy:trackedBy,handedAt:today(),tags:allTags,importance:importance,urgence:urgence});
    if(isInfo)td.isInfo=true;
    if(allTags.includes("RFI")||allTags.includes("FCR")){td.rfiSubmission=rfiSub;td.rfiDue=rfiDue;}
    onAdd(newTask(td));
    reset();
  }
  function toggleTag(tg){setSelTags(function(prev){return prev.includes(tg)?prev.filter(function(x){return x!==tg;}):[...prev,tg];});}

  var sc=calcScore(importance,urgence);
  var ss=scoreStyle(sc);

  if(!open)return <button className="btn btn-sm" onClick={function(){setOpen(true);setTimeout(function(){if(inputRef.current)inputRef.current.focus();},50);}} style={{marginTop:8}}>＋ {label||"Add Task"}</button>;

  return <div style={{marginTop:8,padding:"12px",background:"#f8f9ff",borderRadius:10,border:"1.5px solid #3949ab"}}>
    <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:8}}>
      <div style={{fontWeight:700,fontSize:12,color:"#3949ab",flex:1}}>＋ {label||"Add Task"}
        {prefill.package&&<span style={{marginLeft:6,padding:"1px 6px",borderRadius:10,background:"#f0ede6",color:"#555",fontSize:10,fontWeight:600}}>{prefill.package}</span>}
        {prefill.zone&&<span style={{marginLeft:3,padding:"1px 6px",borderRadius:10,background:"#f2f0ec",color:"#4a4740",fontSize:10,fontWeight:600}}>{prefill.zone}</span>}
        {prefill.tenderRef&&<span style={{marginLeft:3,fontSize:12}}>📑</span>}
        {prefill.contractorRef&&<span style={{marginLeft:3,fontSize:12}}>🤝</span>}
      </div>
    </div>
    <textarea ref={inputRef} value={text} onChange={function(e){setText(e.target.value);}}
      onKeyDown={function(e){if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();submit();}if(e.key==="Escape")reset();}}
      placeholder="What needs to be done? @owner 20/10 !   (Enter to add)" style={{width:"100%",padding:"6px 8px",border:"1.5px solid #ddd",borderRadius:6,fontFamily:"inherit",fontSize:12,resize:"vertical",outline:"none",minHeight:44,boxSizing:"border-box"}}/>
    {text.trim()&&<QuickChips parsed={parsed} owner={owner} due={due} tags={allTags} trackedBy={trackedBy} onTrackedBy={setTrackedOv} people={ppl}/>}

    <div style={{display:"flex",gap:6,marginTop:10,alignItems:"center"}}>
      <button className="btn" onClick={reset} style={{padding:"4px 10px",fontSize:11}}>Cancel</button>
      <button className="btn btn-pri" onClick={submit} disabled={!parsed.text} style={{padding:"4px 10px",fontSize:11}}>＋ Add</button>
      <button onClick={function(){setShowDetails(!showDetails);}} style={{marginLeft:"auto",background:"none",border:"none",cursor:"pointer",fontFamily:"inherit",fontSize:11,fontWeight:700,color:"#888"}}>
        {showDetails?"▾":"▸"} Details{(selTags.length||sc>1||isInfo)?" ●":""}
      </button>
    </div>

    {showDetails&&<div style={{marginTop:8,paddingTop:8,borderTop:"1px solid #e0e3f5"}}>
      <div style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"center"}}>
        <input type="date" min="1990-01-01" max="2200-12-31" value={due} onChange={function(e){setDueOv(e.target.value);}} style={{padding:"3px 7px",fontSize:11,border:"1px solid #ddd",borderRadius:5}}/>
        <select value={owner} onChange={function(e){setOwnerOv(e.target.value);}} style={{padding:"3px 7px",fontSize:11,border:"1px solid #ddd",borderRadius:5,fontFamily:"inherit"}}>
          <OwnerOptions people={ppl} emptyLabel="No owner"/>
        </select>
        <label style={{display:"flex",alignItems:"center",gap:4,cursor:"pointer",fontSize:11,fontWeight:600,textTransform:"none",letterSpacing:"normal",color:isInfo?"#0f5299":"#888",background:isInfo?"#f4f6f9":"transparent",padding:"2px 8px",borderRadius:10,border:"1.5px solid "+(isInfo?"#0f5299":"#ddd")}}>
          <input type="checkbox" checked={isInfo} onChange={function(e){setIsInfo(e.target.checked);setImportance(1);setUrgence(1);}} style={{width:12,height:12,cursor:"pointer"}}/>
          ℹ️ Info only
        </label>
      </div>
      {!isInfo&&<div style={{display:"flex",gap:10,marginTop:8,alignItems:"center"}}>
        <div>
          <div style={{fontSize:9,fontWeight:800,color:"#aaa",marginBottom:3}}>IMPACT</div>
          <div style={{display:"flex",gap:3}}>
            {[1,2,3].map(function(v){return <button key={v} onClick={function(){setImportance(v);}} style={{width:24,height:24,borderRadius:5,border:"1.5px solid "+(importance===v?"#1c1c1e":"#ddd"),background:importance===v?"#1c1c1e":"#fff",color:importance===v?"#fff":"#aaa",fontFamily:"inherit",fontSize:11,fontWeight:800,cursor:"pointer"}}>{v}</button>;})}
          </div>
        </div>
        <span style={{color:"#ccc",fontSize:14}}>×</span>
        <div>
          <div style={{fontSize:9,fontWeight:800,color:"#aaa",marginBottom:3}}>URGENCY</div>
          <div style={{display:"flex",gap:3}}>
            {[1,2,3].map(function(v){return <button key={v} onClick={function(){setUrgence(v);}} style={{width:24,height:24,borderRadius:5,border:"1.5px solid "+(urgence===v?"#1c1c1e":"#ddd"),background:urgence===v?"#1c1c1e":"#fff",color:urgence===v?"#fff":"#aaa",fontFamily:"inherit",fontSize:11,fontWeight:800,cursor:"pointer"}}>{v}</button>;})}
          </div>
        </div>
        {sc>1&&<span className="chip" style={{background:ss.bg,color:ss.color,fontSize:10}}>{ss.label} [{sc}]</span>}
      </div>}
      {tagList.length>0&&<div style={{display:"flex",gap:4,flexWrap:"wrap",marginTop:8}}>
        {tagList.map(function(tg){var on=allTags.includes(tg);var fromText=parsed.tags.includes(tg);var tc=tagColor(tg);return <button key={tg} onClick={function(){if(!fromText)toggleTag(tg);}} style={{padding:"2px 7px",borderRadius:12,border:"1.5px solid "+(on?tc.color:"#ddd"),background:on?tc.bg:"#fff",color:on?tc.color:"#bbb",fontFamily:"inherit",fontSize:10,fontWeight:700,cursor:fromText?"default":"pointer"}}>{tg}</button>;})}
      </div>}
      {(allTags.includes("RFI")||allTags.includes("FCR"))&&<div style={{display:"flex",gap:8,padding:"8px 10px",background:"#fff8f0",borderRadius:8,border:"1px solid #fed7aa",marginTop:8}}>
        <div style={{flex:1}}>
          <label style={{fontSize:9,fontWeight:800,color:"#b45309",textTransform:"uppercase",letterSpacing:".4px",display:"block",marginBottom:3}}>RFI Submission date</label>
          <input type="date" min="1990-01-01" max="2200-12-31" value={rfiSub} onChange={function(e){setRfiSub(e.target.value);if(e.target.value){setRfiDue(addDur(e.target.value,"clientResponse"));}}} style={{padding:"4px 7px",fontSize:11,border:"1px solid #fed7aa",borderRadius:5,width:"100%"}}/>
        </div>
        <div style={{flex:1}}>
          <label style={{fontSize:9,fontWeight:800,color:"#b45309",textTransform:"uppercase",letterSpacing:".4px",display:"block",marginBottom:3}}>Due date (+14 days)</label>
          <input type="date" min="1990-01-01" max="2200-12-31" value={rfiDue} onChange={function(e){setRfiDue(e.target.value);}} style={{padding:"4px 7px",fontSize:11,border:"1px solid #fed7aa",borderRadius:5,width:"100%"}}/>
        </div>
      </div>}
    </div>}
  </div>;
}

function ActionsView({tasks,setTasks,people,packages,tags,tenders,contractors,trackers,saveT,tagrules,pkgrules}){
  const [filterPkg,setFilterPkg]=useState("all");
  const [filterStatus,setFilterStatus]=useState("all");
  const [filterOwner,setFilterOwner]=useState("all");
  const [q,setQ]=useState("");
  const [editId,setEditId]=useState(null);

  const allPkgs=[...new Set(tasks.map(t=>t.package).filter(Boolean))].sort();
  const allOwners=[...new Set(tasks.map(t=>t.owner).filter(Boolean))].sort();

  const filtered=tasks.filter(t=>{
    if(filterPkg!=="all"&&t.package!==filterPkg)return false;
    if(filterStatus!=="all"&&t.status!==filterStatus)return false;
    if(filterOwner!=="all"&&t.owner!==filterOwner)return false;
    if(q){const lq=q.toLowerCase();if(![t.text,t.owner,t.package,t.note].some(s=>(s||"").toLowerCase().includes(lq)))return false;}
    return true;
  });

  const toggleDone=id=>{
    saveT(tasks.map(t=>t.id===id?Object.assign({},t,{status:t.status==="done"?"pending":"done",completedAt:t.status==="done"?"":today()}):t));
  };

  const updateTask=(id,field,val)=>{
    saveT(tasks.map(function(t){if(t.id!==id)return t;var u=Object.assign({},t);u[field]=val;return u;}));
  };
  const deleteTask=id=>{if(safeConfirm("Delete this task?"))saveT(tasks.filter(t=>t.id!==id));};

  const pending=tasks.filter(t=>t.status==="pending"||t.status==="in progress").length;
  const done=tasks.filter(t=>t.status==="done").length;

  return <div style={{height:"100%",overflowY:"auto",display:"flex",flexDirection:"column"}}>
    <div className="page-hdr" style={{position:"sticky",top:0,zIndex:20,background:"#f4f3f0",paddingBottom:8,flexShrink:0}}>
      <div><div className="page-title">Actions</div>
        <div className="page-sub">{pending} pending · {done} done · {tasks.length} total</div>
      </div>
    </div>

    <div className="filter-bar">
      <input type="text" value={q} onChange={e=>setQ(e.target.value)} placeholder="🔍 Search…" style={{width:180,padding:"5px 10px",fontSize:12}}/>
      <select value={filterStatus} onChange={e=>setFilterStatus(e.target.value)} style={{width:"auto",padding:"5px 8px",fontSize:11}}>
        <option value="all">All statuses</option>
        {STATUS_OPTS.map(s=><option key={s} value={s}>{STATUS_ICONS[s]} {s}</option>)}
      </select>
      <select value={filterPkg} onChange={e=>setFilterPkg(e.target.value)} style={{width:"auto",padding:"5px 8px",fontSize:11}}>
        <option value="all">All departments</option>
        {allPkgs.map(p=><option key={p} value={p}>{p}</option>)}
      </select>
      <select value={filterOwner} onChange={e=>setFilterOwner(e.target.value)} style={{width:"auto",padding:"5px 8px",fontSize:11}}>
        <option value="all">All owners</option>
        {allOwners.map(o=><option key={o} value={o}>{o.split(",")[0]}</option>)}
      </select>
      {(filterPkg!=="all"||filterStatus!=="all"||filterOwner!=="all"||q)&&
        <button className="btn btn-sm" onClick={()=>{setFilterPkg("all");setFilterStatus("all");setFilterOwner("all");setQ("");}}>✕ Reset</button>}
    </div>

    {filtered.length===0?<div className="empty"><div className="empty-ico">📋</div><div className="empty-txt">No actions found. Add one using the sidebar →</div></div>
    :filtered.map(t=>{
      const c=ownerColor(t.owner||"");
      const sc=calcScore(t.importance||1,t.urgence||1);
      const ss=scoreStyle(sc);
      const isEdit=editId===t.id;
      const ccs=getAllCCs(t.tags||[],t.package||"",t.owner||"",tagrules,pkgrules);
      return <div key={t.id} className="ac-item" style={{background:isEdit?"#f8f9ff":t.status==="done"?"#fafaf8":"#fff",borderColor:isEdit?"#3949ab":"#e8e6df"}}>
        <div className="ac-check" style={{borderColor:t.status==="done"?"#1e6b3a":"#ddd",background:t.status==="done"?"#1e6b3a":"transparent",flexShrink:0,marginTop:2}}
          onClick={()=>toggleDone(t.id)}>
          {t.status==="done"&&<span style={{fontSize:11,color:"#fff",fontWeight:900}}>✓</span>}
        </div>
        <div style={{flex:1,minWidth:0}}>
          {isEdit
          ?<div style={{display:"flex",flexDirection:"column",gap:7}}>

            <textarea value={t.text} onChange={e=>updateTask(t.id,"text",e.target.value)} autoFocus style={{fontSize:13,fontWeight:500,minHeight:50,resize:"vertical"}}/>

            <div style={{display:"flex",gap:6}}>
              <div style={{flex:1}}><label style={{fontSize:9,fontWeight:800,color:"#aaa",textTransform:"uppercase",letterSpacing:".4px",display:"block",marginBottom:2}}>Due date</label>
                <input type="date" min="1990-01-01" max="2200-12-31" value={t.due||""} onChange={e=>updateTask(t.id,"due",e.target.value)}/></div>
              <div style={{flex:1}}><label style={{fontSize:9,fontWeight:800,color:"#aaa",textTransform:"uppercase",letterSpacing:".4px",display:"block",marginBottom:2}}>Status</label>
                <select value={t.status} onChange={e=>updateTask(t.id,"status",e.target.value)}>
                  {STATUS_OPTS.map(s=><option key={s} value={s}>{STATUS_ICONS[s]} {s}</option>)}
                </select></div>
            </div>

            <div style={{display:"flex",gap:6}}>
              <div style={{flex:1}}><label style={{fontSize:9,fontWeight:800,color:"#aaa",textTransform:"uppercase",letterSpacing:".4px",display:"block",marginBottom:2}}>Owner</label>
                <select value={t.owner||""} onChange={e=>updateTask(t.id,"owner",e.target.value)}>
                  <option value="">— none —</option>{people.map(p=><option key={p} value={p}>{p.split(",")[0]}</option>)}
                </select></div>
              <div style={{flex:1}}><label style={{fontSize:9,fontWeight:800,color:"#aaa",textTransform:"uppercase",letterSpacing:".4px",display:"block",marginBottom:2}}>Package</label>
                <select value={t.package||""} onChange={e=>updateTask(t.id,"package",e.target.value)}>
                  <option value="">— none —</option>{packages.map(p=><option key={p} value={p}>{p}</option>)}
                </select></div>
            </div>

            <div><label style={{fontSize:9,fontWeight:800,color:"#aaa",textTransform:"uppercase",letterSpacing:".4px",display:"block",marginBottom:4}}>Score I×U</label>
              <div style={{display:"flex",gap:10,alignItems:"center"}}>
                <div style={{display:"flex",alignItems:"center",gap:4}}>
                  <span style={{fontSize:11,fontWeight:700,color:"#555",minWidth:60}}>Importance</span>
                  {[1,2,3].map(v=><button key={v} onClick={()=>updateTask(t.id,"importance",v)}
                    style={{width:26,height:26,borderRadius:5,border:"1.5px solid "+((t.importance||1)===v?"#1c1c1e":"#ddd"),background:(t.importance||1)===v?"#1c1c1e":"#fff",color:(t.importance||1)===v?"#fff":"#aaa",fontFamily:"inherit",fontSize:12,fontWeight:800,cursor:"pointer"}}>{v}</button>)}
                </div>
                <span style={{color:"#ccc"}}>×</span>
                <div style={{display:"flex",alignItems:"center",gap:4}}>
                  <span style={{fontSize:11,fontWeight:700,color:"#555",minWidth:50}}>Urgency</span>
                  {[1,2,3].map(v=><button key={v} onClick={()=>updateTask(t.id,"urgence",v)}
                    style={{width:26,height:26,borderRadius:5,border:"1.5px solid "+((t.urgence||1)===v?"#1c1c1e":"#ddd"),background:(t.urgence||1)===v?"#1c1c1e":"#fff",color:(t.urgence||1)===v?"#fff":"#aaa",fontFamily:"inherit",fontSize:12,fontWeight:800,cursor:"pointer"}}>{v}</button>)}
                </div>
                {sc>1&&<span className="chip" style={{background:ss.bg,color:ss.color,marginLeft:4,fontSize:11,fontWeight:700}}>{ss.label}</span>}
              </div>
            </div>

            <div><label style={{fontSize:9,fontWeight:800,color:"#aaa",textTransform:"uppercase",letterSpacing:".4px",display:"block",marginBottom:4}}>Tags</label>
              <div style={{display:"flex",gap:5,flexWrap:"wrap"}}>
                {tags.map(tg=>{const on=(t.tags||[]).includes(tg);const tc=tagColor(tg);return <button key={tg} onClick={()=>{const cur=t.tags||[];updateTask(t.id,"tags",on?cur.filter(x=>x!==tg):[...cur,tg]);}}
                  style={{padding:"3px 10px",borderRadius:20,border:"1.5px solid "+(on?tc.color:"#ddd"),background:on?tc.bg:"#fff",color:on?tc.color:"#bbb",fontFamily:"inherit",fontSize:11,fontWeight:700,cursor:"pointer"}}>{tg}</button>;})}
              </div>
              {getAllCCs(t.tags||[],t.package||"",t.owner||"",tagrules,pkgrules).length>0&&<div style={{marginTop:6,display:"flex",gap:4,flexWrap:"wrap",alignItems:"center"}}>
                <span style={{fontSize:10,fontWeight:700,color:"#aaa"}}>CC:</span>
                {getAllCCs(t.tags||[],t.package||"",t.owner||"",tagrules,pkgrules).map((p,i)=><span key={p} style={{fontSize:10,padding:"1px 7px",borderRadius:20,background:"#e6f2e9",color:"#1e6b3a",fontWeight:700,border:"1px solid #cfe3d5"}}>CC{i+1} {p.split(",")[0]}</span>)}
              </div>}
            </div>

            <div style={{display:"flex",gap:6}}>
              <div style={{flex:1}}><label style={{fontSize:9,fontWeight:800,color:"#aaa",textTransform:"uppercase",letterSpacing:".4px",display:"block",marginBottom:2}}>Link Tender</label>
                <select value={t.tenderRef||""} onChange={e=>updateTask(t.id,"tenderRef",e.target.value)}>
                  <option value="">— none —</option>{tenders.map(td=><option key={td.id} value={td.id}>{td.title}</option>)}
                </select></div>
              <div style={{flex:1}}><label style={{fontSize:9,fontWeight:800,color:"#aaa",textTransform:"uppercase",letterSpacing:".4px",display:"block",marginBottom:2}}>Link Subcontractor</label>
                <select value={t.contractorRef||""} onChange={e=>updateTask(t.id,"contractorRef",e.target.value)}>
                  <option value="">— none —</option>{contractors.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
                </select></div>
            </div>

            <div><label style={{fontSize:9,fontWeight:800,color:"#aaa",textTransform:"uppercase",letterSpacing:".4px",display:"block",marginBottom:2}}>Note</label>
              <textarea value={t.note||""} onChange={e=>updateTask(t.id,"note",e.target.value)} placeholder="Notes, context…" style={{minHeight:36,fontSize:12}}/></div>
            <button className="btn btn-sm btn-pri" onClick={()=>setEditId(null)} style={{alignSelf:"flex-start"}}>✓ Close editor</button>
          </div>
          :<div onClick={()=>setEditId(t.id)} style={{cursor:"pointer"}}>
            <div className={"ac-text"+(t.status==="done"?" done":"")} style={{fontWeight:500}}>{t.text||<span style={{color:"#ccc",fontStyle:"italic"}}>Click to edit…</span>}</div>
            {t.note&&<div style={{fontSize:11,color:"#888",fontStyle:"italic",marginTop:2}}>{t.note}</div>}
            <div className="ac-meta">
              {t.due&&<span style={{fontSize:11,color:t.due<today()&&t.status!=="done"?"#b3302a":"#bbb"}}>📅 {fmtDate(t.due)}</span>}
              {t.owner&&<OwnerChip owner={t.owner}/>}
              {t.package&&<span className="badge" style={{background:"#f0ede6",color:"#555"}}>{t.package}</span>}
              {sc>1&&<span className="chip" style={{background:ss.bg,color:ss.color,fontSize:10}}>{ss.label}</span>}
              {(t.tags||[]).map(tg=><TagChip key={tg} tag={tg}/>)}
              {ccs.map((p,i)=><span key={p} style={{fontSize:10,padding:"1px 7px",borderRadius:20,background:"#e6f2e9",color:"#1e6b3a",fontWeight:700,border:"1px solid #cfe3d5"}}>CC{i+1} {p.split(",")[0]}</span>)}
              {t.tenderRef&&<span className="badge" style={{background:"#fff8f0",color:"#b45309",border:"1px solid #fed7aa"}}>📑 {(tenders.find(x=>x.id===t.tenderRef)||{}).title||""}</span>}
              {t.contractorRef&&<span className="badge" style={{background:"#e8f0fe",color:"#0f5299",border:"1px solid #c5d8fc"}}>🤝 {(contractors.find(x=>x.id===t.contractorRef)||{}).name||""}</span>}
            </div>
            <div style={{fontSize:9,color:"#ddd",marginTop:3}}>✏️ click to edit</div>
          </div>}
        </div>
        <div style={{display:"flex",gap:4,flexShrink:0,alignItems:"flex-start",paddingTop:2}}>
          {!isEdit&&<select className="btn btn-sm" value={t.status} onChange={e=>updateTask(t.id,"status",e.target.value)} style={{width:"auto",padding:"3px 6px",fontSize:10,border:"1px solid #ddd"}}>
            {STATUS_OPTS.map(s=><option key={s} value={s}>{STATUS_ICONS[s]} {s}</option>)}
          </select>}
          {isEdit&&<button className="btn btn-sm btn-danger" onClick={()=>deleteTask(t.id)} style={{padding:"3px 7px"}}>🗑</button>}
          {!isEdit&&<button className="btn btn-sm btn-danger" onClick={()=>deleteTask(t.id)} style={{padding:"3px 7px"}}>🗑</button>}
        </div>
      </div>;
    })}
  </div>;
}

function ExcelImportModal({onImport,onClose,people,packages}){
  const [rows,setRows]=useState([]);
  const [headers,setHeaders]=useState([]);
  const [fileName,setFileName]=useState("");
  const [colText,setColText]=useState(-1);
  const [colOwner,setColOwner]=useState(-1);
  const [colDue,setColDue]=useState(-1);
  const [colPkg,setColPkg]=useState(-1);
  const [error,setError]=useState("");

  function parseDateCell(v){
    if(v===undefined||v===null||v==="")return"";
    if(typeof v==="number"){
      try{
        var d=window.XLSX.SSF.parse_date_code(v);
        if(d)return d.y+"-"+String(d.m).padStart(2,"0")+"-"+String(d.d).padStart(2,"0");
      }catch(e){}
      return"";
    }
    var s=String(v).trim();
    var m=s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
    if(m)return m[3]+"-"+String(m[2]).padStart(2,"0")+"-"+String(m[1]).padStart(2,"0");
    var m2=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if(m2)return m2[1]+"-"+String(m2[2]).padStart(2,"0")+"-"+String(m2[3]).padStart(2,"0");
    return"";
  }

  function handleFile(e){
    var file=e.target.files&&e.target.files[0];
    if(!file)return;
    setFileName(file.name);setError("");
    var reader=new FileReader();
    reader.onload=function(ev){
      try{
        var data=new Uint8Array(ev.target.result);
        var wb=window.XLSX.read(data,{type:"array"});
        var sheet=wb.Sheets[wb.SheetNames[0]];
        var arr=window.XLSX.utils.sheet_to_json(sheet,{header:1,defval:""});
        if(arr.length<2){setError("No data rows found in this sheet.");return;}
        var hdr=arr[0].map(function(h){return String(h||"").trim();});
        setHeaders(hdr);
        var dataRows=arr.slice(1).filter(function(r){return r.some(function(c){return String(c||"").trim();});});
        setRows(dataRows);
        function findCol(names){
          for(var i=0;i<hdr.length;i++){
            var h=hdr[i].toLowerCase();
            if(names.some(function(n){return h.indexOf(n)>=0;}))return i;
          }
          return -1;
        }
        setColText(findCol(["action","task","description","texte","activit"]));
        setColOwner(findCol(["owner","responsable","resp","assigned","who"]));
        setColDue(findCol(["due","date","deadline","echeance","échéance"]));
        setColPkg(findCol(["package","pkg","lot"]));
      }catch(err){setError("Could not read this file: "+(err.message||err));}
    };
    reader.readAsArrayBuffer(file);
  }

  function matchOwner(raw){
    if(!raw)return"";
    var r=String(raw).trim().toLowerCase();
    if(!r)return"";
    var found=(people||[]).find(function(p){return p.toLowerCase()===r||p.split(",")[0].toLowerCase().trim()===r;});
    return found||String(raw).trim();
  }
  function matchPackage(raw){
    if(!raw)return"";
    var r=String(raw).trim().toLowerCase();
    var found=(packages||[]).find(function(p){return p.toLowerCase()===r;});
    return found||"";
  }

  var preview=rows.map(function(r){
    return{
      text:colText>=0?String(r[colText]||"").trim():"",
      owner:colOwner>=0?matchOwner(r[colOwner]):"",
      due:colDue>=0?parseDateCell(r[colDue]):"",
      package:colPkg>=0?matchPackage(r[colPkg]):""
    };
  }).filter(function(r){return r.text;});

  function colSelect(val,setVal,label){
    return <div style={{flex:1,minWidth:120}}>
      <label style={{fontSize:9}}>{label}</label>
      <select value={val} onChange={function(e){setVal(Number(e.target.value));}} style={{fontSize:11,padding:"4px 6px"}}>
        <option value={-1}>— not mapped —</option>
        {headers.map(function(h,i){return <option key={i} value={i}>{h||"Column "+(i+1)}</option>;})}
      </select>
    </div>;
  }

  return <div className="overlay"><div className="modal" style={{maxWidth:680}}>
    <div className="modal-hdr">
      <div className="modal-title">📥 Import actions from Excel</div>
      <button onClick={onClose} style={{background:"none",border:"none",fontSize:20,cursor:"pointer",color:"#bbb"}}>×</button>
    </div>
    <div className="modal-body">
      <label style={{display:"inline-flex",alignItems:"center",gap:8,padding:"10px 16px",borderRadius:8,border:"1.5px dashed #c9a84c",background:"#faf9f7",cursor:"pointer",fontSize:13,fontWeight:600,color:"#4a4740",marginBottom:14,textTransform:"none",letterSpacing:"normal"}}>
        📎 {fileName||"Choose .xlsx / .xls file…"}
        <input type="file" accept=".xlsx,.xls,.csv" onChange={handleFile} style={{display:"none"}}/>
      </label>
      {error&&<div style={{padding:"8px 12px",background:"#fbe6e8",borderRadius:8,color:"#b3302a",fontSize:12,marginBottom:12}}>{error}</div>}

      {headers.length>0&&<div>
        <div style={{fontSize:11,fontWeight:800,color:"#aaa",textTransform:"uppercase",marginBottom:6}}>Map columns</div>
        <div style={{display:"flex",gap:10,flexWrap:"wrap",marginBottom:14}}>
          {colSelect(colText,setColText,"Action text *")}
          {colSelect(colOwner,setColOwner,"Owner")}
          {colSelect(colDue,setColDue,"Due date")}
          {colSelect(colPkg,setColPkg,"Package")}
        </div>

        <div style={{fontSize:11,fontWeight:800,color:"#aaa",textTransform:"uppercase",marginBottom:6}}>Preview ({preview.length} action{preview.length!==1?"s":""} will be created)</div>
        <div style={{maxHeight:260,overflowY:"auto",border:"1px solid #e8e6df",borderRadius:8}}>
          <table className="tbl" style={{fontSize:11}}>
            <thead><tr><th>Action</th><th>Owner</th><th>Due</th><th>Package</th></tr></thead>
            <tbody>
              {preview.slice(0,50).map(function(r,i){return <tr key={i}>
                <td>{r.text}</td>
                <td>{r.owner?r.owner.split(",")[0]:<span style={{color:"#ddd"}}>—</span>}</td>
                <td>{r.due?fmtDate(r.due):<span style={{color:"#ddd"}}>—</span>}</td>
                <td>{r.package||<span style={{color:"#ddd"}}>—</span>}</td>
              </tr>;})}
            </tbody>
          </table>
          {preview.length>50&&<div style={{padding:8,fontSize:11,color:"#888",textAlign:"center"}}>+{preview.length-50} more rows…</div>}
        </div>
      </div>}
    </div>
    <div className="modal-footer">
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn btn-pri" disabled={preview.length===0||colText<0} onClick={function(){onImport(preview);}}>＋ Import {preview.length} action{preview.length!==1?"s":""}</button>
    </div>
  </div></div>;
}

function TrackerFormModal({data,onChange,onSave,onClose,people,packages,tags}){
  if(!data)return null;
  const set=function(f,v){var u=Object.assign({},data);u[f]=v;onChange(u);};
  return <div className="overlay"><div className="modal" style={{maxWidth:640}}>
    <div className="modal-hdr"><div className="modal-title">{data.createdAt===today()&&!data.title?"New Tracker":data.title||"Edit Tracker"}</div>
      <button onClick={onClose} style={{background:"none",border:"none",fontSize:20,cursor:"pointer",color:"#bbb"}}>×</button></div>
    <div className="modal-body">
      <div className="fg"><label>Title *</label><input type="text" value={data.title} onChange={e=>set("title",e.target.value)} placeholder="e.g. Procurement Follow-up, Safety Visits…"/></div>
      <div className="fg"><label>Description</label><textarea value={data.description||""} onChange={e=>set("description",e.target.value)} placeholder="Context, objective…"/></div>
    </div>
    <div className="modal-footer">
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn btn-pri" disabled={!data.title.trim()} onClick={()=>onSave(data)}>Save Tracker</button>
    </div>
  </div></div>;
}

function LetterRow({letter,tc,correspondences,saveCorrespondences,delLetter}){
  const [editing,setEditing]=useState(false);
  return <div style={{padding:"8px 10px",borderRadius:7,border:"1px solid #f0ede6",marginBottom:5,background:"#fafaf8"}}>
    <div style={{display:"flex",alignItems:"flex-start",gap:8}}>
      <span style={{padding:"2px 8px",borderRadius:12,background:tc.bg,color:tc.color,fontSize:10,fontWeight:700,flexShrink:0}}>{tc.label}</span>
      <div style={{flex:1}}>
        <div style={{fontWeight:700,fontSize:12}}>#{letter.number} <span style={{color:"#888",fontWeight:400}}>· {fmtDate(letter.date)}</span></div>
        {letter.description&&<div style={{fontSize:11,color:"#555",marginTop:1}}>{letter.description}</div>}
        {letter.type==="received"&&<div style={{marginTop:4}}>
          {!editing&&!letter.replied&&<button onClick={function(){setEditing(true);}} style={{fontSize:10,padding:"1px 8px",borderRadius:8,background:"#fbe6e8",color:"#b3302a",fontWeight:600,border:"none",cursor:"pointer"}}>⏳ Awaiting reply — click to mark</button>}
          {!editing&&letter.replied&&<div style={{display:"flex",alignItems:"center",gap:6}}>
            <span style={{fontSize:10,padding:"1px 7px",borderRadius:8,background:"#e6f2e9",color:"#1e6b3a",fontWeight:600}}>✅ Replied</span>
            {letter.replyNumber&&<span style={{fontSize:10,color:"#1e6b3a"}}>N° {letter.replyNumber} — {fmtDate(letter.replyDate)}</span>}
            <button onClick={function(){setEditing(true);}} style={{fontSize:10,color:"#888",background:"none",border:"none",cursor:"pointer"}}>✏️</button>
          </div>}
          
        </div>}
      </div>
      <button onClick={function(){delLetter(letter.id);}} style={{background:"none",border:"none",cursor:"pointer",color:"#ddd",fontSize:13,flexShrink:0}} onMouseEnter={function(e){e.currentTarget.style.color="#b3302a";}} onMouseLeave={function(e){e.currentTarget.style.color="#ddd";}}>🗑</button>
    </div>
  </div>;
}

function CorrespondenceLog({ctrId,ctrName,correspondences,saveCorrespondences,saveT,tasks}){
  const [showAdd,setShowAdd]=useState(false);
  const [form,setForm]=useState({number:"",type:"received",date:today(),description:"",replied:false,replyNumber:"",replyDate:""});

  var ctrCorr=(correspondences||[]).filter(function(l){return l.ctrId===ctrId;}).sort(function(a,b){return b.date.localeCompare(a.date);});

  function addLetter(){
    var entry=Object.assign({id:uuid(),ctrId:ctrId,ctrName:ctrName},form);
    var newCorr=[entry,...(correspondences||[])];
    saveCorrespondences(newCorr);

    if(form.type==="received"&&!form.replied&&saveT&&tasks){
      var dueDate=new Date(form.date);dueDate.setDate(dueDate.getDate()+7);
      var duStr=toISO(dueDate);

      var ctrOwner="";
      if(window._ppContractors){
        var ctrObj=(window._ppContractors||[]).find(function(c){return c.id===ctrId;});
        if(ctrObj){var ownerCt=(ctrObj.contracts||[]).find(function(ct){return ct.owner;});if(ownerCt)ctrOwner=ownerCt.owner;}
      }
      var action=newTask({
        text:"Respond to letter "+form.number+" from "+ctrName+" received "+fmtDate(form.date),
        due:duStr,status:"pending",note:"Auto-created from correspondence log",
        tags:["Contract"],owner:ctrOwner,
        contractorRef:ctrId
      });
      saveT([action,...(tasks||[])]);
    }
    setShowAdd(false);
    setForm({number:"",type:"received",date:today(),description:"",replied:false,replyNumber:"",replyDate:""});
  }

  function delLetter(id){if(safeConfirm("Delete this correspondence entry?"))saveCorrespondences((correspondences||[]).filter(function(l){return l.id!==id;}));}

  function set(f,v){setForm(function(prev){return Object.assign({},prev,{[f]:v});});}

  const TYPE_COLORS={received:{bg:"#f4f6f9",color:"#0f5299",label:"Received"},sent:{bg:"#e6f2e9",color:"#1e6b3a",label:"Sent"}};

  return <div className="card" style={{marginBottom:12}}>
    <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:10}}>
      <div style={{fontWeight:700,fontSize:13}}>Correspondence ({ctrCorr.length})</div>
      <button className="btn btn-sm btn-gold" onClick={function(){setShowAdd(!showAdd);}}>＋ Add Letter</button>
    </div>

    {showAdd&&<div style={{padding:"12px",background:"#fafaf8",borderRadius:8,border:"1px solid #e8e6df",marginBottom:10}}>
      <div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:8}}>
        <div style={{flex:1,minWidth:110}}>
          <label>Letter # *</label>
          <input type="text" value={form.number} onChange={function(e){set("number",e.target.value);}} placeholder="e.g. LTR-001"/>
        </div>
        <div style={{flex:1,minWidth:100}}>
          <label>Type</label>
          <select value={form.type} onChange={function(e){set("type",e.target.value);}} style={{fontFamily:"inherit"}}>
            <option value="received">Received</option>
            <option value="sent">Sent</option>
          </select>
        </div>
        <div style={{flex:1,minWidth:120}}>
          <label>Date</label>
          <input type="date" min="1990-01-01" max="2200-12-31" value={form.date} onChange={function(e){set("date",e.target.value);}}/>
        </div>
      </div>
      <div className="fg" style={{marginBottom:8}}>
        <label>Description / Subject</label>
        <input type="text" value={form.description} onChange={function(e){set("description",e.target.value);}} placeholder="Brief description of the letter..."/>
      </div>
      <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:8}}>
        <label style={{display:"flex",alignItems:"center",gap:6,cursor:"pointer",textTransform:"none",letterSpacing:"normal",fontSize:12,fontWeight:500,color:"#333"}}>
          <input type="checkbox" checked={form.replied} onChange={function(e){set("replied",e.target.checked);}} style={{width:15,height:15}}/>
          Replied
        </label>
        {form.replied&&<div style={{display:"flex",gap:8,flex:1}}>
          <div style={{flex:1}}>
            <label>Reply letter #</label>
            <input type="text" value={form.replyNumber} onChange={function(e){set("replyNumber",e.target.value);}} placeholder="Reply #"/>
          </div>
          <div style={{flex:1}}>
            <label>Reply date</label>
            <input type="date" min="1990-01-01" max="2200-12-31" value={form.replyDate} onChange={function(e){set("replyDate",e.target.value);}}/>
          </div>
        </div>}
      </div>
      {form.type==="received"&&!form.replied&&<div style={{padding:"6px 10px",background:"#faf3e0",borderRadius:6,fontSize:11,color:"#b35c00",marginBottom:8}}>
        ⚠️ An action "Respond to letter" will be auto-created with due date 7 days from receipt.
      </div>}
      <div style={{display:"flex",gap:6}}>
        <button className="btn" onClick={function(){setShowAdd(false);}}>Cancel</button>
        <button className="btn btn-pri" disabled={!form.number.trim()} onClick={addLetter}>Save</button>
      </div>
    </div>}

    {ctrCorr.length===0&&!showAdd&&<div style={{color:"#bbb",fontSize:12}}>No correspondence recorded yet.</div>}
    {ctrCorr.map(function(letter){
      var tc=TYPE_COLORS[letter.type]||TYPE_COLORS.received;
      return <LetterRow key={letter.id} letter={letter} tc={tc} correspondences={correspondences} saveCorrespondences={saveCorrespondences} delLetter={delLetter}/>;
    })}
  </div>;
}

function ContractorFormModal({data,onChange,onSave,onClose,people,packages,tenders}){
  function set(f,v){var u=Object.assign({},data);u[f]=v;onChange(u);}
  var selRefs=data.tenderRefs||[];
  function toggleTender(tid){
    var cur=data.tenderRefs||[];
    var updated=cur.includes(tid)?cur.filter(function(x){return x!==tid;}):[...cur,tid];
    set("tenderRefs",updated);
  }
  return <div className="overlay"><div className="modal" style={{maxWidth:480}}>
    <div className="modal-hdr"><div className="modal-title">{data.name||"New Subcontractor"}</div>
      <button onClick={onClose} style={{background:"none",border:"none",fontSize:20,cursor:"pointer",color:"#bbb"}}>×</button></div>
    <div className="modal-body">
      <div className="fg"><label>Subcontractor name *</label><input type="text" value={data.name||""} onChange={function(e){set("name",e.target.value);}} placeholder="e.g. ACME Construction"/></div>
      <div className="frow">
        <div className="fg"><label>Package</label>
          <select value={data.package||""} onChange={function(e){set("package",e.target.value);}}>
            <option value="">— none —</option>{(packages||[]).map(function(p){return <option key={p} value={p}>{p}</option>;})}
          </select>
        </div>
        <div className="fg"><label>Owner</label>
          <select value={data.owner||""} onChange={function(e){set("owner",e.target.value);}}>
            <option value="">— none —</option>{(people||[]).map(function(p){return <option key={p} value={p}>{p.split(",")[0]}</option>;})}
          </select>
        </div>
      </div>
      <div className="fg">
        <label>Linked Tenders ({selRefs.length} selected)</label>
        <div style={{display:"flex",flexWrap:"wrap",gap:5,marginTop:4}}>
          {(tenders||[]).map(function(t){
            var on=selRefs.includes(t.id);
            return <button key={t.id} onClick={function(){toggleTender(t.id);}}
              style={{padding:"3px 10px",borderRadius:20,border:"1.5px solid "+(on?"#b45309":"#ddd"),background:on?"#fff8f0":"#fff",color:on?"#b45309":"#aaa",fontFamily:"inherit",fontSize:11,fontWeight:700,cursor:"pointer"}}>
              {on?"✓ ":""}{t.title}{t.package?" ("+t.package+")":""}
            </button>;
          })}
        </div>
        {selRefs.length>0&&<div style={{marginTop:6,fontSize:11,color:"#1e6b3a",fontWeight:600}}>Linked: {selRefs.map(function(id){var t=(tenders||[]).find(function(x){return x.id===id;});return t?t.title:"?";}).join(", ")}</div>}
      </div>
    </div>
    <div className="modal-footer">
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn btn-pri" disabled={!(data.name||"").trim()} onClick={function(){onSave(data);}}>Save Subcontractor</button>
    </div>
  </div></div>;
}

function EmailModal({em,onClose}){
  var toList=(em.to||[]).filter(Boolean);
  var ccList=(em.cc||[]).filter(function(e){return e&&toList.indexOf(e)===-1;});
  var missingCount=(em.missing||[]).length;
  function openOutlook(){
    var params=[];
    if(ccList.length)params.push("cc="+encodeURIComponent(ccList.join("; ")));
    params.push("subject="+encodeURIComponent(em.subject||""));
    params.push("body="+encodeURIComponent(em.body||""));
    var href="mailto:"+encodeURIComponent(toList.join("; "))+"?"+params.join("&");
    window.location.href=href;
  }
  return <div className="overlay"><div className="modal" style={{maxWidth:640}}>
    <div className="modal-hdr"><div className="modal-title">📧 Action email</div><button onClick={onClose} style={{background:"none",border:"none",fontSize:20,cursor:"pointer",color:"#bbb"}}>×</button></div>
    <div className="modal-body">
      <div style={{marginBottom:12,padding:"10px 12px",background:toList.length>0?"#f0f8ff":"#faf3e0",borderRadius:8,border:"1px solid "+(toList.length>0?"#bbdefb":"#e6d9b4")}}>
        {toList.length>0&&<div style={{fontSize:12,marginBottom:ccList.length>0?4:0}}><strong>To:</strong> {toList.join("; ")}</div>}
        {ccList.length>0&&<div style={{fontSize:12}}><strong>Cc:</strong> {ccList.join("; ")}</div>}
        {toList.length===0&&ccList.length===0&&<div style={{fontSize:12,color:"#b35c00"}}><strong>No recipients yet.</strong> Recipients are auto-filled from the owners of the actions in this report, plus anyone set as default Cc.<br/>Set it up once: <strong>Settings → People</strong> (add an email to each person) and optionally <strong>Settings → Report CC</strong> (people always in copy).</div>}
        {missingCount>0&&<div style={{fontSize:11,color:"#b3302a",marginTop:6}}>⚠️ {missingCount} recipient{missingCount!==1?"s have":" has"} no email on file — set it in Settings → People. They're not included above.</div>}
      </div>
      <div className="fg" style={{marginBottom:10}}><label>Subject</label><input type="text" value={em.subject} readOnly style={{fontWeight:600}}/></div>
      <div className="fg"><label>Body</label><textarea value={em.body} readOnly style={{minHeight:320,fontFamily:"monospace",fontSize:12,lineHeight:1.6,background:"#fafaf8"}}/></div>
    </div>
    <div className="modal-footer">
      <button className="btn" onClick={onClose}>Close</button>
      <button className="btn" onClick={()=>navigator.clipboard.writeText("Subject: "+em.subject+"\n\n"+em.body)}>📋 Copy all</button>
      <button className="btn btn-pri" onClick={openOutlook} disabled={toList.length===0&&ccList.length===0}>Open in Outlook</button>
    </div>
  </div></div>;
}

function SettingsView({subList,saveSubList,subColors,saveSubColors,contractors,tenderRules,saveTenderRules,tenders,tags,saveTags,people,savePeople,packages,savePackages,tagrules,saveTagrules,pkgrules,savePkgrules,apiKey,saveApiKey,improvements,saveImprovements,pkgOwners,savePkgOwners,pkgSubcontractors,savePkgSubcontractors,peopleEmails,savePeopleEmails,defaultCC,saveDefaultCC,peopleAccess,savePeopleAccess,durations,saveDurations,isAdmin,zones,saveZones,zoneOwners,saveZoneOwners,userPrefs,saveUserPrefs,departments,saveDepartments,allData,onImport}){
  const [tab,setTab]=useState("tags");
  const [newTag,setNewTag]=useState("");
  const [newPerson,setNewPerson]=useState("");
  const [newPackage,setNewPackage]=useState("");
  const [newZone,setNewZone]=useState("");
  const [newDept,setNewDept]=useState("");
  var deps=departments||{list:[],members:{}};
  function addDept(){var d=newDept.trim();if(!d||(deps.list||[]).indexOf(d)>=0||(people||[]).indexOf(d)>=0)return;saveDepartments({list:[...(deps.list||[]),d],members:deps.members||{}});setNewDept("");}
  function removeDept(d){
    if(!safeConfirm("Remove department '"+d+"'?\n\nActions already owned by it keep the name, but it will no longer be offered."))return;
    var m=Object.assign({},deps.members||{});Object.keys(m).forEach(function(k){if(m[k]===d)delete m[k];});
    saveDepartments({list:(deps.list||[]).filter(function(x){return x!==d;}),members:m});
  }
  function setPersonDept(p,d){var m=Object.assign({},deps.members||{});if(d)m[p]=d;else delete m[p];saveDepartments({list:deps.list||[],members:m});}
  const [newSub,setNewSub]=useState("");
  const [colorPick,setColorPick]=useState("");

  const addTag=()=>{const t=newTag.trim();if(t&&!tags.includes(t)){saveTags([...tags,t].sort());setNewTag("");}};
  const removeTag=t=>{if(safeConfirm("Remove tag '"+t+"'? CC rules for this tag will also be removed.")){saveTags(tags.filter(x=>x!==t));const nr=Object.assign({},tagrules);delete nr[t];saveTagrules(nr);}};
  const addPerson=()=>{const p=newPerson.trim();if(p&&!people.includes(p)){savePeople([...people,p].sort());setNewPerson("");}};
  const removePerson=p=>{if(safeConfirm("Remove "+p+"?"))savePeople(people.filter(x=>x!==p));};
  const addPackage=()=>{const p=newPackage.trim();if(p&&!packages.includes(p)){savePackages([...packages,p].sort());setNewPackage("");}};
  const removePackage=p=>{if(safeConfirm("Remove package '"+p+"'?"))savePackages(packages.filter(x=>x!==p));};
  const addZone=()=>{const z=newZone.trim();if(z&&!(zones||[]).includes(z)){saveZones([...(zones||[]),z].sort());setNewZone("");}};
  const removeZone=z=>{if(safeConfirm("Remove zone '"+z+"'? Existing actions tagged to this zone will keep their zone value."))saveZones((zones||[]).filter(x=>x!==z));};
  var ctrNames=(contractors||[]).map(function(c){return String(c.name||"").trim();}).filter(Boolean);
  var ctrLower={};ctrNames.forEach(function(n){ctrLower[n.toLowerCase()]=n;});
  var mergedSubs=allSubcontractors(subList,contractors);
  const addSub=()=>{const v=newSub.trim();if(!v)return;
    if((subList||[]).some(function(x){return x.toLowerCase()===v.toLowerCase();})){setNewSub("");return;}
    saveSubList([...(subList||[]),v].sort(function(a,b){return a.localeCompare(b);}));setNewSub("");};
  const removeSub=v=>{if(safeConfirm("Remove subcontractor '"+v+"' from the list? Schedule rows already tagged with it keep their value."))saveSubList((subList||[]).filter(x=>x!==v));};

  const toggleTagRule=(tag,person)=>{
    const cur=tagrules[tag]||[];
    const updated=cur.includes(person)?cur.filter(x=>x!==person):[...cur,person];
    var ntr=Object.assign({},tagrules);ntr[tag]=updated;saveTagrules(ntr);
  };
  const togglePkgRule=(pkg,person)=>{
    const cur=pkgrules[pkg]||[];
    const updated=cur.includes(person)?cur.filter(x=>x!==person):[...cur,person];
    var npr=Object.assign({},pkgrules);npr[pkg]=updated;savePkgrules(npr);
  };

  return <div>
    <div className="page-hdr">
      <div><div className="page-title">Settings</div><div className="page-sub">Manage tags, people, departments, zones, access and CC rules</div></div>
    </div>

    <div style={{display:"flex",gap:8,marginBottom:20,flexWrap:"wrap"}}>
      {["tags","people","packages","zones","subcontractors","tender-rules","pkg-owners","cc-rules","report-cc","access","my-prefs","improvements","backup"].concat(isAdmin?["durations"]:[]).map(function(t){return <button key={t} className={"fchip"+(tab===t?" on":"")} onClick={function(){setTab(t);}} style={{textTransform:"capitalize"}}>{t==="cc-rules"?"CC Rules":t==="improvements"?"💡 Improvements":t==="pkg-owners"?"🗂️ Department owners":t==="packages"?"🗂️ Departments":t==="backup"?"💾 Backup":t==="my-prefs"?"👤 My Prefs":t==="tender-rules"?"🔗 Package rules":t==="subcontractors"?"👷 Subcontractors":t==="zones"?"🏢 Zones":t==="report-cc"?"📧 Report CC":t==="access"?"🔐 Access":t==="durations"?"⏱ Durations":t.charAt(0).toUpperCase()+t.slice(1)}</button>;})}
    </div>

    {tab==="tags"&&<div className="card">
      <div style={{fontWeight:700,fontSize:14,marginBottom:12}}>Tags ({tags.length})</div>
      <div style={{display:"flex",gap:8,marginBottom:16}}>
        <input type="text" value={newTag} onChange={e=>setNewTag(e.target.value)} onKeyDown={e=>e.key==="Enter"&&addTag()} placeholder="New tag name…" style={{flex:1}}/>
        <button className="btn btn-pri" onClick={addTag}>＋ Add</button>
      </div>
      <div style={{display:"flex",flexWrap:"wrap",gap:8}}>
        {tags.map(t=>{const tc=tagColor(t);return <div key={t} style={{display:"flex",alignItems:"center",gap:4,padding:"4px 10px",borderRadius:20,background:tc.bg,border:"1.5px solid "+tc.color}}>
          <span style={{fontSize:12,fontWeight:700,color:tc.color}}>{t}</span>
          <button onClick={()=>removeTag(t)} style={{background:"none",border:"none",cursor:"pointer",color:tc.color,fontSize:12,padding:"0 2px",lineHeight:1}}>×</button>
        </div>;})}
      </div>
    </div>}

    {tab==="people"&&<div className="card">
      <div style={{fontWeight:700,fontSize:14,marginBottom:12}}>People ({people.length})</div>
      <div style={{fontSize:12,color:"#888",marginBottom:12}}>Add an email address to each person so they can be included as recipients when opening reports in Outlook.</div>
      <div style={{padding:"10px 12px",background:"#f7f4fc",border:"1px solid #e3dcf2",borderRadius:8,marginBottom:14}}>
        <div style={{fontSize:12,fontWeight:700,color:"#5e35b1",marginBottom:4}}>🏢 Teams — action owners ({(deps.list||[]).length})</div>
        <div style={{fontSize:11,color:"#888",marginBottom:8}}>Support services an action can be handed to — type <b>@Procurement</b> in Quick Add. Attach each person to their department below.</div>
        <div style={{display:"flex",gap:8,marginBottom:8}}>
          <input type="text" value={newDept} onChange={function(e){setNewDept(e.target.value);}} onKeyDown={function(e){if(e.key==="Enter")addDept();}} placeholder="Procurement, Design, Methods, QA/QC…" style={{flex:1}}/>
          <button className="btn btn-pri" onClick={addDept}>＋ Add</button>
        </div>
        <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
          {(deps.list||[]).map(function(d){var n=Object.keys(deps.members||{}).filter(function(k){return deps.members[k]===d;}).length;return <div key={d} style={{display:"flex",alignItems:"center",gap:4,padding:"3px 10px",borderRadius:20,background:"#ede7f6",border:"1.5px solid #b39ddb"}}>
            <span style={{fontSize:12,fontWeight:700,color:"#5e35b1"}}>🏢 {d}</span><span style={{fontSize:10,color:"#9575cd"}}>{n}</span>
            <button onClick={function(){removeDept(d);}} style={{background:"none",border:"none",cursor:"pointer",color:"#5e35b1",fontSize:12,padding:"0 2px",lineHeight:1}}>×</button>
          </div>;})}
        </div>
      </div>
      <div style={{display:"flex",gap:8,marginBottom:16}}>
        <input type="text" value={newPerson} onChange={e=>setNewPerson(e.target.value)} onKeyDown={e=>e.key==="Enter"&&addPerson()} placeholder="LASTNAME, Firstname" style={{flex:1}}/>
        <button className="btn btn-pri" onClick={addPerson}>＋ Add</button>
      </div>
      <div style={{display:"flex",flexDirection:"column",gap:4}}>
        {people.map(p=>{const c=ownerColor(p);return <div key={p} style={{display:"flex",alignItems:"center",gap:8,padding:"6px 10px",borderRadius:8,background:c.bg}}>
          <div style={{width:28,height:28,borderRadius:"50%",background:c.accent,color:"#fff",display:"flex",alignItems:"center",justifyContent:"center",fontSize:12,fontWeight:800,flexShrink:0}}>{p[0]}</div>
          <span style={{flex:1,fontSize:13,fontWeight:600,color:c.accent}}>{p}</span>
          <select value={(deps.members||{})[p]||""} onChange={function(e){setPersonDept(p,e.target.value);}} title="Department" style={{width:130,padding:"4px 6px",fontSize:12,border:"1px solid #e0ddd6",borderRadius:6,fontFamily:"inherit",color:(deps.members||{})[p]?"#5e35b1":"#bbb"}}>
            <option value="">— department —</option>
            {(deps.list||[]).map(function(d){return <option key={d} value={d}>{d}</option>;})}
          </select>
          <input type="email" value={(peopleEmails||{})[p]||""} onChange={function(e){var u=Object.assign({},peopleEmails||{});u[p]=e.target.value;savePeopleEmails(u);}} placeholder="email@company.com" style={{flex:1,padding:"4px 8px",fontSize:12,border:"1px solid #e0ddd6",borderRadius:6}}/>
          <button onClick={()=>removePerson(p)} style={{background:"none",border:"none",cursor:"pointer",color:"#ddd",fontSize:14}} onMouseEnter={e=>e.currentTarget.style.color="#b3302a"} onMouseLeave={e=>e.currentTarget.style.color="#ddd"}>🗑</button>
        </div>;})}
      </div>
    </div>}

    {tab==="packages"&&<div className="card">
      <div style={{fontWeight:700,fontSize:14,marginBottom:12}}>🗂️ Departments ({packages.length}) <span style={{fontSize:11,fontWeight:400,color:"var(--ink-3,#6f6b62)"}}>— formerly “Packages”; each package (ex-tender) belongs to one</span></div>
      <div style={{display:"flex",gap:8,marginBottom:16}}>
        <input type="text" value={newPackage} onChange={e=>setNewPackage(e.target.value)} onKeyDown={e=>e.key==="Enter"&&addPackage()} placeholder="Department name…" style={{flex:1}}/>
        <button className="btn btn-pri" onClick={addPackage}>＋ Add</button>
      </div>
      <div style={{display:"flex",flexWrap:"wrap",gap:8}}>
        {packages.map(p=><div key={p} style={{display:"flex",alignItems:"center",gap:6,padding:"5px 12px",borderRadius:20,background:"#f0ede6",border:"1.5px solid #e0ddd6"}}>
          <span style={{fontSize:12,fontWeight:600,color:"#555"}}>{p}</span>
          <button onClick={()=>removePackage(p)} style={{background:"none",border:"none",cursor:"pointer",color:"#bbb",fontSize:12,padding:"0 2px"}} onMouseEnter={e=>e.currentTarget.style.color="#b3302a"} onMouseLeave={e=>e.currentTarget.style.color="#bbb"}>×</button>
        </div>)}
      </div>
    </div>}

    {tab==="tender-rules"&&<div className="card">
      <div style={{fontWeight:700,fontSize:14,marginBottom:4}}>🔗 Package rules ({(tenderRules||[]).length})</div>
      <div style={{fontSize:12,color:"var(--ink-3,#6f6b62)",marginBottom:14}}>
        “Every schedule task of <b>this subcontractor</b> in <b>this zone</b> belongs to <b>this package</b>.”
        A rule fills the package in as soon as the subcontractor is set on a task, and the schedule has a
        <b> 🔗 Apply rules</b> button to sweep the existing ones. A task that already points at another
        package is never overwritten.
      </div>

      {(tenderRules||[]).length===0&&<div style={{fontSize:12,color:"var(--ink-4,#9b968b)",marginBottom:12}}>No rule yet.</div>}
      {(tenderRules||[]).map(function(r,i){
        var td=(tenders||[]).find(function(x){return x.id===r.tenderId;});
        return <div key={i} style={{display:"flex",gap:7,alignItems:"center",padding:"8px 10px",border:"1.5px solid var(--rule,#ddd9cf)",borderRadius:8,marginBottom:6,background:"#fafaf8",flexWrap:"wrap"}}>
          <span style={{fontSize:11,color:"var(--ink-3,#6f6b62)"}}>Tasks of</span>
          <select value={r.group||""} onChange={function(e){var d=(tenderRules||[]).slice();d[i]=Object.assign({},r,{group:e.target.value});saveTenderRules(d);}}
            style={{width:"auto",minWidth:130,fontSize:11,padding:"4px 7px"}}>
            <option value="">— subcontractor —</option>
            {allSubcontractors(subList,contractors).map(function(g){return <option key={g} value={g}>{g}</option>;})}
          </select>
          <span style={{fontSize:11,color:"var(--ink-3,#6f6b62)"}}>in</span>
          <select value={r.zone||""} onChange={function(e){var d=(tenderRules||[]).slice();d[i]=Object.assign({},r,{zone:e.target.value});saveTenderRules(d);}}
            style={{width:"auto",minWidth:110,fontSize:11,padding:"4px 7px"}}>
            <option value="">all zones</option>
            {(zones||[]).map(function(z){return <option key={z} value={z}>{z}</option>;})}
          </select>
          <span style={{fontSize:11,color:"var(--ink-3,#6f6b62)"}}>→</span>
          <select value={r.tenderId||""} onChange={function(e){var d=(tenderRules||[]).slice();d[i]=Object.assign({},r,{tenderId:e.target.value});saveTenderRules(d);}}
            style={{flex:1,minWidth:180,fontSize:11,padding:"4px 7px",fontWeight:600,color:r.tenderId?"var(--blue,#0f5299)":"var(--ink-4,#9b968b)"}}>
            <option value="">— package —</option>
            {(function(){
              var byPkg={};
              (tenders||[]).forEach(function(t){var p=t.package||"— no department —";(byPkg[p]=byPkg[p]||[]).push(t);});
              return Object.keys(byPkg).sort().map(function(p){
                return <optgroup key={p} label={p}>
                  {byPkg[p].slice().sort(function(a,b){return (a.title||"").localeCompare(b.title||"");})
                    .map(function(t){return <option key={t.id} value={t.id}>{t.title}</option>;})}
                </optgroup>;
              });
            })()}
          </select>
          {!r.zone&&<span className="badge" style={{background:"var(--gold-soft,#faf3e0)",color:"var(--gold-ink,#8a6a1e)"}} title="A rule set on a specific zone wins over this one">default</span>}
          {(!r.group||!r.tenderId)&&<span className="badge" style={{background:"var(--red-soft,#fbe6e8)",color:"var(--red,#b3302a)"}}>incomplete</span>}
          <button className="btn btn-sm btn-danger" style={{padding:"3px 8px"}}
            onClick={function(){if(safeConfirm("Delete this rule? Tasks already linked keep their tender."))saveTenderRules((tenderRules||[]).filter(function(_,j){return j!==i;}));}}>🗑</button>
        </div>;
      })}

      <button className="btn btn-sm btn-gold" onClick={function(){saveTenderRules([...(tenderRules||[]),{group:"",zone:"",tenderId:""}]);}}>＋ Add rule</button>
    </div>}

    {tab==="subcontractors"&&<div className="card">
      <div style={{fontWeight:700,fontSize:14,marginBottom:4}}>👷 Subcontractors ({mergedSubs.length})</div>
      <div style={{fontSize:12,color:"#888",marginBottom:12}}>The list used to tag each Schedule task with the company doing the work. Names created in the <strong>Subcontractors</strong> tab are added here automatically — you only need to type a name below for a company that has no record yet (e.g. a trade not yet contracted).</div>
      <div style={{display:"flex",gap:8,marginBottom:16}}>
        <input type="text" value={newSub} onChange={e=>setNewSub(e.target.value)} onKeyDown={e=>e.key==="Enter"&&addSub()} placeholder="Company or trade name…" style={{flex:1}}/>
        <button className="btn btn-pri" onClick={addSub}>＋ Add</button>
      </div>
      <div style={{display:"flex",flexWrap:"wrap",gap:8}}>
        {mergedSubs.map(function(v){
          var fromCtr=!!ctrLower[v.toLowerCase()];
          var manual=(subList||[]).some(function(x){return x.toLowerCase()===v.toLowerCase();});
          var col=(subColors||{})[v]||"";
          return <div key={v} style={{display:"flex",alignItems:"center",gap:7,padding:"6px 12px",borderRadius:20,background:fromCtr?"#e6f2e9":"#f0ede6",border:"1.5px solid "+(fromCtr?"#cfe3d5":"#e0ddd6")}}>
            <span onClick={function(){setColorPick(colorPick===v?"":v);}} title={col?"Schedule colour: "+paletteName(col)+" — click to change":"No colour yet — click to pick one"}
              style={{width:14,height:14,borderRadius:4,cursor:"pointer",flexShrink:0,background:col||"repeating-linear-gradient(45deg,#ddd,#ddd 2px,#fff 2px,#fff 4px)",border:"1px solid rgba(0,0,0,.2)"}}></span>
            <span style={{fontSize:12,fontWeight:600,color:fromCtr?"#1e6b3a":"#555"}}>{v}</span>
            {fromCtr&&<span title="Comes from the Subcontractors tab — remove it there" style={{fontSize:9,color:"#1e6b3a",fontWeight:700}}>AUTO</span>}
            {manual&&<button onClick={function(){removeSub(v);}} style={{background:"none",border:"none",cursor:"pointer",color:"#bbb",fontSize:12,padding:"0 2px"}}>×</button>}
          </div>;
        })}
      </div>
      {mergedSubs.length===0&&<div style={{fontSize:12,color:"#bbb"}}>No subcontractor yet. Add one above, or create it in the Subcontractors tab.</div>}
      {colorPick&&<div style={{marginTop:14,padding:"12px 14px",border:"1.5px solid #e0ddd6",borderRadius:10,background:"#fafaf8"}}>
        <div style={{fontSize:12,fontWeight:700,marginBottom:8}}>Schedule colour for <span style={{color:"#00695c"}}>{colorPick}</span></div>
        <div style={{display:"flex",flexWrap:"wrap",gap:7}}>
          <SchedSwatches sc={null} size={30} current={(subColors||{})[colorPick]}
            onPick={function(hex){var m=Object.assign({},subColors||{});m[colorPick]=hex;saveSubColors(m);}}/>
          <button onClick={function(){var m=Object.assign({},subColors||{});delete m[colorPick];saveSubColors(m);}}
            title="No colour — back to the default gold"
            style={{width:30,height:30,borderRadius:7,cursor:"pointer",fontSize:14,color:"#aaa",background:"#fff",border:"1px dashed #ccc"}}>×</button>
          <SchedColorInput key={colorPick} value={(subColors||{})[colorPick]||""} title={"Any colour for "+colorPick}
            onCommit={function(hex){var m=Object.assign({},subColors||{});m[colorPick]=hex;saveSubColors(m);}}/>
          <button className="btn btn-sm" onClick={function(){setColorPick("");}} style={{marginLeft:8}}>Done</button>
        </div>
        <div style={{fontSize:10,color:"#aaa",marginTop:8}}>Used for this company's planned bars in every zone schedule. A single task can still be given its own colour from the schedule.</div>
      </div>}
    </div>}

    {tab==="zones"&&<div className="card">
      <div style={{fontWeight:700,fontSize:14,marginBottom:4}}>🏢 Zones ({(zones||[]).length})</div>
      <div style={{fontSize:12,color:"#888",marginBottom:12}}>Zones are dedicated workspaces for zone pilots (e.g. P2/P1, LO), separate from packages. Actions created inside a zone are auto-tagged to it.</div>
      <div style={{display:"flex",gap:8,marginBottom:16}}>
        <input type="text" value={newZone} onChange={e=>setNewZone(e.target.value)} onKeyDown={e=>e.key==="Enter"&&addZone()} placeholder="Zone name, e.g. P2/P1…" style={{flex:1}}/>
        <button className="btn btn-pri" onClick={addZone}>＋ Add</button>
      </div>
      <div style={{display:"flex",flexDirection:"column",gap:8}}>
        {(zones||[]).map(z=><div key={z} style={{display:"flex",alignItems:"center",gap:10,padding:"8px 12px",borderRadius:10,background:"#fafaf8",border:"1.5px solid #e8e6df"}}>
          <span style={{fontSize:13,fontWeight:700,color:"#555",minWidth:110}}>🏢 {z}</span>
          <div style={{flex:1}}>
            <div style={{fontSize:10,fontWeight:700,color:"#aaa",textTransform:"uppercase",marginBottom:3}}>Leaders (can edit the zone schedule)</div>
            <div style={{display:"flex",flexWrap:"wrap",gap:4}}>
              {(people||[]).map(function(p){
                var cur=zoneLeadersOf(zoneOwners,z);
                var on=cur.indexOf(p)>=0;
                var c=ownerColor(p);
                return <button key={p} onClick={function(){
                  var next=on?cur.filter(function(x){return x!==p;}):[...cur,p];
                  var u=Object.assign({},zoneOwners||{});
                  if(next.length)u[z]=next;else delete u[z];
                  saveZoneOwners(u);
                }} style={{padding:"2px 9px",borderRadius:14,border:"1.5px solid "+(on?c.accent:"#ddd"),background:on?c.bg:"#fff",color:on?c.accent:"#bbb",fontFamily:"inherit",fontSize:11,fontWeight:700,cursor:"pointer"}}>{on?"✓ ":""}{p.split(",")[0]}</button>;
              })}
            </div>
          </div>
          <button onClick={()=>removeZone(z)} style={{background:"none",border:"none",cursor:"pointer",color:"#ddd",fontSize:14}} onMouseEnter={e=>e.currentTarget.style.color="#b3302a"} onMouseLeave={e=>e.currentTarget.style.color="#ddd"}>🗑</button>
        </div>)}
      </div>
    </div>}

    {tab==="report-cc"&&<div className="card">
      <div style={{fontWeight:700,fontSize:14,marginBottom:4}}>📧 Report Default CC</div>
      <div style={{fontSize:12,color:"#888",marginBottom:14}}>These people are always added in CC when you click "Open in Outlook" on any report (Zone report, Global actions email...), on top of the owners mentioned in the actions themselves. Make sure they have an email set in the People tab.</div>
      <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
        {people.map(function(p){
          var on=(defaultCC||[]).includes(p);
          var c=ownerColor(p);
          var hasEmail=!!(peopleEmails||{})[p];
          return <button key={p} onClick={function(){var cur=defaultCC||[];saveDefaultCC(on?cur.filter(function(x){return x!==p;}):[...cur,p]);}}
            style={{padding:"5px 12px",borderRadius:20,border:"1.5px solid "+(on?c.accent:"#ddd"),background:on?c.bg:"#fff",color:on?c.accent:"#aaa",fontFamily:"inherit",fontSize:12,fontWeight:700,cursor:"pointer",opacity:hasEmail?1:0.5}}>
            {on?"✓ ":""}{p.split(",")[0]}{!hasEmail&&" ⚠️"}
          </button>;
        })}
      </div>
      {(defaultCC||[]).some(function(p){return !(peopleEmails||{})[p];})&&<div style={{marginTop:10,fontSize:11,color:"#b3302a"}}>⚠️ Some selected people have no email set — add one in the People tab or they'll be skipped when opening Outlook.</div>}
    </div>}

    {tab==="durations"&&isAdmin&&<div className="card">
      <div style={{fontWeight:700,fontSize:14,marginBottom:4}}>⏱ Durations &amp; lead times</div>
      <div style={{fontSize:12,color:"#888",marginBottom:14}}>These drive every automatic target date in the app. Changing a value re-computes all future dates immediately; dates you typed manually are never overwritten.</div>
      {[
        {group:"Contract chain",items:[
          {k:"accToRequest",label:"ACC/Aconex approved → subcontract request sent"},
          {k:"requestToCirculate",label:"Request sent → contract to circulate"},
          {k:"circulateToSign",label:"Circulated → signed by all parties"},
          {k:"accToSigned",label:"ACC approval → signed contract (overall target)"},
          {k:"contractSigning",label:"Procurement timeline: ACC approval → contract signing"}
        ]},
        {group:"Client review",items:[
          {k:"accApproval",label:"ACC/Aconex submitted → approval expected"},
          {k:"sdApproval",label:"Shop drawing submitted → approval expected"}
        ]},
        {group:"Method statements & inspection",items:[
          {k:"wmsBeforeStart",label:"WMS submitted this long BEFORE the target start on site"},
          {k:"itpBeforeStart",label:"ITP submitted this long BEFORE the target start on site"},
          {k:"marAfterContract",label:"MAR due this long AFTER the contract is signed"}
        ]},
        {group:"Other",items:[
          {k:"sdAfterContract",label:"Contract signed → shop drawing submission"},
          {k:"clientResponse",label:"Any document with client → response due"}
        ]},
        {group:"Subcontract — client approval route (€)",unit:"€",items:[
          {k:"subAccMin",label:"Below this amount: internal approval only. From it: ACC"},
          {k:"subAconexMin",label:"From this amount: Aconex instead of ACC"}
        ]},
        {group:"Direct purchases — client approval route (€)",unit:"€",items:[
          {k:"purchaseAccMin",label:"Below this amount: internal approval only. From it: ACC"},
          {k:"purchaseAconexMin",label:"From this amount: Aconex instead of ACC"}
        ]}
      ].map(function(sec){
        return <div key={sec.group} style={{marginBottom:16}}>
          <div style={{fontSize:10,fontWeight:800,color:"#aaa",textTransform:"uppercase",marginBottom:6,letterSpacing:".4px"}}>{sec.group}</div>
          {sec.items.map(function(it){
            var cur=(durations||{})[it.k];
            var isCustom=cur!==undefined&&cur!==null&&cur!==""&&Number(cur)!==DEFAULT_DURATIONS[it.k];
            return <div key={it.k} style={{display:"flex",alignItems:"center",gap:10,padding:"6px 10px",borderRadius:8,background:isCustom?"#faf9f7":"#fafaf8",marginBottom:4,border:"1px solid "+(isCustom?"#f0e2b8":"#f0ede6")}}>
              <span style={{flex:1,fontSize:12}}>{it.label}</span>
              {isCustom&&<span style={{fontSize:9,color:"#b45309",fontWeight:700}}>default {DEFAULT_DURATIONS[it.k]}</span>}
              <input type="number" min="0" value={cur===undefined||cur===null?"":cur}
                onChange={function(e){var u=Object.assign({},durations||{});if(e.target.value==="")delete u[it.k];else u[it.k]=Number(e.target.value);saveDurations(u);}}
                placeholder={String(DEFAULT_DURATIONS[it.k])}
                style={{width:sec.unit?110:70,padding:"4px 8px",fontSize:12,textAlign:"right",fontWeight:700}}/>
              {sec.unit?<span style={{fontSize:10,color:"#aaa",width:30}}>{sec.unit}</span>
                :<DurUnitPick k={it.k} durations={durations} saveDurations={saveDurations}/>}
            </div>;
          })}
        </div>;
      })}
      <ProcPlanTemplatesEditor durations={durations} saveDurations={saveDurations}/>
      {(function(){
        var custom=Array.isArray((durations||{}).contractCircuit)&&durations.contractCircuit.length>0;
        var list=getContractCircuit();
        var probs=circuitProblems(list);
        // one save per change, always from the full durations object
        function save(next){saveDurations(Object.assign({},durations||{},{contractCircuit:next}));}
        function upd(i,k,v){save(list.map(function(st,j){if(j!==i)return st;var n=Object.assign({},st);n[k]=v;return n;}));}
        function move(i,d){var j=i+d;if(j<0||j>=list.length)return;var n=list.slice();var t=n[i];n[i]=n[j];n[j]=t;save(n);}
        function del(i){if(safeConfirm("Remove the stage \""+list[i].label+"\"? Contracts already in circulation keep their own copy of the circuit."))save(list.filter(function(st,j){return j!==i;}));}
        function add(){
          var n=list.slice();
          var at=n.findIndex(function(st){return st.branch==="join"||st.branch==="end";});
          if(at<0)at=n.length;
          n.splice(at,0,{id:uuid(),label:"New stage",branch:"internal",days:3,canReturn:true});
          save(n);
        }
        function resetCircuit(){
          if(!safeConfirm("Put the contract circuit back to its default stages? Contracts already in circulation keep their own copy."))return;
          var u=Object.assign({},durations||{});delete u.contractCircuit;saveDurations(u);
        }
        return <div style={{marginBottom:18,paddingTop:14,borderTop:"1px solid #f0ede6"}}>
          <div style={{display:"flex",alignItems:"baseline",gap:10,marginBottom:4}}>
            <div style={{fontSize:10,fontWeight:800,color:"#aaa",textTransform:"uppercase",letterSpacing:".4px"}}>Contract circuit</div>
            {custom?<span style={{fontSize:9,color:"#b45309",fontWeight:700}}>customised</span>:<span style={{fontSize:9,color:"#aaa"}}>default</span>}
          </div>
          <div style={{fontSize:11,color:"#888",marginBottom:8}}>The desks a subcontract or an addendum goes through, in order. Internal and With-sub stages run in parallel; the Join stage opens once both are complete. A contract entering the circuit keeps a copy of this list, so a change here only applies to contracts that start afterwards.</div>
          {list.map(function(st,i){
            return <div key={st.id} style={{display:"flex",flexWrap:"wrap",alignItems:"center",gap:6,padding:"5px 8px",borderRadius:8,background:"#fafaf8",marginBottom:4,border:"1px solid #f0ede6"}}>
              <span style={{fontSize:10,color:"#aaa",width:16,textAlign:"right"}}>{i+1}</span>
              <span style={{display:"flex",flexDirection:"column"}}>
                <button className="btn btn-sm" style={{padding:"0 5px",fontSize:9,lineHeight:1.2}} disabled={i===0} onClick={function(){move(i,-1);}} title="Move up">▲</button>
                <button className="btn btn-sm" style={{padding:"0 5px",fontSize:9,lineHeight:1.2}} disabled={i===list.length-1} onClick={function(){move(i,1);}} title="Move down">▼</button>
              </span>
              <input type="text" value={st.label} onChange={function(e){upd(i,"label",e.target.value);}} placeholder="Stage name"
                style={{flex:"1 1 240px",width:"auto",minWidth:200,padding:"4px 8px",fontSize:12,fontWeight:600}}/>
              <select value={st.branch} onChange={function(e){upd(i,"branch",e.target.value);}} style={{width:"auto",flex:"0 0 auto",fontSize:11,padding:"3px 4px"}}>
                {CIRCUIT_BRANCHES.map(function(b){return <option key={b.k} value={b.k}>{b.label}</option>;})}
              </select>
              <input type="number" min="0" value={st.days} onChange={function(e){upd(i,"days",Number(e.target.value)||0);}} title="Target days at this desk" style={{width:52,flex:"0 0 52px",padding:"4px 6px",fontSize:12,textAlign:"right",fontWeight:700}}/>
              <span style={{fontSize:10,color:"#aaa"}}>d</span>
              <label style={{fontSize:10,color:"#666",display:"flex",alignItems:"center",gap:3,whiteSpace:"nowrap"}} title="This desk can send the contract back">
                <input type="checkbox" checked={!!st.canReturn} onChange={function(e){upd(i,"canReturn",e.target.checked);}} style={{width:"auto",margin:0,flex:"0 0 auto"}}/>can return
              </label>
              <button className="btn btn-sm" style={{padding:"1px 7px",fontSize:11}} onClick={function(){del(i);}} title="Remove this stage">✕</button>
            </div>;
          })}
          {probs.length>0&&<div style={{fontSize:11,color:"#b3302a",margin:"6px 0"}}>⚠️ {probs.join(" ")}</div>}
          <div style={{display:"flex",gap:8,marginTop:6}}>
            <button className="btn btn-sm" onClick={add}>+ Add stage</button>
            {custom&&<button className="btn btn-sm" onClick={resetCircuit}>↺ Default circuit</button>}
          </div>
        </div>;
      })()}
      <button className="btn btn-sm" onClick={function(){if(safeConfirm("Reset every duration back to its default value? The contract circuit is kept."))saveDurations(durations&&durations.contractCircuit?{contractCircuit:durations.contractCircuit}:{});}}>↺ Reset all to defaults</button>
    </div>}

    {tab==="access"&&<div className="card">
      <div style={{fontWeight:700,fontSize:14,marginBottom:4}}>🔐 Navigation Access</div>
      <div style={{fontSize:12,color:"#888",marginBottom:6}}>Controls what each person sees when they open the app.</div>
      <div style={{fontSize:12,color:"#555",marginBottom:14,padding:"8px 12px",background:"#f0f8ff",borderRadius:8,border:"1px solid #bbdefb"}}>
        <strong>Not configured = full access.</strong> A person only becomes restricted once you press <strong>"Restrict"</strong> on their line. Restricted people see: My Procurement (their own tenders/packages + extra packages granted below), Zone if marked Zone Pilot, Actions, and Settings.
      </div>
      <div style={{display:"flex",flexDirection:"column",gap:8}}>
        {people.map(function(p){
          var accRaw=(peopleAccess||{})[p];
          var isConfigured=!!accRaw;
          var acc=accRaw||{};
          var isRestricted=isConfigured&&!acc.fullAccess;
          function toggle(field){
            var u=Object.assign({},peopleAccess||{});
            // A person with no entry has full access. Ticking an option on them must not
            // quietly restrict them: their new entry starts from full access.
            var pu=Object.assign({},isConfigured?acc:{fullAccess:true});
            pu[field]=!pu[field];
            u[p]=pu;
            savePeopleAccess(u);
          }
          function restrict(){
            var u=Object.assign({},peopleAccess||{});
            u[p]=Object.assign({},acc,{fullAccess:false});
            savePeopleAccess(u);
          }
          function grantFull(){
            var u=Object.assign({},peopleAccess||{});
            delete u[p];
            savePeopleAccess(u);
          }
          function toggleExtraPkg(pkgName){
            var u=Object.assign({},peopleAccess||{});
            var pu=Object.assign({},acc);
            var cur=pu.extraPackages||[];
            pu.extraPackages=cur.includes(pkgName)?cur.filter(function(x){return x!==pkgName;}):[...cur,pkgName];
            u[p]=pu;
            savePeopleAccess(u);
          }
          return <div key={p} style={{padding:"10px 12px",borderRadius:10,border:"1.5px solid "+(isRestricted?"#e6d9b4":"#e8e6df"),background:isRestricted?"#fffdf5":"#fafaf8"}}>
            <div style={{display:"flex",alignItems:"center",gap:10,flexWrap:"wrap",marginBottom:isRestricted?8:0}}>
              <span style={{fontWeight:700,fontSize:13,minWidth:130}}>{p.split(",")[0]}</span>
              <span style={{fontSize:11,fontWeight:700,padding:"2px 10px",borderRadius:12,background:isRestricted?"#fff3e0":"#e6f2e9",color:isRestricted?"#e65100":"#1e6b3a"}}>
                {isRestricted?"Restricted":"Full access"}
              </span>
              {isRestricted
                ?<button className="btn btn-sm" onClick={grantFull}>Give full access</button>
                :<button className="btn btn-sm" onClick={restrict}>Restrict</button>}
              <label style={{display:"flex",alignItems:"center",gap:5,cursor:"pointer",textTransform:"none",letterSpacing:"normal",fontSize:12,fontWeight:600,color:acc.readOnly?"#0f5299":"#888"}}
                title="Sees everything they are allowed to see, but cannot create, modify or delete anything. Works with full access as well as with a restricted profile.">
                <input type="checkbox" checked={!!acc.readOnly} onChange={function(){toggle("readOnly");}} style={{width:14,height:14}}/>
                👁 Read only
              </label>
              <label style={{display:"flex",alignItems:"center",gap:5,cursor:"pointer",textTransform:"none",letterSpacing:"normal",fontSize:12,fontWeight:600,color:acc.canDelete?"#b3302a":"#888"}}
                title="Allows deleting minutes of meeting, actions and documents. Deleting a schedule stays reserved for the app admin.">
                <input type="checkbox" checked={!!acc.canDelete} onChange={function(){toggle("canDelete");}} style={{width:14,height:14}}/>
                🗑 May delete
              </label>
              <label style={{display:"flex",alignItems:"center",gap:5,cursor:"pointer",textTransform:"none",letterSpacing:"normal",fontSize:12,fontWeight:600,color:acc.steelEditor?"#455a64":"#888"}}
                title="May enter steel dockets, WBS lines, site stock and progress. Validating a financial point stays reserved for the app admin. A restricted person also gets the Steel tab.">
                <input type="checkbox" checked={!!acc.steelEditor} onChange={function(){toggle("steelEditor");}} style={{width:14,height:14}}/>
                🔩 Steel editor
              </label>
              <label style={{display:"flex",alignItems:"center",gap:5,cursor:"pointer",textTransform:"none",letterSpacing:"normal",fontSize:12,fontWeight:600,color:acc.inventoryEditor?"#455a64":"#888"}}
                title="May enter inventory items, purchase orders, delivery dockets, issues from the store and monthly stock counts. A restricted person also gets the Inventory tab.">
                <input type="checkbox" checked={!!acc.inventoryEditor} onChange={function(){toggle("inventoryEditor");}} style={{width:14,height:14}}/>
                🗃️ Inventory editor
              </label>
              <label style={{display:"flex",alignItems:"center",gap:5,cursor:"pointer",textTransform:"none",letterSpacing:"normal",fontSize:12,fontWeight:600,color:acc.concreteEditor?"#455a64":"#888"}}
                title="May enter concrete types, WBS lines with their theoretical quantities, and pours. A restricted person also gets the Concrete tab.">
                <input type="checkbox" checked={!!acc.concreteEditor} onChange={function(){toggle("concreteEditor");}} style={{width:14,height:14}}/>
                🧱 Concrete editor
              </label>
              <label style={{display:"flex",alignItems:"center",gap:5,cursor:"pointer",textTransform:"none",letterSpacing:"normal",fontSize:12,fontWeight:600,color:acc.manpowerEditor?"#455a64":"#888"}}
                title="May enter the weekly manpower: approved, planned and real hours per company. A restricted person also gets the Manpower tab.">
                <input type="checkbox" checked={!!acc.manpowerEditor} onChange={function(){toggle("manpowerEditor");}} style={{width:14,height:14}}/>
                👷 Manpower editor
              </label>
              {isRestricted&&<label style={{display:"flex",alignItems:"center",gap:5,cursor:"pointer",textTransform:"none",letterSpacing:"normal",fontSize:12,fontWeight:600,color:acc.zonePilot?"#4a4740":"#888"}}>
                <input type="checkbox" checked={!!acc.zonePilot} onChange={function(){toggle("zonePilot");}} style={{width:14,height:14}}/>
                Zone Pilot
              </label>}
            </div>
            {isRestricted&&<div>
              <div style={{fontSize:10,fontWeight:700,color:"#aaa",textTransform:"uppercase",marginBottom:4}}>Extra package access (beyond owned tenders/packages)</div>
              <div style={{display:"flex",flexWrap:"wrap",gap:5}}>
                {(packages||[]).map(function(pkgName){
                  var on=(acc.extraPackages||[]).includes(pkgName);
                  return <button key={pkgName} onClick={function(){toggleExtraPkg(pkgName);}} style={{padding:"3px 10px",borderRadius:16,border:"1.5px solid "+(on?"#0f5299":"#ddd"),background:on?"#e8f0fe":"#fff",color:on?"#0f5299":"#aaa",fontFamily:"inherit",fontSize:11,fontWeight:700,cursor:"pointer"}}>{on?"✓ ":""}{pkgName}</button>;
                })}
              </div>
            </div>}
          </div>;
        })}
      </div>
    </div>}

    {tab==="cc-rules"&&<div>
      <div className="card" style={{marginBottom:12}}>
        <div style={{fontWeight:700,fontSize:14,marginBottom:4}}>Tag → Auto CC</div>
        <div style={{fontSize:12,color:"#888",marginBottom:14}}>When a tag is assigned to an action, the selected people are automatically CC-ed.</div>
        {tags.map(t=>{const tc=tagColor(t);const ccs=tagrules[t]||[];return <div key={t} style={{marginBottom:12,padding:"10px 12px",borderRadius:10,border:"1.5px solid #e8e6df",background:"#fafaf8"}}>
          <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:8}}>
            <span style={{padding:"3px 10px",borderRadius:20,background:tc.bg,color:tc.color,fontSize:12,fontWeight:700}}>{t}</span>
            {ccs.length>0&&<span style={{fontSize:11,color:"#1e6b3a",fontWeight:600}}>→ CC: {ccs.map(p=>p.split(",")[0]).join(", ")}</span>}
          </div>
          <div style={{display:"flex",flexWrap:"wrap",gap:5}}>
            {people.map(p=>{const on=ccs.includes(p);const c=ownerColor(p);return <button key={p} onClick={()=>toggleTagRule(t,p)}
              style={{padding:"3px 10px",borderRadius:20,border:"1.5px solid "+(on?c.accent:"#ddd"),background:on?c.bg:"#fff",color:on?c.accent:"#aaa",fontFamily:"inherit",fontSize:11,fontWeight:700,cursor:"pointer"}}>
              {on?"✓ ":""}{p.split(",")[0]}
            </button>;})}
          </div>
        </div>;})}
      </div>
      <div className="card">
        <div style={{fontWeight:700,fontSize:14,marginBottom:4}}>Package → Auto CC</div>
        <div style={{fontSize:12,color:"#888",marginBottom:14}}>When an action belongs to a package, selected people are automatically CC-ed.</div>
        {packages.map(pkg=>{const ccs=pkgrules[pkg]||[];return <div key={pkg} style={{marginBottom:12,padding:"10px 12px",borderRadius:10,border:"1.5px solid #e8e6df",background:"#fafaf8"}}>
          <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:8}}>
            <span style={{padding:"3px 10px",borderRadius:20,background:"#f0ede6",color:"#555",fontSize:12,fontWeight:700}}>📦 {pkg}</span>
            {ccs.length>0&&<span style={{fontSize:11,color:"#1e6b3a",fontWeight:600}}>→ CC: {ccs.map(p=>p.split(",")[0]).join(", ")}</span>}
          </div>
          <div style={{display:"flex",flexWrap:"wrap",gap:5}}>
            {people.map(p=>{const on=ccs.includes(p);const c=ownerColor(p);return <button key={p} onClick={()=>togglePkgRule(pkg,p)}
              style={{padding:"3px 10px",borderRadius:20,border:"1.5px solid "+(on?c.accent:"#ddd"),background:on?c.bg:"#fff",color:on?c.accent:"#aaa",fontFamily:"inherit",fontSize:11,fontWeight:700,cursor:"pointer"}}>
              {on?"✓ ":""}{p.split(",")[0]}
            </button>;})}
          </div>
        </div>;})}
      </div>
    </div>}

    {tab==="pkg-owners"&&<div className="card">
      <div style={{fontWeight:700,fontSize:14,marginBottom:12}}>🗂️ Department owners &amp; subcontractors</div>
      <div style={{fontSize:12,color:"#888",marginBottom:10}}>Assign a default owner (auto-fills new packages) and the subcontractor name for each department.</div>
      {(packages||[]).map(function(pkg){return <div key={pkg} style={{display:"flex",gap:10,alignItems:"center",marginBottom:8}}>
        <div style={{flex:1,fontWeight:600,fontSize:13}}>{pkg}</div>
        <select value={(pkgOwners||{})[pkg]||""} onChange={function(e){var u=Object.assign({},pkgOwners||{});u[pkg]=e.target.value;savePkgOwners(u);}} style={{flex:2,padding:"4px 8px",fontSize:12,fontFamily:"inherit",border:"1px solid #e8e6df",borderRadius:6}}>
          <option value="">— no default owner —</option>
          {(people||[]).map(function(p){return <option key={p} value={p}>{p.split(",")[0]}</option>;})}
        </select>
        <input type="text" value={(pkgSubcontractors||{})[pkg]||""} onChange={function(e){var u=Object.assign({},pkgSubcontractors||{});u[pkg]=e.target.value;savePkgSubcontractors(u);}} placeholder="Subcontractor name" style={{flex:2,padding:"4px 8px",fontSize:12,fontFamily:"inherit",border:"1px solid #e8e6df",borderRadius:6}}/>
      </div>;})}
    </div>}
    {tab==="backup"&&<div className="card">
      <div style={{fontWeight:700,fontSize:14,marginBottom:12}}>💾 Backup & Restore</div>
      <div style={{marginBottom:16}}>
        <div style={{fontSize:13,fontWeight:600,marginBottom:6}}>Export</div>
        <div style={{fontSize:12,color:"#888",marginBottom:8}}>Download all your data as a JSON file. Keep it safe as a backup.</div>
        <button className="btn btn-gold" onClick={function(){
          var NL=String.fromCharCode(10);
          var now=new Date();
          var stamp=now.toISOString().slice(0,10);
          var json=JSON.stringify(Object.assign({},allData,{exportedAt:now.toISOString(),version:"1.0"}),null,2);
          var blob=new Blob([json],{type:"application/json"});
          var url=URL.createObjectURL(blob);
          var a=document.createElement("a");
          a.href=url;a.download="riviera-tower-backup-"+stamp+".json";
          document.body.appendChild(a);a.click();document.body.removeChild(a);
          URL.revokeObjectURL(url);
        }}>Download Backup</button>
      </div>
      <div style={{borderTop:"1px solid #f0ede6",paddingTop:16}}>
        <div style={{fontSize:13,fontWeight:600,marginBottom:6}}>Restore</div>
        <div style={{fontSize:12,color:"#888",marginBottom:8}}>Upload a previously exported JSON file to restore your data. This will overwrite current data.</div>
        <label style={{display:"inline-flex",alignItems:"center",gap:8,padding:"8px 14px",borderRadius:7,border:"1.5px solid #e8e6df",background:"#fafaf8",cursor:"pointer",fontSize:12,fontWeight:600,color:"#555",textTransform:"none",letterSpacing:"normal"}}>
          📤 Upload Backup File
          <input type="file" accept=".json" style={{display:"none"}} onChange={function(e){
            var file=e.target.files&&e.target.files[0];
            if(!file)return;
            var reader=new FileReader();
            reader.onload=function(ev){
              try{
                var d=JSON.parse(ev.target.result);
                if(safeConfirm("This will replace all current data with the backup. Are you sure?")){
                  onImport(d);
                  alert("Data restored successfully!");
                }
              }catch(err){alert("Invalid backup file: "+err.message);}
            };
            reader.readAsText(file);
            e.target.value="";
          }}/>
        </label>
        <div style={{fontSize:11,color:"#b3302a",marginTop:8}}>⚠️ Restore overwrites current data. Export first if needed.</div>
      </div>
    </div>}
    {tab==="my-prefs"&&<div className="card">
      {!isAdmin&&<div style={{padding:"8px 12px",background:"#fafaf8",border:"1px solid #e8e6df",borderRadius:8,marginBottom:12,fontSize:11,color:"#888"}}>
        Signed in as <strong>{window._currentUser?window._currentUser.name:"—"}</strong>. The ⏱ Durations tab is reserved for <strong>{APP_ADMIN}</strong>; if that should be you, make sure your name in Settings → People matches.
      </div>}
      <div style={{fontWeight:700,fontSize:14,marginBottom:4}}>👤 My Preferences</div>
      <div style={{fontSize:12,color:"#888",marginBottom:16}}>Logged in as: <strong>{window._currentUser?window._currentUser.name:"—"}</strong></div>
      {window._currentUser&&<div>
        <label style={{display:"flex",alignItems:"flex-start",gap:10,cursor:"pointer",textTransform:"none",letterSpacing:"normal",padding:"12px 14px",borderRadius:10,border:"1.5px solid #e8e6df",background:"#fafaf8"}}>
          <input type="checkbox"
            checked={!!((userPrefs||{})[window._currentUser.name]||{}).noPkgCC}
            onChange={function(e){
              var name=window._currentUser.name;
              var cur=Object.assign({},(userPrefs||{})[name]||{});
              cur.noPkgCC=e.target.checked;
              var updated=Object.assign({},userPrefs||{});
              updated[name]=cur;
              saveUserPrefs(updated);
              window._ppUserPrefs=updated;
            }}
            style={{width:16,height:16,marginTop:2,cursor:"pointer",flexShrink:0}}/>
          <div>
            <div style={{fontWeight:600,fontSize:13}}>Never receive CC notifications from package rules</div>
            <div style={{fontSize:11,color:"#888",marginTop:3}}>When checked, you will never appear as CC on any action — even if you are assigned as package owner in CC rules. Useful if you manage a package and do not need to be notified of your own tasks.</div>
          </div>
        </label>
        {((userPrefs||{})[window._currentUser.name]||{}).noPkgCC&&<div style={{marginTop:10,padding:"8px 12px",background:"#e6f2e9",borderRadius:8,fontSize:12,color:"#1e6b3a",fontWeight:600}}>✅ You will never appear as CC from package rules.</div>}
      </div>}
    </div>}
    {tab==="improvements"&&<div className="card">
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:12}}>
        <div style={{fontWeight:700,fontSize:14}}>💡 Improvement Register ({(improvements||[]).length})</div>
        <button className="btn btn-sm" onClick={function(){
          var NL=String.fromCharCode(10);
          var txt=(improvements||[]).map(function(imp){return "["+imp.date+"] ["+imp.page+"] "+imp.text;}).join(NL);
          navigator.clipboard.writeText(txt);
        }}>Copy all</button>
      </div>
      {(improvements||[]).length===0
        ?<div style={{color:"#bbb",fontSize:13}}>No improvements recorded yet. Click the 💡 button on any page to add one.</div>
        :(improvements||[]).map(function(imp){return <div key={imp.id} style={{padding:"8px 12px",borderRadius:8,background:"#fffbf0",border:"1px solid #fed7aa",marginBottom:6,display:"flex",gap:8,alignItems:"flex-start"}}>
          <div style={{flex:1}}>
            <div style={{fontSize:13}}>{imp.text}</div>
            <div style={{fontSize:11,color:"#aaa",marginTop:3}}>📅 {imp.date} · 📍 {imp.page}</div>
          </div>
          <button onClick={function(){saveImprovements((improvements||[]).filter(function(x){return x.id!==imp.id;}));}}
            style={{background:"none",border:"none",cursor:"pointer",color:"#ddd",fontSize:14,flexShrink:0}}
            onMouseEnter={function(e){e.currentTarget.style.color="#b3302a";}}
            onMouseLeave={function(e){e.currentTarget.style.color="#ddd";}}>🗑</button>
        </div>;})}
    </div>}
  </div>;
}
function safeConfirm(msg){try{return window.confirm(msg);}catch(e){return true;}}
function safeAlert(msg){try{window.alert(msg);}catch(e){}}
// In-app replacement for window.prompt. The browser prompt is silently suppressed in some
// contexts (embedded pages, "prevent this page from creating dialogs"), so the question
// never showed. This one is a normal modal mounted on its own root.
// ppPrompt({title,message,value,placeholder,okLabel,mono}) → Promise<string|null> (null = cancelled)
function PpPromptModal({o,done}){
  const [v,setV]=useState(o.value||"");
  const ref=useRef(null);
  useEffect(function(){try{if(ref.current){ref.current.focus();ref.current.select();}}catch(e){}},[]);
  return <div className="overlay" onMouseDown={function(e){if(e.target===e.currentTarget)done(null);}}>
    <div className="modal" style={{maxWidth:480}}>
      <div className="modal-hdr"><div className="modal-title">{o.title||"Enter a value"}</div>
        <button className="btn btn-sm" onClick={function(){done(null);}}>✕</button></div>
      <div className="modal-body">
        {o.message&&<div style={{fontSize:12.5,color:"var(--ink-3,#6f6b62)",marginBottom:10,whiteSpace:"pre-line"}}>{o.message}</div>}
        <input ref={ref} type="text" value={v} placeholder={o.placeholder||""} onChange={function(e){setV(e.target.value);}}
          onKeyDown={function(e){if(e.key==="Enter")done(v);if(e.key==="Escape")done(null);}}
          style={{width:"100%",fontSize:14,padding:"8px 10px",fontFamily:o.mono?"var(--font-mono)":"inherit"}}/>
      </div>
      <div className="modal-footer">
        {o.skipLabel&&<button className="btn" style={{marginRight:"auto"}} onClick={function(){done("");}}>{o.skipLabel}</button>}
        <button className="btn" onClick={function(){done(null);}}>Cancel</button>
        <button className="btn btn-pri" onClick={function(){done(v);}}>{o.okLabel||"OK"}</button>
      </div>
    </div>
  </div>;
}
function ppPrompt(o){
  return new Promise(function(resolve){
    var host=document.createElement("div");document.body.appendChild(host);
    var root=ReactDOM.createRoot(host);
    var closed=false;
    function done(val){
      if(closed)return;closed=true;
      setTimeout(function(){try{root.unmount();}catch(e){}try{host.remove();}catch(e){}},0);
      resolve(val===null||val===undefined?null:String(val));
    }
    root.render(<PpPromptModal o={o||{}} done={done}/>);
  });
}
function calcProcurementUrgence(due){
  if(!due)return 1;
  var todayStr=today();
  if(due<todayStr)return 3;
  var todayD=parseISODate(todayStr);
  var dow=todayD.getDay();
  var monday=new Date(todayD);monday.setDate(todayD.getDate()-(dow===0?6:dow-1));
  var sunday=new Date(monday);sunday.setDate(monday.getDate()+6);
  var mondayStr=toISO(monday);
  var sundayStr=toISO(sunday);
  if(due>=mondayStr&&due<=sundayStr)return 3;
  if(!isValidDate(due))return 1;
  var diffDays=Math.round((parseISODate(due)-todayD)/(1000*60*60*24));
  if(diffDays<=14)return 2;
  return 1;
}
// Greek public holidays observed on site. Fixed dates, plus four tied to Orthodox Easter:
// Clean Monday (-48), Good Friday (-2), Easter Monday (+1), Whit Monday / Agiou Pnevmatos (+50).
// When the government moves a holiday (e.g. 1 May falling in Easter week), add the real date
// to pp_durations.extraHolidays (array of AAAA-MM-JJ).
var GR_FIXED_HOLIDAYS=["01-01","01-06","03-25","05-01","08-15","10-28","12-25","12-26"];
var _grHolidayCache={};
function orthodoxEaster(y){
  // Meeus' Julian algorithm, then Julian -> Gregorian (13 days until 2099, 14 from 2100).
  var a=y%4,b=y%7,c=y%19,d=(19*c+15)%30,e=(2*a+4*b-d+34)%7;
  var month=Math.floor((d+e+114)/31),day=((d+e+114)%31)+1;
  return new Date(y,month-1,day+(y<2100?13:14));
}
function greekHolidays(y){
  if(_grHolidayCache[y])return _grHolidayCache[y];
  var set={};
  GR_FIXED_HOLIDAYS.forEach(function(md){set[y+"-"+md]=true;});
  var e=orthodoxEaster(y);
  [-48,-2,1,50].forEach(function(n){var x=new Date(e.getFullYear(),e.getMonth(),e.getDate()+n);set[toISO(x)]=true;});
  _grHolidayCache[y]=set;
  return set;
}
function isWorkingDay(d){
  var dow=d.getDay();
  if(dow===0||dow===6)return false;
  var iso=toISO(d);
  if(greekHolidays(d.getFullYear())[iso])return false;
  var extra=(window._ppDurations||{}).extraHolidays;
  return !(Array.isArray(extra)&&extra.indexOf(iso)>=0);
}
// Calendar / working days switch of one duration line (Settings › Durations, plan templates).
function DurUnitPick({k,durations,saveDurations}){
  var u=(((durations||{}).units)||{})[k]==="wd"?"wd":"cd";
  function set(v){
    if(blockIfReadOnly())return;
    var units=Object.assign({},(durations||{}).units||{});
    if(v==="cd")delete units[k];else units[k]=v;
    saveDurations(Object.assign({},durations||{},{units:units}));
  }
  return <span style={{display:"inline-flex",border:"1px solid #ddd9cf",borderRadius:6,overflow:"hidden",flex:"0 0 auto"}} title="Calendar days or working days (Mon–Fri, public holidays, extra holidays)">
    {[["cd","calendar"],["wd","working"]].map(function(x){
      var on=u===x[0];
      return <button key={x[0]} type="button" onClick={function(){set(x[0]);}}
        style={{border:"none",padding:"3px 7px",fontSize:10,fontWeight:on?700:500,cursor:"pointer",fontFamily:"inherit",
          background:on?"var(--brand,#173b63)":"#fff",color:on?"#fff":"#6f6b62"}}>{x[1]}</button>;
    })}
  </span>;
}
// Unit of each duration of Settings › Durations, chosen per line: "cd" calendar days (default)
// or "wd" working days (Mon–Fri, public holidays, extra holidays). Stored in
// pp_durations.units[key]; template steps of the procurement plan use the key "tpl_<step>".
function durUnit(key){var u=(((window._ppDurations||{}).units)||{})[key];return u==="wd"?"wd":"cd";}
function durUnitLabel(key){return durUnit(key)==="wd"?"working days":"calendar days";}
function durShort(key){return getDur(key)+(durUnit(key)==="wd"?" wd":" d");}
// Moves a date by n days in the given unit (n may be negative).
function shiftDays(dateStr,n,unit){
  if(!isValidDate(dateStr))return"";
  n=Number(n)||0;
  if(unit!=="wd"){var c=parseISODate(dateStr);c.setDate(c.getDate()+n);return toISO(c);}
  if(n>=0)return addWorkingDays(dateStr,n);
  var d=parseISODate(dateStr),k=0,g=0;
  while(k<-n&&g++<4000){d.setDate(d.getDate()-1);if(isWorkingDay(d))k++;}
  return toISO(d);
}
function addDur(dateStr,key){return shiftDays(dateStr,getDur(key),durUnit(key));}
function subDur(dateStr,key){return shiftDays(dateStr,-getDur(key),durUnit(key));}
// Days from a to b (b later) in the unit of the given duration.
function countDurDays(a,b,key){
  if(!isValidDate(a)||!isValidDate(b))return 0;
  return durUnit(key)==="wd"?countWorkingDays(a,b):Math.round((parseISODate(b)-parseISODate(a))/86400000);
}
function addWorkingDays(dateStr,days){
  if(!isValidDate(dateStr))return"";
  var n=Number(days);
  if(!isFinite(n)||n<0||n>3650)return"";      // guards against a typo turning into an endless loop
  var d=parseISODate(dateStr);var added=0;
  while(added<n){d.setDate(d.getDate()+1);if(isWorkingDay(d))added++;}
  return toISO(d);
}
// Working days after dateStr1 up to and including dateStr2 (0 if dateStr2 is not later).
function countWorkingDays(dateStr1,dateStr2){
  if(!isValidDate(dateStr1)||!isValidDate(dateStr2))return 0;
  var d=parseISODate(dateStr1),end=parseISODate(dateStr2),n=0,guard=0;
  while(d<end&&guard++<4000){d.setDate(d.getDate()+1);if(isWorkingDay(d))n++;}
  return n;
}
function workingDaysDiff(dateStr1,dateStr2){
  if(!isValidDate(dateStr1)||!isValidDate(dateStr2))return 0;
  // NB: despite its name this returns CALENDAR days. Kept as is because other files may
  // rely on it; use countWorkingDays for working days.
  var d1=parseISODate(dateStr1);var d2=parseISODate(dateStr2);
  if(d1>=d2)return 0;
  return Math.round((d2-d1)/(1000*60*60*24));
}
function contractFinancials(ct){
  var base=Number(ct.amount)||0;
  var addTotal=(ct.addendums||[]).reduce(function(s,a){return s+Number(a.amount||0);},0);
  var total=base+addTotal;
  var certified=(ct.certifications||[]).reduce(function(s,cf){return s+Number(cf.amount||0);},0);
  var remaining=total-certified;
  var pct=total>0?Math.round(certified/total*100):0;
  var totalInstructed=Number(ct.instructionAmount||0)+(ct.addendums||[]).reduce(function(s,a){return s+Number(a.instructionAmount||0);},0);
  var forecast="";
  if(ct.startDate&&certified>0&&remaining>0){
    var start=new Date(ct.startDate);var now=new Date();
    var months=Math.max((now-start)/(1000*60*60*24*30),1);
    var burn=certified/months;
    if(burn>0){var fd=new Date(now.getTime()+(remaining/burn)*30*24*60*60*1000);forecast=toISO(fd);}
  }
  return{base,addTotal,total,certified,remaining,pct,totalInstructed,forecast};
}

function AwnView({awns,saveAwns,people}){
  const [showForm,setShowForm]=useState(false);
  const [form,setForm]=useState({number:"",date:today(),subject:"",description:"",type:"sent",replied:false,replyNumber:"",replyDate:"",replyDescription:""});
  const [filterType,setFilterType]=useState("all");
  const [filterReplied,setFilterReplied]=useState("all");
  const [q,setQ]=useState("");

  function fset(f,v){setForm(function(p){return Object.assign({},p,{[f]:v});});}

  var filtered=(awns||[]).filter(function(a){
    if(filterType!=="all"&&a.type!==filterType)return false;
    if(filterReplied==="yes"&&!a.replied)return false;
    if(filterReplied==="no"&&a.replied)return false;
    if(q){var lq=q.toLowerCase();if(!(a.number||"").toLowerCase().includes(lq)&&!(a.subject||"").toLowerCase().includes(lq))return false;}
    return true;
  }).sort(function(a,b){return b.date.localeCompare(a.date);});

  function saveForm(){
    saveAwns([Object.assign({id:uuid()},form),...(awns||[])]);
    setShowForm(false);
    setForm({number:"",date:today(),subject:"",description:"",type:"sent",replied:false,replyNumber:"",replyDate:"",replyDescription:""});
  }
  function del(id){if(safeConfirm("Delete AWN?"))saveAwns((awns||[]).filter(function(a){return a.id!==id;}));}
  function toggleReply(id){saveAwns((awns||[]).map(function(a){return a.id!==id?a:Object.assign({},a,{replied:!a.replied});}));}

  var pending=(awns||[]).filter(function(a){return !a.replied;}).length;

  return <div>
    <div className="page-hdr">
      <div><div className="page-title">Letters & AWN</div>
        <div className="page-sub">{(awns||[]).length} total · {pending} pending response</div>
      </div>
      <button className="btn btn-gold" onClick={function(){setShowForm(true);}}>+ New Entry</button>
    </div>

    {showForm&&<div className="card" style={{marginBottom:16,border:"1.5px solid #c9a84c"}}>
      <div style={{fontWeight:700,fontSize:14,marginBottom:12}}>New Letter / AWN</div>
      <div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:8}}>
        <div style={{flex:1,minWidth:110}}><label>AWN # *</label><input type="text" value={form.number} onChange={function(e){fset("number",e.target.value);}} placeholder="AWN-001" autoFocus/></div>
        <div style={{flex:1,minWidth:130}}><label>Type</label>
          <select value={form.type} onChange={function(e){fset("type",e.target.value);}} style={{fontFamily:"inherit"}}>
            <option value="letter-sent">Letter sent to client</option><option value="letter-received">Letter received</option><option value="sent">AWN sent to client</option>
            <option value="letter-received">Letter received</option><option value="received">AWN received</option>
          </select>
        </div>
        <div style={{flex:1,minWidth:120}}><label>Date</label><input type="date" min="1990-01-01" max="2200-12-31" value={form.date} onChange={function(e){fset("date",e.target.value);}}/></div>
      </div>
      <div className="fg" style={{marginBottom:8}}><label>Subject *</label><input type="text" value={form.subject} onChange={function(e){fset("subject",e.target.value);}} placeholder="AWN subject..."/></div>
      <div className="fg" style={{marginBottom:8}}><label>Description</label><textarea value={form.description} onChange={function(e){fset("description",e.target.value);}} style={{minHeight:50}}/></div>
      <label style={{display:"flex",alignItems:"center",gap:6,cursor:"pointer",textTransform:"none",letterSpacing:"normal",fontSize:12,fontWeight:500,marginBottom:8}}>
        <input type="checkbox" checked={form.replied} onChange={function(e){fset("replied",e.target.checked);}} style={{width:15,height:15}}/>
        Response received
      </label>
      {form.replied&&<div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:8}}>
        <div style={{flex:1}}><label>Response #</label><input type="text" value={form.replyNumber} onChange={function(e){fset("replyNumber",e.target.value);}}/></div>
        <div style={{flex:1}}><label>Response date</label><input type="date" min="1990-01-01" max="2200-12-31" value={form.replyDate} onChange={function(e){fset("replyDate",e.target.value);}}/></div>
        <div style={{flex:2}}><label>Response summary</label><input type="text" value={form.replyDescription} onChange={function(e){fset("replyDescription",e.target.value);}}/></div>
      </div>}
      <div style={{display:"flex",gap:6}}>
        <button className="btn" onClick={function(){setShowForm(false);}}>Cancel</button>
        <button className="btn btn-pri" disabled={!form.number.trim()||!form.subject.trim()} onClick={saveForm}>Save</button>
      </div>
    </div>}

    <div className="filter-bar">
      <input type="text" value={q} onChange={function(e){setQ(e.target.value);}} placeholder="Search AWN #, subject..." style={{width:200,padding:"5px 10px",fontSize:12}}/>
      <select value={filterType} onChange={function(e){setFilterType(e.target.value);}} style={{width:"auto",padding:"4px 7px",fontSize:11}}>
        <option value="all">All types</option><option value="sent">Sent</option><option value="received">Received</option>
      </select>
      <select value={filterReplied} onChange={function(e){setFilterReplied(e.target.value);}} style={{width:"auto",padding:"4px 7px",fontSize:11}}>
        <option value="all">All status</option><option value="no">Pending</option><option value="yes">Responded</option>
      </select>
      {(filterType!=="all"||filterReplied!=="all"||q)&&<button className="btn btn-sm" onClick={function(){setFilterType("all");setFilterReplied("all");setQ("");}}>Reset</button>}
    </div>

    {filtered.length===0?<div className="empty"><div className="empty-ico">⚠️</div><div className="empty-txt">No AWNs found.</div></div>
    :<table className="tbl">
      <thead><tr><th>AWN #</th><th>Type</th><th>Date</th><th>Subject</th><th>Status</th><th>Response</th><th></th></tr></thead>
      <tbody>{filtered.map(function(a){
        var isSent=a.type==="sent";
        return <tr key={a.id}>
          <td style={{fontWeight:700}}>{a.number}</td>
          <td><span className={"chip "+(isSent?"s-approved-a":"s-pending")} style={{fontSize:10}}>{isSent?"Sent":"Received"}</span></td>
          <td style={{fontSize:12,whiteSpace:"nowrap"}}>{fmtDate(a.date)}</td>
          <td style={{minWidth:180}}><div style={{fontWeight:500}}>{a.subject}</div>{a.description&&<div style={{fontSize:11,color:"#888"}}>{a.description}</div>}</td>
          <td>{a.replied?<span className="chip s-approved-a" style={{fontSize:10}}>Responded</span>:<span className="chip s-notdone" style={{fontSize:10,cursor:"pointer"}} onClick={function(){toggleReply(a.id);}}>Pending</span>}</td>
          <td style={{fontSize:11}}>{a.replied&&<div><div style={{fontWeight:600}}>{a.replyNumber}</div><div style={{color:"#888"}}>{fmtDate(a.replyDate)}</div><div style={{color:"#555"}}>{a.replyDescription}</div></div>}</td>
          <td><button onClick={function(){del(a.id);}} className="btn btn-sm btn-danger" style={{padding:"2px 6px"}}>🗑</button></td>
        </tr>;
      })}</tbody>
    </table>}
  </div>;
}

function WeeklyView({tasks,trackers,people,tags,tagrules,pkgrules,packages,tenders,contractors}){
  const [selPeople,setSelPeople]=useState([]);
  const [selTags,setSelTags]=useState([]);
  const [copied,setCopied]=useState(false);

  var allActions=(tasks||[]).map(function(t){return Object.assign({},t,{_src:"task"});});
  (trackers||[]).forEach(function(tr){(tr.actions||[]).forEach(function(a){allActions.push(Object.assign({},a,{_src:"tracker",_srcTitle:tr.title}));});});

  var relevant=allActions.filter(function(a){
    if(a.isInfo)return false;
    if(a.status==="done"||a.status==="blocked")return false;
    var ccs=getAllCCs(a.tags||[],a.package||"",a.owner||"",tagrules||{},pkgrules||{});
    var allInvolved=[a.owner||""].concat(ccs);
    if(selPeople.length>0&&!selPeople.some(function(p){return allInvolved.includes(p);}))return false;
    if(selTags.length>0&&!(a.tags||[]).some(function(t){return selTags.includes(t);}))return false;
    return true;
  }).sort(function(a,b){
    var sa=calcScore(a.importance||1,a.urgence||1);
    var sb=calcScore(b.importance||1,b.urgence||1);
    return sb-sa;
  });

  function buildReport(){
    var NL=String.fromCharCode(10);
    var now=new Date();
    var weekStr="Week of "+now.toLocaleDateString("en-GB",{day:"2-digit",month:"long",year:"numeric"});
    var lines=["PROJECT PILOT — WEEKLY ACTION REPORT","=".repeat(50),weekStr,""];

    var high=relevant.filter(function(a){return calcScore(a.importance||1,a.urgence||1)>=7;});
    var mid=relevant.filter(function(a){var s=calcScore(a.importance||1,a.urgence||1);return s>=4&&s<7;});
    var low=relevant.filter(function(a){return calcScore(a.importance||1,a.urgence||1)<4;});
    var categories=[{label:"HIGH PRIORITY - Score 7 to 9",items:high},{label:"MEDIUM PRIORITY - Score 4 to 6",items:mid},{label:"STANDARD - Score 1 to 3",items:low}];

    function formatAction(a){
      var sc=calcScore(a.importance||1,a.urgence||1);
      var scoreStr="[Score "+sc+"]";
      var owner=a.owner?"@"+a.owner.split(",")[0]:"";
      var due=a.due?"due "+fmtDate(a.due):"";
      var ccs=getAllCCs(a.tags||[],a.package||"",a.owner||"",tagrules||{},pkgrules||{});
      var ccStr=ccs.length>0?" cc:"+ccs.map(function(p){return "@"+p.split(",")[0];}).join(" "):"";
      var tags=(a.tags||[]).length>0?" ["+a.tags.join(",")+"]":"";
      return "  "+scoreStr+" "+a.text+" — "+owner+(due?" "+due:"")+(a.package?" ("+a.package+")":"")+ccStr+tags;
    }

    if(high.length>0){lines.push("HIGH PRIORITY - Score 7 to 9 ("+high.length+")");lines.push("-".repeat(40));high.forEach(function(a){lines.push(formatAction(a));});lines.push("");}
    if(mid.length>0){lines.push("MEDIUM PRIORITY - Score 4 to 6 ("+mid.length+")");lines.push("-".repeat(40));mid.forEach(function(a){lines.push(formatAction(a));});lines.push("");}
    if(low.length>0){lines.push("LOW PRIORITY ("+low.length+")");lines.push("-".repeat(40));low.forEach(function(a){lines.push(formatAction(a));});lines.push("");}

    lines.push("=".repeat(50));
    lines.push("Total: "+relevant.length+" actions pending");
    lines.push("Generated: "+now.toLocaleDateString("en-GB")+" at "+now.toLocaleTimeString("en-GB",{hour:"2-digit",minute:"2-digit"}));
    return lines.join(NL);
  }

  function copyReport(){
    navigator.clipboard.writeText(buildReport());
    setCopied(true);
    setTimeout(function(){setCopied(false);},2000);
  }

  var isFriday=new Date().getDay()===5;

  return <div>
    <div className="page-hdr">
      <div>
        <div className="page-title">Weekly Report</div>
        <div className="page-sub">{relevant.length} actions · {isFriday?<span style={{color:"#1e6b3a",fontWeight:700}}>Today is Friday — time to send!</span>:<span style={{color:"#888"}}>To be prepared every Friday at 17:00</span>}</div>
      </div>
      <div style={{display:"flex",gap:8}}>
        <button className="btn btn-gold" onClick={copyReport}>{copied?"✅ Copied!":"📋 Copy report"}</button>
      </div>
    </div>

    <div style={{display:"flex",gap:12,marginBottom:16,flexWrap:"wrap"}}>
      <div style={{flex:2,minWidth:200}}>
        <div style={{fontSize:11,fontWeight:800,color:"#aaa",textTransform:"uppercase",letterSpacing:".4px",marginBottom:6}}>Filter by person</div>
        <div style={{display:"flex",flexWrap:"wrap",gap:5}}>
          {(people||[]).map(function(p){var on=selPeople.includes(p);var col=ownerColor(p);return <button key={p} onClick={function(){setSelPeople(function(prev){return prev.includes(p)?prev.filter(function(x){return x!==p;}):[...prev,p];});}} style={{padding:"3px 10px",borderRadius:20,border:"1.5px solid "+(on?col.accent:"#ddd"),background:on?col.bg:"#fff",color:on?col.accent:"#aaa",fontFamily:"inherit",fontSize:11,fontWeight:700,cursor:"pointer"}}>{p.split(",")[0]}</button>;})}
        </div>
      </div>
      <div style={{flex:1,minWidth:160}}>
        <div style={{fontSize:11,fontWeight:800,color:"#aaa",textTransform:"uppercase",letterSpacing:".4px",marginBottom:6}}>Filter by tag</div>
        <div style={{display:"flex",flexWrap:"wrap",gap:5}}>
          {(tags||[]).map(function(t){var on=selTags.includes(t);var tc=tagColor(t);return <button key={t} onClick={function(){setSelTags(function(prev){return prev.includes(t)?prev.filter(function(x){return x!==t;}):[...prev,t];});}} style={{padding:"3px 10px",borderRadius:20,border:"1.5px solid "+(on?tc.color:"#ddd"),background:on?tc.bg:"#fff",color:on?tc.color:"#aaa",fontFamily:"inherit",fontSize:11,fontWeight:700,cursor:"pointer"}}>{t}</button>;})}
        </div>
      </div>
    </div>

    {(selPeople.length>0||selTags.length>0)&&<button className="btn btn-sm" style={{marginBottom:10}} onClick={function(){setSelPeople([]);setSelTags([]);}}>✕ Reset filters</button>}

    <div className="card" style={{background:"#fafaf8"}}>
      <pre style={{fontFamily:"Arial,sans-serif",fontSize:12,lineHeight:1.7,whiteSpace:"pre-wrap",color:"#1a1a1a",margin:0}}>{buildReport()}</pre>
    </div>
  </div>;
}

// ---------------------------------------------------------------------------
// Duplicate finder.
// Procurement raises an action on a tender; the zone leader writes the same thing
// again in their own list. Both are real objects, so nothing catches it — until the
// same job is chased twice and closed once.
// ---------------------------------------------------------------------------
// Every pair of open actions is compared: each text is split into words once, not once per
// pair, and the answer is kept until the actions or the threshold change (the Actions view
// asks for it on every render, only to show a count).
var _dupCache={tasks:null,threshold:null,pairs:null};
function findDuplicateActions(tasks,threshold){
  if(_dupCache.tasks===tasks&&_dupCache.threshold===threshold&&tasks)return _dupCache.pairs;
  var open=(tasks||[]).filter(function(t){return t.status!=="done"&&(t.text||"").trim().length>6;});
  var words=open.map(function(t){return _simWords(t.text);}),sets=words.map(_simSet);
  var pairs=[];
  for(var i=0;i<open.length;i++){
    for(var j=i+1;j<open.length;j++){
      var a=open[i],b=open[j];
      var sim=_simOf(words[i],sets[i],words[j]);
      if(sim<threshold)continue;
      // Signals that raise confidence: same tender, same package, same zone, close due dates.
      var why=[];
      if(a.tenderRef&&a.tenderRef===b.tenderRef)why.push("same tender");
      if(a.package&&a.package===b.package)why.push("same package");
      if(a.zone&&a.zone===b.zone)why.push("same zone");
      if(a.scheduleRowRef&&a.scheduleRowRef===b.scheduleRowRef)why.push("same schedule task");
      if(a.due&&b.due&&Math.abs((new Date(a.due)-new Date(b.due))/86400000)<=7)why.push("due within a week");
      if((a.owner||"")!==(b.owner||""))why.push("different owners");
      var score=sim+(why.length*0.06);
      pairs.push({a:a,b:b,sim:sim,score:score,why:why});
    }
  }
  pairs.sort(function(x,y){return y.score-x.score;});
  _dupCache={tasks:tasks,threshold:threshold,pairs:pairs};
  return pairs;
}

function DuplicateFinder({tasks,saveTasks,tenders,onClose,canDelete}){
  const [threshold,setThreshold]=useState(0.45);
  const [dismissed,setDismissed]=useState({});
  var pairs=findDuplicateActions(tasks,threshold).filter(function(p){return !dismissed[p.a.id+"|"+p.b.id];});

  function tenderOf(t){var x=(tenders||[]).find(function(y){return y.id===t.tenderRef;});return x?x.title:"";}
  function keep(keepTask,dropTask){
    if(!canDelete){safeAlert("Merging is reserved for the app admin.");return;}
    if(!safeConfirm("Keep:\n  “"+keepTask.text+"”\n\nDelete:\n  “"+dropTask.text+"”\n\nThe kept action inherits the earliest due date and any tender, zone or room link the other one had. This cannot be undone."))return;
    var merged=Object.assign({},keepTask);
    if(dropTask.due&&(!merged.due||dropTask.due<merged.due))merged.due=dropTask.due;
    ["tenderRef","scheduleRowRef","package","zone"].forEach(function(f){if(!merged[f]&&dropTask[f])merged[f]=dropTask[f];});
    if(dropTask.blockedRooms&&!merged.blockedRooms)merged.blockedRooms=dropTask.blockedRooms;
    merged.tags=[...new Set([].concat(merged.tags||[],dropTask.tags||[]))];
    var note=(merged.note||"").trim();
    merged.note=(note?note+"\n":"")+"Merged with a duplicate raised by "+(dropTask.owner||"someone")+": “"+dropTask.text+"”";
    saveTasks((tasks||[]).map(function(t){return t.id===keepTask.id?stampModified(merged):t;}).filter(function(t){return t.id!==dropTask.id;}));
  }

  function Card({t,other}){
    return <div style={{flex:1,minWidth:0,border:"1.5px solid var(--rule,#ddd9cf)",borderRadius:8,padding:"10px 12px",background:"#fff"}}>
      <div style={{fontSize:13,lineHeight:1.4,marginBottom:6}}>{t.text}</div>
      <div style={{display:"flex",gap:6,flexWrap:"wrap",alignItems:"center",fontSize:11,color:"var(--ink-3,#6f6b62)"}}>
        <span style={{fontWeight:600}}>{t.owner||"no owner"}</span>
        <span>{t.due?fmtDate(t.due):"no date"}</span>
        {t.zone&&<span className="badge" style={{background:"var(--blue-soft,#e8f0fe)",color:"var(--blue,#0f5299)"}}>🏢 {t.zone}</span>}
        {t.tenderRef&&<span className="badge" style={{background:"var(--gold-soft,#faf3e0)",color:"var(--gold-ink,#8a6a1e)"}}>🔗 {tenderOf(t)}</span>}
        {(t.tags||[]).indexOf("Blocking Point")>=0&&<span className="badge" style={{background:"var(--red-soft,#fbe6e8)",color:"var(--red,#b3302a)"}}>blocking</span>}
        {t.addedBy==="System"&&<span className="badge" style={{background:"#eee",color:"#777"}}>auto</span>}
      </div>
      <button className="btn btn-sm" style={{marginTop:9,width:"100%"}} disabled={!canDelete}
        onClick={function(){keep(t,other);}}>Keep this one</button>
    </div>;
  }

  return <div className="overlay" style={{zIndex:1400}} onClick={function(e){if(e.target===e.currentTarget)onClose();}}>
    <div className="modal" style={{maxWidth:820}}>
      <div className="modal-hdr">
        <div>
          <div className="modal-title">Duplicate finder</div>
          <div style={{fontSize:12,color:"var(--ink-3,#6f6b62)",marginTop:2}}>Open actions that look like the same job written twice</div>
        </div>
        <button className="btn btn-sm" onClick={onClose}>✕</button>
      </div>
      <div className="modal-body">
        <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:14,flexWrap:"wrap"}}>
          <span style={{fontSize:11,fontWeight:600,color:"var(--ink-3,#6f6b62)",textTransform:"uppercase",letterSpacing:".06em"}}>Sensitivity</span>
          {[[0.6,"Strict"],[0.45,"Balanced"],[0.3,"Loose"]].map(function(o){
            return <button key={o[0]} className={"fchip"+(threshold===o[0]?" on":"")} onClick={function(){setThreshold(o[0]);}}>{o[1]}</button>;
          })}
          <span style={{fontSize:12,color:"var(--ink-3,#6f6b62)",marginLeft:"auto"}}>{pairs.length} pair{pairs.length!==1?"s":""} found</span>
        </div>

        {!canDelete&&<div style={{padding:"10px 12px",borderRadius:8,background:"var(--gold-soft,#faf3e0)",border:"1.5px solid #efe0b8",fontSize:12,color:"#8a6d1f",marginBottom:12}}>
          You can review the pairs, but merging is reserved for the app admin.
        </div>}

        {pairs.length===0&&<div className="empty"><div className="empty-ico">✅</div>
          <div className="empty-txt">No duplicate found at this sensitivity.{threshold>0.3?" Try a looser setting to catch reworded ones.":""}</div></div>}

        {pairs.slice(0,40).map(function(p){
          return <div key={p.a.id+"|"+p.b.id} style={{border:"1.5px solid var(--rule,#ddd9cf)",borderRadius:10,padding:12,marginBottom:10,background:"#faf9f7"}}>
            <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:9,flexWrap:"wrap"}}>
              <span style={{fontFamily:"var(--font-mono)",fontSize:12,fontWeight:700,
                color:p.sim>=0.6?"var(--red,#b3302a)":"var(--amber,#b35c00)"}}>{Math.round(p.sim*100)}% alike</span>
              {p.why.map(function(w){return <span key={w} className="badge" style={{background:"#fff",color:"var(--ink-3,#6f6b62)",border:"1px solid var(--rule,#ddd9cf)"}}>{w}</span>;})}
              <button className="btn btn-sm" style={{marginLeft:"auto"}}
                onClick={function(){setDismissed(Object.assign({},dismissed,{[p.a.id+"|"+p.b.id]:1}));}}>Not a duplicate</button>
            </div>
            <div style={{display:"flex",gap:10,flexWrap:"wrap"}}>
              <Card t={p.a} other={p.b}/>
              <Card t={p.b} other={p.a}/>
            </div>
          </div>;
        })}
        {pairs.length>40&&<div style={{fontSize:12,color:"var(--ink-3,#6f6b62)"}}>Showing the 40 most likely of {pairs.length}. Deal with these, then reopen.</div>}
      </div>
      <div className="modal-footer"><button className="btn" onClick={onClose}>Close</button></div>
    </div>
  </div>;
}

// ── Notes → actions ───────────────────────────────────────────────
// A note is free text typed during a meeting. Bullet lines become actions; everything else stays
// as minutes. pp_notes: [{id,title,date,zone,attendees,text,createdBy,createdAt,updatedAt,converted:{lineKey:actionId}}]
// Actions created from a note carry noteRef = note.id (they live in pp_tasks like every other action).
const KEYS_NOTES="pp_notes";
function newNote(overrides){return Object.assign({id:uuid(),title:"",date:today(),zone:"",attendees:[],text:"",createdBy:window._currentUser?window._currentUser.name:"",createdAt:today(),updatedAt:today(),converted:{}},overrides||{});}
function _h(s){return String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");}

// Split a note into action items.
//   "- text @owner date !"     bullet (also *, •, 1. 1) [ ]) → one action
//   "## Facade"                heading: package / tender / zone for the bullets below (if recognised)
//   "@Nasis:"                  tracked-by for the bullets below
//   anything else              stays as minutes
function parseMeetingNotes(text,ctx){
  ctx=ctx||{};
  var items=[],seen={};
  var section={label:"",package:"",tenderRef:"",zone:""};
  var tracker=ctx.defaultTracker||"";
  String(text||"").split(/\r?\n/).forEach(function(line,idx){
    var l=line.trim();if(!l)return;
    var m;
    if((m=l.match(/^#{1,3}\s+(.+)$/))){
      var lab=m[1].trim(),f=_qaFold(lab);
      var tdr=(ctx.tenders||[]).filter(function(t){return _qaFold(t.title)===f;})[0];
      var pkg=(ctx.packages||[]).filter(function(p){return _qaFold(p)===f;})[0];
      var zn=(ctx.zones||[]).filter(function(z){return _qaFold(z)===f;})[0];
      section={label:lab,package:tdr?(tdr.package||""):(pkg||""),tenderRef:tdr?tdr.id:"",zone:zn||""};
      return;
    }
    if((m=l.match(/^@([^:]+):$/))){
      var hit=matchOwnerToken(m[1].trim(),ctx.people,[]);
      if(hit&&hit.name){tracker=hit.name;return;}
    }
    if((m=l.match(/^(?:[-*•–]|\d{1,2}[.)]|\[\s?\])\s+(.+)$/))){
      var body=m[1].trim();
      var p=parseQuickAction(body,{people:ctx.people,depts:ctx.depts,tags:ctx.tags,today:ctx.today});
      if(!p.text)return;
      var key="L"+simpleHash(_qaFold(body).replace(/\s+/g," "));
      if(seen[key]){seen[key]++;key=key+"_"+seen[key];}else seen[key]=1;
      items.push({key:key,line:idx+1,raw:body,text:p.text,owner:p.owner,due:p.due,tags:p.tags,
        unknown:p.unknown,ambiguous:p.ambiguous,trackedBy:tracker,
        section:section.label,package:section.package,tenderRef:section.tenderRef,zone:section.zone||ctx.zone||""});
    }
  });
  return items;
}

// Preview: nothing is created until "Create"
function NotesConvertPanel({items,people,tasks,onCreate,onClose}){
  const [rows,setRows]=useState(function(){return items.map(function(it){
    var type=it.tags.indexOf("Blocking Point")>=0?"block":it.tags.indexOf("Prerequisite")>=0?"prereq":"normal";
    return Object.assign({},it,{on:true,type:type});
  });});
  function setRow(i,patch){setRows(function(prev){return prev.map(function(r,j){return j===i?Object.assign({},r,patch):r;});});}
  var open=(tasks||[]).filter(function(t){return t.status!=="done"&&!t.isInfo;});
  var nOn=rows.filter(function(r){return r.on&&r.text.trim();}).length;
  var inp={padding:"3px 6px",fontSize:11,border:"1px solid #ddd",borderRadius:5,fontFamily:"inherit"};
  return <div className="overlay" style={{zIndex:700}}><div className="modal" style={{maxWidth:1050,width:"96vw"}}>
    <div className="modal-hdr"><div className="modal-title">⚡ {rows.length} action{rows.length!==1?"s":""} found in the note</div><button onClick={onClose} style={{background:"none",border:"none",fontSize:20,cursor:"pointer",color:"#bbb"}}>×</button></div>
    <div className="modal-body" style={{maxHeight:"65vh",overflowY:"auto"}}>
      <div style={{fontSize:11,color:"#888",marginBottom:8}}>Check, correct, untick what should not become an action. Nothing is created before you press <b>Create</b>.</div>
      <div style={{overflowX:"auto"}}>
      <table style={{width:"100%",borderCollapse:"collapse",fontSize:12,minWidth:760}}>
        <thead><tr style={{textAlign:"left",color:"#999",fontSize:10,textTransform:"uppercase"}}>
          <th style={{width:24}}></th><th>Action</th><th style={{width:150}}>Owner</th><th style={{width:120}}>Due</th><th style={{width:110}}>Type</th><th style={{width:130}}>Tracked by</th>
        </tr></thead>
        <tbody>{rows.map(function(r,i){
          var dup=r.text.length>6?open.map(function(t){return{t:t,s:textSimilarity(r.text,t.text)};}).filter(function(x){return x.s>=0.5;}).sort(function(a,b){return b.s-a.s;})[0]:null;
          return <tr key={r.key} style={{borderTop:"1px solid #f0ede6",opacity:r.on?1:.4,verticalAlign:"top"}}>
            <td style={{paddingTop:6}}><input type="checkbox" checked={r.on} onChange={function(e){setRow(i,{on:e.target.checked});}}/></td>
            <td style={{padding:"4px 6px 4px 0"}}>
              <input value={r.text} onChange={function(e){setRow(i,{text:e.target.value});}} style={Object.assign({},inp,{width:"100%",fontSize:12})}/>
              <div style={{display:"flex",gap:4,flexWrap:"wrap",marginTop:2,fontSize:10,color:"#999"}}>
                <span>line {r.line}</span>
                {r.section&&<span>· {r.section}{r.package?" → "+r.package:""}{r.tenderRef?" 📑":""}</span>}
                {r.zone&&<span style={{color:"#4a4740"}}>· {r.zone}</span>}
                {r.ambiguous.length>0&&<span style={{color:"#e65100"}}>· ⚠ which one? {r.ambiguous.map(function(n){return n.split(",")[0];}).join(" / ")}</span>}
                {r.unknown.length>0&&<span style={{color:"#e65100"}}>· ⚠ unknown {r.unknown.join(" ")}</span>}
              </div>
              {dup&&r.on&&<div style={{fontSize:10,color:"#b45309",marginTop:2}}>⚠ looks like an open action: <b>{dup.t.text}</b>{dup.t.owner?" — "+dup.t.owner.split(",")[0]:""}</div>}
            </td>
            <td><select value={r.owner} onChange={function(e){setRow(i,{owner:e.target.value});}} style={Object.assign({},inp,{width:"100%",borderColor:r.owner?"#ddd":"#ffb74d"})}><OwnerOptions people={people} emptyLabel="⚠ no owner"/></select></td>
            <td><input type="date" min="1990-01-01" max="2200-12-31" value={r.due} onChange={function(e){setRow(i,{due:e.target.value});}} style={Object.assign({},inp,{width:"100%"})}/></td>
            <td><select value={r.type} onChange={function(e){setRow(i,{type:e.target.value});}} style={Object.assign({},inp,{width:"100%",color:r.type==="block"?"#b3302a":r.type==="prereq"?"#8d6e00":"inherit"})}>
              <option value="normal">Normal</option><option value="block">🔴 Blocking</option><option value="prereq">🔒 Prerequisite</option>
            </select></td>
            <td><select value={r.trackedBy} onChange={function(e){setRow(i,{trackedBy:e.target.value});}} style={Object.assign({},inp,{width:"100%"})}>
              <option value="">—</option>{(people||[]).map(function(p){return <option key={p} value={p}>{p.split(",")[0]}</option>;})}
            </select></td>
          </tr>;})}</tbody>
      </table>
      </div>
    </div>
    <div className="modal-footer">
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn btn-gold" disabled={nOn===0} onClick={function(){onCreate(rows.filter(function(r){return r.on&&r.text.trim();}));}}>＋ Create {nOn} action{nOn!==1?"s":""}</button>
    </div>
  </div></div>;
}

function _rowsToTasks(rows,noteId){
  return rows.map(function(r){
    var tags=(r.tags||[]).filter(function(t){return t!=="Blocking Point"&&t!=="Prerequisite";});
    if(r.type==="block")tags.push("Blocking Point");
    if(r.type==="prereq")tags.push("Prerequisite");
    return newTask({text:r.text.trim(),owner:r.owner,ownerDept:deptOf(r.owner),trackedBy:r.trackedBy,handedAt:today(),
      due:r.due,tags:tags,package:r.package,tenderRef:r.tenderRef,zone:r.zone,noteRef:noteId});
  });
}

function buildNoteRecap(note,tasks,peopleEmails){
  var NL="\n";
  var acts=(tasks||[]).filter(function(t){return t.noteRef===note.id;});
  var to=[],cc=[],missing=[];
  (note.attendees||[]).forEach(function(p){var e=(peopleEmails||{})[p];if(e)to.push(e);else missing.push(p);});
  acts.forEach(function(t){if(t.owner&&!isDept(t.owner)&&(note.attendees||[]).indexOf(t.owner)<0){var e=(peopleEmails||{})[t.owner];if(e&&cc.indexOf(e)<0)cc.push(e);}});
  var body=(note.title||"Meeting notes")+NL+fmtDate(note.date)+(note.zone?" — "+note.zone:"")+NL;
  if((note.attendees||[]).length)body+="Attendees: "+note.attendees.map(function(p){return p.split(",")[0];}).join(", ")+NL;
  body+=NL+"ACTIONS"+NL;
  if(!acts.length)body+="(none)"+NL;
  acts.forEach(function(t,i){
    var who=t.owner?(isDept(t.owner)?t.owner:t.owner.split(",")[0]):"no owner";
    body+=(i+1)+". "+t.text+" — "+who+(t.due?" — by "+fmtDate(t.due):"")+((t.tags||[]).indexOf("Blocking Point")>=0?" — BLOCKING":"")+(t.status==="done"?" — done":"")+NL;
  });
  body+=NL+"NOTES"+NL+(note.text||"");
  return{to:to,cc:cc,missing:missing,subject:(note.title||"Meeting notes")+" — "+fmtDate(note.date),body:body};
}

function _noteDraft(n){return{title:n.title||"",date:n.date||"",zone:n.zone||"",attendees:n.attendees||[],text:n.text||""};}
function NotesView({notes,saveNotes,tasks,saveTasks,people,zones,packages,tenders,tags,peopleEmails,onNavTender,memory,setMemory}){
  var mem=memory||{};
  const [selId,setSelId]=useState(mem.selId||null);
  const [q,setQ]=useState("");
  const [draft,setDraft]=useState(function(){var n=(notes||[]).find(function(x){return x.id===mem.selId;});return n?_noteDraft(n):null;});
  const [dirty,setDirty]=useState(false);
  const [convertItems,setConvertItems]=useState(null);
  const [recap,setRecap]=useState(null);
  const notesRef=useRef(notes);notesRef.current=notes;
  const draftRef=useRef(draft);draftRef.current=draft;
  var sel=(notes||[]).find(function(n){return n.id===selId;})||null;

  useEffect(function(){
    var n=(notesRef.current||[]).find(function(x){return x.id===selId;});
    setDraft(n?_noteDraft(n):null);
    setDirty(false);
    if(setMemory)setMemory({selId:selId});
  },[selId]);
  // Autosave one second after the last keystroke — reads the latest notes through a ref so a
  // colleague's change to another note arriving meanwhile is not overwritten
  useEffect(function(){
    if(!dirty)return;
    var t=setTimeout(function(){flush();},1000);
    return function(){clearTimeout(t);};
  },[draft,dirty]);

  function flush(extra){
    var d=draftRef.current;if(!d||!selId)return;
    if(isReadOnly())return;
    saveNotes((notesRef.current||[]).map(function(n){return n.id!==selId?n:Object.assign({},n,d,{updatedAt:today()},extra||{});}));
    setDirty(false);
  }
  function edit(patch){setDraft(function(prev){return Object.assign({},prev,patch);});setDirty(true);}
  function create(){
    if(blockIfReadOnly())return;
    var n=newNote({title:"Meeting "+fmtDate(today())});
    saveNotes([n].concat(notes||[]));setSelId(n.id);
  }
  function back(){if(dirty)flush();setSelId(null);}
  function del(){
    if(!sel||!mayDelete())return;
    var linked=(tasks||[]).filter(function(t){return t.noteRef===sel.id;}).length;
    if(!safeConfirm("Delete the note '"+(sel.title||"untitled")+"'?\n\n"+(linked?linked+" action(s) created from it are kept — they just lose the link to the note.":"")))return;
    saveNotes((notes||[]).filter(function(n){return n.id!==sel.id;}));setSelId(null);
  }

  var ctxP={people:people,depts:deptList(),tags:tags,tenders:tenders,packages:packages,zones:zones};
  var items=draft?parseMeetingNotes(draft.text,Object.assign({},ctxP,{zone:draft.zone,
    defaultTracker:guessTrackedBy({zone:draft.zone})})):[];
  var conv=(sel&&sel.converted)||{};
  var fresh=items.filter(function(it){return !conv[it.key];});
  var linked=sel?(tasks||[]).filter(function(t){return t.noteRef===sel.id;}):[];

  function doCreate(rows){
    if(blockIfReadOnly())return;
    var nt=_rowsToTasks(rows,sel.id);
    var map=Object.assign({},conv);rows.forEach(function(r,i){map[r.key]=nt[i].id;});
    saveTasks((tasks||[]).concat(nt));
    flush({converted:map});
    setConvertItems(null);
  }
  function updTask(id,fieldOrObj,val){
    if(blockIfReadOnly())return;
    saveTasks((tasks||[]).map(function(t){
      if(t.id!==id)return t;
      var u=typeof fieldOrObj==="object"&&fieldOrObj?Object.assign({},t,fieldOrObj):Object.assign({},t,{[fieldOrObj]:val});
      return stampModified(u);
    }));
  }

  // ── list ──
  if(!sel||!draft){
    var ql=_qaFold(q);
    var list=(notes||[]).filter(function(n){return !ql||_qaFold(n.title).indexOf(ql)>=0||_qaFold(n.text).indexOf(ql)>=0;})
      .slice().sort(function(a,b){return (b.date||"").localeCompare(a.date||"")||(b.updatedAt||"").localeCompare(a.updatedAt||"");});
    return <div>
      <div className="page-hdr">
        <div><div className="page-title">Notes</div><div className="page-sub">Informal meetings — type bullets, turn them into actions</div></div>
        <button className="btn btn-gold" onClick={create}>＋ New note</button>
      </div>
      <input value={q} onChange={function(e){setQ(e.target.value);}} placeholder="Search title or text…" style={{width:"100%",maxWidth:420,marginBottom:12,padding:"6px 10px",border:"1.5px solid #e8e6df",borderRadius:8,fontFamily:"inherit"}}/>
      {list.length===0&&<div className="card" style={{color:"#aaa",fontSize:13}}>No note yet. Press <b>＋ New note</b> at the start of your next meeting.</div>}
      <div style={{display:"flex",flexDirection:"column",gap:6}}>
        {list.map(function(n){
          var acts=(tasks||[]).filter(function(t){return t.noteRef===n.id;});
          var openN=acts.filter(function(t){return t.status!=="done";}).length;
          var late=acts.filter(function(t){return t.status!=="done"&&t.due&&t.due<today();}).length;
          return <div key={n.id} className="card" onClick={function(){setSelId(n.id);}} style={{cursor:"pointer",padding:"10px 14px",display:"flex",gap:12,alignItems:"center",flexWrap:"wrap"}}>
            <div style={{flex:1,minWidth:200}}>
              <div style={{fontWeight:700,fontSize:14}}>{n.title||<i style={{color:"#bbb"}}>Untitled</i>}</div>
              <div style={{fontSize:11,color:"#999"}}>{fmtDate(n.date)}{n.zone?" · "+n.zone:""}{(n.attendees||[]).length?" · "+n.attendees.map(function(p){return p.split(",")[0];}).join(", "):""}</div>
            </div>
            <span style={{fontSize:11,color:"#888"}}>{acts.length} action{acts.length!==1?"s":""}{openN?" · "+openN+" open":""}</span>
            {late>0&&<span className="pill" style={{background:"#fbe6e8",color:"#b3302a",fontSize:10,fontWeight:700}}>{late} late</span>}
          </div>;})}
      </div>
    </div>;
  }

  // ── one note ──
  var inp={padding:"5px 8px",border:"1.5px solid #e8e6df",borderRadius:7,fontFamily:"inherit",fontSize:12};
  var notIn=(people||[]).filter(function(p){return (draft.attendees||[]).indexOf(p)<0;});
  return <div>
    <div style={{display:"flex",gap:8,alignItems:"center",marginBottom:10,flexWrap:"wrap"}}>
      <button className="btn btn-sm" onClick={back}>← All notes</button>
      <span style={{fontSize:10,color:dirty?"#e65100":"#aaa"}}>{dirty?"● unsaved…":"✓ saved"}</span>
      <div style={{flex:1}}/>
      <button className="btn btn-gold" disabled={fresh.length===0} onClick={function(){flush();setConvertItems(fresh);}} title="Turn the bullet lines into actions">Convert {fresh.length} new line{fresh.length!==1?"s":""}</button>
      <button className="btn" onClick={function(){flush();setRecap(buildNoteRecap(Object.assign({},sel,draft),tasks,peopleEmails));}}>✉ Recap</button>
      {mayDelete()&&<button className="btn btn-sm btn-danger" onClick={del}>🗑</button>}
    </div>

    <div style={{display:"flex",gap:14,flexWrap:"wrap",alignItems:"flex-start"}}>
      <div className="card" style={{flex:"3 1 420px",minWidth:300}}>
        <input value={draft.title} onChange={function(e){edit({title:e.target.value});}} placeholder="Note title — e.g. Facade team point" style={Object.assign({},inp,{width:"100%",fontSize:16,fontWeight:700,border:"none",borderBottom:"1.5px solid #e8e6df",borderRadius:0,padding:"4px 0",marginBottom:8,boxSizing:"border-box"})}/>
        <div style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"center",marginBottom:8}}>
          <input type="date" min="1990-01-01" max="2200-12-31" value={draft.date} onChange={function(e){edit({date:e.target.value});}} style={inp}/>
          <select value={draft.zone} onChange={function(e){edit({zone:e.target.value});}} style={Object.assign({},inp,{color:draft.zone?"#4a4740":"#999"})}>
            <option value="">— no zone —</option>{(zones||[]).map(function(z){return <option key={z} value={z}>{z}</option>;})}
          </select>
          {(draft.attendees||[]).map(function(p){return <span key={p} className="pill" style={{background:ownerColor(p).bg,color:ownerColor(p).accent,fontSize:11,fontWeight:700,display:"inline-flex",gap:3,alignItems:"center"}}>
            {p.split(",")[0]}<button onClick={function(){edit({attendees:draft.attendees.filter(function(x){return x!==p;})});}} style={{background:"none",border:"none",cursor:"pointer",color:"inherit",padding:0,fontSize:11}}>×</button></span>;})}
          <select value="" onChange={function(e){if(e.target.value)edit({attendees:(draft.attendees||[]).concat([e.target.value])});}} style={Object.assign({},inp,{color:"#999"})}>
            <option value="">＋ attendee</option>{notIn.map(function(p){return <option key={p} value={p}>{p.split(",")[0]}</option>;})}
          </select>
        </div>
        <textarea value={draft.text} onChange={function(e){edit({text:e.target.value});}} onBlur={function(){if(dirty)flush();}}
          placeholder={"## Facade\n- chase anchor drawings @Procurement +7 !\n- approve glass sample @Ballas fri\nGeneral point on site safety — stays as minutes\n@Nasis:\n- crane permit @Contracts s44 ?"}
          style={{width:"100%",minHeight:360,padding:"10px 12px",border:"1.5px solid #e8e6df",borderRadius:8,fontFamily:"var(--font-mono, monospace)",fontSize:13,lineHeight:1.6,resize:"vertical",boxSizing:"border-box",outline:"none"}}/>
        <div style={{fontSize:10,color:"#aaa",marginTop:4,lineHeight:1.6}}>
          <b>- </b>bullet = action · <b>@</b>owner · date <b>20/10 fri +7 s44</b> · <b>!</b> blocking · <b>?</b> prerequisite · <b>## Facade</b> package/tender/zone for the lines below · <b>@Name:</b> tracked by for the lines below · other lines stay as minutes
        </div>
      </div>

      <div style={{flex:"2 1 320px",minWidth:280}}>
        <div style={{fontSize:11,fontWeight:800,color:"#888",textTransform:"uppercase",letterSpacing:".4px",marginBottom:6}}>Actions from this note ({linked.length})</div>
        {linked.length===0&&<div style={{fontSize:12,color:"#bbb",padding:"8px 0"}}>None yet. Write bullet lines, then <b>⚡ Convert</b>.</div>}
        <div style={{display:"flex",flexDirection:"column",gap:6}}>
          {linked.slice().sort(function(a,b){return (a.status==="done")-(b.status==="done")||(a.due||"9").localeCompare(b.due||"9");}).map(function(t){
            return <ActionItem key={t.id} task={t} people={people} packages={packages} tags={tags} tenders={tenders} zones={zones} showCreated={false} onNavTender={onNavTender}
              onStatusChange={function(s){updTask(t.id,{status:s,completedAt:s==="done"?today():""});}}
              onUpdate={function(f,v){updTask(t.id,f,v);}}/>;})}
        </div>
      </div>
    </div>

    {convertItems&&<NotesConvertPanel items={convertItems} people={people} tasks={tasks} onCreate={doCreate} onClose={function(){setConvertItems(null);}}/>}
    {recap&&<EmailModal em={recap} onClose={function(){setRecap(null);}}/>}
  </div>;
}

// ── "Point with…": everything one person has to do, follows, or is late on ──
function _actionSource(t,notes,tenders){
  if(t.noteRef){var n=(notes||[]).find(function(x){return x.id===t.noteRef;});return "🗒 "+(n?(n.title||"note"):"note");}
  if(t.momRef){var mm=(window._ppMoms||[]).find(function(x){return x.id===t.momRef;});return "📝 "+(mm&&mm.number?mm.number:"MoM");}
  if(t.tenderRef){var td=(tenders||[]).find(function(x){return x.id===t.tenderRef;});return "📑 "+(td?td.title:"tender");}
  if(t.zone)return "🏢 "+t.zone;
  if(t.package)return "📦 "+t.package;
  return "";
}
function personBriefGroups(person,tasks){
  var d=deptOf(person),td=today();
  var open=(tasks||[]).filter(function(t){return t.status!=="done"&&!t.isInfo;});
  function mine(t){return t.owner===person||(!!d&&t.owner===d);}
  function follows(t){return ballInfo(t).tracker===person&&t.owner!==person;}
  var late=open.filter(function(t){return (mine(t)||follows(t))&&t.due&&t.due<td;});
  var lateIds={};late.forEach(function(t){lateIds[t.id]=1;});
  var byDue=function(a,b){return (a.due||"9999").localeCompare(b.due||"9999");};
  return{
    late:late.sort(byDue),
    todo:open.filter(function(t){return mine(t)&&!lateIds[t.id];}).sort(byDue),
    follow:open.filter(function(t){return follows(t)&&!mine(t)&&!lateIds[t.id];}).sort(function(a,b){return ballInfo(b).days-ballInfo(a).days;})
  };
}
function PersonBrief({people,tasks,notes,tenders,peopleEmails,initial,onClose}){
  const [person,setPerson]=useState(initial||"");
  const [mail,setMail]=useState(null);
  var g=person?personBriefGroups(person,tasks):{late:[],todo:[],follow:[]};
  var short=person?person.split(",")[0]:"";
  function lineOf(t){
    var b=ballInfo(t);
    return {text:t.text,src:_actionSource(t,notes,tenders),who:b.away?b.tracker.split(",")[0]+" ➜ "+(isDept(b.holder)?b.holder:b.holder.split(",")[0])+" · "+b.days+" d":(b.holder?(isDept(b.holder)?b.holder:b.holder.split(",")[0]):"—"),
      due:t.due?fmtDate(t.due):"",late:!!(t.due&&t.due<today()),block:(t.tags||[]).indexOf("Blocking Point")>=0};
  }
  var blocks=[["Late","#b3302a",g.late],["To do — "+short+(deptOf(person)?" / "+deptOf(person):""),"#1c1c1e",g.todo],["Follows — ball with someone else","#8d6e00",g.follow]];
  function print(){
    var html="<!DOCTYPE html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>Point with "+_h(short)+" - "+today()+"</title><style>body{font-family:'IBM Plex Sans',Arial,sans-serif;font-size:12px;margin:24px;color:#14171c}h1{font-size:18px;margin:0 0 4px}h2{font-size:13px;margin:18px 0 6px;text-transform:uppercase;letter-spacing:.5px}table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #ddd;padding:5px 6px;text-align:left;vertical-align:top}th{font-size:10px;color:#888;text-transform:uppercase}.r{color:#b3302a;font-weight:700}.box{width:14px;height:14px;border:1.5px solid #333;display:inline-block}</style></head><body>";
    html+="<h1>Point with "+_h(person)+"</h1><div style='color:#888'>"+_h(fmtDate(today()))+"</div>";
    blocks.forEach(function(bk){
      html+="<h2 style='color:"+bk[1]+"'>"+_h(bk[0])+" ("+bk[2].length+")</h2>";
      if(!bk[2].length){html+="<div style='color:#aaa'>—</div>";return;}
      html+="<table><tr><th style='width:20px'></th><th>Action</th><th>Source</th><th>Who</th><th>Due</th><th style='width:30%'>Comment</th></tr>";
      bk[2].forEach(function(t){var l=lineOf(t);html+="<tr><td><span class='box'></span></td><td>"+(l.block?"<span class='r'>● </span>":"")+_h(l.text)+"</td><td>"+_h(l.src)+"</td><td>"+_h(l.who)+"</td><td"+(l.late?" class='r'":"")+">"+_h(l.due)+"</td><td></td></tr>";});
      html+="</table>";
    });
    html+="</body></html>";
    var w=window.open("","_blank");if(!w){safeAlert("The browser blocked the new tab. Allow pop-ups for this site.");return;}
    w.document.open();w.document.write(html);w.document.close();
  }
  function email(){
    var NL="\n",body="Point with "+short+" — "+fmtDate(today())+NL;
    blocks.forEach(function(bk){
      body+=NL+bk[0].toUpperCase()+" ("+bk[2].length+")"+NL;
      bk[2].forEach(function(t){var l=lineOf(t);body+="- "+l.text+(l.due?" — "+l.due:"")+" — "+l.who+(l.src?" ["+l.src+"]":"")+NL;});
    });
    var e=(peopleEmails||{})[person];
    setMail({to:e?[e]:[],cc:[],missing:e?[]:[person],subject:"Point with "+short+" — "+fmtDate(today()),body:body});
  }
  return <div className="overlay" style={{zIndex:650}}><div className="modal" style={{maxWidth:820,width:"96vw"}}>
    <div className="modal-hdr"><div className="modal-title">👤 Point with…</div><button onClick={onClose} style={{background:"none",border:"none",fontSize:20,cursor:"pointer",color:"#bbb"}}>×</button></div>
    <div className="modal-body" style={{maxHeight:"70vh",overflowY:"auto"}}>
      <select value={person} onChange={function(e){setPerson(e.target.value);}} style={{padding:"6px 10px",fontSize:13,fontFamily:"inherit",borderRadius:7,border:"1.5px solid #e8e6df",marginBottom:12,minWidth:240}}>
        <option value="">— choose a person —</option>{(people||[]).map(function(p){return <option key={p} value={p}>{p}{deptOf(p)?" · "+deptOf(p):""}</option>;})}
      </select>
      {person&&blocks.map(function(bk){return <div key={bk[0]} style={{marginBottom:14}}>
        <div style={{fontSize:11,fontWeight:800,color:bk[1],textTransform:"uppercase",letterSpacing:".4px",marginBottom:4}}>{bk[0]} ({bk[2].length})</div>
        {bk[2].length===0&&<div style={{fontSize:12,color:"#ccc"}}>—</div>}
        {bk[2].map(function(t){var l=lineOf(t);return <div key={t.id} style={{display:"flex",gap:8,alignItems:"baseline",padding:"5px 0",borderTop:"1px solid #f3f1ec",fontSize:12,flexWrap:"wrap"}}>
          <span style={{flex:"1 1 260px"}}>{l.block&&<span style={{color:"#b3302a"}}>● </span>}{l.text}</span>
          <span style={{fontSize:10,color:"#999"}}>{l.src}</span>
          <span style={{fontSize:11,color:"#666"}}>{l.who}</span>
          <span style={{fontSize:11,fontWeight:700,color:l.late?"#b3302a":"#999",minWidth:56,textAlign:"right"}}>{l.due||"no date"}</span>
        </div>;})}
      </div>;})}
    </div>
    <div className="modal-footer">
      <button className="btn" onClick={onClose}>Close</button>
      <button className="btn" disabled={!person} onClick={print}>Print</button>
      <button className="btn btn-pri" disabled={!person} onClick={email}>Email</button>
    </div>
    {mail&&<EmailModal em={mail} onClose={function(){setMail(null);}}/>}
  </div></div>;
}

function GlobalView({tasks,trackers,tenders,contractors,people,packages,tags,saveTasks,saveTrackers,tagrules,pkgrules,jumpOwner,clearJump,onNavTender,memory,setMemory,peopleEmails,defaultCC,zones,actionsOnly,currentUser,notes}){
  var mem=memory||{};
  const [fStatus,setFStatus]=useState(mem.fStatus||"all");
  const [fAddedBy,setFAddedBy]=useState(mem.fAddedBy||"all");
  const [preset,setPreset]=useState(mem.preset||"");
  // Actions-only users land pre-filtered on their own actions (they can clear it to see team context)
  const [fOwners,setFOwners]=useState(mem.fOwners!==undefined?mem.fOwners:(actionsOnly&&currentUser?[currentUser]:[]));
  useEffect(function(){if(jumpOwner){setFOwners([jumpOwner]);if(clearJump)clearJump();}},[jumpOwner]);
  const [fTags,setFTags]=useState(mem.fTags||[]);
  const [fPkg,setFPkg]=useState(mem.fPkg||"all");
  const [fTender,setFTender]=useState(mem.fTender||"all");
  const [fContractor,setFContractor]=useState(mem.fContractor||"all");
  const [fCC,setFCC]=useState(mem.fCC||"all");
  const [fScore,setFScore]=useState(mem.fScore||"all");
  const [showInfo,setShowInfo]=useState(mem.showInfo||false);
  // Advanced filter panel open / closed, remembered in this browser.
  const [filtersOpen,setFiltersOpenRaw]=useState(function(){try{return localStorage.getItem("pp_actions_filters_open")==="1";}catch(e){return false;}});
  function setFiltersOpen(v){setFiltersOpenRaw(v);try{localStorage.setItem("pp_actions_filters_open",v?"1":"0");}catch(e){}}
  const [showPoint,setShowPoint]=useState(false);
  const [sortBy,setSortBy]=useState(mem.sortBy||"none");
  const [sortDir,setSortDir]=useState(mem.sortDir||"asc");
  const [q,setQ]=useState(mem.q||"");
  const [editId,setEditId]=useState(null);
  const [showEmail,setShowEmail]=useState(false);
  const [showWeekly,setShowWeekly]=useState(false);
  const [showDupes,setShowDupes]=useState(false);
  const [selIds,setSelIds]=useState([]);
  const [bulkOwner,setBulkOwner]=useState("");
  const [bulkStatus,setBulkStatus]=useState("");
  const [bulkDue,setBulkDue]=useState("");
  useEffect(function(){if(setMemory)setMemory({fStatus:fStatus,fAddedBy:fAddedBy,preset:preset,fOwners:fOwners,fTags:fTags,fPkg:fPkg,fTender:fTender,fContractor:fContractor,fCC:fCC,fScore:fScore,showInfo:showInfo,sortBy:sortBy,sortDir:sortDir,q:q});},[fStatus,fAddedBy,preset,fOwners,fTags,fPkg,fTender,fContractor,fCC,fScore,showInfo,sortBy,sortDir,q]);

  const taskActions=(tasks||[]).map(function(t){return Object.assign({},t,{_source:"task",_sourceTitle:"Task",_sourceId:t.id});});
  const trackerActions=(trackers||[]).flatMap(function(tr){return (tr.actions||[]).map(function(a){return Object.assign({},a,{_source:"tracker",_sourceTitle:tr.title,_sourceId:tr.id});});});
  const allActions=[...taskActions,...trackerActions];

  const allOwners=[...new Set(allActions.map(function(a){return a.owner;}).filter(Boolean))].sort();
  const allPkgs=[...new Set(allActions.map(function(a){return a.package;}).filter(Boolean))].sort();
  const allCCs=[...new Set(allActions.flatMap(function(a){return getAllCCs(a.tags||[],a.package||"",a.owner||"",tagrules||{},pkgrules||{});}))].filter(Boolean).sort();
  const allTendersUsed=[...new Set(allActions.map(function(a){return a.tenderRef;}).filter(Boolean))];

  function matchScore(a){
    if(fScore==="all")return true;
    var sc=calcScore(a.importance||1,a.urgence||1);
    if(fScore==="high")return sc>=7;
    if(fScore==="mid")return sc>=4&&sc<7;
    if(fScore==="low")return sc<4;
    return true;
  }

  var filtered=allActions.filter(function(a){
    if(fStatus==="all"&&a.status==="done")return false;
    if(fStatus!=="all"&&a.status!==fStatus)return false;
    if(!showInfo&&a.isInfo)return false;
    if(fOwners.length>0&&!fOwners.includes(a.owner||""))return false;
    if(fTags.length>0&&!(a.tags||[]).some(function(tg){return fTags.includes(tg);}))return false;
    if(fPkg!=="all"&&a.package!==fPkg)return false;
    if(fTender!=="all"&&a.tenderRef!==fTender)return false;
    if(fContractor!=="all"&&a.contractorRef!==fContractor)return false;
    if(fCC!=="all"){var ccs=getAllCCs(a.tags||[],a.package||"",a.owner||"",tagrules||{},pkgrules||{});if(!ccs.includes(fCC))return false;}
    if(fAddedBy!=="all"){
      if(fAddedBy==="__team__"){if((a.addedBy||"")==="System"||(a.addedBy||"").startsWith("Email"))return false;}
      else if(fAddedBy==="__auto__"){if((a.addedBy||"")!=="System")return false;}
      else if((a.addedBy||"")!==fAddedBy)return false;
    }
    if(preset==="blocking"&&!(a.tags||[]).includes("Blocking Point"))return false;
    if(preset==="topmgmt"&&!(a.tags||[]).includes("Top Management"))return false;
    if(preset==="overdue"&&!(a.due&&a.due<today()&&a.status!=="done"))return false;
    if(!matchScore(a))return false;
    if(q){var lq=q.toLowerCase();if(![a.text,a.owner,a.package].some(function(s){return (s||"").toLowerCase().includes(lq);}))return false;}
    return true;
  });

  if(sortBy!=="none"){
    filtered=filtered.slice().sort(function(a,b){
      var r=0;
      if(sortBy==="owner"){r=(a.owner||"").localeCompare(b.owner||"");}
      else if(sortBy==="due"){r=((a.due||"9999")<(b.due||"9999")?-1:(a.due||"9999")>(b.due||"9999")?1:0);}
      else if(sortBy==="score"){var sa=calcScore(a.importance||1,a.urgence||1);var sb=calcScore(b.importance||1,b.urgence||1);r=sa-sb;}
      else if(sortBy==="tender"){var ta=(tenders||[]).find(function(t){return t.id===a.tenderRef;});var tb=(tenders||[]).find(function(t){return t.id===b.tenderRef;});r=((ta?ta.title:"")).localeCompare((tb?tb.title:""));}
      else if(sortBy==="status"){r=(a.status||"").localeCompare(b.status||"");}
      else if(sortBy==="package"){r=(a.package||"").localeCompare(b.package||"");}
      return sortDir==="asc"?r:-r;
    });
  }

  function toggleSort(col){
    if(sortBy===col){setSortDir(function(d){return d==="asc"?"desc":"asc";});}
    else{setSortBy(col);setSortDir("asc");}
  }
  function sortIcon(col){if(sortBy!==col)return " ↕";return sortDir==="asc"?" ↑":" ↓";}

  function updateField(a,field,val){
    if(a._source==="task"){
      saveTasks((tasks||[]).map(function(t){if(t.id!==a.id)return t;var u=Object.assign({},t);u[field]=val;return u;}));
    } else {
      saveTrackers((trackers||[]).map(function(tr){
        if(tr.id!==a._sourceId)return tr;
        return Object.assign({},tr,{actions:(tr.actions||[]).map(function(ac){if(ac.id!==a.id)return ac;var u=Object.assign({},ac);u[field]=val;return u;})});
      }));
    }
  }
  function updateMulti(a,fields){
    if(a._source==="task"){
      saveTasks((tasks||[]).map(function(t){if(t.id!==a.id)return t;return Object.assign({},t,fields);}));
    } else {
      saveTrackers((trackers||[]).map(function(tr){
        if(tr.id!==a._sourceId)return tr;
        return Object.assign({},tr,{actions:(tr.actions||[]).map(function(ac){if(ac.id!==a.id)return ac;return Object.assign({},ac,fields);})});
      }));
    }
  }

  // ---- Bulk edit -------------------------------------------------------
  function toggleSel(id){setSelIds(function(prev){return prev.includes(id)?prev.filter(function(x){return x!==id;}):[...prev,id];});}
  function clearSel(){setSelIds([]);setBulkOwner("");setBulkStatus("");setBulkDue("");}
  // Applies the same field changes to every selected action, in one save per collection
  function applyBulk(fields,label){
    var sel=allActions.filter(function(a){return selIds.includes(a.id);});
    if(sel.length===0)return;
    if(!safeConfirm(label+" for "+sel.length+" action"+(sel.length!==1?"s":"")+"?"))return;
    var selTaskIds=sel.filter(function(a){return a._source==="task";}).map(function(a){return a.id;});
    var selTrackerIds=sel.filter(function(a){return a._source==="tracker";}).map(function(a){return a.id;});
    if(selTaskIds.length>0){
      saveTasks((tasks||[]).map(function(t){return selTaskIds.includes(t.id)?stampModified(Object.assign({},t,fields)):t;}));
    }
    if(selTrackerIds.length>0){
      var parentIds=sel.filter(function(a){return a._source==="tracker";}).map(function(a){return a._sourceId;});
      saveTrackers((trackers||[]).map(function(tr){
        if(parentIds.indexOf(tr.id)===-1)return tr;
        return Object.assign({},tr,{actions:(tr.actions||[]).map(function(ac){return selTrackerIds.includes(ac.id)?Object.assign({},ac,fields):ac;})});
      }));
    }
    clearSel();
  }
  function bulkDelete(){
    var sel=allActions.filter(function(a){return selIds.includes(a.id);});
    if(sel.length===0)return;
    if(!safeConfirm("Delete "+sel.length+" action"+(sel.length!==1?"s":"")+"? This cannot be undone."))return;
    var selTaskIds=sel.filter(function(a){return a._source==="task";}).map(function(a){return a.id;});
    var selTrackerIds=sel.filter(function(a){return a._source==="tracker";}).map(function(a){return a.id;});
    if(selTaskIds.length>0)saveTasks((tasks||[]).filter(function(t){return!selTaskIds.includes(t.id);}));
    if(selTrackerIds.length>0){
      var parentIds2=sel.filter(function(a){return a._source==="tracker";}).map(function(a){return a._sourceId;});
      saveTrackers((trackers||[]).map(function(tr){
        if(parentIds2.indexOf(tr.id)===-1)return tr;
        return Object.assign({},tr,{actions:(tr.actions||[]).filter(function(ac){return!selTrackerIds.includes(ac.id);})});
      }));
    }
    clearSel();
  }

  function buildEmail(){
    var now=new Date();
    var todayStr=now.toLocaleDateString("en-GB",{day:"2-digit",month:"long",year:"numeric"});
    var subject="Global Action View — "+todayStr;
    if(fOwners.length===1)subject="Actions @"+fOwners[0].split(",")[0]+" — "+todayStr;
    else if(fOwners.length>1)subject="Actions ("+fOwners.length+" owners) — "+todayStr;
    else if(fCC!=="all")subject="CC "+fCC.split(",")[0]+" Actions — "+todayStr;
    var NL=String.fromCharCode(10);
    var realActions=filtered.filter(function(a){return !a.isInfo;});
    var pendingCount=realActions.filter(function(a){return a.status!=="done";}).length;
    var doneCount=realActions.filter(function(a){return a.status==="done";}).length;

    var lines=[];
    lines.push("ACTIONS REPORT");
    lines.push(now.toLocaleDateString("en-GB",{weekday:"long",day:"2-digit",month:"long",year:"numeric"}));
    lines.push("");
    lines.push(realActions.length+" action"+(realActions.length!==1?"s":"")+" - "+doneCount+" done - "+pendingCount+" pending");
    lines.push("");

    var CAT_ORDER=["Blocking Point","Prerequisite","Top Management",...(tags||[]).filter(function(t){return t!=="Blocking Point"&&t!=="Prerequisite"&&t!=="Top Management";})];
    var groups2={};
    realActions.forEach(function(a){
      var tg=a.tags||[];
      var cat=tg.indexOf("Prerequisite")>=0?"Prerequisite":tg.indexOf("Blocking Point")>=0?"Blocking Point":(CAT_ORDER.find(function(c){return tg.indexOf(c)>=0;})||"General");
      if(!groups2[cat])groups2[cat]=[];
      groups2[cat].push(a);
    });
    var orderedCats2=[...CAT_ORDER.filter(function(c){return groups2[c];}),...(groups2["General"]?["General"]:[])];

    orderedCats2.forEach(function(cat){
      var items=groups2[cat];
      lines.push(cat.toUpperCase()+" — "+items.length+" item"+(items.length!==1?"s":""));
      lines.push("-".repeat(40));
      items.forEach(function(a){
        var isBlocking=(a.tags||[]).includes("Blocking Point");
        var mark=isBlocking?"[BLOCKING] ":"    ["+(a.status||"pending").toUpperCase()+"] ";
        var owner=a.owner?" — "+a.owner.split(",")[0]:"";
        var due="";
        if(a.due){
          var isLate=a.due<today()&&a.status!=="done";
          due=" — due "+fmtDate(a.due)+(isLate?" (late)":"");
        }
        var ccs=getAllCCs(a.tags||[],a.package||"",a.owner||"",tagrules||{},pkgrules||{});
        var ccStr=ccs.length>0?" — cc "+ccs.map(function(p){return p.split(",")[0];}).join(", "):"";
        var tr=a.tenderRef?(tenders||[]).find(function(t){return t.id===a.tenderRef;}):null;
        var trStr=tr?" — "+tr.title:"";
        lines.push(mark+a.text+owner+due+ccStr+trStr);
      });
      lines.push("");
    });

    lines.push("Generated automatically — Riviera Tower Project Pilot");
    var body=lines.join(NL);

    // Resolve recipients: owners of the filtered actions (To) + defaultCC people (Cc)
    var ownerNames=[...new Set(filtered.map(function(a){return a.owner;}).filter(Boolean))];
    var missing=[];
    var to=ownerNames.map(function(n){var em2=(peopleEmails||{})[n];if(!em2)missing.push(n);return em2;}).filter(Boolean);
    var cc=(defaultCC||[]).map(function(n){var em2=(peopleEmails||{})[n];if(!em2)missing.push(n);return em2;}).filter(Boolean);
    return{subject,body,to,cc,missing};
  }

  // Weekly team report: everything overdue + everything targeted this week (Mon-Sun), grouped by owner.
  // Ignores current screen filters on purpose — this is the full team picture for the week.
  function buildWeeklyReport(){
    var NL=String.fromCharCode(10);
    var now=new Date();
    var todayStr=today();
    var dow=now.getDay();
    var monday=new Date(now);monday.setDate(now.getDate()-(dow===0?6:dow-1));
    var sunday=new Date(monday);sunday.setDate(monday.getDate()+6);
    var mondayStr=toISO(monday);
    var sundayStr=toISO(sunday);

    var scope=allActions.filter(function(a){
      if(a.isInfo||a.status==="done")return false;
      if(!a.due)return false;
      if(a.due<todayStr)return true;               // overdue
      return a.due>=mondayStr&&a.due<=sundayStr;   // due this week
    });

    var subject="Weekly Actions — week of "+fmtDate(mondayStr);
    var lines=[];
    lines.push("WEEKLY ACTIONS REPORT");
    lines.push("Week of "+fmtDate(mondayStr)+" to "+fmtDate(sundayStr));
    lines.push("");

    var overdueList=scope.filter(function(a){return a.due<todayStr;});
    var thisWeekList=scope.filter(function(a){return a.due>=todayStr;});
    lines.push(scope.length+" action"+(scope.length!==1?"s":"")+" to close this week - "+overdueList.length+" overdue - "+thisWeekList.length+" due this week");
    lines.push("");

    // Group by owner so each person immediately finds their own lines
    var byOwner={};
    scope.forEach(function(a){
      var key=a.owner||"UNASSIGNED";
      if(!byOwner[key])byOwner[key]=[];
      byOwner[key].push(a);
    });
    var ownerKeys=Object.keys(byOwner).sort(function(a,b){
      if(a==="UNASSIGNED")return 1;
      if(b==="UNASSIGNED")return -1;
      return a.localeCompare(b);
    });

    ownerKeys.forEach(function(k){
      var items=byOwner[k].slice().sort(function(a,b){return(a.due||"").localeCompare(b.due||"");});
      var lateCount=items.filter(function(a){return a.due<todayStr;}).length;
      lines.push((k==="UNASSIGNED"?"UNASSIGNED":k.split(",")[0].toUpperCase())+" — "+items.length+" item"+(items.length!==1?"s":"")+(lateCount>0?" ("+lateCount+" overdue)":""));
      lines.push("-".repeat(40));
      items.forEach(function(a){
        var isLate=a.due<todayStr;
        var isBlocking=(a.tags||[]).includes("Blocking Point");
        var mark=isBlocking?"[BLOCKING] ":isLate?"[OVERDUE] ":"    ";
        var due=" — due "+fmtDate(a.due)+(isLate?" (late "+countWorkingDays(a.due,todayStr)+" wd)":"");
        var ctx=[];
        if(a.package)ctx.push(a.package);
        if(a.zone)ctx.push(a.zone);
        var ctxStr=ctx.length?" ["+ctx.join(" / ")+"]":"";
        lines.push(mark+a.text+due+ctxStr);
      });
      lines.push("");
    });

    lines.push("Generated automatically — Riviera Tower Project Pilot");
    var body=lines.join(NL);

    // Recipients: every owner appearing in the report + default CC
    var ownerNames2=ownerKeys.filter(function(k){return k!=="UNASSIGNED";});
    var missing2=[];
    var to2=ownerNames2.map(function(n){var em2=(peopleEmails||{})[n];if(!em2)missing2.push(n);return em2;}).filter(Boolean);
    var cc2=(defaultCC||[]).map(function(n){var em2=(peopleEmails||{})[n];if(!em2)missing2.push(n);return em2;}).filter(Boolean);
    return{subject:subject,body:body,to:to2,cc:cc2,missing:missing2};
  }

  var pending=filtered.filter(function(a){return a.status==="pending";}).length;
  var inprog=filtered.filter(function(a){return a.status==="in progress";}).length;
  var done=allActions.filter(function(a){return a.status==="done";}).length;

  // Filters held in the panel: counted on its button and listed when it is closed.
  var advLabels=[];
  if(fPkg!=="all")advLabels.push("Department: "+fPkg);
  if(fTender!=="all"){var _ftd=(tenders||[]).find(function(t){return t.id===fTender;});advLabels.push("Package: "+(_ftd?_ftd.title:"?"));}
  if(fContractor!=="all"){var _fc=(contractors||[]).find(function(c){return c.id===fContractor;});advLabels.push("Subcontractor: "+(_fc?_fc.name:"?"));}
  if(fCC!=="all")advLabels.push("CC: "+fCC.split(",")[0]);
  if(fScore!=="all")advLabels.push("Score: "+fScore);
  if(fAddedBy!=="all")advLabels.push("Added by: "+(fAddedBy==="__team__"?"team":fAddedBy==="__auto__"?"auto":fAddedBy.split(",")[0]));
  fOwners.forEach(function(o){advLabels.push("Owner: "+o.split(",")[0]);});
  fTags.forEach(function(t){advLabels.push("Tag: "+t);});
  var advCount=advLabels.length;
  var anyFilter=advCount>0||fStatus!=="all"||!!q||!!preset;
  function resetFilters(){setFStatus("all");setFOwners([]);setFTags([]);setFPkg("all");setFTender("all");setFContractor("all");setFCC("all");setFScore("all");setQ("");setPreset("");setFAddedBy("all");}

  return <div>
    {showDupes&&<DuplicateFinder tasks={tasks} saveTasks={saveTasks} tenders={tenders}
      canDelete={isAppAdmin(currentUser||(window._currentUser?window._currentUser.name:""))}
      onClose={function(){setShowDupes(false);}}/>}
    <div className="page-hdr">
      <div>
        <div className="page-title">Actions</div>
        <div className="page-sub">{filtered.length} actions · {pending} pending · {inprog} in progress · {done} done (hidden — filter by status to view)</div>
      </div>
      <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
        {(function(){
          var dupes=findDuplicateActions(tasks,0.45).length;
          return <button className={"btn"+(dupes>0?" btn-danger":"")} onClick={function(){setShowDupes(true);}}
            title="Find open actions that look like the same job written twice — typically procurement and the zone raising it separately">
            🔍 Duplicates{dupes>0?" ("+dupes+")":""}</button>;
        })()}
        <button className="btn" onClick={function(){setShowPoint(true);}} title="Everything one person has to do, follows, or is late on">👤 Point with…</button>
        <button className="btn btn-gold" onClick={function(){setShowWeekly(true);}}>Report for the week</button>
        {filtered.length>0&&<button className="btn btn-gold" onClick={function(){setShowEmail(true);}}>Email</button>}
      </div>
    </div>

    {showEmail&&<EmailModal em={buildEmail()} onClose={function(){setShowEmail(false);}}/>}
    {showWeekly&&<EmailModal em={buildWeeklyReport()} onClose={function(){setShowWeekly(false);}}/>}
    {showPoint&&<PersonBrief people={people} tasks={tasks} notes={notes} tenders={tenders} peopleEmails={peopleEmails} initial={fOwners.length===1?fOwners[0]:""} onClose={function(){setShowPoint(false);}}/>}

    {actionsOnly&&<div style={{marginBottom:10,padding:"8px 12px",background:"#f0f8ff",border:"1px solid #bbdefb",borderRadius:8,fontSize:12,color:"#0f5299",display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
      <span>👤 Showing <strong>your actions</strong> by default.</span>
      {fOwners.length>0&&<button className="btn btn-sm" onClick={function(){setFOwners([]);}}>Show all team actions</button>}
      {fOwners.length===0&&<button className="btn btn-sm" onClick={function(){setFOwners([currentUser]);}}>Back to my actions only</button>}
    </div>}

    {/* Filters: the everyday ones stay on one line; the rest live in a panel that opens on demand.
        The button shows how many of the panel's filters are on, so nothing is ever hidden silently. */}
    <div className="flt-bar">
      <input type="text" value={q} onChange={function(e){setQ(e.target.value);}} placeholder="🔍 Search…" style={{width:190,padding:"5px 10px",fontSize:12}}/>
      <select value={fStatus} onChange={function(e){setFStatus(e.target.value);}} style={{width:"auto",padding:"4px 7px",fontSize:11}}>
        <option value="all">All status</option>
        {STATUS_OPTS.map(function(s){return <option key={s} value={s}>{STATUS_ICONS[s]} {s}</option>;})}
      </select>
      <span className="flt-sep"></span>
      {[
        {k:"blocking",label:"🔴 Blocking",activeBg:"#fbe6e8",activeColor:"#b3302a"},
        {k:"topmgmt",label:"👔 Top Mgmt",activeBg:"#ede7f6",activeColor:"#5e35b1"},
        {k:"overdue",label:"⚠️ Overdue",activeBg:"#fff3e0",activeColor:"#e65100"}
      ].map(function(p){
        var on=preset===p.k;
        return <button key={p.k} onClick={function(){setPreset(on?"":p.k);}} style={{padding:"3px 11px",borderRadius:20,border:"1.5px solid "+(on?p.activeColor:"#ddd"),background:on?p.activeBg:"#fff",color:on?p.activeColor:"#888",fontFamily:"inherit",fontSize:11,fontWeight:700,cursor:"pointer"}}>{p.label}</button>;
      })}
      <span className="flt-sep"></span>
      <button className={"fchip"+(filtersOpen||advCount>0?" on":"")} onClick={function(){setFiltersOpen(!filtersOpen);}}
        title="Owners, tags, department, package, subcontractor, CC, score, added by">
        ⚙ Filters{advCount>0?" · "+advCount:""} {filtersOpen?"▴":"▾"}</button>
      <button onClick={function(){setShowInfo(!showInfo);}} style={{padding:"3px 10px",borderRadius:10,border:"1.5px solid "+(showInfo?"#0f5299":"#ddd"),background:showInfo?"#f4f6f9":"#fff",color:showInfo?"#0f5299":"#aaa",fontFamily:"inherit",fontSize:11,fontWeight:700,cursor:"pointer"}}>ℹ️ Info</button>
      {anyFilter&&<button className="btn btn-sm" onClick={resetFilters}>✕ Reset all</button>}
    </div>
    {filtersOpen&&<div className="flt-panel">
      <div className="flt-row">
        <span className="flt-l">Scope</span>
        <select value={fPkg} onChange={function(e){
          var newPkg=e.target.value;
          setFPkg(newPkg);
          if(fTender!=="all"&&newPkg!=="all"){var td=(tenders||[]).find(function(t){return t.id===fTender;});if(td&&td.package!==newPkg)setFTender("all");}
          if(fContractor!=="all"&&newPkg!=="all"){var ctr=(contractors||[]).find(function(c){return c.id===fContractor;});if(ctr&&ctr.package!==newPkg&&!(ctr.contracts||[]).some(function(ct){return ct.package===newPkg;}))setFContractor("all");}
        }} style={{width:"auto",padding:"4px 7px",fontSize:11}}>
          <option value="all">All departments</option>
          {allPkgs.map(function(p){return <option key={p} value={p}>{p}</option>;})}
        </select>
        <select value={fTender} onChange={function(e){setFTender(e.target.value);}} style={{width:"auto",padding:"4px 7px",fontSize:11}}>
          <option value="all">All packages</option>
          {(tenders||[]).filter(function(t){
            if(fPkg==="all")return true;
            return t.package===fPkg;
          }).slice().sort(function(a,b){return (a.title||"").localeCompare(b.title||"");}).map(function(t){return <option key={t.id} value={t.id}>{t.title}</option>;})}
        </select>
        <select value={fContractor} onChange={function(e){setFContractor(e.target.value);}} style={{width:"auto",padding:"4px 7px",fontSize:11}}>
          <option value="all">All subcontractors</option>
          {(contractors||[]).filter(function(ctr){
            if(fPkg==="all")return true;
            return ctr.package===fPkg||(ctr.contracts||[]).some(function(ct){return ct.package===fPkg;});
          }).slice().sort(function(a,b){return (a.name||"").localeCompare(b.name||"");}).map(function(c){return <option key={c.id} value={c.id}>{c.name}</option>;})}
        </select>
        <select value={fCC} onChange={function(e){setFCC(e.target.value);}} style={{width:"auto",padding:"4px 7px",fontSize:11}}>
          <option value="all">All CC</option>
          {allCCs.map(function(p){return <option key={p} value={p}>{p.split(",")[0]}</option>;})}
        </select>
        <select value={fScore} onChange={function(e){setFScore(e.target.value);}} style={{width:"auto",padding:"4px 7px",fontSize:11}}>
          <option value="all">All scores</option>
          <option value="high">🔴 High (7-9)</option>
          <option value="mid">🟠 Medium (4-6)</option>
          <option value="low">Low (1-3)</option>
        </select>
      </div>
      <div className="flt-row">
        <span className="flt-l">Added by</span>
        <select value={fAddedBy} onChange={function(e){setFAddedBy(e.target.value);}} style={{width:"auto",padding:"4px 7px",fontSize:11}}>
          <option value="all">Everyone</option>
          <option value="__team__">✍️ Team (manual)</option>
          <option value="__auto__">🤖 Auto (System)</option>
          {[...new Set(allActions.map(function(a){return a.addedBy;}).filter(function(x){return x&&x!=="System"&&!x.startsWith("Email");}))].sort().map(function(p){return <option key={p} value={p}>{p.split(",")[0]}</option>;})}
        </select>
      </div>
      <div className="flt-row">
        <span className="flt-l">Owners</span>
        {allOwners.map(function(o){var on=fOwners.includes(o);var col=ownerColor(o);return <button key={o} onClick={function(){setFOwners(function(prev){return prev.includes(o)?prev.filter(function(x){return x!==o;}):[...prev,o];});}} style={{padding:"2px 9px",borderRadius:20,border:"1.5px solid "+(on?col.accent:"#ddd"),background:on?col.bg:"#fff",color:on?col.accent:"#aaa",fontFamily:"inherit",fontSize:11,fontWeight:700,cursor:"pointer"}}>{o.split(",")[0]}</button>;})}
      </div>
      <div className="flt-row">
        <span className="flt-l">Tags</span>
        {(tags||[]).map(function(tg){var on=fTags.includes(tg);var tc=tagColor(tg);return <button key={tg} onClick={function(){setFTags(function(prev){return prev.includes(tg)?prev.filter(function(x){return x!==tg;}):[...prev,tg];});}} style={{padding:"2px 9px",borderRadius:20,border:"1.5px solid "+(on?tc.color:"#ddd"),background:on?tc.bg:"#fff",color:on?tc.color:"#aaa",fontFamily:"inherit",fontSize:11,fontWeight:700,cursor:"pointer"}}>{tg}</button>;})}
      </div>
    </div>}
    {!filtersOpen&&advCount>0&&<div className="flt-summary">
      {advLabels.map(function(l){return <span key={l} className="flt-tag">{l}</span>;})}
      <button className="btn btn-sm" onClick={function(){setFiltersOpen(true);}}>Edit</button>
    </div>}

    {selIds.length>0&&<div style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"center",padding:"10px 14px",background:"var(--brand-deep)",borderRadius:10,marginBottom:10,position:"sticky",top:0,zIndex:40}}>
      <span style={{color:"#fff",fontWeight:700,fontSize:13}}>{selIds.length} selected</span>
      <button className="btn btn-sm" onClick={clearSel} style={{background:"transparent",color:"#bbb",border:"1px solid #444"}}>✕ Clear</button>
      <span style={{width:1,height:20,background:"#444"}}></span>

      <select value={bulkOwner} onChange={function(e){setBulkOwner(e.target.value);}} style={{padding:"4px 8px",fontSize:11,borderRadius:6,border:"none",fontFamily:"inherit",width:"auto"}}>
        <option value="">Change owner…</option>
        <option value="__none__">— Remove owner —</option>
        {(people||[]).map(function(p){return <option key={p} value={p}>{p.split(",")[0]}</option>;})}
      </select>
      {bulkOwner&&<button className="btn btn-sm btn-gold" onClick={function(){applyBulk({owner:bulkOwner==="__none__"?"":bulkOwner},"Change owner to "+(bulkOwner==="__none__"?"nobody":bulkOwner.split(",")[0]));}}>Apply</button>}

      <select value={bulkStatus} onChange={function(e){setBulkStatus(e.target.value);}} style={{padding:"4px 8px",fontSize:11,borderRadius:6,border:"none",fontFamily:"inherit",width:"auto"}}>
        <option value="">Change status…</option>
        {STATUS_OPTS.map(function(s){return <option key={s} value={s}>{STATUS_ICONS[s]} {s}</option>;})}
      </select>
      {bulkStatus&&<button className="btn btn-sm btn-gold" onClick={function(){applyBulk({status:bulkStatus,completedAt:bulkStatus==="done"?today():""},"Set status to "+bulkStatus);}}>Apply</button>}

      <input type="date" min="1990-01-01" max="2200-12-31" value={bulkDue} onChange={function(e){setBulkDue(e.target.value);}} style={{padding:"4px 8px",fontSize:11,borderRadius:6,border:"none",width:"auto"}}/>
      {bulkDue&&<button className="btn btn-sm btn-gold" onClick={function(){applyBulk({due:bulkDue},"Set due date to "+fmtDate(bulkDue));}}>Apply</button>}

      <span style={{width:1,height:20,background:"#444"}}></span>
      <button className="btn btn-sm btn-danger" onClick={bulkDelete}>Delete</button>
    </div>}

    {filtered.length===0
      ?<div className="empty"><div className="empty-ico">🔍</div><div className="empty-txt">No actions match the filters.</div></div>
      :<div style={{overflowX:"auto"}}>
        <table className="tbl tbl-cards">
          <thead><tr>
            <th style={{width:30,textAlign:"center"}}>
              <input type="checkbox"
                checked={filtered.length>0&&filtered.every(function(a){return selIds.includes(a.id);})}
                onChange={function(e){setSelIds(e.target.checked?filtered.map(function(a){return a.id;}):[]);}}
                style={{width:14,height:14,cursor:"pointer"}} title="Select all visible"/>
            </th>
            <th>Action</th>
            <th className="sortable" onClick={function(){toggleSort("status");}}>Status{sortIcon("status")}</th>
            <th className="sortable" onClick={function(){toggleSort("owner");}}>Owner{sortIcon("owner")}</th>
            <th className="sortable" onClick={function(){toggleSort("package");}}>Department{sortIcon("package")}</th>
            <th className="sortable" onClick={function(){toggleSort("due");}}>Due{sortIcon("due")}</th>
            <th className="sortable" onClick={function(){toggleSort("score");}}>Score{sortIcon("score")}</th>
            <th>Source</th>
            <th className="sortable" onClick={function(){toggleSort("tender");}}>Package{sortIcon("tender")}</th>
          </tr></thead>
          <tbody>{filtered.map(function(a,idx){
            var sc=calcScore(a.importance||1,a.urgence||1);
            var ss=scoreStyle(sc);
            var tdr=a.tenderRef?(tenders||[]).find(function(t){return t.id===a.tenderRef;}):null;
            var ctr=a.contractorRef?(contractors||[]).find(function(c){return c.id===a.contractorRef;}):null;
            var ccs=getAllCCs(a.tags||[],a.package||"",a.owner||"",tagrules||{},pkgrules||{});
            var isEdit=editId===a.id;
            var isSel=selIds.includes(a.id);
            return <tr key={a.id||idx} style={{background:isSel?"#faf9f7":isEdit?"#f8f9ff":"transparent",verticalAlign:"top"}}>
              <td style={{width:30,textAlign:"center"}} onClick={function(e){e.stopPropagation();}}>
                <input type="checkbox" checked={isSel} onChange={function(){toggleSel(a.id);}} style={{width:14,height:14,cursor:"pointer",marginTop:6}}/>
              </td>
              <td className="card-main" style={{minWidth:220}}>
                {isEdit
                  ?<div style={{display:"flex",flexDirection:"column",gap:5,padding:"4px 0"}}>
                    <textarea value={a.text||""} autoFocus onChange={function(e){updateField(a,"text",e.target.value);}} style={{width:"100%",padding:"5px 8px",border:"1.5px solid #3949ab",borderRadius:6,fontFamily:"inherit",fontSize:12,resize:"vertical",outline:"none",minHeight:50,boxSizing:"border-box"}}/>
                    <textarea value={a.note||a.details||""} onChange={function(e){updateField(a,a._source==="task"?"note":"details",e.target.value);}} placeholder="Notes..." style={{width:"100%",padding:"4px 8px",border:"1.5px solid #ddd",borderRadius:6,fontFamily:"inherit",fontSize:11,resize:"vertical",outline:"none",minHeight:30,boxSizing:"border-box"}}/>
                    <div style={{marginTop:4}}>
                      {(a.links||[]).map(function(lk,li){return <div key={li} style={{display:"flex",gap:4,marginBottom:3,alignItems:"center"}}>
                        <input type="text" value={lk.label||""} onChange={function(e){var ls=(a.links||[]).map(function(x,j){return j!==li?x:Object.assign({},x,{label:e.target.value});});updateField(a,"links",ls);}} placeholder="Label" style={{width:90,padding:"2px 5px",fontSize:10,border:"1px solid #ddd",borderRadius:4}}/>
                        <input type="url" value={lk.url||""} onChange={function(e){var ls=(a.links||[]).map(function(x,j){return j!==li?x:Object.assign({},x,{url:e.target.value});});updateField(a,"links",ls);}} placeholder="https://..." style={{flex:1,padding:"2px 5px",fontSize:10,border:"1px solid #ddd",borderRadius:4}}/>
                        <button onClick={function(){updateField(a,"links",(a.links||[]).filter(function(_,j){return j!==li;}));}} style={{background:"none",border:"none",cursor:"pointer",color:"#ddd",fontSize:11}} onMouseEnter={function(e){e.currentTarget.style.color="#b3302a";}} onMouseLeave={function(e){e.currentTarget.style.color="#ddd";}}>✕</button>
                      </div>;})}
                      <button onClick={function(){updateField(a,"links",[...(a.links||[]),{label:"",url:""}]);}} style={{fontSize:10,padding:"1px 7px",border:"1px solid #ddd",borderRadius:4,background:"#fafaf8",fontFamily:"inherit",cursor:"pointer"}}>＋ link</button>
                    </div>
                    <div style={{display:"flex",flexWrap:"wrap",gap:3}}>{(tags||[]).map(function(tg){var on=(a.tags||[]).includes(tg);var tc=tagColor(tg);return <button key={tg} onClick={function(){var cur=a.tags||[];updateField(a,"tags",on?cur.filter(function(x){return x!==tg;}):[...cur,tg]);}} style={{padding:"2px 7px",borderRadius:12,border:"1.5px solid "+(on?tc.color:"#ddd"),background:on?tc.bg:"#fff",color:on?tc.color:"#bbb",fontFamily:"inherit",fontSize:10,fontWeight:700,cursor:"pointer"}}>{tg}</button>;})}
                    </div>
                    <button className="btn btn-sm btn-pri" style={{alignSelf:"flex-start"}} onClick={function(){setEditId(null);}}>✓ Done</button>
                  </div>
                  :<div style={{cursor:"pointer"}} onClick={function(){setEditId(a.id);}}>
                    <div style={{fontWeight:500,fontSize:13,color:a.status==="done"?"#bbb":"#1a1a1a",textDecoration:a.status==="done"?"line-through":"none"}}>{a.text}</div>
                    {(a.note||a.details)&&<div style={{fontSize:11,color:"#888",fontStyle:"italic",marginTop:2}}>{a.note||a.details}</div>}
                    {(a.tags||[]).length>0&&<div style={{marginTop:3,display:"flex",gap:3,flexWrap:"wrap"}}>{(a.tags||[]).map(function(tg){return <TagChip key={tg} tag={tg}/>;})}</div>}
                    {(a.links||[]).length>0&&<div style={{marginTop:3,display:"flex",gap:4,flexWrap:"wrap"}}>{(a.links||[]).map(function(lk,li){return lk.url?<a key={li} href={lk.url} target="_blank" rel="noopener noreferrer" onClick={function(e){e.stopPropagation();}} style={{fontSize:10,color:"#3949ab",textDecoration:"none",padding:"1px 6px",borderRadius:5,background:"#f0f0ff",border:"1px solid #d0d0f0"}}>🔗 {lk.label||"link"}</a>:null;})}</div>}
                    {ccs.length>0&&<div style={{marginTop:3,display:"flex",gap:3,flexWrap:"wrap"}}>{ccs.map(function(p,i){return <span key={p} style={{fontSize:10,padding:"1px 6px",borderRadius:20,background:"#e6f2e9",color:"#1e6b3a",fontWeight:700,border:"1px solid #cfe3d5"}}>CC {p.split(",")[0]}</span>;})}</div>}
                    <div style={{fontSize:9,color:"#ddd",marginTop:2}}>✏️ click to edit</div>
                  </div>}
              </td>
              <td data-l="Status">
                <select className="btn btn-sm" value={a.status||"pending"} onChange={function(e){updateField(a,"status",e.target.value);}} style={{width:"auto",padding:"3px 6px",fontSize:10,border:"1px solid #ddd"}}>
                  {STATUS_OPTS.map(function(s){return <option key={s} value={s}>{STATUS_ICONS[s]} {s}</option>;})}
                </select>
              </td>
              <td data-l="Owner">
                {isEdit
                  ?<select value={a.owner||""} onChange={function(e){if(a._source==="task")updateMulti(a,ownerChangePatch(a,e.target.value));else updateField(a,"owner",e.target.value);}} style={{fontSize:11,padding:"3px 6px",borderRadius:5,border:"1px solid #ddd",fontFamily:"inherit"}}>
                    <OwnerOptions people={people} emptyLabel="—"/>
                  </select>
                  :<span onClick={function(e){e.stopPropagation();}}><BallChip task={a} onHandBack={a._source==="task"?function(tr){updateMulti(a,ownerChangePatch(a,tr));}:null}/></span>}
              </td>
              <td data-l="Department">
                {isEdit
                  ?<div style={{display:"flex",flexDirection:"column",gap:3}}>
                    <select value={a.package||""} onChange={function(e){updateField(a,"package",e.target.value);}} style={{fontSize:11,padding:"3px 6px",borderRadius:5,border:"1px solid #ddd",fontFamily:"inherit"}}>
                      <option value="">— package —</option>{(packages||[]).map(function(p){return <option key={p} value={p}>{p}</option>;})}
                    </select>
                    <select value={a.zone||""} onChange={function(e){updateField(a,"zone",e.target.value);}} style={{fontSize:11,padding:"3px 6px",borderRadius:5,border:"1px solid #ddd",fontFamily:"inherit",color:a.zone?"#4a4740":"inherit",fontWeight:a.zone?700:400}}>
                      <option value="">📍 — zone —</option>{(zones||[]).map(function(z){return <option key={z} value={z}>📍 {z}</option>;})}
                    </select>
                  </div>
                  :<span>{a.package&&<span className="badge" style={{background:"#f0ede6",color:"#555",fontSize:10}}>{a.package}</span>}{a.zone&&<span className="badge" style={{background:"#f2f0ec",color:"#4a4740",fontSize:10,marginLeft:3}}>📍 {a.zone}</span>}</span>}
              </td>
              <td data-l="Due" style={{whiteSpace:"nowrap"}}>
                {isEdit
                  ?<input type="date" min="1990-01-01" max="2200-12-31" value={a.due||""} onChange={function(e){updateField(a,"due",e.target.value);}} style={{fontSize:11,padding:"3px 6px",borderRadius:5,border:"1px solid #ddd"}}/>
                  :<span style={{fontSize:12,color:a.due&&a.due<today()&&a.status!=="done"?"#b3302a":"#888"}}>{fmtDate(a.due)}</span>}
              </td>
              <td data-l="Score">
                {isEdit
                  ?<div style={{display:"flex",flexDirection:"column",gap:3}}>
                    <div style={{display:"flex",gap:3}}>
                      <span style={{fontSize:10,color:"#aaa"}}>I</span>{[1,2,3].map(function(v){return <button key={v} onClick={function(){updateField(a,"importance",v);}} style={{width:20,height:20,borderRadius:3,border:"1.5px solid "+((a.importance||1)===v?"#1c1c1e":"#ddd"),background:(a.importance||1)===v?"#1c1c1e":"#fff",color:(a.importance||1)===v?"#fff":"#aaa",fontFamily:"inherit",fontSize:9,cursor:"pointer",fontWeight:700}}>{v}</button>;})}
                    </div>
                    <div style={{display:"flex",gap:3}}>
                      <span style={{fontSize:10,color:"#aaa"}}>U</span>{[1,2,3].map(function(v){return <button key={v} onClick={function(){updateField(a,"urgence",v);}} style={{width:20,height:20,borderRadius:3,border:"1.5px solid "+((a.urgence||1)===v?"#1c1c1e":"#ddd"),background:(a.urgence||1)===v?"#1c1c1e":"#fff",color:(a.urgence||1)===v?"#fff":"#aaa",fontFamily:"inherit",fontSize:9,cursor:"pointer",fontWeight:700}}>{v}</button>;})}
                    </div>
                  </div>
                  :<span>{sc>1&&<span className="chip" style={{background:ss.bg,color:ss.color,fontSize:10}}>{ss.label}</span>}</span>}
              </td>
              <td data-l="Source"><span className="badge" style={{background:"#f0ede6",color:"#666",fontSize:10}}>{a._source==="task"?"📋 Task":"📊 "+a._sourceTitle}</span></td>
              <td data-l="Package" style={{fontSize:11,color:"#888",whiteSpace:"nowrap"}}>{a._source==="tracker"?<span className="badge" style={{background:"#e8f0fe",color:"#0f5299",fontSize:10}}>📊 {a._sourceTitle}</span>:a.trackerRef?(trackers||[]).find(function(tr){return tr.id===a.trackerRef;})?<span className="badge" style={{background:"#e8f0fe",color:"#0f5299",fontSize:10}}>📊 {((trackers||[]).find(function(tr){return tr.id===a.trackerRef;})||{}).title}</span>:null:null}</td>
              <td>
                {isEdit
                  ?<select value={a.tenderRef||""} onChange={function(e){updateField(a,"tenderRef",e.target.value);}} style={{fontSize:11,padding:"3px 6px",borderRadius:5,border:"1px solid #ddd",fontFamily:"inherit"}}>
                    <option value="">—</option>{(tenders||[]).map(function(t){return <option key={t.id} value={t.id}>{t.title}</option>;})}
                  </select>
                  :<span>{tdr&&(onNavTender?<button onClick={function(e){e.stopPropagation();onNavTender(tdr.id,"global");}} style={{background:"#fff8f0",color:"#b45309",border:"1px solid #fed7aa",fontSize:10,padding:"2px 8px",borderRadius:20,fontFamily:"inherit",cursor:"pointer",fontWeight:600}}>📑 {tdr.title}</button>:<span className="badge" style={{background:"#fff8f0",color:"#b45309",border:"1px solid #fed7aa",fontSize:10}}>📑 {tdr.title}</span>)}</span>}
              </td>
              <td style={{whiteSpace:"nowrap"}}>
                <div style={{display:"flex",gap:4}}>
                  <button className="btn btn-sm" onClick={function(){setEditId(isEdit?null:a.id);}} style={{padding:"3px 7px"}}>
                    {isEdit?"✓":"✏️"}
                  </button>
                  {a._source==="task"&&<button className="btn btn-sm btn-danger" onClick={function(){saveTasks((tasks||[]).filter(function(x){return x.id!==a.id;}));}} style={{padding:"3px 7px"}}>🗑</button>}
                </div>
              </td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
  </div>;
}

function WeeklyPopup({tasks,trackers,people,tenders,contractors,saveT,saveX,onClose}){

  var now=new Date();
  var dayOfWeek=now.getDay();// 0=Sun
  var monday=new Date(now);monday.setDate(now.getDate()-(dayOfWeek===0?6:dayOfWeek-1));monday.setHours(0,0,0,0);
  var saturday=new Date(monday);saturday.setDate(monday.getDate()+5);saturday.setHours(23,59,59,999);
  var monStr=toISO(monday);
  var satStr=toISO(saturday);
  var todayStr=today();
  var weekLabel=monday.toLocaleDateString("en-GB",{day:"2-digit",month:"long"})+" – "+saturday.toLocaleDateString("en-GB",{day:"2-digit",month:"long",year:"numeric"});

  var currentUserName=window._currentUser?window._currentUser.name:"";

  var allActions=[];
  (tasks||[]).forEach(function(t){if(!t.isInfo)allActions.push(Object.assign({},t,{_src:"task"}));});
  (trackers||[]).forEach(function(tr){(tr.actions||[]).forEach(function(a){if(!a.isInfo)allActions.push(Object.assign({},a,{_src:"tracker",_trId:tr.id}));});});

  var myActions=allActions.filter(function(a){
    if(a.status==="done"||a.status==="blocked")return false;
    if(!a.due)return false;
    if(currentUserName&&a.owner!==currentUserName)return false;
    return true;
  });

  var overdue=myActions.filter(function(a){return a.due<monStr;})
    .sort(function(a,b){return calcScore(b.importance||1,b.urgence||1)-calcScore(a.importance||1,a.urgence||1);});
  var thisWeek=myActions.filter(function(a){return a.due>=monStr&&a.due<=satStr;})
    .sort(function(a,b){return a.due.localeCompare(b.due)||calcScore(b.importance||1,b.urgence||1)-calcScore(a.importance||1,a.urgence||1);});
  var upcoming=myActions.filter(function(a){return a.due>satStr;})
    .sort(function(a,b){return a.due.localeCompare(b.due);});

  function changeStatus(a,val){
    if(a._src==="task"){saveT((tasks||[]).map(function(t){return t.id!==a.id?t:Object.assign({},t,{status:val});}));}
    else{saveX((trackers||[]).map(function(tr){if(tr.id!==a._trId)return tr;return Object.assign({},tr,{actions:(tr.actions||[]).map(function(ac){return ac.id!==a.id?ac:Object.assign({},ac,{status:val});})});}));}
  }

  function ActionRow({a,showDate}){
    var sc=calcScore(a.importance||1,a.urgence||1);var ss=scoreStyle(sc);
    var ctr2=a.contractorRef?(contractors||[]).find(function(c){return c.id===a.contractorRef;}):null;
    var tdr2=a.tenderRef?(tenders||[]).find(function(t){return t.id===a.tenderRef;}):null;
    var isOverdue=a.due&&a.due<todayStr;
    return <div style={{display:"flex",gap:8,alignItems:"flex-start",padding:"7px 8px",borderRadius:7,background:isOverdue?"#fff9f9":"#fafaf8",border:"1px solid "+(isOverdue?"#fcc":"#f0ede6"),marginBottom:4}}>
      <select value={a.status||"pending"} onChange={function(e){changeStatus(a,e.target.value);}} style={{fontSize:10,padding:"2px 3px",border:"1px solid #e0ddd8",borderRadius:5,fontFamily:"inherit",cursor:"pointer",flexShrink:0,width:90}}>
        {STATUS_OPTS.map(function(s){return <option key={s} value={s}>{STATUS_ICONS[s]} {s}</option>;})}
      </select>
      <div style={{flex:1,minWidth:0}}>
        <div style={{fontSize:12,fontWeight:500,color:"#1a1a1a",lineHeight:1.3,marginBottom:2}}>{a.text}</div>
        <div style={{display:"flex",gap:4,flexWrap:"wrap",alignItems:"center"}}>
          {showDate&&<span style={{fontSize:10,fontWeight:700,color:isOverdue?"#b3302a":"#b35c00"}}>📅 {fmtDate(a.due)}{isOverdue?" ⚠️":""}</span>}
          {a.package&&<span style={{fontSize:9,padding:"1px 5px",borderRadius:5,background:"#f0ede6",color:"#666"}}>{a.package}</span>}
          {tdr2&&<span style={{fontSize:9,padding:"1px 5px",borderRadius:5,background:"#fff8f0",color:"#b45309"}}>📑 {tdr2.title}</span>}
          {ctr2&&<span style={{fontSize:9,padding:"1px 5px",borderRadius:5,background:"#e8f0fe",color:"#0f5299"}}>🤝 {ctr2.name}</span>}
          {sc>1&&<span style={{fontSize:9,padding:"1px 5px",borderRadius:5,background:ss.bg,color:ss.color,fontWeight:700}}>{sc}</span>}
        </div>
      </div>
    </div>;
  }

  function Section({label,color,items,showDate}){
    if(items.length===0)return null;
    return <div style={{marginBottom:16}}>
      <div style={{fontWeight:800,fontSize:11,color:color,textTransform:"uppercase",letterSpacing:".6px",marginBottom:6,paddingBottom:4,borderBottom:"2px solid "+color,display:"flex",justifyContent:"space-between"}}>
        <span>{label}</span><span style={{fontWeight:400,color:"#aaa",fontSize:10}}>({items.length})</span>
      </div>
      {items.map(function(a){return <ActionRow key={a.id} a={a} showDate={showDate}/>;} )}
    </div>;
  }

  return <div className="overlay" style={{zIndex:700}} onClick={function(e){if(e.target===e.currentTarget)onClose();}}>
    <div style={{background:"#fff",borderRadius:16,width:"88vw",maxWidth:580,maxHeight:"88vh",display:"flex",flexDirection:"column",boxShadow:"0 12px 48px rgba(0,0,0,.2)"}}>
      <div style={{background:"#1c1c1e",borderRadius:"16px 16px 0 0",padding:"14px 20px",display:"flex",alignItems:"center",justifyContent:"space-between",flexShrink:0}}>
        <div>
          <div style={{fontWeight:700,fontFamily:"var(--font-display)",fontSize:15,color:"#f97316",letterSpacing:"1px"}}>📋 My Week</div>
          <div style={{fontSize:11,color:"#888",marginTop:2}}>{weekLabel} · {currentUserName||"All users"}</div>
        </div>
        <button onClick={onClose} style={{background:"none",border:"none",fontSize:22,cursor:"pointer",color:"#888",lineHeight:1,padding:"0 4px"}}>×</button>
      </div>
      <div style={{flex:1,overflowY:"auto",padding:"16px 20px"}}>
        {myActions.length===0
          ?<div style={{textAlign:"center",padding:"32px 0",color:"#bbb"}}>
            <div style={{fontSize:40,marginBottom:8}}>✅</div>
            <div style={{fontSize:14}}>No scheduled actions for this week!</div>
            {!currentUserName&&<div style={{fontSize:12,color:"#aaa",marginTop:4}}>Log in to see your personal actions.</div>}
          </div>
          :<div>
            <Section label="⚠️ Overdue" color="#b3302a" items={overdue} showDate={true}/>
            <Section label={"This week ("+monStr.slice(5).replace("-","/")+"-"+satStr.slice(5).replace("-","/")+")"}color="#b35c00" items={thisWeek} showDate={true}/>
            <Section label="Upcoming" color="#aaa" items={upcoming} showDate={true}/>
          </div>}
      </div>
      <div style={{padding:"10px 20px",borderTop:"1px solid #f0ede6",display:"flex",justifyContent:"flex-end",flexShrink:0}}>
        <button className="btn btn-pri" onClick={onClose}>Close</button>
      </div>
    </div>
  </div>;
}

function simpleHash(str){
  var hash=0;
  for(var i=0;i<str.length;i++){hash=((hash<<5)-hash)+str.charCodeAt(i);hash|=0;}
  return Math.abs(hash).toString(36);
}

function UserLogin({people,onLogin}){
  const [step,setStep]=useState("pick");
  const [selName,setSelName]=useState("");
  const [pin,setPin]=useState("");
  const [newPin,setNewPin]=useState("");
  const [newPin2,setNewPin2]=useState("");
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(false);
  const [pins,setPins]=useState({});
  const [pinsOk,setPinsOk]=useState(false);   // the PIN list was really read (not a failed read)

  useEffect(function(){

    if(window._db){
      window._db.get(KEYS_PINS).then(function(data){
        if(data)setPins(data);
        if(!_dbReadFailed(KEYS_PINS))setPinsOk(true);
      }).catch(function(){});
    }
  },[]);

  // The PIN list is one document: read it again and add this PIN to the server copy, so a list
  // that failed to load is never written back with a single PIN in it.
  function savePinToDb(name,pinVal,done){
    if(!window._db){done(false);return;}
    window._db.get(KEYS_PINS).then(function(cur){
      if(_dbReadFailed(KEYS_PINS)){done(false);return;}
      var updated=Object.assign({},cur||{});
      updated[name]=simpleHash(name+pinVal);
      setPins(updated);
      return window._db.set(KEYS_PINS,updated).then(function(){done(true);});
    }).catch(function(){done(false);});
  }

  function pickPerson(name){
    if(!pinsOk){safeAlert("The PINs are not loaded yet (or the server cannot be reached). Wait a second and try again; if it persists, check the connection and reload.");return;}
    setSelName(name);setError("");setPin("");
    if(pins[name]){setStep("pin");}
    else{setStep("newpin");}
  }

  function checkPin(pinVal){
    var hashed=simpleHash(selName+pinVal);
    if(hashed===pins[selName]){
      window._currentUser={name:selName};
      try{localStorage.setItem("pp_current_user",selName);}catch(e){}
      onLogin(selName);
    } else {
      setError("Wrong PIN. Try again.");
      setPin("");
    }
  }

  function handlePinDigit(k){
    if(k==="⌫"){setPin(function(p){return p.slice(0,-1);});setError("");return;}
    if(k===""||pin.length>=4)return;
    var np=pin+k;
    setPin(np);
    if(np.length===4){setTimeout(function(){checkPin(np);},100);}
  }

  function setNewPinFn(){
    if(newPin.length!==4||!/^[0-9]{4}$/.test(newPin)){setError("PIN must be 4 digits.");return;}
    if(newPin!==newPin2){setError("PINs do not match.");return;}
    setLoading(true);
    savePinToDb(selName,newPin,function(ok){
      setLoading(false);
      if(!ok){setError("The PIN could not be saved (no connection to the server). Check the connection and try again.");return;}
      window._currentUser={name:selName};
      try{localStorage.setItem("pp_current_user",selName);}catch(e){}
      onLogin(selName);
    });
  }

  return <div style={{minHeight:"100vh",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",background:"linear-gradient(160deg,#0f2945 0%,#173b63 60%,#21508a 100%)"}}>
    <div style={{marginBottom:24,textAlign:"center"}}>
      <div style={{width:52,height:52,borderRadius:13,background:"#c9a84c",color:"#0f2945",display:"flex",alignItems:"center",justifyContent:"center",fontFamily:"var(--font-display)",fontWeight:700,fontSize:21,margin:"0 auto 12px",boxShadow:"0 4px 14px rgba(0,0,0,.3)"}}>RT</div>
      <div style={{fontWeight:700,color:"#fff",fontSize:20,letterSpacing:"2px",fontFamily:"var(--font-display)",marginBottom:2}}>RIVIERA TOWER TRACKER</div>
      <div style={{fontWeight:700,color:"#c9a84c",fontSize:13,letterSpacing:"1.5px",fontFamily:"var(--font-display)"}}>MAGIC TEAM</div>
    </div>
    <div style={{background:"#fff",borderRadius:16,padding:"28px 32px",width:340,boxShadow:"0 20px 60px rgba(0,0,0,.5)"}}>
      {step==="pick"&&<div>
        <div style={{fontWeight:700,fontFamily:"var(--font-display)",fontSize:18,marginBottom:4}}>Who are you?</div>
        <div style={{fontSize:12,color:"#888",marginBottom:18}}>Select your name to continue</div>
        <div style={{display:"flex",flexDirection:"column",gap:6,maxHeight:340,overflowY:"auto"}}>
          {(function(){
            // everyone with a PIN is listed too, so nobody is locked out if the people list is damaged
            var list=(people||[]).slice();
            Object.keys(pins||{}).forEach(function(n){if(!list.some(function(x){return _normName(x)===_normName(n);}))list.push(n);});
            return list;})().sort().map(function(p){var shortName=p.split(",")[0];return <button key={p} onClick={function(){pickPerson(p);}} style={{padding:"10px 14px",borderRadius:8,border:"1.5px solid #e8e6df",background:"#fafaf8",fontFamily:"inherit",fontSize:13,fontWeight:500,cursor:"pointer",textAlign:"left",display:"flex",alignItems:"center",gap:8}} onMouseEnter={function(e){e.currentTarget.style.borderColor="#c9a84c";e.currentTarget.style.background="#fffbf0";}} onMouseLeave={function(e){e.currentTarget.style.borderColor="#e8e6df";e.currentTarget.style.background="#fafaf8";}}>
            <span style={{width:28,height:28,borderRadius:"50%",background:"#f0ede6",display:"inline-flex",alignItems:"center",justifyContent:"center",fontSize:12,fontWeight:700,flexShrink:0}}>{shortName[0]}</span>
            {shortName}
            {pins[p]?<span style={{marginLeft:"auto",fontSize:10,color:"#aaa"}}>🔒 PIN set</span>:<span style={{marginLeft:"auto",fontSize:10,color:"#c9a84c",fontWeight:600}}>new</span>}
          </button>;})}
        </div>
      </div>}

      {step==="pin"&&<div>
        <div style={{fontWeight:700,fontFamily:"var(--font-display)",fontSize:18,marginBottom:2}}>Hello, {selName.split(",")[0]}</div>
        <div style={{fontSize:12,color:"#888",marginBottom:18}}>Enter your 4-digit PIN</div>
        {error&&<div style={{padding:"6px 10px",background:"#fbe6e8",borderRadius:7,color:"#b3302a",fontSize:12,marginBottom:12}}>{error}</div>}
        <div style={{display:"flex",gap:10,justifyContent:"center",marginBottom:20}}>
          {[0,1,2,3].map(function(i){return <div key={i} style={{width:44,height:52,border:"2px solid "+(pin.length>i?"#c9a84c":"#e8e6df"),borderRadius:8,display:"flex",alignItems:"center",justifyContent:"center",fontSize:24,color:"#1c1c1e"}}>{pin[i]?"●":""}</div>;} )}
        </div>
        <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:8,marginBottom:12}}>
          {[1,2,3,4,5,6,7,8,9,"",0,"⌫"].map(function(k,i){return <button key={i} onClick={function(){handlePinDigit(String(k));}} disabled={k===""} style={{padding:"13px",borderRadius:8,border:"1.5px solid "+(k===""?"transparent":"#e8e6df"),background:k===""?"transparent":"#fafaf8",fontFamily:"inherit",fontSize:17,fontWeight:600,cursor:k===""?"default":"pointer",color:"#1c1c1e",opacity:k===""?0:1}}>{k}</button>;})}
        </div>
        <button onClick={function(){setStep("pick");setPin("");setError("");}} style={{background:"none",border:"none",color:"#888",cursor:"pointer",fontSize:12,fontFamily:"inherit",width:"100%",textAlign:"center"}}>← Back</button>
      </div>}

      {step==="newpin"&&<div>
        <div style={{fontWeight:700,fontFamily:"var(--font-display)",fontSize:18,marginBottom:2}}>Hi, {selName.split(",")[0]}!</div>
        <div style={{fontSize:12,color:"#888",marginBottom:16}}>First time? Choose your PIN</div>
        <div style={{padding:"8px 12px",background:"#e6f2e9",borderRadius:7,fontSize:11,color:"#1e6b3a",marginBottom:12}}>Your PIN will be stored securely and required next time.</div>
        {error&&<div style={{padding:"6px 10px",background:"#fbe6e8",borderRadius:7,color:"#b3302a",fontSize:12,marginBottom:10}}>{error}</div>}
        <div className="fg" style={{marginBottom:10}}>
          <label>Choose PIN (4 digits)</label>
          <input type="password" maxLength={4} value={newPin} onChange={function(e){setNewPin(e.target.value.replace(/[^0-9]/g,""));}} placeholder="••••" style={{fontSize:22,letterSpacing:10,textAlign:"center"}}/>
        </div>
        <div className="fg" style={{marginBottom:16}}>
          <label>Confirm PIN</label>
          <input type="password" maxLength={4} value={newPin2} onChange={function(e){setNewPin2(e.target.value.replace(/[^0-9]/g,""));}} placeholder="••••" style={{fontSize:22,letterSpacing:10,textAlign:"center"}} onKeyDown={function(e){if(e.key==="Enter")setNewPinFn();}}/>
        </div>
        <button className="btn btn-pri" onClick={setNewPinFn} disabled={loading} style={{width:"100%",justifyContent:"center",padding:"10px"}}>{loading?"Saving...":"Set PIN & Continue"}</button>
        <button onClick={function(){setStep("pick");setNewPin("");setNewPin2("");setError("");}} style={{background:"none",border:"none",color:"#888",cursor:"pointer",fontSize:12,fontFamily:"inherit",width:"100%",textAlign:"center",marginTop:8}}>← Back</button>
      </div>}
    </div>
    <div style={{marginTop:12,fontSize:11,color:"#555",textAlign:"center"}}>PINs are stored securely in the shared database.<br/>Only you know your PIN.</div>
  </div>;
}

function MyProcurementView({myPkgs,myTenders,tenders,tasks,onNavTender}){
  var grouped=myPkgs.map(function(pkg){
    var pkgTenders=myTenders.filter(function(t){return t.package===pkg;});
    var openActions=(tasks||[]).filter(function(t){return t.package===pkg&&t.status!=="done"&&!t.isInfo;}).length;
    return{pkg:pkg,tenders:pkgTenders,openActions:openActions};
  });
  var orphanTenders=myTenders.filter(function(t){return!myPkgs.includes(t.package);});

  return <div>
    <div className="page-hdr">
      <div>
        <div className="page-title">My Procurement</div>
        <div className="page-sub">Tenders and packages assigned to you</div>
      </div>
    </div>

    {grouped.length===0&&orphanTenders.length===0&&<div className="empty"><div className="empty-ico">📦</div><div className="empty-txt">No packages or tenders are assigned to you yet. Ask your project manager to set you as owner, or grant you package access in Settings → Access.</div></div>}

    {grouped.map(function(g){
      return <div key={g.pkg} className="card" style={{marginBottom:10}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:8}}>
          <div style={{fontWeight:700,fontSize:14}}>{g.pkg}</div>
          {g.openActions>0&&<span className="badge" style={{background:"#1c1c1e",color:"#fff"}}>{g.openActions} open action{g.openActions!==1?"s":""}</span>}
        </div>
        {g.tenders.length===0
          ?<div style={{fontSize:12,color:"#bbb"}}>No tenders yet in this package.</div>
          :<div style={{display:"flex",flexDirection:"column",gap:6}}>
            {g.tenders.map(function(t){
              return <div key={t.id} onClick={function(){if(onNavTender)onNavTender(t.id,"myprocurement");}} style={{padding:"8px 12px",borderRadius:8,border:"1px solid #e8e6df",cursor:"pointer",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                <span style={{fontSize:13,fontWeight:600}}>📑 {t.title}</span>
                <span style={{fontSize:11,color:"#aaa"}}>›</span>
              </div>;
            })}
          </div>}
      </div>;
    })}

    {orphanTenders.length>0&&<div className="card" style={{marginBottom:10}}>
      <div style={{fontWeight:700,fontSize:14,marginBottom:8}}>Other tenders you own</div>
      <div style={{display:"flex",flexDirection:"column",gap:6}}>
        {orphanTenders.map(function(t){
          return <div key={t.id} onClick={function(){if(onNavTender)onNavTender(t.id,"myprocurement");}} style={{padding:"8px 12px",borderRadius:8,border:"1px solid #e8e6df",cursor:"pointer",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
            <span style={{fontSize:13,fontWeight:600}}>📑 {t.title}{t.package?" ("+t.package+")":""}</span>
            <span style={{fontSize:11,color:"#aaa"}}>›</span>
          </div>;
        })}
      </div>
    </div>}
  </div>;
}

function DocumentsView({tasks,tenders,contractors,packages,people,saveTasks,onNavTender,memory,setMemory}){
  var mem=memory||{};
  const [fTender,setFTender]=useState(mem.fTender||"all");
  const [fPkg,setFPkg]=useState(mem.fPkg||"all");
  const [fOwner,setFOwner]=useState(mem.fOwner||"all");
  const [fStage,setFStage]=useState(mem.fStage||"all");
  const [fStatus,setFStatus]=useState(mem.fStatus||"overdue");
  useEffect(function(){if(setMemory)setMemory({fTender:fTender,fPkg:fPkg,fOwner:fOwner,fStage:fStage,fStatus:fStatus});},[fTender,fPkg,fOwner,fStage,fStatus]);

  var STAGES=[
    {key:"rfi",label:"RFI",color:"#b45309",bg:"#fff8f0"},
    {key:"fcr",label:"FCR",color:"#8d6e63",bg:"#efebe9"},
    {key:"contract_acc",label:"Contract ACC",color:"#0f5299",bg:"#e8f0fe"},
    {key:"contract_aconex",label:"Contract ACONEX",color:"#4a4740",bg:"#f2f0ec"},
    {key:"acc",label:"Tender ACC",color:"#0f5299",bg:"#dce8ff"},
    {key:"itp",label:"ITP",color:"#1e6b3a",bg:"#e6f2e9"},
    {key:"wms",label:"WMS",color:"#00838f",bg:"#e0f7fa"},
    {key:"mss",label:"MSS",color:"#0f5299",bg:"#f4f6f9"},
    {key:"mar",label:"MAR",color:"#6a1b9a",bg:"#f2f0ec"},
    {key:"sd_approval",label:"SD",color:"#00695c",bg:"#e0f2f1"}
  ];

  var docs=buildTrackedDocs(tasks,tenders,contractors);
  var todayStr=today();

  var filtered=docs.filter(function(d){
    if(fTender!=="all"&&d.tenderRef!==fTender)return false;
    if(fPkg!=="all"&&d.package!==fPkg)return false;
    if(fOwner!=="all"&&d.owner!==fOwner)return false;
    if(fStage!=="all"&&d.stage!==fStage)return false;
    if(fStatus==="overdue"&&!d.overdue)return false;
    if(fStatus==="ok"&&d.overdue)return false;
    return true;
  }).sort(function(a,b){
    if(a.overdue&&!b.overdue)return -1;
    if(!a.overdue&&b.overdue)return 1;
    return (b.daysOverdue-a.daysOverdue)||(a.dueDate||"").localeCompare(b.dueDate||"");
  });

  var overdueCount=docs.filter(function(d){return d.overdue;}).length;

  return <div>
    <div className="page-hdr">
      <div>
        <div className="page-title">Overdue</div>
        <div className="page-sub">Overdue submissions by client — RFI, FCR, ACC/ACONEX, MAR, MSS, ITP, WMS, SD</div>
      </div>
      {overdueCount>0&&<div style={{padding:"8px 16px",background:"#fbe6e8",border:"1.5px solid #f5c6cb",borderRadius:10,color:"#b3302a",fontWeight:700,fontSize:13}}>
        ⚠️ {overdueCount} overdue
      </div>}
    </div>

    <div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:16,alignItems:"center"}}>
      <select value={fStatus} onChange={function(e){setFStatus(e.target.value);}} style={{padding:"5px 10px",fontSize:12,border:"1.5px solid "+(fStatus==="overdue"?"#b3302a":"#e8e6df"),borderRadius:8,fontFamily:"inherit",color:fStatus==="overdue"?"#b3302a":"#555",fontWeight:fStatus==="overdue"?700:400,background:fStatus==="overdue"?"#fbe6e8":"#fff"}}>
        <option value="overdue">⚠️ Overdue only</option>
        <option value="all">All documents</option>
        <option value="ok">On track</option>
      </select>
      <select value={fStage} onChange={function(e){setFStage(e.target.value);}} style={{width:"auto",padding:"5px 10px",fontSize:12,border:"1px solid #e8e6df",borderRadius:8,fontFamily:"inherit"}}>
        <option value="all">All stages</option>
        {STAGES.map(function(s){return <option key={s.key} value={s.key}>{s.label}</option>;})}
      </select>
      <select value={fPkg} onChange={function(e){setFPkg(e.target.value);}} style={{width:"auto",padding:"5px 10px",fontSize:12,border:"1px solid #e8e6df",borderRadius:8,fontFamily:"inherit"}}>
        <option value="all">All departments</option>
        {(packages||[]).map(function(p){return <option key={p} value={p}>{p}</option>;})}
      </select>
      <select value={fTender} onChange={function(e){setFTender(e.target.value);}} style={{width:"auto",padding:"5px 10px",fontSize:12,border:"1px solid #e8e6df",borderRadius:8,fontFamily:"inherit"}}>
        <option value="all">All packages</option>
        {(tenders||[]).slice().sort(function(a,b){return (a.title||"").localeCompare(b.title||"");}).map(function(t){return <option key={t.id} value={t.id}>{t.title}</option>;})}
      </select>
      <select value={fOwner} onChange={function(e){setFOwner(e.target.value);}} style={{width:"auto",padding:"5px 10px",fontSize:12,border:"1px solid #e8e6df",borderRadius:8,fontFamily:"inherit"}}>
        <option value="all">All owners</option>
        {(people||[]).map(function(p){return <option key={p} value={p}>{p.split(",")[0]}</option>;})}
      </select>
      {(fTender!=="all"||fPkg!=="all"||fOwner!=="all"||fStage!=="all"||fStatus!=="overdue")&&
        <button className="btn btn-sm" onClick={function(){setFTender("all");setFPkg("all");setFOwner("all");setFStage("all");setFStatus("overdue");}}>✕ Reset</button>}
    </div>

    {filtered.length===0
      ?<div className="empty"><div className="empty-ico">✅</div><div className="empty-txt">{fStatus==="overdue"?"No overdue documents!":"No documents matching filters."}</div></div>
      :<div>

        <div style={{display:"flex",gap:8,marginBottom:14,flexWrap:"wrap"}}>
          {STAGES.map(function(s){
            var cnt=docs.filter(function(d){return d.stage===s.key&&d.overdue;}).length;
            if(cnt===0)return null;
            return <div key={s.key} onClick={function(){setFStage(s.key);setFStatus("overdue");}} style={{padding:"6px 12px",borderRadius:8,background:s.bg,border:"1.5px solid "+s.color,cursor:"pointer",display:"flex",gap:6,alignItems:"center"}}>
              <span style={{fontWeight:700,fontSize:13,color:s.color}}>{cnt}</span>
              <span style={{fontSize:11,color:s.color}}>{s.label}</span>
            </div>;
          })}
        </div>

        <div style={{background:"#fff",borderRadius:12,border:"1px solid #ede9e3",overflow:"hidden"}}>
          <table className="tbl" style={{width:"100%",borderCollapse:"collapse"}}>
            <thead>
              <tr>
                <th>Stage</th>
                <th>Document / Action</th>
                <th>Tender</th>
                <th>Package</th>
                <th>Owner</th>
                <th>Target → Due (+14d)</th>
                <th>Days overdue</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(function(d){
                var stage=STAGES.find(function(s){return s.key===d.stage;})||{color:"#888",bg:"#f5f5f5",label:d.stage};
                return <tr key={d.id} style={{background:d.overdue?"#fffaf9":"#fff"}}>
                  <td><span style={{padding:"2px 8px",borderRadius:8,background:stage.bg,color:stage.color,fontWeight:700,fontSize:11}}>{stage.label}</span></td>
                  <td style={{maxWidth:300}}>
                    <div style={{fontSize:12,fontWeight:500,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",cursor:d.tenderRef?"pointer":"default",color:d.tenderRef?"#1a1a1a":"#555"}} onClick={function(){if(d.tenderRef&&onNavTender)onNavTender(d.tenderRef,"documents");}}>{d.text}</div>
                    {d.submissionDate&&<div style={{fontSize:10,color:"#aaa"}}>Submitted: {fmtDate(d.submissionDate)}</div>}
                  </td>
                  <td style={{fontSize:11,whiteSpace:"nowrap"}}>{d.tenderTitle&&d.tenderRef?<button onClick={function(){if(onNavTender)onNavTender(d.tenderRef,"documents");}} style={{background:"none",border:"none",cursor:"pointer",color:"#3949ab",fontSize:11,fontWeight:500,textDecoration:"underline",padding:0,fontFamily:"inherit"}}>{d.tenderTitle}</button>:<span style={{color:"#888"}}>{d.tenderTitle||"—"}</span>}</td>
                  <td style={{fontSize:11,color:"#888",whiteSpace:"nowrap"}}>{d.package||"—"}</td>
                  <td style={{fontSize:11,whiteSpace:"nowrap"}}>{d.owner?(d.owner.split(",")[0]):"—"}</td>
                  <td style={{whiteSpace:"nowrap"}}>
                    {d.submissionDate&&<div style={{fontSize:11,color:"#888"}}>Submittal: {fmtDate(d.submissionDate)}</div>}
                    <div style={{fontSize:11,fontWeight:d.overdue?700:400,color:d.overdue?"#b3302a":"#1e6b3a"}}>+14d: {d.dueDate?fmtDate(d.dueDate):"—"}</div>
                  </td>
                  <td style={{textAlign:"center"}}>{d.overdue?<span style={{fontWeight:700,color:"#b3302a",fontSize:12}}>+{d.daysOverdue}d</span>:<span style={{color:"#1e6b3a",fontSize:11}}>✓</span>}</td>
                  <td><span style={{fontSize:11,padding:"2px 7px",borderRadius:8,background:d.status==="done"?"#e6f2e9":"#f5f5f5",color:d.status==="done"?"#1e6b3a":"#888",fontWeight:600}}>{d.stepStatus||d.status}</span></td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>

      </div>}
  </div>;
}

function KPICurveChart({kpi,weeks}){
  if(!weeks||weeks.length===0)return <div style={{padding:20,textAlign:"center",color:"#bbb",fontSize:12}}>No date range set.</div>;
  var W=680,H=220,padL=50,padR=16,padT=14,padB=28;
  var chartW=W-padL-padR,chartH=H-padT-padB;
  var target=Number(kpi.totalTarget)||0;

  // Status, paces and finishes come from kpiPace (app-zone.js), like the tiles under the curve.
  // The week in progress is drawn only once a quantity is typed.
  var actualWeeks=weeks.filter(function(w){return w.isPast||w.typed;});
  var pace=kpiPace(kpi,weeks),projAvg=null,projLast3=null;
  function buildProjection(rate,fin){
    if(!(rate>0)||!fin)return{pts:[],finishLabel:"no finish at current rate"};
    var pts=[[pace.ref.weekIndex,pace.ref.actualCum]];
    for(var j=pace.ref.weekIndex+1;j<weeks.length&&j<=fin.index;j++)pts.push([j,Math.min(target,pace.ref.actualCum+rate*(j-pace.ref.weekIndex))]);
    return{pts:pts,finishLabel:fmtDate(fin.monday)+(fin.late?" (after the planned end)":"")};
  }
  if(pace.ref&&pace.avg>0&&pace.remaining>0){
    projAvg=buildProjection(pace.avg,pace.avgFinish);
    projLast3=buildProjection(pace.last3,pace.last3Finish);
  }

  var maxVal=Math.max(target,...weeks.map(function(w){return w.actualCum;}),
    projAvg?Math.max(0,...projAvg.pts.map(function(p){return p[1];})):0,
    projLast3?Math.max(0,...projLast3.pts.map(function(p){return p[1];})):0,1);
  function xAt(i){return padL+(weeks.length<=1?0:(chartW*i/(weeks.length-1)));}
  function yAt(v){return padT+chartH-(chartH*v/maxVal);}
  var plannedPts=weeks.map(function(w,i){return xAt(i)+","+yAt(w.plannedCum);}).join(" ");
  var actualPts=actualWeeks.map(function(w){return xAt(w.weekIndex)+","+yAt(w.actualCum);}).join(" ");
  var projAvgPts=projAvg&&projAvg.pts.length?projAvg.pts.map(function(p){return xAt(p[0])+","+yAt(p[1]);}).join(" "):"";
  var projLast3Pts=projLast3&&projLast3.pts.length?projLast3.pts.map(function(p){return xAt(p[0])+","+yAt(p[1]);}).join(" "):"";
  var gridLines=[0,0.25,0.5,0.75,1].map(function(f){return Math.round(maxVal*f);});

  return <div style={{marginBottom:14}}>
  <svg viewBox={"0 0 "+W+" "+H} style={{width:"100%",height:"auto",background:"#fafaf8",borderRadius:8,border:"1px solid #e8e6df"}}>
    {gridLines.map(function(v,i){var y=yAt(v);return <g key={i}>
      <line x1={padL} y1={y} x2={W-padR} y2={y} stroke="#e8e6df" strokeWidth="1"/>
      <text x={padL-6} y={y+3} fontSize="9" fill="#aaa" textAnchor="end">{v.toLocaleString()}</text>
    </g>;})}
    {weeks.filter(function(w,i){return i%Math.ceil(weeks.length/8||1)===0||i===weeks.length-1;}).map(function(w){
      var i=weeks.indexOf(w);
      return <text key={w.monday} x={xAt(i)} y={H-8} fontSize="8" fill="#aaa" textAnchor="middle">{fmtDate(w.monday).slice(0,5)}</text>;
    })}
    {weeks.filter(function(w,i){return i%Math.ceil(weeks.length/8||1)===0||i===weeks.length-1;}).map(function(w){
      var i=weeks.indexOf(w);
      return <text key={"pv"+w.monday} x={xAt(i)} y={yAt(w.plannedCum)-6} fontSize="8" fill="#c9a84c" textAnchor="middle">{w.plannedCum.toLocaleString()}</text>;
    })}
    <polyline points={plannedPts} fill="none" stroke="#c9a84c" strokeWidth="2" strokeDasharray="5,4"/>
    {projAvgPts&&<polyline points={projAvgPts} fill="none" stroke="#0f5299" strokeWidth="1.5" strokeDasharray="6,3" opacity="0.55"/>}
    {projLast3Pts&&<polyline points={projLast3Pts} fill="none" stroke="#4a4740" strokeWidth="1.2" strokeDasharray="2,3" opacity="0.65"/>}
    {actualPts&&<polyline points={actualPts} fill="none" stroke="#0f5299" strokeWidth="2.5"/>}
    {actualWeeks.map(function(w){return <g key={w.monday}>
      <circle cx={xAt(w.weekIndex)} cy={yAt(w.actualCum)} r="3" fill="#0f5299"/>
      <text x={xAt(w.weekIndex)} y={yAt(w.actualCum)-7} fontSize="8" fontWeight="700" fill="#0f5299" textAnchor="middle">{w.actualCum.toLocaleString()}</text>
    </g>;})}
    <line x1={padL} y1={padT} x2={padL} y2={H-padB} stroke="#ccc" strokeWidth="1"/>
    <line x1={padL} y1={H-padB} x2={W-padR} y2={H-padB} stroke="#ccc" strokeWidth="1"/>
    <g transform={"translate("+(W-160)+",10)"}>
      <line x1="0" y1="4" x2="16" y2="4" stroke="#c9a84c" strokeWidth="2" strokeDasharray="5,4"/>
      <text x="20" y="8" fontSize="9" fill="#888">Planned</text>
      <line x1="80" y1="4" x2="96" y2="4" stroke="#0f5299" strokeWidth="2.5"/>
      <text x="100" y="8" fontSize="9" fill="#888">Actual</text>
    </g>
  </svg>
  {(projAvg||projLast3)&&<div style={{display:"flex",gap:14,flexWrap:"wrap",marginTop:6,fontSize:10,color:"#888"}}>
    {projAvg&&<div><span style={{display:"inline-block",width:10,borderTop:"1.5px dashed #0f5299",marginRight:4,opacity:.7}}>&nbsp;</span>Avg to date → {projAvg.finishLabel}</div>}
    {projLast3&&<div><span style={{display:"inline-block",width:10,borderTop:"1.2px dotted #4a4740",marginRight:4,opacity:.7}}>&nbsp;</span>Last 3 wks → {projLast3.finishLabel}</div>}
  </div>}
  </div>;
}

function NewTasksPopup({tasks,tenders,contractors,onClose}){
  return <div className="overlay" style={{zIndex:800}} onClick={function(e){if(e.target===e.currentTarget)onClose();}}>
    <div style={{background:"#fff",borderRadius:16,width:480,maxWidth:"92vw",maxHeight:"80vh",display:"flex",flexDirection:"column",boxShadow:"0 16px 48px rgba(0,0,0,.25)"}}>
      <div style={{background:"#3949ab",borderRadius:"16px 16px 0 0",padding:"16px 20px",display:"flex",alignItems:"center",justifyContent:"space-between"}}>
        <div>
          <div style={{fontWeight:700,fontFamily:"var(--font-display)",fontSize:15,color:"#fff",letterSpacing:".5px"}}>🔔 New tasks assigned to you</div>
          <div style={{fontSize:11,color:"rgba(255,255,255,.6)",marginTop:2}}>Since your last visit · {tasks.length} action{tasks.length>1?"s":""}</div>
        </div>
        <button onClick={onClose} style={{background:"none",border:"none",fontSize:22,cursor:"pointer",color:"rgba(255,255,255,.6)",lineHeight:1}}>×</button>
      </div>
      <div style={{flex:1,overflowY:"auto",padding:"16px 20px"}}>
        {tasks.slice().sort(function(a,b){return calcScore(b.importance||1,b.urgence||1)-calcScore(a.importance||1,a.urgence||1);}).map(function(t){
          var sc=calcScore(t.importance||1,t.urgence||1);var ss=scoreStyle(sc);
          var tdr=t.tenderRef?(tenders||[]).find(function(x){return x.id===t.tenderRef;}):null;
          var ctr=t.contractorRef?(contractors||[]).find(function(x){return x.id===t.contractorRef;}):null;
          return <div key={t.id} style={{padding:"8px 10px",borderRadius:8,border:"1px solid #f0ede6",marginBottom:6,background:"#fafaf8"}}>
            <div style={{fontSize:12,fontWeight:500,marginBottom:3}}>{t.text}</div>
            <div style={{display:"flex",gap:5,flexWrap:"wrap",alignItems:"center"}}>
              {t.due&&<span style={{fontSize:10,color:t.due<today()?"#b3302a":"#888"}}>📅 {fmtDate(t.due)}</span>}
              {t.package&&<span className="badge" style={{background:"#f0ede6",color:"#555",fontSize:10}}>{t.package}</span>}
              {tdr&&<span style={{fontSize:10,color:"#b45309"}}>📑 {tdr.title}</span>}
              {ctr&&<span style={{fontSize:10,color:"#0f5299"}}>🤝 {ctr.name}</span>}
              {sc>1&&<span className="chip" style={{background:ss.bg,color:ss.color,fontSize:10}}>{ss.label}</span>}
              {t.addedBy&&<span style={{fontSize:9,color:"#aaa"}}>by {t.addedBy.split(",")[0]}</span>}
            </div>
          </div>;
        })}
      </div>
      <div style={{padding:"12px 20px",borderTop:"1px solid #f0ede6",display:"flex",gap:8,justifyContent:"flex-end"}}>
        <button className="btn btn-pri" onClick={onClose}>Got it 👍</button>
      </div>
    </div>
  </div>;
}

function App(){
  // A login restored from this browser must also set window._currentUser: the schedule's edit
  // rights and the "updated by" stamps read it, and they saw nobody until a fresh login.
  const [currentUser,setCurrentUser]=useState(function(){try{var u=localStorage.getItem("pp_current_user");if(u)window._currentUser={name:u};return u||null;}catch(e){return null;}});
  // "procplan" (Procurement plan) is merged into the Package view: old ids land there.
  const [view,setViewState]=useState(function(){try{var v=localStorage.getItem("pp_view")||"global";return v==="procplan"?"tenders":v;}catch(e){return "global";}});
  const viewRef0=useRef(view);
  useEffect(function(){
    try{window.history.replaceState({ppView:viewRef0.current},"");}catch(e){}
    function onPop(e){var v=e&&e.state&&e.state.ppView;if(v)setView(v,true);}
    window.addEventListener("popstate",onPop);
    return function(){window.removeEventListener("popstate",onPop);};
  },[]);
  // Every change of view is also a browser history step: the browser's / mouse's Back button
  // returns to the previous view (popstate below), e.g. Materials → the Package list.
  function setView(v,fromHistory){
    if(v==="procplan")v="tenders";
    var cur=viewRef0.current;
    if(!fromHistory&&v!==cur){
      try{window.history.pushState({ppView:v},"");}catch(e){}
      // Leaving the Package list (or a Package sheet) for another view: "↩ Back" banner there.
      if(cur==="tenders"&&!backSkip.current)noteBackNav(cur,"");
    }
    viewRef0.current=v;
    setViewState(v);try{localStorage.setItem("pp_view",v);}catch(e){}navLastNote(v);
  }
  const [jumpOwner,setJumpOwner]=useState(null);
  window._navToTender=navToTender;
  const [newTasksPopup,setNewTasksPopup]=useState(null);

  const [viewMemory,setViewMemory]=useState({});
  function memoryFor(key){return viewMemory[key]||{};}
  function setMemoryFor(key,patch){setViewMemory(function(prev){return Object.assign({},prev,{[key]:Object.assign({},prev[key]||{},patch)});});}
  const [jumpTender,setJumpTender]=useState(null);
  const [jumpFrom,setJumpFrom]=useState(null);
  // "↩ Back" after a jump to the schedule from a package date (openScheduleStart): where we
  // were — the view, the package sheet or the list (TendersView keeps its own selection), the
  // scroll. Shown while in the zone view, dropped as soon as the user goes anywhere else.
  // Also set when leaving the Package list for any other view (setView): the banner shows in the
  // next view only, dropped once the user goes anywhere else (or back).
  const [backNav,setBackNav]=useState(null);
  const viewRef=useRef(view);viewRef.current=view;
  const backSkip=useRef(false);
  function noteBackNav(v,title){
    var sheet=false;try{sheet=v==="tenders"&&!!localStorage.getItem("pp_tv_selTenderId");}catch(x){}
    var c=document.querySelector(".content");
    backSkip.current=true;
    setBackNav({view:v,label:v==="tenders"?(sheet?(title||"the package"):"the Package list"):((NAV_VIEWS[v]||{}).label||v),
      scroll:c?c.scrollTop:0,winY:window.scrollY||0});
  }
  useEffect(function(){
    function onBack(e){var d=(e&&e.detail)||{};noteBackNav(viewRef.current,d.title||"");}
    window.addEventListener("pp-back-nav",onBack);
    return function(){window.removeEventListener("pp-back-nav",onBack);};
  },[]);
  // The view change that set the banner keeps it; the next one (anywhere, or back) drops it.
  useEffect(function(){
    if(backSkip.current){backSkip.current=false;return;}
    if(backNav)setBackNav(null);
  },[view]);
  function goBackNav(){
    var b=backNav;if(!b)return;
    setBackNav(null);setView(b.view);
    // put the list back where it was once it is drawn again
    [60,300,800].forEach(function(ms){setTimeout(function(){
      var c=document.querySelector(".content");if(c&&b.scroll)c.scrollTop=b.scroll;
      if(b.winY)window.scrollTo(0,b.winY);
    },ms);});
  }
  function navToTender(tenderId,fromView){setJumpTender(tenderId);setJumpFrom(fromView||view);setView("tenders");}
  function navToContractor(ctrId,fromView){setJumpFrom(fromView||view);setView("contractors");}
  const [showWeeklyPopup,setShowWeeklyPopup]=useState(function(){var now=new Date();var isMonday=now.getDay()===1;var key="pp_weekly_shown_"+now.toISOString().slice(0,10);var shown=false;try{shown=!!localStorage.getItem(key);}catch(e){}if(isMonday&&!shown){try{localStorage.setItem(key,"1");}catch(e){}return true;}return false;});
  const [loaded,setLoaded]=useState(false);
  const [syncStatus,setSyncStatus]=useState("ok");

  const [tasks,setTasks]=useState([]);
  // What this client last knew of pp_tasks, and a queue so its own writes go out one at a time.
  // Declared here, before the early "if(!loaded) return" — see React error #310.
  const tasksRef=useRef([]);
  const tasksQueue=useRef(Promise.resolve());
  useEffect(function(){tasksRef.current=tasks;},[tasks]);
  const [trackers,setTrackers]=useState([]);
  const [tenders,setTenders]=useState([]);
  // Same per-item write as pp_tasks — the start-on-site effect below runs in every open tab.
  const tendersRef=useRef([]);
  const tendersQueue=useRef(Promise.resolve());
  useEffect(function(){tendersRef.current=tenders;},[tenders]);
  // Same per-item write for the other lists several people edit at once. Only the refs are
  // declared here; the effects that keep them current sit after the states they read.
  const schedulesRef=useRef([]),schedulesQueue=useRef(Promise.resolve());
  const contractorsRef=useRef([]),contractorsQueue=useRef(Promise.resolve());
  const roomsRef=useRef([]),roomsQueue=useRef(Promise.resolve());
  const momsRef=useRef([]),momsQueue=useRef(Promise.resolve());
  const meetingsRef=useRef([]),meetingsQueue=useRef(Promise.resolve());
  const notesRef=useRef([]),notesQueue=useRef(Promise.resolve());
  const steelDocketsRef=useRef([]),steelDocketsQueue=useRef(Promise.resolve());
  const steelWbsRef=useRef([]),steelWbsQueue=useRef(Promise.resolve());
  const steelPeriodsRef=useRef([]),steelPeriodsQueue=useRef(Promise.resolve());
  const invItemsRef=useRef([]),invItemsQueue=useRef(Promise.resolve());
  const invPosRef=useRef([]),invPosQueue=useRef(Promise.resolve());
  const invDocketsRef=useRef([]),invDocketsQueue=useRef(Promise.resolve());
  const invIssuesRef=useRef([]),invIssuesQueue=useRef(Promise.resolve());
  const invCountsRef=useRef([]),invCountsQueue=useRef(Promise.resolve());
  const conTypesRef=useRef([]),conTypesQueue=useRef(Promise.resolve());
  const conWbsRef=useRef([]),conWbsQueue=useRef(Promise.resolve());
  const conPoursRef=useRef([]),conPoursQueue=useRef(Promise.resolve());
  const conCutoffsRef=useRef([]),conCutoffsQueue=useRef(Promise.resolve());
  const manpowerRef=useRef([]),manpowerQueue=useRef(Promise.resolve());
  const mpPlanRef=useRef([]),mpPlanQueue=useRef(Promise.resolve());
  const mpMetaRef=useRef([]),mpMetaQueue=useRef(Promise.resolve());
  const [contractors,setContractors]=useState([]);
  const [people,setPeople]=useState(SEED_PEOPLE);
  const [packages,setPackages]=useState(SEED_PACKAGES);
  const [tags,setTags]=useState(SEED_TAGS);
  const [tagrules,setTagrules]=useState({});
  const [pkgrules,setPkgrules]=useState({});
  const [pkgOwners,setPkgOwners]=useState({});
  function savePkgOwners(d){setPkgOwners(d);sync(KEYS.pkgowners,d);}
  // "Every task of subcontractor X in zone Y belongs to tender Z" — saves retyping the same
  // link on dozens of schedule rows.
  const [tenderRules,setTenderRules]=useState([]);
  function saveTenderRules(d){setTenderRules(d);sync(KEYS.tenderrules,d);}
  const [pkgSubcontractors,setPkgSubcontractors]=useState({});
  function savePkgSubcontractors(d){setPkgSubcontractors(d);sync(KEYS.pkgsubnames,d);}
  const [peopleEmails,setPeopleEmails]=useState({});
  function savePeopleEmails(d){setPeopleEmails(d);sync(KEYS.peopleemails,d);}
  const [defaultCC,setDefaultCC]=useState([]);
  function saveDefaultCC(d){setDefaultCC(d);sync(KEYS.defaultcc,d);}
  const [peopleAccess,setPeopleAccess]=useState({});
  function savePeopleAccess(d){setPeopleAccess(d);sync(KEYS.peopleaccess,d);}
  const [durations,setDurations]=useState({});
  function saveDurations(d){setDurations(d);window._ppDurations=d;sync(KEYS.durations,d);}
  const [zones,setZones]=useState(SEED_ZONES);
  function saveZones(d){if(_ppBlockUnloaded(KEYS.zones,"zones"))return;setZones(d);sync(KEYS.zones,d);}
  const [zoneOwners,setZoneOwners]=useState({});
  function saveZoneOwners(d){setZoneOwners(d);sync(KEYS.zoneowners,d);}
  // {list:[department names], members:{person:department}} — one object, one write
  const [departments,setDepartments]=useState({list:[],members:{}});
  function saveDepartments(d){setDepartments(d);window._ppDepts=d;sync(KEYS_DEPTS,d);}
  // Project-wide subcontractor list (Settings > Subcontractors). Names from the
  // Subcontractors tab are merged in at read time so the list stays in sync.
  const [subList,setSubList]=useState([]);
  function saveSubList(d){setSubList(d);sync(KEYS.groups,d);}
  const [subColors,setSubColors]=useState({});
  function saveSubColors(d){setSubColors(d);sync(KEYS.pkgsubcontractors,d);}
  const [rooms,setRooms]=useState([]);
  const saveRooms=d=>{setRooms(d);queuedListSave(KEYS_ROOMS,roomsRef,roomsQueue,d);};
  const [kpis,setKpis]=useState([]);
  const kpisRef=useRef([]);
  const kpisQueue=useRef(Promise.resolve());
  useEffect(function(){kpisRef.current=kpis;},[kpis]);
  const saveKpis=d=>{setKpis(d);queuedListSave(KEYS_KPIS,kpisRef,kpisQueue,d);};
  const [readiness,setReadiness]=useState([]);
  const readinessRef=useRef([]);
  const readinessQueue=useRef(Promise.resolve());
  useEffect(function(){readinessRef.current=readiness;},[readiness]);
  const saveReadiness=d=>{setReadiness(d);queuedListSave(KEYS_READINESS,readinessRef,readinessQueue,d);};
  const [meetings,setMeetings]=useState([]);
  const saveMeetings=d=>{setMeetings(d);queuedListSave(KEYS_MEETINGS,meetingsRef,meetingsQueue,d);};
  const [moms,setMoms]=useState([]);
  const saveMoms=d=>{setMoms(d);queuedListSave(KEYS_MOMS,momsRef,momsQueue,d);};
  const [notes,setNotes]=useState([]);
  const saveNotes=d=>{setNotes(d);queuedListSave(KEYS_NOTES,notesRef,notesQueue,d);};
  // Navigation state. Declared here with the other hooks: App has an early
  // "if(!loaded) return" further down, so any hook after it would be skipped on the
  // first render and appear on the next — React error #310.
  const [navPins,setNavPinsState]=useState(navPinsLoad);
  function setNavPins(v){setNavPinsState(v);try{localStorage.setItem("pp_phone_pins",JSON.stringify(v));}catch(e){}}
  const [paletteOpen,setPaletteOpen]=useState(false);
  // Ctrl+K (Cmd+K on a Mac) opens the "Go to…" search from anywhere.
  useEffect(function(){
    function onKey(e){
      if((e.ctrlKey||e.metaKey)&&!e.altKey&&!e.shiftKey&&(e.key==="k"||e.key==="K")){e.preventDefault();setPaletteOpen(function(o){return !o;});}
    }
    window.addEventListener("keydown",onKey);
    return function(){window.removeEventListener("keydown",onKey);};
  },[]);
  const [schedules,setSchedules]=useState([]);
  const saveSchedules=d=>{setSchedules(d);queuedListSave(KEYS_SCHEDULES,schedulesRef,schedulesQueue,d);};
  const [pdfGlobal,setPdfGlobal]=useState(null);
  // Quick Add sidebar open / closed: remembered in this browser (localStorage pp_sidebar_open).
  const [sidebarOpen,setSidebarOpenRaw]=useState(function(){try{return localStorage.getItem("pp_sidebar_open")!=="0";}catch(e){return true;}});
  function setSidebarOpen(v){setSidebarOpenRaw(v);try{localStorage.setItem("pp_sidebar_open",v?"1":"0");}catch(e){}}
  const [mobileQAOpen,setMobileQAOpen]=useState(false);
  const phone=usePhone();
  const [impSignal,setImpSignal]=useState(0);
  const [correspondences,setCorrespondences]=useState([]);
  const [awns,setAwns]=useState([]);
  function saveAwns(d){setAwns(d);sync(KEYS_AWN,d);}
  function saveCorrespondences(d){setCorrespondences(d);sync(KEYS_CORR,d);}
  const [userPrefs,setUserPrefs]=useState({});
  function saveUserPrefs(d){setUserPrefs(d);sync(KEYS_PREFS,d);}

  const [improvements,setImprovements]=useState([]);
  function saveImprovements(d){setImprovements(d);sync(KEYS_IMP,d);}
  useEffect(function(){schedulesRef.current=schedules;},[schedules]);
  useEffect(function(){contractorsRef.current=contractors;},[contractors]);
  useEffect(function(){roomsRef.current=rooms;},[rooms]);
  useEffect(function(){momsRef.current=moms;},[moms]);
  useEffect(function(){meetingsRef.current=meetings;},[meetings]);
  useEffect(function(){notesRef.current=notes;},[notes]);
  const [steelDockets,setSteelDockets]=useState([]);
  const [steelWbs,setSteelWbs]=useState([]);
  const [steelPeriods,setSteelPeriods]=useState([]);
  useEffect(function(){steelDocketsRef.current=steelDockets;},[steelDockets]);
  useEffect(function(){steelWbsRef.current=steelWbs;},[steelWbs]);
  useEffect(function(){steelPeriodsRef.current=steelPeriods;},[steelPeriods]);
  const saveSteelDockets=d=>{setSteelDockets(d);queuedListSave(KEYS_STEEL_DOCKETS,steelDocketsRef,steelDocketsQueue,d);};
  const saveSteelWbs=d=>{setSteelWbs(d);queuedListSave(KEYS_STEEL_WBS,steelWbsRef,steelWbsQueue,d);};
  const saveSteelPeriods=d=>{setSteelPeriods(d);queuedListSave(KEYS_STEEL_PERIODS,steelPeriodsRef,steelPeriodsQueue,d);};
  const [invItems,setInvItems]=useState([]);
  const [invPos,setInvPos]=useState([]);
  const [invDockets,setInvDockets]=useState([]);
  const [invIssues,setInvIssues]=useState([]);
  const [invCounts,setInvCounts]=useState([]);
  useEffect(function(){invItemsRef.current=invItems;},[invItems]);
  useEffect(function(){invPosRef.current=invPos;},[invPos]);
  useEffect(function(){invDocketsRef.current=invDockets;},[invDockets]);
  useEffect(function(){invIssuesRef.current=invIssues;},[invIssues]);
  useEffect(function(){invCountsRef.current=invCounts;},[invCounts]);
  const saveInvItems=d=>{setInvItems(d);queuedListSave(KEYS_INV_ITEMS,invItemsRef,invItemsQueue,d);};
  const saveInvPos=d=>{setInvPos(d);queuedListSave(KEYS_INV_POS,invPosRef,invPosQueue,d);};
  const saveInvDockets=d=>{setInvDockets(d);queuedListSave(KEYS_INV_DOCKETS,invDocketsRef,invDocketsQueue,d);};
  const saveInvIssues=d=>{setInvIssues(d);queuedListSave(KEYS_INV_ISSUES,invIssuesRef,invIssuesQueue,d);};
  const saveInvCounts=d=>{setInvCounts(d);queuedListSave(KEYS_INV_COUNTS,invCountsRef,invCountsQueue,d);};
  const [conTypes,setConTypes]=useState([]);
  const [conWbs,setConWbs]=useState([]);
  const [conPours,setConPours]=useState([]);
  const [conCutoffs,setConCutoffs]=useState([]);
  useEffect(function(){conCutoffsRef.current=conCutoffs;},[conCutoffs]);
  const saveConCutoffs=d=>{setConCutoffs(d);queuedListSave(KEYS_CON_CUTOFFS,conCutoffsRef,conCutoffsQueue,d);};
  const [manpower,setManpower]=useState([]);
  useEffect(function(){manpowerRef.current=manpower;},[manpower]);
  const saveManpower=d=>{setManpower(d);queuedListSave(KEYS_MANPOWER,manpowerRef,manpowerQueue,d);};
  const [mpPlan,setMpPlan]=useState([]);
  useEffect(function(){mpPlanRef.current=mpPlan;},[mpPlan]);
  const saveMpPlan=d=>{setMpPlan(d);queuedListSave(KEYS_MANPOWER_PLAN,mpPlanRef,mpPlanQueue,d);};
  const [mpMeta,setMpMeta]=useState([]);
  useEffect(function(){mpMetaRef.current=mpMeta;},[mpMeta]);
  const saveMpMeta=d=>{setMpMeta(d);queuedListSave(KEYS_MANPOWER_META,mpMetaRef,mpMetaQueue,d);};
  useEffect(function(){conTypesRef.current=conTypes;},[conTypes]);
  useEffect(function(){conWbsRef.current=conWbs;},[conWbs]);
  useEffect(function(){conPoursRef.current=conPours;},[conPours]);
  const saveConTypes=d=>{setConTypes(d);queuedListSave(KEYS_CON_TYPES,conTypesRef,conTypesQueue,d);};
  const saveConWbs=d=>{setConWbs(d);queuedListSave(KEYS_CON_WBS,conWbsRef,conWbsQueue,d);};
  const saveConPours=d=>{setConPours(d);queuedListSave(KEYS_CON_POURS,conPoursRef,conPoursQueue,d);};
  const [apiKey,setApiKey]=useState(function(){try{return localStorage.getItem('pp_apikey')||'';}catch(e){return '';}});
  function saveApiKey(k){setApiKey(k);try{localStorage.setItem('pp_apikey',k);}catch(e){}}

  const sync=useCallback(async(key,val)=>{
    setSyncStatus("syncing");
    try{await cloudStore.set(key,val);setSyncStatus("ok");}
    catch(e){setSyncStatus("err");}
  },[]);

  const mergeSync=useCallback(async(key,localVal,idField)=>{
    setSyncStatus("syncing");
    try{
      if(!idField){

        await cloudStore.set(key,localVal);
      } else {

        var remote=await cloudStore.get(key)||[];
        var localIds=new Set((localVal||[]).map(function(x){return x[idField];}));

        var remoteOnly=remote.filter(function(x){return !localIds.has(x[idField]);});

        var merged=[...(localVal||[]),...remoteOnly];
        await cloudStore.set(key,merged);

        if(remoteOnly.length>0){
          if(key===KEYS.tasks)setTasks(merged);
          else if(key===KEYS.trackers)setTrackers(merged);
          else if(key===KEYS.tenders)setTenders(merged);
          else if(key===KEYS.contractors)setContractors(merged);
        }
      }
      setSyncStatus("ok");
    }
    catch(e){console.error("Merge sync error",e);setSyncStatus("err");}
  },[]);

  // Per-item write for list collections: re-read the server copy, replay only what this
  // client changed (see mergeListChanges), in one Firestore transaction.
  //
  // One save at a time per key. Changes made while a save is in flight are COALESCED into the
  // next one (base = the list before the first of them, d = the latest list): ten quick edits
  // cost two transactions, not ten chained round trips — that chain was the typing latency.
  //
  // While a key has a save in flight or waiting, the live listener must not push the server's
  // copy into the screen: a transaction is not applied to the local cache before it commits,
  // so every snapshot arriving meanwhile is the OLD document and wiped what was just typed
  // (the "automatic rollbacks"), until the next snapshot put it back. Those snapshots are held;
  // once the key is idle the document is read once and applied (it then holds everybody's
  // changes, ours included).
  // A failed save is not lost silently: its changes are replayed with the next save of the key,
  // and with none pending the screen is put back on the server copy (the sync dot says "err").
  function queuedListSave(key,ref,queue,d){
    var base=ref.current||[];
    ref.current=d;
    setSyncStatus("syncing");
    var st=_ppSaves[key]||(_ppSaves[key]={busy:false,next:null,held:false});
    if(st.next)st.next.d=d;              // coalesce: keep the first base, take the latest list
    else st.next={base:base,d:d};
    if(!st.busy)runListSave(key,st);
  }
  function runListSave(key,st){
    var job=st.next;st.next=null;st.busy=true;
    var p;
    if(typeof window._dbUpdate==="function"){
      // Atomic path (index.html provides a Firestore transaction): read and write cannot be
      // separated by someone else's save. The callback may run more than once — it is pure.
      p=window._dbUpdate(key,function(raw){
        var res=mergeListChanges(job.base,job.d,_parseFirebaseVal(raw));
        if(res.noop)return undefined;
        var out=JSON.stringify(res.list);_noteDocSize(key,out);
        return out;
      });
    } else {
      p=cloudStore.get(key).then(function(remote){
        var res=mergeListChanges(job.base,job.d,remote);
        if(!res.noop)return cloudStore.set(key,res.list);
      });
    }
    p.then(function(){return true;},function(e){
      console.error("Sync error "+key,e);
      // Replay these changes with the next save: its diff starts from before them.
      if(st.next)st.next.base=job.base;
      else st.held=true;                 // nothing else to send: show the server copy again
      return false;
    }).then(function(ok){
      st.busy=false;
      if(st.next){runListSave(key,st);return;}
      setSyncStatus(ok?"ok":"err");
      if(st.held){st.held=false;refreshList(key);}
    });
  }
  // Re-read one list document and show it, unless a new save started meanwhile (it will
  // refresh again when it ends).
  function refreshList(key){
    var set=_ppListSetters[key];
    if(!set)return;
    cloudStore.get(key).then(function(v){
      if(_ppSaveBusy(key)){_ppSaves[key].held=true;return;}
      if(Array.isArray(v))set(v);
    }).catch(function(e){console.error("Refresh error "+key,e);});
  }
  // Live listener for a list document, quiet while this client is saving that key.
  function listenList(key,set){
    _ppListSetters[key]=set;
    window._dbListen(key,function(val){
      var v=_parseFirebaseVal(val);
      if(!Array.isArray(v))return;
      if(_ppSaveBusy(key)){_ppSaves[key].held=true;return;}
      set(v);
    });
  }
  const saveT=d=>{setTasks(d);queuedListSave(KEYS.tasks,tasksRef,tasksQueue,d);};
  const saveX=d=>{setTrackers(d);sync(KEYS.trackers,d);};
  const saveTenders=d=>{setTenders(d);queuedListSave(KEYS.tenders,tendersRef,tendersQueue,d);};

  // A tender's "start on site" is not typed by hand: it is the start week of the earliest
  // task linked to that tender, across every zone schedule. Kept in sync automatically.
  useEffect(function(){
    if(!schedules||!tenders||tenders.length===0)return;
    var earliest={};
    schedules.forEach(function(sc){
      (sc.rows||[]).forEach(function(r){
        if(!r.tenderRef||!r.startWeek)return;
        if(!earliest[r.tenderRef]||r.startWeek<earliest[r.tenderRef])earliest[r.tenderRef]=r.startWeek;
      });
    });
    var changed=false;
    var next=tenders.map(function(t){
      var e=earliest[t.id];
      if(!e||t.startOnSite===e)return t;
      changed=true;
      return Object.assign({},t,{startOnSite:e});
    });
    if(changed)saveTenders(next);
  },[schedules,tenders]);
  const saveContractors=d=>{setContractors(d);queuedListSave(KEYS.contractors,contractorsRef,contractorsQueue,d);};
  const savePeople=d=>{if(_ppBlockUnloaded(KEYS.people,"people"))return;setPeople(d);sync(KEYS.people,d);};
  // A start-up read failed: keep the defaults on screen, block saving that key, read it again
  // every 5 s (up to 5 min) and take the real list as soon as it comes.
  function _ppRetryRead(key,what,set){
    _ppUnloaded[key]=true;
    console.warn("Could not read "+key+" — retrying; saving "+what+" is blocked meanwhile.");
    var n=0;
    (function again(){
      setTimeout(function(){
        cloudStore.get(key).then(function(v){
          if(!_dbReadFailed(key)){delete _ppUnloaded[key];if(v)set(v);return;}
          if(++n<60)again();
        }).catch(function(){if(++n<60)again();});
      },5000);
    })();
  }
  const savePackages=d=>{setPackages(d);sync(KEYS.packages,d);};
  const saveTags=d=>{if(_ppBlockUnloaded(KEYS.tags,"tags"))return;setTags(d);sync(KEYS.tags,d);};
  const saveTagrules=d=>{setTagrules(d);sync(KEYS.tagrules,d);};
  const savePkgrules=d=>{setPkgrules(d);sync(KEYS.pkgrules,d);};

  useEffect(()=>{
    const load=async()=>{
      // These outlive the try block so the migration passes below can use the loaded data
      var loadedTasks=[],loadedRooms=[],loadedScheds=[];
      try{
        const [t,x,td,ct,p,pk,g,tr,pr,imp,corr,awn,pko,prefs,zn,rm,pkgsub,pemail,dcc,kp,pacc,mtg,zown,sched,durs]=await Promise.all([
          cloudStore.get(KEYS.tasks),cloudStore.get(KEYS.trackers),cloudStore.get(KEYS.tenders),
          cloudStore.get(KEYS.contractors),cloudStore.get(KEYS.people),cloudStore.get(KEYS.packages),
          cloudStore.get(KEYS.tags),cloudStore.get(KEYS.tagrules),cloudStore.get(KEYS.pkgrules),cloudStore.get(KEYS_IMP),cloudStore.get(KEYS_CORR),cloudStore.get(KEYS_AWN),cloudStore.get(KEYS.pkgowners),cloudStore.get(KEYS_PREFS),cloudStore.get(KEYS.zones),cloudStore.get(KEYS_ROOMS),cloudStore.get(KEYS.pkgsubcontractors),cloudStore.get(KEYS.peopleemails),cloudStore.get(KEYS.defaultcc),cloudStore.get(KEYS_KPIS),cloudStore.get(KEYS.peopleaccess),cloudStore.get(KEYS_MEETINGS),cloudStore.get(KEYS.zoneowners),cloudStore.get(KEYS_SCHEDULES),cloudStore.get(KEYS.durations)
        ]);
        loadedTasks=t||[];loadedRooms=rm||[];loadedScheds=sched||[];
        if(t){setTasks(t);}
        else{

          const oldTasks=await cloudStore.get("tasks");
          if(oldTasks&&oldTasks.length){
            const migrated=oldTasks.map(t=>newTask({id:t.id,text:t.text||"",owner:t.owner||"",package:t.package||"",status:t.status||"pending",importance:t.importance||1,urgence:t.urgence||1,due:t.due||"",note:t.note||"",tags:t.tags||[],createdAt:t.createdAt||today()}));
            setTasks(migrated);sync(KEYS.tasks,migrated);
          }
        }
        if(x){setTrackers(x);}
        else{

          const oldRecords=await cloudStore.get("records");
          const oldTrackers=await cloudStore.get("trackers");
          const migratedTrackers=[];
          if(oldRecords&&oldRecords.length){
            oldRecords.forEach(r=>{
              const actions=(r.packages||[]).flatMap(pkg=>(pkg.actions||[]).map(a=>newTrackerAction({id:a.id,text:a.text||"",owner:pkg.owner||a.owner||"",package:pkg.name||"",status:a.status||"pending",importance:a.importance||1,urgence:a.urgence||1,due:a.due||"",tags:a.tags||[],details:a.details||"",createdAt:r.date||today()})));
              migratedTrackers.push(newTracker({id:r.id,title:r.title||"Untitled",description:r.summary||"",createdAt:r.date||today(),actions}));
            });
          }
          if(oldTrackers&&oldTrackers.length){
            oldTrackers.forEach(tr=>{
              const actions=(tr.packages||[]).flatMap(pkg=>(pkg.actions||[]).map(a=>newTrackerAction({id:a.id,text:a.text||"",owner:pkg.owner||a.owner||"",package:pkg.name||"",status:a.status||"pending",importance:a.importance||1,urgence:a.urgence||1,due:a.due||"",tags:a.tags||[],details:a.details||"",createdAt:tr.createdAt||today()})));
              migratedTrackers.push(newTracker({id:tr.id,title:tr.title||"Untitled",description:tr.description||"",createdAt:tr.createdAt||today(),actions}));
            });
          }
          if(migratedTrackers.length){setTrackers(migratedTrackers);sync(KEYS.trackers,migratedTrackers);}
        }
        if(td)setTenders(td);
        if(ct)setContractors(ct);
        if(p){setPeople(p);}
        else if(_dbReadFailed(KEYS.people))_ppRetryRead(KEYS.people,"people",function(v){if(Array.isArray(v)&&v.length)setPeople(v);});
        else{
          const op=await cloudStore.get("people");
          // seed only a project that really has no list (both reads succeeded and found nothing)
          if(!_dbReadFailed("people")){const finalP=op||SEED_PEOPLE;setPeople(finalP);sync(KEYS.people,finalP);}
        }
        if(pk)setPackages(pk);
        if(g){
          // "Warning" was added after the first releases: make sure existing tag lists get it
          var gg=g.slice();
          ["Warning","Prerequisite"].forEach(function(t){if(gg.indexOf(t)<0)gg=[t].concat(gg);});
          setTags(gg);
          if(gg.length!==g.length)sync(KEYS.tags,gg);
        }
        else if(_dbReadFailed(KEYS.tags))_ppRetryRead(KEYS.tags,"tags",function(v){if(Array.isArray(v)&&v.length)setTags(v);});
        else{
          const og=await cloudStore.get("tags");
          if(!_dbReadFailed("tags")){const finalG=og&&og.length?og:SEED_TAGS;setTags(finalG);sync(KEYS.tags,finalG);}
        }
        if(imp)setImprovements(imp);
        if(corr)setCorrespondences(corr);
        if(awn)setAwns(awn);
        if(pko)setPkgOwners(pko);
        // Untangle colours and package → subcontractor names (see splitSubColourStore)
        var subSplit=splitSubColourStore(pkgsub||{},pk||SEED_PACKAGES);
        var subNames=null;
        try{subNames=await cloudStore.get(KEYS.pkgsubnames);}catch(e){}
        if(subNames&&typeof subNames==="object"&&!Array.isArray(subNames)){setPkgSubcontractors(subNames);}
        else if(Object.keys(subSplit.names).length){setPkgSubcontractors(subSplit.names);sync(KEYS.pkgsubnames,subSplit.names);}
        if(Object.keys(subSplit.names).length)sync(KEYS.pkgsubcontractors,subSplit.colours);
        if(pemail)setPeopleEmails(pemail);
        if(dcc)setDefaultCC(dcc);
        if(kp)setKpis(kp);
        if(pacc)setPeopleAccess(pacc);
        if(mtg)setMeetings(mtg);
        if(zown)setZoneOwners(zown);
        if(sched)setSchedules(sched);
        if(durs){setDurations(durs);window._ppDurations=durs;}
        // Ensure "External Works" zone exists for KPI tracking (auto-added once)
        if(zn&&zn.length&&zn.indexOf("External Works")===-1){
          var zn2=[...zn,"External Works"];
          setZones(zn2);sync(KEYS.zones,zn2);
        }else if(_dbReadFailed(KEYS.zones)){
          _ppRetryRead(KEYS.zones,"zones",function(v){if(Array.isArray(v)&&v.length)setZones(v);});
        }else if(!zn||!zn.length){
          var seedZ=[...SEED_ZONES,"External Works"];
          setZones(seedZ);sync(KEYS.zones,seedZ);
        }
        if(zn&&zn.length)setZones(zn);
        try{var sbl=await cloudStore.get(KEYS.groups);if(Array.isArray(sbl))setSubList(sbl);}catch(e){}
        setSubColors(subSplit.colours);
        try{var trl=await cloudStore.get(KEYS.tenderrules);if(Array.isArray(trl))setTenderRules(trl);}catch(e){}
        try{var dpt=await cloudStore.get(KEYS_DEPTS);if(dpt&&typeof dpt==="object"&&Array.isArray(dpt.list)){setDepartments({list:dpt.list,members:dpt.members||{}});window._ppDepts=dpt;}}catch(e){}
        try{var mm=await cloudStore.get(KEYS_MOMS);if(Array.isArray(mm))setMoms(mm);}catch(e){}
        try{var sd=await cloudStore.get(KEYS_STEEL_DOCKETS);if(Array.isArray(sd))setSteelDockets(sd);}catch(e){}
        try{var sw=await cloudStore.get(KEYS_STEEL_WBS);if(Array.isArray(sw))setSteelWbs(sw);}catch(e){}
        try{var sp=await cloudStore.get(KEYS_STEEL_PERIODS);if(Array.isArray(sp))setSteelPeriods(sp);}catch(e){}
        try{var ivi=await cloudStore.get(KEYS_INV_ITEMS);if(Array.isArray(ivi))setInvItems(ivi);}catch(e){}
        try{var ivp=await cloudStore.get(KEYS_INV_POS);if(Array.isArray(ivp))setInvPos(ivp);}catch(e){}
        try{var ivd=await cloudStore.get(KEYS_INV_DOCKETS);if(Array.isArray(ivd))setInvDockets(ivd);}catch(e){}
        try{var ivs=await cloudStore.get(KEYS_INV_ISSUES);if(Array.isArray(ivs))setInvIssues(ivs);}catch(e){}
        try{var ivc=await cloudStore.get(KEYS_INV_COUNTS);if(Array.isArray(ivc))setInvCounts(ivc);}catch(e){}
        try{var cnt=await cloudStore.get(KEYS_CON_TYPES);if(Array.isArray(cnt))setConTypes(cnt);}catch(e){}
        try{var cnw=await cloudStore.get(KEYS_CON_WBS);if(Array.isArray(cnw))setConWbs(cnw);}catch(e){}
        try{var cnp=await cloudStore.get(KEYS_CON_POURS);if(Array.isArray(cnp))setConPours(cnp);}catch(e){}
        try{var cnc=await cloudStore.get(KEYS_CON_CUTOFFS);if(Array.isArray(cnc))setConCutoffs(cnc);}catch(e){}
        try{var mpw=await cloudStore.get(KEYS_MANPOWER);if(Array.isArray(mpw))setManpower(mpw);}catch(e){}
        try{var mpl=await cloudStore.get(KEYS_MANPOWER_PLAN);if(Array.isArray(mpl))setMpPlan(mpl);}catch(e){}
        try{var mpm=await cloudStore.get(KEYS_MANPOWER_META);if(Array.isArray(mpm))setMpMeta(mpm);}catch(e){}
        try{var nts=await cloudStore.get(KEYS_NOTES);if(Array.isArray(nts))setNotes(nts);}catch(e){}
        if(rm)setRooms(rm);
        if(prefs)setUserPrefs(prefs);

        startListeners({setTasks,setTrackers,setTenders,setContractors,setCorrespondences});

        setTimeout(function(){
          var currentName=window._currentUser?window._currentUser.name:"";
          if(!currentName)return;
          var lastKey="pp_last_visit_"+currentName.replace(/[^a-z0-9]/gi,"_");
          var lastVisit="";try{lastVisit=localStorage.getItem(lastKey)||"";}catch(e){}
          var now=new Date().toISOString();
          try{localStorage.setItem(lastKey,now);}catch(e){}
          if(!lastVisit)return;
          var myNew=(t||[]).filter(function(task){
            if(!task.createdAt||!task.owner)return false;
            if(task.owner!==currentName)return false;
            if(task.addedBy===currentName)return false;
            if(task.createdAt<=lastVisit.slice(0,10))return false;
            return true;
          });
          if(myNew.length>0)setNewTasksPopup(myNew);
        },500);
        if(tr){setTagrules(tr);}
        else{
          const otr=await cloudStore.get("tagrules");
          if(otr){setTagrules(otr);sync(KEYS.tagrules,otr);}
        }
        if(pr){setPkgrules(pr);}
        else{
          const opr=await cloudStore.get("pkgrules");
          if(opr){setPkgrules(opr);sync(KEYS.pkgrules,opr);}
        }
      }catch(e){console.error("Load error",e);}

      // One-off migration: schedule categories are the source of truth for rooms.
      // Any category without a linked room gets one created; the link is written back on the category.
      try{
        var curScheds=loadedScheds;
        var curRooms=loadedRooms;
        if(curScheds.length>0){
          var newRooms=[];
          var schedsChanged=false;
          var migratedScheds=curScheds.map(function(s){
            var rowsChanged=false;
            var rows=(s.rows||[]).map(function(r){
              if(r.kind!=="category")return r;
              if(r.roomId&&curRooms.some(function(x){return x.id===r.roomId;}))return r;
              var existing=curRooms.concat(newRooms).find(function(x){return x.zone===s.zone&&(x.name||"").trim().toLowerCase()===(r.label||"").trim().toLowerCase();});
              if(!existing){
                existing=newRoom({name:r.label||"Room",zone:s.zone});
                newRooms.push(existing);
              }
              rowsChanged=true;
              return Object.assign({},r,{roomId:existing.id});
            });
            if(rowsChanged){schedsChanged=true;return Object.assign({},s,{rows:rows});}
            return s;
          });
          if(newRooms.length>0){
            var allRooms=[...curRooms,...newRooms];
            setRooms(allRooms);sync(KEYS_ROOMS,allRooms);
          }
          if(schedsChanged){setSchedules(migratedScheds);sync(KEYS_SCHEDULES,migratedScheds);}
        }
      }catch(e){console.error("Room/category sync error",e);}

      // One-off rename of older auto-tasks. "t" is a const from the Promise.all destructuring,
      // so the renamed list is kept in its own variable and reused by the resync pass below.
      var tasksForResync=loadedTasks;
      try{
        var renameMap=[
          ["Submit the ITP Result — ","Submit the ITP — "],
          ["Submit the WMS Result — ","Submit the WMS — "],
          ["Submit the Tender ITP — ","Submit the ITP — "],
          ["Submit the Tender WMS — ","Submit the WMS — "],
          ["Submit the Tender Result ITP — ","Submit the ITP — "],
          ["Submit the Tender Result WMS — ","Submit the WMS — "]
        ];
        var tRenamed=false;
        var renamedTasks=tasksForResync.map(function(tk){
          var nt=tk;
          renameMap.forEach(function(pair){
            if((nt.text||"").indexOf(pair[0])===0){
              nt=Object.assign({},nt,{text:pair[1]+nt.text.slice(pair[0].length)});
              tRenamed=true;
            }
          });
          return nt;
        });
        if(tRenamed){tasksForResync=renamedTasks;setTasks(renamedTasks);sync(KEYS.tasks,renamedTasks);}
      }catch(e){console.error("Task rename error",e);}

      // Resync ACC/ITP/WMS auto-created task importance/urgence based on current date (self-healing on each app load)
      try{
        var curTasks=tasksForResync||[];
        if(curTasks.length>0){
          var needsSync=false;
          var AUTO_RESULT_PREFIXES=["Submit the Tender Result — ","Submit the ITP — ","Submit the WMS — ","Submit the ITP Result — ","Submit the WMS Result — ","Get the approval of the Tender result from the client — "];
          var syncedTasks=curTasks.map(function(tk){
            var isAutoResult=tk.addedBy==="System"&&AUTO_RESULT_PREFIXES.some(function(p){return(tk.text||"").indexOf(p)===0;});
            if(!isAutoResult||tk.status==="done")return tk;
            var wantUrg=calcProcurementUrgence(tk.due||"");
            if(tk.importance!==3||tk.urgence!==wantUrg){
              needsSync=true;
              return Object.assign({},tk,{importance:3,urgence:wantUrg});
            }
            return tk;
          });

          // Dedup: remove duplicate System-created pending tasks (same tenderRef+text), keep the oldest
          var seen={};
          var dedupedTasks=[];
          var removedDupes=false;
          syncedTasks.slice().sort(function(a,b){return(a.createdAt||"").localeCompare(b.createdAt||"");}).forEach(function(tk){
            if(tk.addedBy==="System"&&tk.status!=="done"&&tk.tenderRef){
              var dkey=tk.tenderRef+"||"+tk.text;
              if(seen[dkey]){removedDupes=true;return;}
              seen[dkey]=true;
            }
            dedupedTasks.push(tk);
          });
          if(removedDupes){
            // restore original relative order (dedup pass sorted by createdAt; re-sort back to original array order)
            var keepIds=new Set(dedupedTasks.map(function(tk){return tk.id;}));
            syncedTasks=syncedTasks.filter(function(tk){return keepIds.has(tk.id);});
            needsSync=true;
          }

          if(needsSync){setTasks(syncedTasks);sync(KEYS.tasks,syncedTasks);}
        }
      }catch(e){console.error("Procurement urgency sync error",e);}

      // Readiness answers: loaded on their own so a missing key can never block the start-up.
      var rdLoaded=null;
      try{rdLoaded=await cloudStore.get(KEYS_READINESS);}catch(e){console.error("Readiness load error",e);}
      if(Array.isArray(rdLoaded))setReadiness(rdLoaded);

      setLoaded(true);

      if(window._dbListen){
        listenList(KEYS.tasks,setTasks);
          listenList(KEYS.groups,setSubList);
          listenList(KEYS.tenderrules,setTenderRules);
          window._dbListen(KEYS.pkgsubcontractors,function(val){var v=_parseFirebaseVal(val);if(v&&typeof v==="object"&&!Array.isArray(v))setSubColors(onlyColours(v));});
        listenList(KEYS.trackers,setTrackers);
        listenList(KEYS.tenders,setTenders);
        listenList(KEYS.contractors,setContractors);
        listenList(KEYS_ROOMS,setRooms);
        listenList(KEYS_KPIS,setKpis);
        listenList(KEYS_MEETINGS,setMeetings);
        listenList(KEYS_MOMS,setMoms);
        listenList(KEYS_NOTES,setNotes);
        listenList(KEYS_STEEL_DOCKETS,setSteelDockets);
        listenList(KEYS_STEEL_WBS,setSteelWbs);
        listenList(KEYS_STEEL_PERIODS,setSteelPeriods);
        listenList(KEYS_INV_ITEMS,setInvItems);
        listenList(KEYS_INV_POS,setInvPos);
        listenList(KEYS_INV_DOCKETS,setInvDockets);
        listenList(KEYS_INV_ISSUES,setInvIssues);
        listenList(KEYS_INV_COUNTS,setInvCounts);
        listenList(KEYS_CON_TYPES,setConTypes);
        listenList(KEYS_CON_WBS,setConWbs);
        listenList(KEYS_CON_POURS,setConPours);
        listenList(KEYS_CON_CUTOFFS,setConCutoffs);
        listenList(KEYS_MANPOWER,setManpower);
        listenList(KEYS_MANPOWER_PLAN,setMpPlan);
        listenList(KEYS_MANPOWER_META,setMpMeta);
        listenList(KEYS_SCHEDULES,setSchedules);
        listenList(KEYS_READINESS,setReadiness);
        listenList(KEYS_CORR,setCorrespondences);
      }
    };
    if(window._dbReady)load();
    else window.addEventListener("db-ready",load,{once:true});
  },[]);

  const addTask=t=>{saveT([t,...tasks]);};

  if(!loaded)return <div style={{display:"flex",alignItems:"center",justifyContent:"center",height:"100vh",flexDirection:"column",gap:12,color:"#888"}}>
    <div style={{width:36,height:36,border:"3px solid #c9a84c",borderTopColor:"transparent",borderRadius:"50%",animation:"spin 1s linear infinite"}}/>
    <div style={{fontSize:14}}>Connecting to Firebase…</div>
    <style>{"@keyframes spin{to{transform:rotate(360deg)}}"}
</style>
  </div>;

  window._ppPeople=people;
  window._ppUserPrefs=userPrefs;
  window._ppContractors=contractors;
  window._ppTags=tags;
  window._ppZones=zones;
  window._ppDepts=departments;
  window._ppNotes=notes;
  window._ppZoneOwners=zoneOwners;
  window._ppPkgOwners=pkgOwners;
  window._ppTenders=tenders;
  window._ppSchedules=schedules;
  window._ppSaveSchedules=saveSchedules;   // the Package list moves a schedule task (PpMoveStartModal)
  window._ppSubList=allSubcontractors(subList,contractors);
  window._ppSubColors=subColors;
  window._ppTenderRules=tenderRules;
  window._ppRooms=rooms;
  // Every view of a full-access user, in section order (see NAV_SECTIONS / NAV_VIEWS).
  // "myprocurement" is the restricted users' version of the procurement list.
  var NAV=[];
  NAV_SECTIONS.forEach(function(sec){sec.views.forEach(function(id){if(id!=="myprocurement")NAV.push(navView(id));});});

  // Access model: a person is restricted ONLY if they have an explicit entry in Settings > Access
  // with fullAccess unchecked. People never configured keep full access (safe default, no accidental lockout).
  var myAccess=(peopleAccess||{})[currentUser];
  var isConfigured=!!myAccess;
  var hasFullAccess=!isConfigured||!!myAccess.fullAccess;
  // Two orthogonal permissions on top of the scope model:
  //   readOnly  — can look at everything in scope, can change nothing
  //   canDelete — may delete MoMs, actions and documents (schedules stay admin-only)
  var isReadOnly=!!(myAccess&&myAccess.readOnly);
  var mayDelete=isAppAdmin(currentUser)||!!(myAccess&&myAccess.canDelete);
  window._ppReadOnly=isReadOnly;
  window._ppMayDelete=mayDelete;
  var myPkgs=[],myTenders=[],effectiveNAV=NAV,actionsOnly=false;
  if(!hasFullAccess){
    var extraPkgs=myAccess.extraPackages||[];
    myPkgs=[...new Set([...(packages||[]).filter(function(pg){return(pkgOwners||{})[pg]===currentUser;}),...extraPkgs])];
    myTenders=(tenders||[]).filter(function(t){return t.ownerTender===currentUser||myPkgs.includes(t.package);});
    // Actions-only profile: no package/tender ownership and not a zone pilot → they just need their task list
    actionsOnly=myPkgs.length===0&&myTenders.length===0&&!myAccess.zonePilot&&!myAccess.steelEditor&&!myAccess.inventoryEditor&&!myAccess.concreteEditor&&!myAccess.manpowerEditor;
    effectiveNAV=actionsOnly
      ?[navView("global","My Actions"),navView("settings")]
      :[
        navView("myprocurement"),
        ...(myAccess.zonePilot?[navView("zone")]:[]),
        ...(myAccess.steelEditor?[navView("steel")]:[]),
        ...(myAccess.inventoryEditor?[navView("inventory")]:[]),
        ...(myAccess.concreteEditor?[navView("concrete")]:[]),
        ...(myAccess.manpowerEditor?[navView("manpower")]:[]),
        navView("global"),
        navView("notes"),
        navView("settings"),
      ];
    // "tenders" isn't shown as a nav button, but must stay reachable so clicking a tender from My Procurement works
    var allowedViews=effectiveNAV.map(function(n){return n.id;});
    if(!actionsOnly)allowedViews.push("tenders");
    // If the last-restored view isn't allowed for this person, fall back to their first available tab
    if(allowedViews.indexOf(view)===-1){
      setTimeout(function(){setView(effectiveNAV[0].id);},0);
    }
  }

  // Sections this person can see, each with its allowed views (empty sections hidden).
  var navById={};effectiveNAV.forEach(function(n){navById[n.id]=n;});
  var navSecs=NAV_SECTIONS.map(function(sec){
    return Object.assign({},sec,{items:sec.views.map(function(id){return navById[id];}).filter(Boolean)});
  }).filter(function(sec){return sec.items.length>0;});
  var curSec=navSectionOf(view);
  var curSecItems=curSec?((navSecs.find(function(x){return x.id===curSec.id;})||{}).items||[]):[];
  // A view reached by a jump but not listed for this person (e.g. Package from My Procurement)
  // still gets its tab while it is on screen.
  if(curSec&&!curSecItems.some(function(n){return n.id===view;})&&NAV_VIEWS[view])curSecItems=curSecItems.concat([navView(view)]);
  function openSection(sec){
    var last=navLastGet()[sec.id];
    var target=sec.items.some(function(n){return n.id===last;})?last:sec.items[0].id;
    setView(target);
  }
  var favs=navPins.map(function(id){return navById[id];}).filter(Boolean).slice(0,NAV_MAX_PINS);
  function togglePin(id){
    var cur=navPins.filter(function(x){return !!navById[x];});
    if(cur.indexOf(id)>=0)setNavPins(cur.filter(function(x){return x!==id;}));
    else{if(cur.length>=NAV_MAX_PINS)cur=cur.slice(0,NAV_MAX_PINS-1);setNavPins(cur.concat([id]));}
  }
  function logout(){try{localStorage.removeItem("pp_current_user");}catch(e){}setCurrentUser(null);}
  // Tools that are not views: in the top bar, the phone menu and Ctrl+K.
  var navTools=[
    {key:"weekly",icon:"📋",label:"Weekly",long:"Weekly actions",kw:"weekly actions semaine",run:function(){setShowWeeklyPopup(true);}},
  ].concat(actionsOnly?[]:[
    {key:"cert",icon:"📄",label:"Cert. PDF",long:"Import certification from PDF",kw:"certification pdf import",run:function(){setPdfGlobal({open:true});}}
  ]).concat([
    {key:"idea",icon:"💡",label:"Idea",long:"Improvement idea",kw:"improvement suggestion idee amelioration",run:function(){setImpSignal(Date.now());}}
  ]);
  var paletteItems=effectiveNAV.map(function(n){
    var sec=navSectionOf(n.id);
    return Object.assign({},n,{key:"v:"+n.id,section:sec&&sec.label!==n.label?sec.label:"",run:function(){setView(n.id);}});
  }).concat(navTools.map(function(t){return Object.assign({},t,{section:"Tool"});}));

  const syncDot=<div className={"sync-dot sync-"+syncStatus} title={syncStatus==="ok"?"Synced":syncStatus==="syncing"?"Syncing…":"Sync error"}/>;

  if(!currentUser)return <UserLogin people={people} onLogin={function(name){setCurrentUser(name);window._currentUser={name:name};}}/>;  return <div className="layout">

    <nav className="leftnav">
      <div className="rail-logo" title="Riviera Tower — Project Tracker"><span className="mono">RT</span><span className="nm">Project<br/>Tracker</span></div>
      {/* Deployment is a manual copy-paste, so the running build must be visible without
          opening the console — otherwise "it doesn't work" and "it isn't deployed" look alike. */}
      <div className="rail-build" title={"Running build "+APP_BUILD+"\nIf this is not the build you just uploaded, GitHub Pages is still serving the old file: hard-reload with Ctrl+Shift+R."}>{APP_BUILD}</div>
      {navSecs.filter(function(sec){return !sec.bottom;}).map(function(sec){
        return <button key={sec.id} className={"navbtn navsec"+(curSec&&curSec.id===sec.id?" on":"")}
          title={sec.label+" — "+sec.items.map(function(n){return n.label;}).join(", ")} onClick={function(){openSection(sec);}}>
          <span style={{fontSize:20}}>{sec.icon}</span>
          <span className="lbl">{sec.label}</span>
        </button>;
      })}
      <div style={{flex:1}}/>
      {/* Favourites: plain shortcuts, grouped in a box at the bottom of the rail and never
          highlighted — only the section above is "you are here", so the rail shows one selection. */}
      {favs.length>0&&<div className="rail-favs" title="Favourites — pin a view with ☆ next to the tabs (same list as the phone bottom bar)">
        <div className="nav-cap">★ Favourites</div>
        <div className="rail-favs-grid">{favs.map(function(n){
          return <button key={"f:"+n.id} className="navfav" title={(n.long||n.label)+" — favourite"} onClick={function(){setView(n.id);}}>{n.icon}</button>;
        })}</div>
      </div>}
      <button className="navbtn navsec" title="Go to any view or tool (Ctrl+K)" onClick={function(){setPaletteOpen(true);}}>
        <span style={{fontSize:18}}>🔍</span>
        <span className="lbl">Search</span>
      </button>
      {navSecs.filter(function(sec){return sec.bottom;}).map(function(sec){
        return <button key={sec.id} className={"navbtn navsec"+(curSec&&curSec.id===sec.id?" on":"")} title={sec.label} onClick={function(){openSection(sec);}}>
          <span style={{fontSize:20}}>{sec.icon}</span>
          <span className="lbl">{sec.label}</span>
        </button>;
      })}
    </nav>

    <div className="main-area">
      <div className="main-col">
      <div className="topbar phone-hide" style={curSec&&curSec.color?{"--sec":curSec.color}:null}>
        {curSec&&<div className="tb-sec">{curSec.label}</div>}
        <div className="tb-tabs">
          {curSecItems.map(function(n){
            return <button key={n.id} className={"tb-tab"+(view===n.id?" on":"")} onClick={function(){setView(n.id);}} title={n.long||n.label}>
              <span className="ico">{n.icon}</span>{n.label}
            </button>;
          })}
          {NAV_VIEWS[view]&&!!navById[view]&&<button className={"tb-pin"+(navPins.indexOf(view)>=0?" on":"")} onClick={function(){togglePin(view);}}
            title={navPins.indexOf(view)>=0?"Remove this view from the favourites":"Add this view to the favourites (top of the left rail and phone bottom bar, "+NAV_MAX_PINS+" max)"}>
            {navPins.indexOf(view)>=0?"★":"☆"}</button>}
        </div>
        <button className="tb-tool tb-search" onClick={function(){setPaletteOpen(true);}} title="Go to any view or tool">🔍 <span className="t-lbl">Search</span> <kbd>Ctrl K</kbd></button>
        {navTools.map(function(t){
          return <button key={t.key} className="tb-tool" onClick={t.run} title={t.long}><span>{t.icon}</span> <span className="t-lbl">{t.label}</span></button>;
        })}
        <div className="tb-user">
          <span className="tb-avatar" title={currentUser+" — "+(syncStatus==="syncing"?"saving…":syncStatus==="ok"?"all changes saved":"sync error")}>
            {String(currentUser).split(/[ ,]+/).filter(Boolean).slice(0,2).map(function(w){return w[0];}).join("").toUpperCase()}{syncDot}</span>
          <b title={currentUser}>{String(currentUser).split(",")[0]}</b>
          <span className="tb-sync">{syncStatus==="syncing"?"saving…":syncStatus==="ok"?"saved":"error"}</span>
          <button className="tb-change" onClick={logout} title="Change user">change</button>
        </div>
      </div>
      <div className="content">
        {backNav&&view!==backNav.view&&<div className="sched-noprint" style={{position:"sticky",top:0,zIndex:60,display:"flex",alignItems:"center",gap:10,flexWrap:"wrap",
          margin:"0 0 10px",padding:"7px 12px",borderRadius:8,background:"var(--brand-soft,#e9eff7)",border:"1px solid #c9d6e8",boxShadow:"0 2px 6px rgba(23,42,66,.08)"}}>
          <button className="btn btn-pri" onClick={goBackNav} title="Go back where you were, same list, filters and position" style={{fontSize:13,padding:"5px 14px"}}>↩ Back</button>
          <span style={{fontSize:12,color:"var(--brand-ink,#173b63)"}}>to <b>{backNav.label}</b></span>
          <button className="btn btn-sm" onClick={function(){setBackNav(null);}} title="Stay here" style={{marginLeft:"auto"}}>✕</button>
        </div>}
        {view==="actions"&&<ActionsView tasks={tasks} setTasks={setTasks} people={people} packages={packages} tags={tags} tenders={tenders} contractors={contractors} trackers={trackers} saveT={saveT} tagrules={tagrules} pkgrules={pkgrules}/>}
        {view==="trackers"&&<TrackersView trackers={trackers} setTrackers={setTrackers} saveX={saveX} people={people} packages={packages} tags={tags} tenders={tenders} contractors={contractors} tagrules={tagrules} pkgrules={pkgrules} tasks={tasks} saveTasks={saveT} zones={zones}/>}
        {view==="procflow"&&<ProcFlowView tenders={tenders} onNavTender={navToTender}/>}
        {view==="tenders"&&<TendersView tenders={hasFullAccess?tenders:myTenders} saveTenders={saveTenders} packages={hasFullAccess?packages:myPkgs} people={people} tasks={tasks} saveTasks={saveT} contractors={contractors} saveContractors={saveContractors} onNavContracts={hasFullAccess?function(){setView("contracts");}:null} pkgOwners={pkgOwners} jumpTender={jumpTender} clearJumpTender={function(){setJumpTender(null);}} jumpFrom={jumpFrom} clearJumpFrom={function(){setJumpFrom(null);}} onBack={jumpFrom?function(){setView(jumpFrom);setJumpTender(null);setJumpFrom(null);}:null} onNavZone={function(){setView("zone");}}/>}
        {view==="contractors"&&<ContractorsView contractors={contractors} saveContractors={saveContractors} packages={packages} people={people} tasks={tasks} tenders={tenders} apiKey={apiKey} correspondences={correspondences} saveCorrespondences={saveCorrespondences} saveT={saveT} onNavTender={navToTender} memory={memoryFor("contractors")} setMemory={function(p){setMemoryFor("contractors",p);}}/>}
        {view==="contracts"&&<ContractsView contractors={contractors} saveContractors={saveContractors} tenders={tenders} packages={packages} tasks={tasks} saveTasks={saveT}/>}
        {view==="awn"&&<AwnView awns={awns} saveAwns={saveAwns} people={people}/>}
        {view==="myprocurement"&&<PackagesView tasks={tasks} tenders={myTenders} contractors={contractors} packages={myPkgs} people={people} pkgOwners={pkgOwners} pkgSubcontractors={pkgSubcontractors} saveTasks={saveT} tags={tags} onNavTender={navToTender} memory={memoryFor("myprocurement")} setMemory={function(p){setMemoryFor("myprocurement",p);}}/>}
        {view==="packages"&&<PackagesView tasks={tasks} tenders={tenders} contractors={contractors} packages={packages} people={people} pkgOwners={pkgOwners} pkgSubcontractors={pkgSubcontractors} saveTasks={saveT} tags={tags} onNavTender={navToTender} memory={memoryFor("packages")} setMemory={function(p){setMemoryFor("packages",p);}}/>}
        {view==="weekly"&&<WeeklyView tasks={tasks} trackers={trackers} people={people} tags={tags} tagrules={tagrules} pkgrules={pkgrules} packages={packages} tenders={tenders} contractors={contractors}/>}
        {view==="zone"&&<ZoneView tasks={tasks} saveTasks={saveT} rooms={rooms} saveRooms={saveRooms} zones={zones} people={people} tags={tags} memory={memoryFor("zone")} setMemory={function(p){setMemoryFor("zone",p);}} peopleEmails={peopleEmails} defaultCC={defaultCC} kpis={kpis} saveKpis={saveKpis} meetings={meetings} saveMeetings={saveMeetings} zoneOwners={zoneOwners} schedules={schedules} saveSchedules={saveSchedules} tenders={tenders} saveTenders={saveTenders} pkgOwners={pkgOwners} onNavTender={navToTender} readiness={readiness} saveReadiness={saveReadiness}/>}
        {view==="moms"&&<MomView moms={moms} saveMoms={saveMoms} tenders={tenders} packages={packages} people={people} contractors={contractors} tasks={tasks} saveTasks={saveT} onNavTender={navToTender} memory={memoryFor("moms")} setMemory={function(p){setMemoryFor("moms",p);}}/>}
        {view==="timeline"&&<TimelineView tasks={tasks} tenders={tenders} people={people} packages={packages} zones={zones} saveTasks={saveT} onNavTender={navToTender} memory={memoryFor("timeline")} setMemory={function(p){setMemoryFor("timeline",p);}}/>}
        {view==="qadocs"&&<QualityDocsView tenders={tenders} packages={packages} saveTenders={saveTenders} onNavTender={navToTender} onNavZone={function(){setView("zone");}} memory={memoryFor("qadocs")} setMemory={function(p){setMemoryFor("qadocs",p);}}/>}
        {view==="materials"&&<MaterialsView tenders={tenders} packages={packages} people={people} saveTenders={saveTenders} onNavTender={navToTender} memory={memoryFor("materials")} setMemory={function(p){setMemoryFor("materials",p);}} tasks={tasks} saveTasks={saveT} pkgOwners={pkgOwners}/>}
        {view==="steel"&&<SteelView dockets={steelDockets} saveDockets={saveSteelDockets} wbs={steelWbs} saveWbs={saveSteelWbs} periods={steelPeriods} savePeriods={saveSteelPeriods} zones={zones} tasks={tasks} saveTasks={saveT} currentUser={currentUser} isAdmin={isAppAdmin(currentUser)&&!isReadOnly} canEdit={!isReadOnly&&(isAppAdmin(currentUser)||!!(myAccess&&myAccess.steelEditor))}/>}
        {view==="inventory"&&<InventoryView items={invItems} saveItems={saveInvItems} pos={invPos} savePos={saveInvPos} dockets={invDockets} saveDockets={saveInvDockets} issues={invIssues} saveIssues={saveInvIssues} counts={invCounts} saveCounts={saveInvCounts} zones={zones} contractors={contractors} tasks={tasks} saveTasks={saveT} currentUser={currentUser} canEdit={!isReadOnly&&(isAppAdmin(currentUser)||!!(myAccess&&myAccess.inventoryEditor))}/>}
        {view==="concrete"&&<ConcreteView types={conTypes} saveTypes={saveConTypes} wbs={conWbs} saveWbs={saveConWbs} pours={conPours} savePours={saveConPours} cutoffs={conCutoffs} saveCutoffs={saveConCutoffs} schedules={schedules} zones={zones} currentUser={currentUser} canEdit={!isReadOnly&&(isAppAdmin(currentUser)||!!(myAccess&&myAccess.concreteEditor))}/>}
        {view==="manpower"&&<ManpowerView weeks={manpower} saveWeeks={saveManpower} plan={mpPlan} savePlan={saveMpPlan} meta={mpMeta} saveMeta={saveMpMeta} isAdmin={isAppAdmin(currentUser)} contractors={contractors} currentUser={currentUser} canEdit={!isReadOnly&&(isAppAdmin(currentUser)||!!(myAccess&&myAccess.manpowerEditor))}/>}
        {view==="submissions"&&<ClientSubmissionsView tasks={tasks} tenders={tenders} contractors={contractors} packages={packages} people={people} saveTasks={saveT} onNavTender={navToTender} memory={memoryFor("submissions")} setMemory={function(p){setMemoryFor("submissions",p);}}/>}
    {view==="dashboard"&&<DashboardView tasks={tasks} trackers={trackers} people={people} tenders={tenders} contractors={contractors} packages={packages} tags={tags} tagrules={tagrules} pkgrules={pkgrules} onJumpOwner={function(name){setJumpOwner(name);setView("global");}} onNavTender={navToTender} memory={memoryFor("dashboard")} setMemory={function(p){setMemoryFor("dashboard",p);}}/>}
    {view==="notes"&&<NotesView notes={notes} saveNotes={saveNotes} tasks={tasks} saveTasks={saveT} people={people} zones={zones} packages={packages} tenders={tenders} tags={tags} peopleEmails={peopleEmails} onNavTender={navToTender} memory={memoryFor("notes")} setMemory={function(p){setMemoryFor("notes",p);}}/>}
    {view==="global"&&<GlobalView notes={notes} tasks={tasks} trackers={trackers} tenders={tenders} contractors={contractors} people={people} packages={packages} tags={tags} saveTasks={saveT} saveTrackers={saveX} tagrules={tagrules} pkgrules={pkgrules} jumpOwner={jumpOwner} clearJump={function(){setJumpOwner(null);}} onNavTender={navToTender} memory={memoryFor("global")} setMemory={function(p){setMemoryFor("global",p);}} peopleEmails={peopleEmails} defaultCC={defaultCC} zones={zones} actionsOnly={actionsOnly} currentUser={currentUser}/>}
        {view==="settings"&&<SettingsView subList={subList} saveSubList={saveSubList} subColors={subColors} saveSubColors={saveSubColors} contractors={contractors} tenderRules={tenderRules} saveTenderRules={saveTenderRules} tenders={tenders} tags={tags} saveTags={saveTags} people={people} savePeople={savePeople} packages={packages} savePackages={savePackages} tagrules={tagrules} saveTagrules={saveTagrules} pkgrules={pkgrules} savePkgrules={savePkgrules} apiKey={apiKey} saveApiKey={saveApiKey} improvements={improvements} saveImprovements={saveImprovements} pkgOwners={pkgOwners} savePkgOwners={savePkgOwners} pkgSubcontractors={pkgSubcontractors} savePkgSubcontractors={savePkgSubcontractors} peopleEmails={peopleEmails} savePeopleEmails={savePeopleEmails} defaultCC={defaultCC} saveDefaultCC={saveDefaultCC} peopleAccess={peopleAccess} savePeopleAccess={savePeopleAccess} durations={durations} saveDurations={saveDurations} isAdmin={isAppAdmin(currentUser)} zones={zones} zoneOwners={zoneOwners} saveZoneOwners={saveZoneOwners} saveZones={saveZones} userPrefs={userPrefs} saveUserPrefs={saveUserPrefs} departments={departments} saveDepartments={saveDepartments} allData={{tasks,trackers,tenders,contractors,people,packages,tags,tagrules,pkgrules,improvements,correspondences,awns,pkgOwners,schedules,rooms,moms,meetings,kpis,zones,zoneOwners,subList,subColors,pkgSubcontractors,tenderRules,peopleAccess,peopleEmails,defaultCC,durations,userPrefs,departments,notes,readiness,steelDockets,steelWbs,steelPeriods,conTypes,conWbs,conPours,conCutoffs,manpower,mpPlan,mpMeta}} onImport={function(d){if(d.tasks)saveT(d.tasks);if(d.trackers)saveX(d.trackers);if(d.tenders)saveTenders(d.tenders);if(d.contractors)saveContractors(d.contractors);if(d.people)savePeople(d.people);if(d.packages)savePackages(d.packages);if(d.tags)saveTags(d.tags);if(d.steelDockets)saveSteelDockets(d.steelDockets);if(d.steelWbs)saveSteelWbs(d.steelWbs);if(d.steelPeriods)saveSteelPeriods(d.steelPeriods);if(d.conTypes)saveConTypes(d.conTypes);if(d.conWbs)saveConWbs(d.conWbs);if(d.conPours)saveConPours(d.conPours);if(d.conCutoffs)saveConCutoffs(d.conCutoffs);if(d.manpower)saveManpower(d.manpower);if(d.mpPlan)saveMpPlan(d.mpPlan);if(d.mpMeta)saveMpMeta(d.mpMeta);}}/>}
      </div>

      </div>
      <aside className={"rsidebar "+(sidebarOpen?"open":"closed")}>
        <div style={{display:"flex",alignItems:"center",justifyContent:sidebarOpen?"flex-end":"center",padding:"8px 8px 0",flexShrink:0}}>
          <button onClick={function(){setSidebarOpen(!sidebarOpen);}} title={sidebarOpen?"Collapse sidebar":"Expand sidebar"}
            style={{background:"none",border:"1px solid #e8e6df",borderRadius:6,cursor:"pointer",padding:"3px 6px",fontSize:12,color:"#888",lineHeight:1}}>
            {sidebarOpen?"›":"‹"}
          </button>
        </div>
        {sidebarOpen&&<QuickAdd people={people} packages={packages} tenders={tenders} contractors={contractors} trackers={trackers} tags={tags} zones={zones} tasks={tasks} onAdd={addTask} improvements={improvements} saveImprovements={saveImprovements} currentPage={view}/>}
      </aside>
    <ImprovementBox improvements={improvements} saveImprovements={saveImprovements} currentPage={view} openSignal={impSignal} phone={phone}/>
    {phone&&<PhoneNav nav={effectiveNAV} view={view} setView={setView} currentUser={currentUser} syncStatus={syncStatus}
      pins={navPins} togglePin={togglePin} onChangeUser={logout}
      extras={navTools.map(function(t){return {icon:t.icon,label:t.long,onClick:t.run};})}/>}
    {paletteOpen&&<NavPalette items={paletteItems} onClose={function(){setPaletteOpen(false);}}/>}
    {newTasksPopup&&<NewTasksPopup tasks={newTasksPopup} tenders={tenders} contractors={contractors} onClose={function(){setNewTasksPopup(null);}}/> }
    {showWeeklyPopup&&<WeeklyPopup tasks={tasks} trackers={trackers} people={people} tags={tags} tagrules={tagrules} pkgrules={pkgrules} tenders={tenders} contractors={contractors} saveT={saveT} saveX={saveX} onClose={function(){setShowWeeklyPopup(false);}}/>}
    <div className="mobile-qa-btn" onClick={function(){setMobileQAOpen(true);}} title="Quick Add Task" style={{display:"none",position:"fixed",bottom:62,right:16,zIndex:490,width:44,height:44,borderRadius:"50%",background:"#c9a84c",boxShadow:"0 2px 8px rgba(0,0,0,.2)",alignItems:"center",justifyContent:"center",fontSize:22,cursor:"pointer",color:"#1c1c1e"}}>＋</div>
    {mobileQAOpen&&<div className="overlay" style={{zIndex:600}} onClick={function(e){if(e.target===e.currentTarget)setMobileQAOpen(false);}}><div style={{background:"#fff",borderRadius:"16px 16px 0 0",width:"100%",maxWidth:480,maxHeight:"90vh",overflowY:"auto",position:"absolute",bottom:0}}><QuickAdd people={people} packages={packages} tenders={tenders} contractors={contractors} trackers={trackers} tags={tags} zones={zones} tasks={tasks} onAdd={function(t){addTask(t);setMobileQAOpen(false);}} improvements={improvements} saveImprovements={saveImprovements} currentPage={view}/></div></div>}
    {pdfGlobal&&pdfGlobal.open&&<GlobalPdfModal contractors={contractors} saveContractors={saveContractors} onClose={function(){setPdfGlobal(null);}}/>}
    </div>
  </div>;
}
