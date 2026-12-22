// ===========================================================================
// app-reports.js — Printable reports, minutes of meeting, timeline, dashboard, trackers.
//
// index.html fetches these files and concatenates them in this fixed order:
//   core -> tenders -> schedule -> zone -> reports -> mount
// They share one scope, exactly as when everything lived in app.js.
// Function declarations hoist across the whole bundle, so the order only
// matters for the mount, which must come last.
// ===========================================================================

function esc(v){
  return String(v===undefined||v===null?"":v)
    .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
    .replace(/"/g,"&quot;").replace(/'/g,"&#39;");
}
const REPORT_CSS=`*{-webkit-print-color-adjust:exact;print-color-adjust:exact}

*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'IBM Plex Sans',Segoe UI,system-ui,sans-serif;color:#14171c;background:#fff;font-size:12px;line-height:1.45;padding:26px 30px;max-width:210mm;margin:0 auto}
h1{font-size:21px;margin-bottom:2px}
.sub{color:#8b8578;font-size:11px;margin-bottom:16px}
h2{font-size:15px;margin:20px 0 7px;padding-bottom:4px;border-bottom:2px solid #14171c;page-break-after:avoid}
h3{font-size:12px;margin:12px 0 5px;color:#5a5348;page-break-after:avoid}
table{width:100%;border-collapse:collapse;margin-bottom:10px;page-break-inside:auto}
th{background:#f2f0eb;text-align:left;padding:4px 7px;font-size:9px;text-transform:uppercase;letter-spacing:.5px;color:#8b8578;border:1px solid #ddd8cc}
td{padding:4px 7px;border:1px solid #e5e1d6;vertical-align:top}
tr{page-break-inside:avoid}
.pill{display:inline-block;padding:1px 7px;border-radius:10px;font-size:9px;font-weight:700;white-space:nowrap}
.red{background:#fbe6e8;color:#b3302a}.amb{background:#fff3e0;color:#ef6c00}
.grn{background:#e6f2e9;color:#1e6b3a}.blu{background:#e8f0fe;color:#0f5299}
.gry{background:#f2f0eb;color:#8b8578}.yel{background:#faf3e0;color:#b35c00}
.kpi{display:flex;gap:8px;margin-bottom:14px;flex-wrap:wrap}
.kpi div{border:1.5px solid #e5e1d6;border-radius:8px;padding:6px 12px;min-width:78px}
.kpi b{display:block;font-size:17px;line-height:1.1}
.kpi span{font-size:9px;color:#8b8578}
.pkg{page-break-inside:avoid;margin-bottom:18px;border-left:3px solid #c9a84c;padding-left:11px}
.none{color:#b9b3a6;font-style:italic;font-size:11px}
.chk{font-family:monospace;font-size:11px;letter-spacing:1px}
.q td{padding:6px 7px}
.foot{margin-top:22px;border-top:1px solid #ddd8cc;padding-top:7px;font-size:9px;color:#b9b3a6}
@page{size:A4 portrait;margin:24mm 18mm 20mm}
@media print{
  body{padding:0;max-width:none}
  .noprint{display:none!important}
  /* the first block used to print hard against the top trim */
  body>*:first-child{margin-top:0!important}
  .mom-head{padding-top:2mm}
  h1,h2{break-after:avoid;page-break-after:avoid}
  table{page-break-inside:auto}tr{page-break-inside:avoid}thead{display:table-header-group}}
.noprint{margin-bottom:18px;padding-bottom:14px;border-bottom:1px solid #ddd8cc;display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.noprint button{font:inherit;font-size:12px;padding:8px 16px;border-radius:7px;border:1.5px solid #14171c;background:#14171c;color:#fff;cursor:pointer}
.noprint .fn{font-family:'IBM Plex Mono',monospace;font-size:11px;color:#5a5348}
.noprint .hint{font-size:11px;color:#8b8578;flex:1;min-width:240px}
`;
// Report 2 — zone weekly pack, printed Friday morning for the afternoon meeting.
const READINESS_Qs=["Materials","Manpower","Method","Equipment","WMS","ITP","Others"];
// ── Readiness: shared by the Zone → ✅ Readiness tab and the Friday pack ──────────
// Answers live in pp_readiness, one entry per schedule task:
//   {id:"rd:"+rowId, zone, rowId, startWeek, Materials:"ok"|"ko"|"na", …, note, by, at}
// Flat on purpose: two people ticking different boxes of the same task both keep their
// tick (pp_readiness is saved per item and per field, see mergeListChanges).
// Materials, WMS and ITP are pre-filled from procurement data; a manual answer overrides.
function readinessWindows(fromDate){
  var x=parseISODate(fromDate||today());
  var day=x.getDay();                         // 0 Sun … 1 Mon
  x.setDate(x.getDate()+((8-(day===0?7:day))%7||7));
  var w1=toISO(x);
  return [{k:"+1",start:w1},{k:"+2",start:addCalDays(w1,7)},{k:"+3",start:addCalDays(w1,14)}]
    .map(function(w){w.end=addCalDays(w.start,6);return w;});
}
// Tasks of the zone whose start week falls in the window, with the room and section they
// sit under (the same task name is repeated room by room). `co` is the company doing it:
// the one typed on the task, else the one awarded on its tender (tenders optional).
function readinessStarting(zone,schedules,win,tenders){
  var out=[];
  (schedules||[]).filter(function(sc){return sc.zone===zone;}).forEach(function(sc){
    var curRoom="",curSection="";
    (sc.rows||[]).forEach(function(r){
      if(r.kind==="section"){curSection=r.label||"";curRoom="";return;}
      if(r.kind==="category"){curRoom=r.label||"";return;}
      if(!r.startWeek)return;
      if(r.startWeek>=win.start&&r.startWeek<=win.end)out.push({r:r,sc:sc,where:curRoom,section:curSection,co:schedRowCompany(r,tenders)});
    });
  });
  return out;
}
// Days between the delivery and the end of the start week. Same rule as section 3 of the pack.
function readinessDeliveryFloat(r,td){
  var proc=(function(){try{return calcProcurement(td)||{};}catch(e){return{};}})();
  if(!proc.deliveryDate||!r.startWeek)return null;
  var ds=procDeliveryState(proc.deliveryDate,r.startWeek);
  return ds?{delivery:proc.deliveryDate,gap:ds.gap}:null;
}
function readinessPrefill(r,tenders){
  var out={};
  var td=r.tenderRef?(tenders||[]).find(function(x){return x.id===r.tenderRef;}):null;
  if(!td){out.Materials=out.WMS=out.ITP={v:"",src:"No tender linked: answer by hand"};return out;}
  var f=readinessDeliveryFloat(r,td);
  out.Materials=!f?{v:"",src:"No delivery date computed for "+td.title}
    :f.gap<0?{v:"ko",src:"Delivery "+fmtDate(f.delivery)+": "+(-f.gap)+"d after the start week"}
    :f.gap<21?{v:"warn",src:"Delivery "+fmtDate(f.delivery)+": only "+f.gap+"d of float"}
    :{v:"ok",src:"Delivery "+fmtDate(f.delivery)+": "+f.gap+"d of float"};
  var theo={};try{theo=theoreticalDates(td)||{};}catch(e){}
  ["wms","itp"].forEach(function(k){
    var d=(td.stepDates||{})[k]||{},ds=procStepState(td,k),Q=k.toUpperCase();
    var due=d.target||(theo[k]&&theo[k].theoretical)||"";
    out[Q]=ds.approved?{v:"ok",src:Q+" approved ("+ds.label+")"}
      :ds.cls==="red"?{v:"ko",src:Q+" "+ds.label}
      :ds.submitted?{v:"warn",src:Q+" submitted "+fmtDate(ds.submitted)+", awaiting approval"}
      :{v:"ko",src:Q+" not submitted"+(due?" — due "+fmtDate(due):"")};
  });
  return out;
}
// What a box shows: the manual answer if there is one, otherwise the pre-fill.
function readinessCell(entry,q,pre){
  var m=entry&&entry[q];
  if(m)return{v:m,manual:true,src:"Answered by "+(entry.by||"?")+(entry.at?" on "+fmtDate(String(entry.at).slice(0,10)):"")};
  return (pre&&pre[q])||{v:"",src:""};
}
var READINESS_LOOK={
  ok:  {sym:"✓",   color:"#1e6b3a",bg:"#e6f2e9",pill:"grn"},
  warn:{sym:"⚠",   color:"#ef6c00",bg:"#fff3e0",pill:"amb"},
  ko:  {sym:"✗",   color:"#b3302a",bg:"#fbe6e8",pill:"red"},
  na:  {sym:"n.a.",color:"#8b8578",bg:"#f0ede6",pill:"gry"}
};
// Warning actions for a MANUAL ✗ on a task starting next week (pre-filled ✗ already have
// their own procurement / WMS / ITP actions). Deterministic ids: two tabs creating the same
// action produce one action, since mergeListChanges keeps one item per id.
function readinessActionId(rowId,q){return "ready-"+rowId+"-"+String(q).toLowerCase();}
function readinessWarningText(x,q){
  return "Readiness — "+q+" not ready: "+(x.r.label||"task")+(x.where?" ("+x.where+")":"")+
    ((x.co||x.r.group)?" · "+(x.co||x.r.group):"")+", starts "+fmtDate(x.r.startWeek);
}
function readinessWarning(x,q,zone,owner){
  return newTask({id:readinessActionId(x.r.id,q),text:readinessWarningText(x,q),tags:["Warning"],
    zone:zone,scheduleRowRef:x.r.id,owner:owner||"",due:x.r.startWeek,addedBy:"System"});
}
function readinessMissingActions(zone,schedules,readiness,tasks,owner,fromDate,tenders){
  var have={};(tasks||[]).forEach(function(t){have[t.id]=true;});
  var byRow={};(readiness||[]).forEach(function(e){if(e.zone===zone)byRow[e.rowId]=e;});
  var out=[];
  readinessStarting(zone,schedules,readinessWindows(fromDate)[0],tenders).forEach(function(x){
    var e=byRow[x.r.id];if(!e)return;
    READINESS_Qs.forEach(function(q){
      if(e[q]==="ko"&&!have[readinessActionId(x.r.id,q)])out.push(readinessWarning(x,q,zone,owner));
    });
  });
  return out;
}
function buildZoneWeeklyReport(zone,schedules,rooms,tasks,tenders,opts){
  var t=today();
  var scs=(schedules||[]).filter(function(x){return x.zone===zone;});
  var zTasks=(tasks||[]).filter(function(x){return x.zone===zone;});
  var zRooms=(rooms||[]).filter(function(x){return x.zone===zone;});

  // Monday of next week, then the two after: the +1 / +2 / +3 windows
  var windows=readinessWindows(t);
  var o=opts||{};
  var rdByRow={};(o.readiness||[]).forEach(function(e){if(e.zone===zone)rdByRow[e.rowId]=e;});

  var doneActs=zTasks.filter(function(a){return a.status==="done";});
  var openActs=zTasks.filter(function(a){return a.status!=="done";});
  var prereqs=zTasks.filter(function(a){return (a.tags||[]).indexOf("Prerequisite")>=0;});

  var html='<h1>Weekly Zone Report — '+esc(zone)+'</h1>'+
    '<div class="sub">Riviera Tower · '+esc(fmtDate(t))+' · prepared for the Friday afternoon meeting</div>';
  html+='<div class="kpi">'+
    '<div><b>'+doneActs.length+'</b><span>actions done</span></div>'+
    '<div><b>'+openActs.length+'</b><span>still open</span></div>'+
    '<div><b>'+openActs.filter(function(a){return (a.tags||[]).indexOf("Blocking Point")>=0;}).length+'</b><span>blocking</span></div>'+
    '<div><b>'+prereqs.filter(function(a){return a.status!=="done"&&!a.dateConfirmed;}).length+'</b><span>prereq TBC</span></div>'+
    '<div><b>'+zRooms.length+'</b><span>rooms</span></div>'+
    '</div>';

  // ---- 1. programme progress
  html+='<h2>1 · Programme progress</h2>';
  scs.forEach(function(sc){
    var wl=scheduleWeeks(sc);
    var rowsT=(sc.rows||[]).filter(function(r){return r.kind!=="category";});
    var planned=0,actual=0;
    rowsT.forEach(function(r){
      wl.forEach(function(w){
        var v=(r.cells||{})[w];
        if(v==="plan"||v==="both")planned++;
        if(v==="actual"||v==="both")actual++;
      });
    });
    var pct=planned>0?Math.round(actual/planned*100):0;
    html+='<h3>'+esc(sc.title)+' — '+rowsT.length+' tasks · '+wl.length+' weeks</h3>';
    html+='<table><tr><th>Planned cells</th><th>Actual cells</th><th>Completion</th><th>Tasks started</th><th>Tasks not started</th></tr>'+
      '<tr><td>'+planned+'</td><td>'+actual+'</td>'+
      '<td><span class="pill '+(pct>=90?"grn":pct>=50?"amb":"red")+'">'+pct+'%</span></td>'+
      '<td>'+rowsT.filter(function(r){return Object.keys(r.cells||{}).some(function(w){var v=r.cells[w];return v==="actual"||v==="both";});}).length+'</td>'+
      '<td>'+rowsT.filter(function(r){return !Object.keys(r.cells||{}).some(function(w){var v=r.cells[w];return v==="actual"||v==="both";});}).length+'</td></tr></table>';
  });
  if(scs.length===0)html+='<div class="none">No schedule for this zone.</div>';
  if((o.kpis||[]).length)html+='<h3>KPI</h3>'+kpiReportTable(kpiRows(o.kpis),true);

  // ---- 2. rooms
  html+='<h2>2 · Room by room</h2><table><tr><th style="width:22%">Room</th><th>Tasks</th><th>Blocking</th><th>Prerequisites</th><th>Status</th></tr>';
  zRooms.forEach(function(rm){
    var blockers=zTasks.filter(function(a){
      return a.status!=="done"&&(a.tags||[]).indexOf("Blocking Point")>=0&&
        (a.blockedRooms==="all"||(a.blockedRooms||[]).indexOf(rm.id)>=0);
    });
    var rmRows=[];
    scs.forEach(function(sc){
      var rows=(sc.rows||[]);
      for(var i=0;i<rows.length;i++){
        if(rows[i].kind==="category"&&rows[i].roomId===rm.id){
          for(var j=i+1;j<rows.length&&rows[j].kind!=="category";j++)rmRows.push(rows[j]);
        }
      }
    });
    var rmPq=[];
    rmRows.forEach(function(r){
      zTasks.forEach(function(a){
        if(a.scheduleRowRef===r.id&&(a.tags||[]).indexOf("Prerequisite")>=0)rmPq.push(a);
      });
    });
    var pqTbc=rmPq.filter(function(a){return a.status!=="done"&&!a.dateConfirmed;});
    html+='<tr><td><b>'+esc(rm.name)+'</b></td><td>'+rmRows.length+'</td>'+
      '<td>'+(blockers.length?'<span class="pill red">'+blockers.length+'</span> '+esc(blockers.map(function(b){return b.text;}).join("; ").slice(0,90)):'—')+'</td>'+
      '<td>'+(rmPq.length?(pqTbc.length?'<span class="pill yel">'+pqTbc.length+' TBC</span> ':'<span class="pill grn">all confirmed</span> ')+esc(rmPq.map(function(a){return a.text;}).join("; ").slice(0,80)):'—')+'</td>'+
      '<td>'+(blockers.length?'<span class="pill red">BLOCKED</span>':pqTbc.length?'<span class="pill yel">AT RISK</span>':'<span class="pill grn">CLEAR</span>')+'</td></tr>';
  });
  if(zRooms.length===0)html+='<tr><td colspan="5" class="none">No room in this zone.</td></tr>';
  html+='</table>';

  // ---- 3. procurement delays
  html+='<h2>3 · Forecast delays from procurement</h2>';
  var risks=[];
  scs.forEach(function(sc){
    (sc.rows||[]).forEach(function(r){
      if(r.kind==="category"||!r.tenderRef||!r.startWeek)return;
      var td=(tenders||[]).find(function(x){return x.id===r.tenderRef;});
      if(!td)return;
      var f=readinessDeliveryFloat(r,td);
      if(f&&f.gap<21)risks.push({r:r,td:td,delivery:f.delivery,gap:f.gap,sc:sc});
    });
  });
  risks.sort(function(a,b){return a.gap-b.gap;});
  if(risks.length===0)html+='<div class="none">No task at risk: every linked delivery lands more than 3 weeks before its start.</div>';
  else{
    html+='<table><tr><th style="width:28%">Task</th><th>Tender</th><th>Delivery</th><th>Start week</th><th>Float</th></tr>';
    risks.forEach(function(x){
      html+='<tr><td>'+esc(x.r.label)+'</td><td>'+esc(x.td.title)+'</td><td>'+esc(fmtDate(x.delivery))+'</td>'+
        '<td>'+esc(fmtDate(x.r.startWeek))+'</td>'+
        '<td>'+(x.gap<0?'<span class="pill red">'+(-x.gap)+'d late</span>':'<span class="pill amb">'+x.gap+'d</span>')+'</td></tr>';
    });
    html+='</table>';
  }

  // ---- 4. readiness for the next three weeks
  html+='<h2>4 · Starting in the next 3 weeks — readiness check</h2>';
  html+='<div class="sub" style="margin-bottom:8px">✓ ready · ⚠ watch · ✗ not ready · n.a. not applicable. '+
    'Grey italics = filled by the app from procurement data; bold = answered in the meeting. Empty boxes are to be filled by hand.</div>';
  windows.forEach(function(win){
    var starting=readinessStarting(zone,schedules,win,tenders);
    html+='<h3>Week '+win.k+' — '+esc(fmtDate(win.start))+' · '+starting.length+' task'+(starting.length!==1?"s":"")+' starting</h3>';
    if(starting.length===0){html+='<div class="none">Nothing starting this week.</div>';return;}
    html+='<table class="q"><tr><th style="width:17%">Room / area</th><th style="width:21%">Task</th><th>Subcontractor</th>'+
      READINESS_Qs.map(function(q){return '<th style="text-align:center">'+esc(q)+'</th>';}).join("")+'</tr>';
    starting.forEach(function(x){
      var e=rdByRow[x.r.id],pre=readinessPrefill(x.r,tenders);
      html+='<tr><td><b>'+esc(x.where||"—")+'</b>'+(x.section?'<div style="font-size:9px;color:#8b8578">'+esc(x.section)+'</div>':'')+'</td>'+
        '<td>'+esc(x.r.label)+'<div style="font-size:9px;color:#8b8578">'+esc(x.sc.title)+'</div></td>'+
        '<td>'+esc(x.co||"—")+'</td>'+
        READINESS_Qs.map(function(q){
          var c=readinessCell(e,q,pre),L=READINESS_LOOK[c.v];
          if(!L)return '<td style="text-align:center" class="chk">☐&nbsp;Y&nbsp;&nbsp;☐&nbsp;N</td>';
          return '<td style="text-align:center;color:'+L.color+';'+(c.manual?'font-weight:800':'font-style:italic;opacity:.7')+'" title="'+esc(c.src)+'">'+esc(L.sym)+'</td>';
        }).join("")+'</tr>';
      if(e&&e.note)html+='<tr><td></td><td colspan="'+(2+READINESS_Qs.length)+'" style="font-size:10px;color:#3a3f47">📝 '+esc(e.note)+'</td></tr>';
    });
    html+='</table>';
  });

  // ---- 5. actions
  html+='<h2>5 · Actions</h2><h3>Not done ('+openActs.length+')</h3>';
  if(openActs.length===0)html+='<div class="none">Nothing open.</div>';
  else{
    html+='<table><tr><th style="width:46%">Action</th><th>Owner</th><th>Due</th><th>Level</th></tr>';
    openActs.slice().sort(function(a,b){return (a.due||"9999").localeCompare(b.due||"9999");}).forEach(function(a){
      var blk=(a.tags||[]).indexOf("Blocking Point")>=0, pq=(a.tags||[]).indexOf("Prerequisite")>=0;
      var late=a.due&&a.due<t;
      html+='<tr><td>'+esc(a.text)+'</td><td>'+esc(a.owner||"—")+'</td>'+
        '<td>'+(a.due?(late?'<span class="pill red">'+esc(fmtDate(a.due))+'</span>':esc(fmtDate(a.due))):'—')+'</td>'+
        '<td>'+(blk?'<span class="pill red">blocking</span>':pq?'<span class="pill yel">prerequisite</span>':'<span class="pill gry">action</span>')+'</td></tr>';
    });
    html+='</table>';
  }
  html+='<h3>Done ('+doneActs.length+')</h3>';
  if(doneActs.length===0)html+='<div class="none">Nothing closed yet.</div>';
  else{
    html+='<table><tr><th style="width:60%">Action</th><th>Owner</th><th>Closed</th></tr>';
    doneActs.slice().sort(function(a,b){return (b.completedAt||"").localeCompare(a.completedAt||"");}).forEach(function(a){
      html+='<tr><td>'+esc(a.text)+'</td><td>'+esc(a.owner||"—")+'</td><td>'+esc(a.completedAt?fmtDate(a.completedAt):"—")+'</td></tr>';
    });
    html+='</table>';
  }

  html+='<div class="foot">Riviera Tower Project Pilot Tracker · build '+esc(APP_BUILD)+' · zone '+esc(zone)+'</div>';
  return html;
}

// Report 1 — procurement, one section per package.
// Sections of the procurement report. "status" is always printed; the rest can be
// switched off from the dialog behind the 📑 button (ProcReportButton).
var PROC_REPORT_SECTIONS=[
  {key:"awards", label:"Awards & contract conditions"},
  {key:"actions",label:"Open actions"},
  {key:"mar",    label:"MAR list (MSS + approval)"},
  {key:"wmsItp", label:"WMS / ITP list"}
];
var PROC_REPORT_DEFAULTS={awards:true,actions:false,mar:true,wmsItp:true};

// The report reads the same sources as the tender sheet, so the two cannot disagree:
// - contract: either signature date (the sheet writes signedAllDone; older records may
//   only have signedDone or done);
// - ACC / WMS / ITP / MAR: the submission cycles (cyclesOfStep / cyclesOfMat), which
//   understand every wording ever stored — code A-D, "Approved A", the old Status
//   column, "approved". Reading approvalStatus alone missed most of them.
function procSignedDate(td){
  var ct=((td&&td.stepDates)||{}).contract||{};
  return ct.signedAllDone||ct.signedDone||ct.done||"";
}
function procDocState(cycles){
  var last=(cycles||[])[(cycles||[]).length-1]||null;
  var none={label:"not submitted",cls:"gry",approved:false,submitted:"",returned:""};
  if(!last)return none;
  var info=last.code?cycleCodeInfo(last.code):null;
  if(info)return{label:info.legacy+(info.approved&&last.returned?" · "+fmtDate(last.returned):""),
    cls:info.approved?"grn":"red",approved:info.approved,submitted:last.submitted||"",returned:last.returned||""};
  if(last.submitted)return{label:"with client"+(last.rev?" R"+last.rev:""),cls:"yel",approved:false,submitted:last.submitted,returned:""};
  return none;
}
function procStepState(td,k){try{return procDocState(cyclesOfStep(td,k));}catch(e){return procDocState([]);}}
function procMatState(m,kind){try{return procDocState(cyclesOfMat(m,kind));}catch(e){return procDocState([]);}}

function buildProcurementReport(tenders,tasks,packages,opts){
  // No opts = the historical full report, so any other caller keeps its behaviour.
  var o=Object.assign({awards:true,actions:true,mar:true,wmsItp:true},opts||{});
  var t=today();
  var tds=(tenders||[]).slice();
  // o.depts = list of Departments to print (null / absent = all of them).
  if(Array.isArray(o.depts))tds=tds.filter(function(x){return o.depts.indexOf(x.package||"— no package —")>=0;});
  var pkgs=[...new Set(tds.map(function(x){return x.package||"— no package —";}))].sort();
  var openAll=(tasks||[]).filter(function(a){return a.status!=="done"&&a.tenderRef;});

  var accApproved=tds.filter(function(x){return procStepState(x,"acc").approved;}).length;
  var signedCount=tds.filter(function(x){return !!procSignedDate(x);}).length;
  var omitted=PROC_REPORT_SECTIONS.filter(function(s){return !o[s.key];}).map(function(s){return s.label;});

  var html='<h1>Procurement Report</h1><div class="sub">Riviera Tower · generated '+esc(fmtDate(t))+' · '+tds.length+' Package'+(tds.length!==1?'s':'')+' across '+pkgs.length+' department'+(pkgs.length!==1?'s':'')+
    (Array.isArray(o.depts)?' (selection: '+esc(pkgs.join(", "))+')':'')+
    (omitted.length?' · not included: '+esc(omitted.join(", ")):'')+'</div>';
  html+='<div class="kpi">'+
    (o.actions
      ?'<div><b>'+openAll.length+'</b><span>open actions</span></div>'+
       '<div><b>'+openAll.filter(function(a){return (a.tags||[]).indexOf("Blocking Point")>=0;}).length+'</b><span>blocking</span></div>'+
       '<div><b>'+openAll.filter(function(a){return a.due&&a.due<t;}).length+'</b><span>overdue</span></div>'
      :'<div><b>'+signedCount+'</b><span>contracts signed</span></div>'+
       '<div><b>'+(tds.length-signedCount)+'</b><span>not signed</span></div>')+
    '<div><b>'+accApproved+'</b><span>ACC approved</span></div>'+
    '</div>'+
    '<div style="font-size:10px;color:#8b8578;margin-bottom:14px">Float = days between the forecast delivery and the start on site. '+
    '<span class="pill red">red</span> the material arrives after the crew · '+
    '<span class="pill amb">amber</span> less than 3 weeks of cover · '+
    '<span class="pill grn">green</span> comfortable.</div>';

  pkgs.forEach(function(p){
    var list=tds.filter(function(x){return (x.package||"— no package —")===p;})
      .sort(function(a,b){return (a.title||"").localeCompare(b.title||"");});
    html+='<div class="pkg"><h2>'+esc(p)+' <span style="font-weight:400;font-size:11px;color:#8b8578">· '+list.length+' tender'+(list.length!==1?"s":"")+'</span></h2>';

    // --- procurement recap
    html+='<h3>Procurement status</h3><table><tr><th>Tender</th><th>Ref</th><th>Contract</th><th>ACC / Aconex</th><th>Approval</th><th>Delivery</th><th>Start on site</th><th>Float</th></tr>';
    list.forEach(function(td){
      var acc=(td.stepDates||{}).acc||{};
      var proc=(function(){try{return calcProcurement(td);}catch(e){return{};}})();
      var accS=procStepState(td,"acc");
      var signed=procSignedDate(td);
      // Float = days between the delivery forecast and the start on site. Under three weeks
      // is the same warning the schedule shows; negative means the crew arrives first.
      var floatTxt='—',rowStyle='',floatCell='<td>—</td>';
      var _ds=procDeliveryState(proc.deliveryDate,td.startOnSite);
      if(_ds){
        var gap=_ds.gap;
        if(gap<0){floatCell='<td><span class="pill red">'+(-gap)+'d LATE</span></td>';rowStyle=' style="background:#fdeced"';}
        else if(gap<21){floatCell='<td><span class="pill amb">'+gap+'d</span></td>';rowStyle=' style="background:#fdf6ec"';}
        else floatCell='<td><span class="pill grn">'+gap+'d</span></td>';
      }
      html+='<tr'+rowStyle+'><td><b>'+esc(td.title)+'</b></td>'+
        '<td>'+esc(acc.reference||td.reference||'—')+'</td>'+
        '<td>'+(signed?'<span class="pill grn">signed '+esc(fmtDate(signed))+'</span>':'<span class="pill gry">not signed</span>')+'</td>'+
        '<td>'+(accS.submitted?esc(fmtDate(accS.submitted)):'<span class="none">not submitted</span>')+'</td>'+
        '<td><span class="pill '+accS.cls+'">'+esc(accS.label)+'</span></td>'+
        '<td>'+(proc.deliveryDate?esc(fmtDate(proc.deliveryDate)):'—')+'</td>'+
        '<td>'+(td.startOnSite?esc(fmtDate(td.startOnSite)):'—')+'</td>'+
        floatCell+'</tr>';
    });
    html+='</table>';

    // --- awards: one line per subcontractor retained, with its conditions and bonds
    var aws=[];
    list.forEach(function(td){(td.awards||[]).forEach(function(a){aws.push({td:td,a:normAward(a)});});});
    if(o.awards&&aws.length){
      html+='<h3>Awards &amp; contract conditions ('+aws.length+')</h3><table><tr><th>Tender</th><th>Subcontractor</th><th>Status</th>'+
        '<th>Lump sum</th><th>Advance</th><th>Retention</th><th>Delay damages</th><th>Contract period</th><th>Bonds</th></tr>';
      aws.forEach(function(x){
        var a=x.a,f=a.fin,st=awardStatus(a.status);
        var stCls=a.status==="signed"?"grn":a.status==="awarded"?"blu":"gry";
        var alerts=awardAlerts(a,x.td.startOnSite||"",t);
        var red=alerts.some(function(z){return z.lvl==="red";});
        function bond(name,on,amt,tr){
          if(!on)return '';
          var cls=tr.status==="received"?"grn":tr.status==="released"?"gry":"yel";
          var exp=tr.status==="received"&&tr.expiry?' · exp. '+esc(fmtDate(tr.expiry)):'';
          if(tr.status==="received"&&tr.expiry){var d=awardDaysBetween(t,tr.expiry);if(d<0)cls="red";else if(d<=AWARD_BOND_WARN_DAYS)cls="amb";}
          return '<div><span class="pill '+cls+'">'+esc(name)+' '+esc(tr.status||"pending")+exp+'</span>'+(isNaN(amt)?'':' '+esc(momEur(amt)))+'</div>';
        }
        var advOn=a.advBond.required==="yes"||(a.advBond.required===""&&momNum(f.advance)>0);
        var advPct=momPct(f.advance,f.lumpSum);
        html+='<tr'+(red?' style="background:#fdeced"':'')+'><td>'+esc(x.td.title)+'</td>'+
          '<td><b>'+esc(a.subcontractor||"—")+'</b>'+(a.scope?'<div style="font-size:10px;color:#8b8578">'+esc(a.scope)+'</div>':'')+'</td>'+
          '<td><span class="pill '+stCls+'">'+esc(st.label)+'</span></td>'+
          '<td>'+(esc(momEur(f.lumpSum))||'—')+'</td>'+
          '<td>'+(momEur(f.advance)?esc(momEur(f.advance))+(advPct?' ('+esc(advPct)+')':''):'—')+'</td>'+
          '<td>'+(esc(String(f.retention||"").trim())||'—')+'</td>'+
          '<td>'+(momEur(f.delayDamages)?esc(momEur(f.delayDamages))+'/day':'—')+'</td>'+
          '<td>'+(a.contractStart||a.contractEnd?esc(fmtDate(a.contractStart)||"?")+' → '+esc(fmtDate(a.contractEnd)||"?"):'—')+'</td>'+
          '<td>'+(bond("PB",f.perfBond==="yes",awardPerfBondAmount(a),a.perfBondTrack)+bond("AP",advOn,awardAdvBondAmount(a),a.advBond)||'—')+'</td></tr>';
      });
      html+='</table>';
    }

    // --- open actions
    if(o.actions){
    var acts=openAll.filter(function(a){
      var td=tds.find(function(x){return x.id===a.tenderRef;});
      return td&&(td.package||"— no package —")===p;
    }).sort(function(a,b){return (a.due||"9999").localeCompare(b.due||"9999");});
    html+='<h3>Open actions ('+acts.length+')</h3>';
    if(acts.length===0)html+='<div class="none">No open action.</div>';
    else{
      html+='<table><tr><th style="width:44%">Action</th><th>Tender</th><th>Owner</th><th>Due</th><th>Level</th></tr>';
      acts.forEach(function(a){
        var td=tds.find(function(x){return x.id===a.tenderRef;});
        var blk=(a.tags||[]).indexOf("Blocking Point")>=0;
        var warn=(a.tags||[]).indexOf("Warning")>=0;
        var late=a.due&&a.due<t;
        html+='<tr><td>'+esc(a.text)+'</td><td>'+esc(td?td.title:"")+'</td><td>'+esc(a.owner||"—")+'</td>'+
          '<td>'+(a.due?(late?'<span class="pill red">'+esc(fmtDate(a.due))+'</span>':esc(fmtDate(a.due))):'—')+'</td>'+
          '<td>'+(blk?'<span class="pill red">blocking</span>':warn?'<span class="pill amb">warning</span>':'<span class="pill gry">info</span>')+'</td></tr>';
      });
      html+='</table>';
    }
    }

    // --- MAR
    if(o.mar){
    var mars=[];
    list.forEach(function(td){(td.materials||[]).forEach(function(m){mars.push({td:td,m:m});});});
    html+='<h3>MAR — material approval requests ('+mars.length+')</h3>';
    if(mars.length===0)html+='<div class="none">No material registered.</div>';
    else{
      html+='<table><tr><th style="width:28%">Material</th><th>Tender</th><th>MSS</th><th>MAR submitted</th><th>Ref</th><th>Approval</th><th>Lead time</th></tr>';
      mars.forEach(function(x){
        var ms=procMatState(x.m,"mar");
        html+='<tr><td><b>'+esc(x.m.name||x.m.title||"(unnamed)")+'</b></td><td>'+esc(x.td.title)+'</td>'+
          '<td>'+(x.m.mssDone?esc(fmtDate(x.m.mssDone)):'—')+'</td>'+
          '<td>'+(ms.submitted?esc(fmtDate(ms.submitted)):'—')+'</td>'+
          '<td>'+esc(x.m.marRef||x.m.mssRef||"—")+'</td>'+
          '<td><span class="pill '+ms.cls+'">'+esc(ms.label)+'</span></td>'+
          '<td>'+esc(x.m.leadTime||"—")+'</td></tr>';
      });
      html+='</table>';
    }
    }

    // --- WMS / ITP
    if(o.wmsItp){
    html+='<h3>WMS &amp; ITP</h3><table><tr><th style="width:30%">Tender</th><th>Doc</th><th>Theoretical</th><th>Target</th><th>Done</th><th>Ref</th><th>Approval</th></tr>';
    list.forEach(function(td){
      var theo=theoreticalDates(td);
      ["wms","itp"].forEach(function(k){
        var d=(td.stepDates||{})[k]||{};
        var ds=procStepState(td,k);
        var due=d.target||theo[k].theoretical;
        var late=due&&due<t&&!ds.submitted;
        html+='<tr><td>'+esc(td.title)+'</td><td><span class="pill '+(k==="wms"?"blu":"gry")+'">'+k.toUpperCase()+'</span></td>'+
          '<td>'+(theo[k].theoretical?esc(fmtDate(theo[k].theoretical)):'—')+'</td>'+
          '<td>'+(d.target?(late?'<span class="pill red">'+esc(fmtDate(d.target))+'</span>':esc(fmtDate(d.target))):'—')+'</td>'+
          '<td>'+(ds.submitted?esc(fmtDate(ds.submitted)):'—')+'</td>'+
          '<td>'+esc(d.reference||"—")+'</td>'+
          '<td><span class="pill '+ds.cls+'">'+esc(ds.label)+'</span></td></tr>';
      });
    });
    html+='</table>';
    }
    html+='</div>';
  });

  html+='<div class="foot">Riviera Tower Project Pilot Tracker · build '+esc(APP_BUILD)+'</div>';
  return html;
}

// Last choice made in the dialog, kept for the session only (never written to Firebase).
var _procReportOpts=null;

// The 📑 button of TendersView and its options dialog. Self-contained so that TendersView
// gets no new hook (it has early returns).
function ProcReportButton({tenders,tasks,packages}){
  const [open,setOpen]=useState(false);
  const [opts,setOpts]=useState(function(){return Object.assign({},PROC_REPORT_DEFAULTS,_procReportOpts||{});});
  // Departments present in the Package list, with their Package count.
  var deptCounts={};
  (tenders||[]).forEach(function(x){var d=x.package||"— no package —";deptCounts[d]=(deptCounts[d]||0)+1;});
  var allDepts=Object.keys(deptCounts).sort();
  // opts.depts null = every department (also the ones created later); otherwise the ticked list.
  var selDepts=Array.isArray(opts.depts)?opts.depts.filter(function(d){return deptCounts[d];}):allDepts;
  function setDepts(list){
    var n=Object.assign({},opts);
    n.depts=list.length===allDepts.length?null:list;
    setOpts(n);
  }
  function toggleDept(d,on){
    var cur=selDepts.filter(function(x){return x!==d;});
    if(on)cur.push(d);
    setDepts(allDepts.filter(function(x){return cur.indexOf(x)>=0;}));
  }
  function run(){
    if(!selDepts.length){safeAlert("Select at least one department.");return;}
    var o=Object.assign({},opts,{depts:selDepts.length===allDepts.length?null:selDepts});
    _procReportOpts=o;
    var title=opts.actions?"Procurement Report":"Procurement Report - status";
    if(o.depts&&o.depts.length<=3)title+=" - "+o.depts.join(", ");
    openReport(title,buildProcurementReport(tenders,tasks,packages,o));
    setOpen(false);
  }
  return <React.Fragment>
    <button className="btn" title="One printable PDF per package: procurement status, and optionally awards, open actions, MAR and WMS/ITP"
      onClick={function(){setOpen(true);}}>📑 Procurement report</button>
    {open&&<div className="overlay" onClick={function(e){if(e.target===e.currentTarget)setOpen(false);}}>
      <div className="modal" style={{maxWidth:420}}>
        <div className="modal-hdr">
          <div className="modal-title">📑 Procurement report</div>
          <button onClick={function(){setOpen(false);}} style={{background:"none",border:"none",fontSize:20,cursor:"pointer",color:"#bbb"}}>×</button>
        </div>
        <div className="modal-body">
          <div style={{fontSize:10,fontWeight:700,color:"#888",textTransform:"uppercase",letterSpacing:".06em",marginBottom:8}}>Include</div>
          <label style={{display:"flex",alignItems:"center",gap:8,fontSize:12,fontWeight:600,textTransform:"none",letterSpacing:"normal",margin:"0 0 8px",opacity:.6}}>
            <input type="checkbox" checked disabled style={{width:13,height:13}}/>
            Procurement status <span style={{fontWeight:400,color:"#888"}}>· always included</span>
          </label>
          {PROC_REPORT_SECTIONS.map(function(sec){
            return <label key={sec.key} style={{display:"flex",alignItems:"center",gap:8,fontSize:12,fontWeight:600,textTransform:"none",letterSpacing:"normal",margin:"0 0 8px",cursor:"pointer"}}>
              <input type="checkbox" checked={!!opts[sec.key]} style={{width:13,height:13}}
                onChange={function(e){var n=Object.assign({},opts);n[sec.key]=e.target.checked;setOpts(n);}}/>
              {sec.label}
            </label>;
          })}
          <div style={{display:"flex",alignItems:"center",gap:8,marginTop:14,marginBottom:8}}>
            <div style={{fontSize:10,fontWeight:700,color:"#888",textTransform:"uppercase",letterSpacing:".06em"}}>
              Departments <span style={{fontWeight:400}}>· {selDepts.length}/{allDepts.length}</span>
            </div>
            <span style={{flex:1}}/>
            <button className="btn btn-sm" onClick={function(){setDepts(allDepts.slice());}}>All</button>
            <button className="btn btn-sm" onClick={function(){setDepts([]);}}>None</button>
          </div>
          <div style={{maxHeight:240,overflowY:"auto",border:"1px solid var(--rule)",borderRadius:6,padding:"6px 8px"}}>
            {allDepts.map(function(d){
              return <label key={d} style={{display:"flex",alignItems:"center",gap:8,fontSize:12,fontWeight:500,textTransform:"none",letterSpacing:"normal",margin:"0 0 6px",cursor:"pointer"}}>
                <input type="checkbox" checked={selDepts.indexOf(d)>=0} style={{width:13,height:13}}
                  onChange={function(e){toggleDept(d,e.target.checked);}}/>
                <span style={{flex:1}}>{d}</span>
                <span style={{color:"#888",fontSize:11}}>{deptCounts[d]}</span>
              </label>;
            })}
            {!allDepts.length&&<div style={{fontSize:12,color:"#888"}}>No Package yet.</div>}
          </div>
        </div>
        <div className="modal-footer">
          <button className="btn" onClick={function(){setOpen(false);}}>Cancel</button>
          <button className="btn btn-gold" onClick={run}>Open report</button>
        </div>
      </div>
    </div>}
  </React.Fragment>;
}

// A table whose first row holds only <th> cells gets that row moved into a <thead>, so the
// browser repeats it at the top of every printed page (most reports write their header
// row as a plain <tr><th>…, which prints once only). Tables that already have a <thead>
// are left alone; the rows after it fall into the implicit <tbody>.
function reportHeadRows(html){
  return String(html).replace(/<table\b([^>]*)>(\s*)(<tr\b[^>]*>((?:(?!<\/tr>)[\s\S])*)<\/tr>)/gi,function(all,attrs,sp,row,cells){
    if(/<td\b/i.test(cells)||!/<th\b/i.test(cells)||/<table\b/i.test(cells))return all;
    return '<table'+attrs+'>'+sp+'<thead>'+row+'</thead>';
  });
}
function openReport(title,bodyHtml){
  bodyHtml=reportHeadRows(bodyHtml);
  var w=window.open("","_blank");
  if(!w){safeAlert("Your browser blocked the report window.\n\nAllow pop-ups for this site, then try again.");return;}
  // The document title is what Chrome, Edge and Safari propose as the PDF file name in
  // "Save as PDF", so it has to be exactly the name the user wants on disk.
  // Without the viewport tag phones lay the page out 980px wide and shrink it onto the
  // sheet, which prints the report small with wide margins whatever @page says.
  w.document.write("<!DOCTYPE html><html><head><meta charset=\"utf-8\"/><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"/><title>"+esc(title)+
    "</title><link href=\"https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600;700&family=IBM+Plex+Sans+Condensed:wght@600;700&family=IBM+Plex+Mono:wght@400;500;600;700&display=swap\" rel=\"stylesheet\"/><style>"+REPORT_CSS+"</style></head><body>"+
    "<div class=\"noprint\">"+
      "<button onclick=\"window.print()\">🖨 Print / Save as PDF</button>"+
      "<span class=\"fn\">File name: <b>"+esc(title)+"</b></span>"+
      "<span class=\"hint\">In the print dialog choose <b>Save as PDF</b> — the name above is proposed automatically. Tick <b>Background graphics</b> to keep the colours.</span>"+
    "</div>"+
    bodyHtml+"</body></html>");
  w.document.close();
  // Chrome, Edge and Safari use document.title as the proposed PDF file name. Writing it
  // again after close(), and once more right before printing, is what makes it stick.
  try{
    w.document.title=title;
    w.addEventListener("beforeprint",function(){w.document.title=title;});
    w.focus();
  }catch(e){}
  // Some browsers only pick the title up once the document is fully parsed.
  try{w.document.title=title;}catch(e){}
}
function TrackersView({trackers,setTrackers,saveX,people,packages,tags,tenders,contractors,tagrules,pkgrules,tasks,saveTasks,zones}){
  const [trackerQ,setTrackerQ]=useState("");
  const [view,setView]=useState("list");
  const [sel,setSel]=useState(null);
  const [showForm,setShowForm]=useState(false);
  const [formData,setFormData]=useState(null);
  const [showImport,setShowImport]=useState(false);

  const openNew=()=>{setFormData(newTracker());setShowForm(true);};
  const openEdit=tr=>{setFormData(JSON.parse(JSON.stringify(tr)));setShowForm(true);};

  const saveTracker=td=>{
    const d=trackers.find(x=>x.id===td.id)?trackers.map(x=>x.id===td.id?td:x):[td,...trackers];
    saveX(d);setShowForm(false);
    if(sel&&sel.id===td.id)setSel(td);
  };
  const delTracker=id=>{if(safeConfirm("Delete tracker? Any linked actions will remain in Actions but lose their tracker link.")){saveX(trackers.filter(t=>t.id!==id));setSel(null);setView("list");}};

  // Unified actions for a tracker: entries in the shared tasks collection tagged with this trackerRef.
  // This is the SAME action object that can also appear in a Package or Zone view — no duplication.
  function trackerTasks(trId){return(tasks||[]).filter(function(t){return t.trackerRef===trId;});}

  const updAction=(taskId,field,val)=>{
    saveTasks((tasks||[]).map(function(t){return t.id!==taskId?t:stampModified(Object.assign({},t,{[field]:val}));}));
  };
  const addAction=(trId,isInfo)=>{
    var td={trackerRef:trId,text:"",owner:"",package:"",status:"pending",importance:1,urgence:1,tags:[]};
    if(isInfo)td.isInfo=true;
    saveTasks([newTask(td),...(tasks||[])]);
  };
  const delAction=(taskId)=>{
    if(safeConfirm("Delete this action?"))saveTasks((tasks||[]).filter(function(t){return t.id!==taskId;}));
  };

  // One-click migration: convert legacy embedded tracker.actions[] into unified tasks (so they can be sent to Zones/Packages too)
  function migrateLegacy(tr){
    var newTasksArr=(tr.actions||[]).map(function(ac){
      return newTask({
        text:ac.text||"",owner:ac.owner||"",package:ac.package||"",status:ac.status||"pending",
        importance:ac.importance||1,urgence:ac.urgence||1,due:ac.due||"",tags:ac.tags||[],
        note:ac.details||"",trackerRef:tr.id,createdAt:ac.createdAt||today()
      });
    });
    saveTasks([...newTasksArr,...(tasks||[])]);
    var d=trackers.map(function(t){return t.id!==tr.id?t:Object.assign({},t,{actions:[]});});
    saveX(d);
    setSel(d.find(function(t){return t.id===tr.id;}));
  }

  function handleExcelImport(rows){
    if(!sel)return;
    var newTasksArr=rows.map(function(r){
      return newTask({text:r.text,owner:r.owner||"",package:r.package||"",due:r.due||"",trackerRef:sel.id,importance:1,urgence:1,tags:[]});
    });
    saveTasks([...newTasksArr,...(tasks||[])]);
    setShowImport(false);
  }

  if(view==="detail"&&sel){
    var unifiedActions=trackerTasks(sel.id);
    var legacyCount=(sel.actions||[]).length;
    const done=unifiedActions.filter(a=>a.status==="done").length;
    const pct=unifiedActions.length?Math.round(done/unifiedActions.length*100):0;
    return <div>
      <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:16,flexWrap:"wrap"}}>
        <button className="btn btn-sm" onClick={()=>setView("list")}>← Trackers</button>
        <div style={{flex:1}}><div className="page-title">{sel.title}</div>
          {sel.description&&<div className="page-sub">{sel.description}</div>}
        </div>
        <button className="btn btn-sm" onClick={()=>setShowImport(true)}>Import Excel</button>
        <button className="btn btn-sm" onClick={()=>openEdit(sel)}>Edit</button>
        <button className="btn btn-sm btn-danger" onClick={()=>delTracker(sel.id)}>Delete</button>
      </div>
      <div className="kpi-strip" style={{maxWidth:520}}>
        <div className="kpi"><div className="kpi-l">Actions</div><div className="kpi-v">{unifiedActions.length}</div></div>
        <div className="kpi"><div className="kpi-l">Done</div><div className="kpi-v">{done}</div></div>
        <div className="kpi"><div className="kpi-l">Open</div><div className="kpi-v">{unifiedActions.length-done}</div></div>
        <div className="kpi"><div className="kpi-l">Progress</div><div className="kpi-v">{pct}<small>%</small></div></div>
      </div>

      {legacyCount>0&&<div style={{padding:"10px 14px",background:"var(--surface)",border:"1px solid var(--rule)",borderLeft:"3px solid var(--amber)",borderRadius:"var(--r-sm)",marginBottom:14,display:"flex",alignItems:"center",gap:10,flexWrap:"wrap"}}>
        <span style={{fontSize:12,color:"var(--ink-2)",flex:1}}>This tracker has {legacyCount} older action{legacyCount!==1?"s":""} not yet unified with the shared Actions system — they can't be sent to a Zone or filtered elsewhere yet. Migrate them to unlock full tagging.</span>
        <button className="btn btn-sm" onClick={()=>migrateLegacy(sel)}>Migrate now</button>
      </div>}

      {unifiedActions.length===0&&legacyCount===0&&<div className="empty" style={{padding:"20px 0"}}><div className="empty-txt">No actions yet. Add one manually or import from Excel.</div></div>}

      {unifiedActions.map(ac=>{
        const sc=calcScore(ac.importance||1,ac.urgence||1);const ss=scoreStyle(sc);
        const ccs=getAllCCs(ac.tags||[],ac.package||"",ac.owner||"",tagrules,pkgrules);
        return <div key={ac.id} className="ac-item">
          <div className="ac-check" style={{borderColor:ac.status==="done"?"#1e6b3a":"#ddd",background:ac.status==="done"?"#1e6b3a":"transparent",flexShrink:0}}
            onClick={()=>updAction(ac.id,"status",ac.status==="done"?"pending":"done")}>
            {ac.status==="done"&&<span style={{fontSize:11,color:"#fff",fontWeight:900}}>✓</span>}
          </div>
          <div style={{flex:1,minWidth:0}}>
            <input type="text" value={ac.text} onChange={e=>updAction(ac.id,"text",e.target.value)} placeholder="Action…"
              style={{width:"100%",fontSize:13,fontWeight:500,border:"none",borderBottom:"1px solid #f0ede6",borderRadius:0,padding:"2px 0",background:"transparent",marginBottom:6}}/>
            <div style={{display:"flex",gap:6,marginBottom:5}}>
              <input type="date" min="1990-01-01" max="2200-12-31" value={ac.due||""} onChange={e=>updAction(ac.id,"due",e.target.value)} style={{flex:1,fontSize:11,padding:"3px 6px"}}/>
              <select value={ac.status} onChange={e=>updAction(ac.id,"status",e.target.value)} style={{flex:1,fontSize:11,padding:"3px 6px"}}>
                {STATUS_OPTS.map(s=><option key={s} value={s}>{STATUS_ICONS[s]} {s}</option>)}
              </select>
            </div>
            <div style={{display:"flex",gap:6,marginBottom:5}}>
              <select value={ac.owner||""} onChange={e=>updAction(ac.id,"owner",e.target.value)} style={{flex:1,fontSize:11,padding:"3px 6px"}}>
                <option value="">— owner —</option>{people.map(p=><option key={p} value={p}>{p.split(",")[0]}</option>)}
              </select>
              <select value={ac.package||""} onChange={e=>updAction(ac.id,"package",e.target.value)} style={{flex:1,fontSize:11,padding:"3px 6px"}}>
                <option value="">— package —</option>{packages.map(p=><option key={p} value={p}>{p}</option>)}
              </select>
              <select value={ac.zone||""} onChange={e=>updAction(ac.id,"zone",e.target.value)} style={{flex:1,fontSize:11,padding:"3px 6px",color:ac.zone?"#4a4740":"inherit",fontWeight:ac.zone?700:400}}>
                <option value="">📍 — no zone —</option>{(zones||[]).map(z=><option key={z} value={z}>📍 {z}</option>)}
              </select>
            </div>

            <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:5}}>
              <span style={{fontSize:10,fontWeight:700,color:"#aaa",minWidth:20}}>I</span>
              {[1,2,3].map(v=><button key={v} onClick={()=>updAction(ac.id,"importance",v)}
                style={{width:22,height:22,borderRadius:4,border:"1.5px solid "+((ac.importance||1)===v?"#1c1c1e":"#ddd"),background:(ac.importance||1)===v?"#1c1c1e":"#fff",color:(ac.importance||1)===v?"#fff":"#aaa",fontFamily:"inherit",fontSize:11,fontWeight:800,cursor:"pointer"}}>{v}</button>)}
              <span style={{fontSize:10,fontWeight:700,color:"#aaa",marginLeft:6,minWidth:20}}>U</span>
              {[1,2,3].map(v=><button key={v} onClick={()=>updAction(ac.id,"urgence",v)}
                style={{width:22,height:22,borderRadius:4,border:"1.5px solid "+((ac.urgence||1)===v?"#1c1c1e":"#ddd"),background:(ac.urgence||1)===v?"#1c1c1e":"#fff",color:(ac.urgence||1)===v?"#fff":"#aaa",fontFamily:"inherit",fontSize:11,fontWeight:800,cursor:"pointer"}}>{v}</button>)}
              {sc>1&&<span className="chip" style={{background:ss.bg,color:ss.color,fontSize:10,marginLeft:4}}>{ss.label}</span>}
            </div>

            <div style={{display:"flex",gap:4,flexWrap:"wrap",marginBottom:4}}>
              {tags.map(tg=>{const on=(ac.tags||[]).includes(tg);const tc=tagColor(tg);return <button key={tg} onClick={()=>{const cur=ac.tags||[];updAction(ac.id,"tags",on?cur.filter(x=>x!==tg):[...cur,tg]);}}
                style={{padding:"2px 8px",borderRadius:12,border:"1.5px solid "+(on?tc.color:"#ddd"),background:on?tc.bg:"#fff",color:on?tc.color:"#bbb",fontFamily:"inherit",fontSize:10,fontWeight:700,cursor:"pointer"}}>{tg}</button>;})}
            </div>

            {ccs.length>0&&<div style={{display:"flex",gap:4,flexWrap:"wrap",alignItems:"center"}}>
              <span style={{fontSize:10,fontWeight:700,color:"#aaa"}}>CC:</span>
              {ccs.map((p,i)=><span key={p} style={{fontSize:10,padding:"1px 7px",borderRadius:20,background:"#e6f2e9",color:"#1e6b3a",fontWeight:700,border:"1px solid #cfe3d5"}}>CC{i+1} {p.split(",")[0]}</span>)}
            </div>}

            <textarea value={ac.note||""} onChange={e=>updAction(ac.id,"note",e.target.value)} placeholder="Details…"
              style={{width:"100%",marginTop:5,fontSize:11,minHeight:30,border:"1px solid #f0ede6",borderRadius:5,padding:"3px 6px",background:"#fafaf8",resize:"vertical"}}/>
          </div>
          <button className="btn btn-sm btn-danger" onClick={()=>delAction(ac.id)} style={{padding:"3px 7px",flexShrink:0,alignSelf:"flex-start"}}>🗑</button>
        </div>;
      })}
      <div style={{display:"flex",gap:8,alignItems:"center",marginTop:8}}>
        <button className="btn btn-sm" onClick={function(){addAction(sel.id,false);}}>＋ Add Action</button>
        <button className="btn btn-sm" onClick={function(){addAction(sel.id,true);}}>＋ Add Info</button>
      </div>
      {showForm&&formData&&<TrackerFormModal data={formData} onChange={setFormData} onSave={saveTracker} onClose={()=>setShowForm(false)} people={people} packages={packages} tags={tags}/>}
      {showImport&&<ExcelImportModal onImport={handleExcelImport} onClose={()=>setShowImport(false)} people={people} packages={packages}/>}
    </div>;
  }

  var filteredTr=trackerQ?trackers.filter(function(t){return (t.title||"").toLowerCase().includes(trackerQ.toLowerCase());}):trackers;
  return <div>
    <div className="page-hdr">
      <div><div className="page-title">Trackers</div><div className="page-sub">Action groups by theme or project phase — actions here are the same shared actions visible in Packages/Zones</div></div>
      <button className="btn btn-gold" onClick={openNew}>＋ New Tracker</button>
    </div>
    <div style={{marginBottom:12}}>
      <input type="text" value={trackerQ} onChange={function(e){setTrackerQ(e.target.value);}} placeholder="Search tracker…" style={{width:220,padding:"5px 10px",fontSize:12}}/>
    </div>
    {filteredTr.length===0?<div className="empty"><div className="empty-txt">{trackerQ?"No tracker matches your search.":"No trackers yet. Create one to track a recurring theme."}</div></div>
    :<div>{filteredTr.map(tr=>{
      var unified=trackerTasks(tr.id);
      var totalCount=unified.length+(tr.actions||[]).length;
      var doneCount=unified.filter(a=>a.status==="done").length+(tr.actions||[]).filter(a=>a.status==="done").length;
      const pct=totalCount?Math.round(doneCount/totalCount*100):0;
      return <div key={tr.id} className="trk-row" onClick={()=>{setSel(tr);setView("detail");}}>
        <div style={{minWidth:0}}>
          <div className="trk-t">{tr.title}</div>
          <div className="trk-d">{tr.description?tr.description+" · ":""}Created {fmtDate(tr.createdAt)}</div>
        </div>
        <div className="meter"><i className={pct===100?"good":""} style={{width:pct+"%"}}/></div>
        <div className="trk-n">{doneCount}/{totalCount} · {pct}%</div>
      </div>;
    })}</div>}
    {showForm&&formData&&<TrackerFormModal data={formData} onChange={setFormData} onSave={saveTracker} onClose={()=>setShowForm(false)} people={people} packages={packages} tags={tags}/>}
  </div>;
}


function DashboardView({tasks,trackers,people,tenders,contractors,packages,tags,tagrules,pkgrules,onJumpOwner,onNavTender,kpis,onOpenKpi,onAllKpis,memory,setMemory}){
  var mem=memory||{};
  const [dashTab,setDashTab]=useState(mem.dashTab||"overview");
  useEffect(function(){if(setMemory)setMemory({dashTab:dashTab});},[dashTab]);
  var allActions=[];
  (tasks||[]).forEach(function(t){if(!t.isInfo)allActions.push(Object.assign({},t,{_src:"task"}));});
  (trackers||[]).forEach(function(tr){(tr.actions||[]).forEach(function(a){if(!a.isInfo)allActions.push(Object.assign({},a,{_src:"tracker",_trId:tr.id}));});});

  var active=allActions.filter(function(a){return a.status!=="done"&&a.status!=="blocked";});
  var overdue=active.filter(function(a){return a.due&&a.due<today();});
  var done=allActions.filter(function(a){return a.status==="done";});

  var personList=(people||[]).filter(function(p){return active.some(function(a){return a.owner===p;});});

  var high=active.filter(function(a){return calcScore(a.importance||1,a.urgence||1)>=7;}).length;
  var mid=active.filter(function(a){var s=calcScore(a.importance||1,a.urgence||1);return s>=4&&s<7;}).length;
  var low=active.filter(function(a){return calcScore(a.importance||1,a.urgence||1)<4;}).length;

  function PieChart({data,size}){
    var sz=size||120;var total=data.reduce(function(s,d){return s+d.value;},0);
    if(total===0)return <div style={{width:sz,height:sz,borderRadius:"50%",background:"#e8e6df",display:"flex",alignItems:"center",justifyContent:"center",fontSize:11,color:"#aaa"}}>No data</div>;
    var paths=[];var angle=-Math.PI/2;
    data.forEach(function(d,i){
      if(d.value===0)return;
      var slice=(d.value/total)*Math.PI*2;
      var x1=Math.cos(angle)*sz/2;var y1=Math.sin(angle)*sz/2;
      angle+=slice;
      var x2=Math.cos(angle)*sz/2;var y2=Math.sin(angle)*sz/2;
      var large=slice>Math.PI?1:0;
      var cx=sz/2;var cy=sz/2;var r=sz/2-2;
      var path="M "+cx+" "+cy+" L "+(cx+x1*r/(sz/2))+" "+(cy+y1*r/(sz/2))+" A "+r+" "+r+" 0 "+large+" 1 "+(cx+x2*r/(sz/2))+" "+(cy+y2*r/(sz/2))+" Z";
      paths.push(<path key={i} d={path} fill={d.color} stroke="#fff" strokeWidth={1}/>);
    });
    return <svg width={sz} height={sz} viewBox={"0 0 "+sz+" "+sz}>{paths}</svg>;
  }

  function PersonCard({name}){
    var myTasks=active.filter(function(a){return a.owner===name;}).sort(function(a,b){return calcScore(b.importance||1,b.urgence||1)-calcScore(a.importance||1,a.urgence||1);});
    var myOverdue=myTasks.filter(function(a){return a.due&&a.due<today();});
    var myHigh=myTasks.filter(function(a){return calcScore(a.importance||1,a.urgence||1)>=7;}).length;
    var myMid=myTasks.filter(function(a){var s=calcScore(a.importance||1,a.urgence||1);return s>=4&&s<7;}).length;
    var myLow=myTasks.length-myHigh-myMid;
    var shortName=name.split(",")[0];
    return <div className="card" style={{marginBottom:12}}>
      <div style={{display:"flex",gap:12,alignItems:"flex-start"}}>
        <div style={{textAlign:"center",flexShrink:0}}>
          <div style={{width:36,height:36,borderRadius:"50%",background:"#f0ede6",display:"flex",alignItems:"center",justifyContent:"center",fontSize:14,fontWeight:700,margin:"0 auto 4px"}}>{shortName[0]}</div>
          <div onClick={function(){if(onJumpOwner)onJumpOwner(name);}} style={{fontSize:11,fontWeight:700,color:onJumpOwner?"#3949ab":"#1a1a1a",whiteSpace:"nowrap",cursor:onJumpOwner?"pointer":"default",textDecoration:onJumpOwner?"underline":"none"}}>{shortName}</div>
        </div>
        <div style={{flex:1,minWidth:0}}>
          <div style={{display:"flex",gap:8,marginBottom:8,flexWrap:"wrap"}}>
            <span style={{fontSize:12,fontWeight:700}}>{myTasks.length} actions</span>
            {myOverdue.length>0&&<span style={{fontSize:11,padding:"1px 7px",borderRadius:8,background:"#fbe6e8",color:"#b3302a",fontWeight:700}}>⚠️ {myOverdue.length} overdue</span>}
            {myHigh>0&&<span style={{fontSize:11,padding:"1px 7px",borderRadius:8,background:"#ffebee",color:"#b3302a"}}>🔴 {myHigh}</span>}
            {myMid>0&&<span style={{fontSize:11,padding:"1px 7px",borderRadius:8,background:"#faf3e0",color:"#b35c00"}}>🟠 {myMid}</span>}
            {myLow>0&&<span style={{fontSize:11,padding:"1px 7px",borderRadius:8,background:"#f5f5f5",color:"#888"}}>⚪ {myLow}</span>}
          </div>
          {myOverdue.length>0&&<div style={{marginBottom:6}}>
            <div style={{fontSize:10,fontWeight:800,color:"#b3302a",marginBottom:3}}>OVERDUE</div>
            {myOverdue.slice(0,3).map(function(a){return <div key={a.id} style={{fontSize:11,color:"#b3302a",padding:"2px 0",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>• {a.text}</div>;})}
            {myOverdue.length>3&&<div style={{fontSize:10,color:"#b3302a"}}>+{myOverdue.length-3} more</div>}
          </div>}
          {myTasks.filter(function(a){return !a.due||a.due>=today();}).slice(0,3).map(function(a){var sc=calcScore(a.importance||1,a.urgence||1);var ss=scoreStyle(sc);return <div key={a.id} style={{fontSize:11,color:"#555",padding:"2px 0",display:"flex",gap:4,alignItems:"center"}}>
            {sc>1&&<span style={{width:16,height:16,borderRadius:3,background:ss.bg,color:ss.color,fontSize:9,fontWeight:700,display:"inline-flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>{sc}</span>}
            <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{a.text}</span>
          </div>;})}
        </div>
        <PieChart size={70} data={[{value:myHigh,color:"#b3302a"},{value:myMid,color:"#b35c00"},{value:myLow,color:"#bbb"}]}/>
      </div>
    </div>;
  }

  return <div>
    <div className="page-hdr" style={{marginBottom:12}}>
      <div><div className="page-title">Dashboard</div><div className="page-sub">Team overview · {active.length} active · {overdue.length} overdue</div></div>
    </div>
    <div style={{display:"flex",gap:6,marginBottom:16}}>
      <button className={"fchip"+(dashTab==="overview"?" on":"")} onClick={function(){setDashTab("overview");}}>📊 Overview</button>
      <button className={"fchip"+(dashTab==="weekly"?" on":"")} onClick={function(){setDashTab("weekly");}}>📋 My Week</button>
    </div>
    {dashTab==="weekly"&&<WeeklyView tasks={tasks} trackers={trackers} people={people} tags={tags||[]} tagrules={tagrules||{}} pkgrules={pkgrules||{}} packages={packages} tenders={tenders} contractors={contractors}/>}
    {dashTab!=="weekly"&&<div>

    <div className="kpi-strip">
      {[
        {label:"Total active",val:active.length,cls:""},
        {label:"Overdue",val:overdue.length,cls:overdue.length?"bad":""},
        {label:"High priority",val:high,cls:high?"bad":""},
        {label:"Medium",val:mid,cls:""},
        {label:"Standard",val:low,cls:""},
        {label:"Done",val:done.length,cls:"good"}
      ].map(function(k){return <div key={k.label} className={"kpi "+k.cls}>
        <div className="kpi-l">{k.label}</div>
        <div className="kpi-v">{k.val}</div>
      </div>;})}
    </div>

    <div style={{display:"flex",gap:14,marginBottom:20,flexWrap:"wrap"}}>
      <div className="card" style={{flex:1,minWidth:200}}>
        <div style={{fontWeight:700,fontSize:13,marginBottom:10}}>Priority Distribution</div>
        <div style={{display:"flex",gap:16,alignItems:"center"}}>
          <PieChart size={100} data={[{value:high,color:"#b3302a"},{value:mid,color:"#b35c00"},{value:low,color:"#bbb"}]}/>
          <div>
            {[{label:"High (7-9)",val:high,color:"#b3302a"},{label:"Medium (4-6)",val:mid,color:"#b35c00"},{label:"Standard (1-3)",val:low,color:"#bbb"}].map(function(d){return <div key={d.label} style={{display:"flex",gap:6,alignItems:"center",marginBottom:4}}>
              <div style={{width:10,height:10,borderRadius:2,background:d.color,flexShrink:0}}/>
              <span style={{fontSize:11,color:"#555"}}>{d.label}</span>
              <span style={{fontSize:11,fontWeight:700,marginLeft:"auto"}}>{d.val}</span>
            </div>;})}
          </div>
        </div>
      </div>
      <div className="card" style={{flex:1,minWidth:200}}>
        <div style={{fontWeight:700,fontSize:13,marginBottom:10,color:"#b3302a"}}>⚠️ Overdue Actions ({overdue.length})</div>
        {overdue.length===0?<div style={{color:"#bbb",fontSize:12}}>No overdue actions 🎉</div>
        :overdue.slice(0,6).sort(function(a,b){return calcScore(b.importance||1,b.urgence||1)-calcScore(a.importance||1,a.urgence||1);}).map(function(a){var sc=calcScore(a.importance||1,a.urgence||1);var ss=scoreStyle(sc);return <div key={a.id} style={{display:"flex",gap:6,alignItems:"center",padding:"4px 0",borderBottom:"1px solid #f5f5f5"}}>
          <span style={{fontSize:10,fontWeight:700,padding:"1px 5px",borderRadius:5,background:ss.bg,color:ss.color,flexShrink:0}}>{sc}</span>
          <div style={{flex:1,minWidth:0}}>
            <div style={{fontSize:11,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{a.text}</div>
            <div style={{fontSize:10,color:"#b3302a"}}>{a.due?fmtDate(a.due):""} {a.owner&&"· "+a.owner.split(",")[0]}</div>
          </div>
        </div>;})}
      </div>
    </div>

    <KpiDashCard kpis={kpis} onOpen={onOpenKpi} onAll={onAllKpis}/>
    <div style={{fontWeight:700,fontSize:14,marginBottom:10}}>By Team Member</div>

    <div className="card" style={{marginBottom:16}}>
      <div style={{fontWeight:700,fontSize:13,marginBottom:12}}>📊 Tenders Submission Overview</div>
      {(function(){
        var now=new Date();
        var months=[];
        for(var m=-3;m<=6;m++){var d=new Date(now.getFullYear(),now.getMonth()+m,1);months.push({key:d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0"),label:d.toLocaleString("default",{month:"short",year:"2-digit"})});}
        var submitted=[];var remaining=[];
        months.forEach(function(mo){
          var sub=(tenders||[]).filter(function(t){
            var acc=((t.stepDates||{}).acc||{});
            var doneDate=(acc.done||"").slice(0,7);
            return doneDate===mo.key;
          }).length;
          var rem=(tenders||[]).filter(function(t){
            var acc=((t.stepDates||{}).acc||{});
            var targetDate=(acc.target||"").slice(0,7);
            return !acc.done&&targetDate===mo.key;
          }).length;
          submitted.push(sub);
          remaining.push(rem);
        });
        var maxVal=Math.max(1,...submitted,...remaining);
        var barH=120;
        return <div style={{overflowX:"auto"}}>
          <div style={{display:"flex",gap:4,alignItems:"flex-end",minWidth:months.length*52}}>
            {months.map(function(mo,idx){return <div key={mo.key} style={{flex:1,display:"flex",flexDirection:"column",alignItems:"center",gap:2}}>
              <div style={{display:"flex",gap:2,alignItems:"flex-end",height:barH}}>
                <div title={"Submitted: "+submitted[idx]} style={{width:18,height:Math.max(2,submitted[idx]/maxVal*barH),background:"#1e6b3a",borderRadius:"3px 3px 0 0",cursor:"default"}}/>
                <div title={"Remaining: "+remaining[idx]} style={{width:18,height:Math.max(remaining[idx]>0?2:0,remaining[idx]/maxVal*barH),background:"#f57c00",borderRadius:"3px 3px 0 0",cursor:"default"}}/>
              </div>
              <div style={{fontSize:9,color:"#aaa",textAlign:"center",whiteSpace:"nowrap"}}>{mo.label}</div>
            </div>;})}
          </div>
          <div style={{display:"flex",gap:12,marginTop:8,justifyContent:"center"}}>
            <span style={{fontSize:10,display:"flex",alignItems:"center",gap:4}}><span style={{width:10,height:10,background:"#1e6b3a",borderRadius:2,display:"inline-block"}}/>Submitted</span>
            <span style={{fontSize:10,display:"flex",alignItems:"center",gap:4}}><span style={{width:10,height:10,background:"#f57c00",borderRadius:2,display:"inline-block"}}/>To submit</span>
          </div>
        </div>;
      })()}
    </div>
    {personList.length===0?<div className="empty"><div className="empty-ico">👥</div><div className="empty-txt">No actions assigned to team members yet.</div></div>
    :personList.map(function(name){return <PersonCard key={name} name={name}/>;} )}
  </div>}
  </div>;
}

const MOM_SECTIONS=["General organisation / Resources","Administrative","Financial","Health and Safety","Design","Program","Quality","Others"];
// Mid and Final tender reviews share one template; only the title changes (reviewStage).
const MOM_TR_SECTIONS=["Program","Scope of works","Specs","Responsibility matrix","Price and financial conditions","Resources","Others"];
const MOM_FIN_SECTION="Price and financial conditions";
const MOM_FIN_ASSESSMENT="Interim payment intervals shall be monthly up to and including the month following the date of Completion of the Subcontract works.";
function newMomItem(o){return Object.assign({id:uuid(),ref:"",notes:"",actionWith:"",dueBy:"",status:"",taskId:""},o||{});}
function newMomFin(o){
  return Object.assign({lumpSum:"",fixedPrice:"",fixedUntil:"Completion of the main contract works",
    advance:"",advanceNote:"",perfBond:"",perfBondPct:"7.5",delayDamages:"",defectsMonths:"",
    assessment:MOM_FIN_ASSESSMENT,retention:"5%",mos:"",mosAmount:""},o||{});
}
// Section numbers follow the order on screen; recomputed after every add / move / delete.
function reindexMomSections(secs){return (secs||[]).map(function(s,i){return Object.assign({},s,{index:String(i+1)});});}
function isTenderReview(m){return !!m&&m.momType==="tender-review";}
function momTitle(m){return isTenderReview(m)?(m.reviewStage==="final"?"Final":"Mid")+" Tender Review":"Minutes of Meeting";}
function newMom(o){
  return Object.assign({
    id:uuid(),number:"",date:today(),projectName:"Riviera Tower",preparedBy:"",location:"",
    subcontractor:"",package:"",tenderRef:"",copiesTo:"The meeting participants",
    participants:[],
    sections:MOM_SECTIONS.map(function(t,i){return{id:uuid(),index:String(i+1),title:t,items:[newMomItem()]};}),
    createdAt:today(),createdBy:window._currentUser?window._currentUser.name:""
  },o||{});
}
// One-off clean-up: number every subcontractor's MoMs MOM-001, 002… in date order (ties: creation order).
// MoMs without a subcontractor are left alone. Stored references to a previous / imported MoM follow.
function momRenumberBySub(list){
  var bySub={};
  (list||[]).forEach(function(m,i){if(m.subcontractor){(bySub[m.subcontractor]=bySub[m.subcontractor]||[]).push({m:m,i:i});}});
  var newNum={};
  Object.keys(bySub).forEach(function(k){
    bySub[k].sort(function(a,b){
      return (a.m.date||"").localeCompare(b.m.date||"")||(a.m.createdAt||"").localeCompare(b.m.createdAt||"")||(b.i-a.i);
    }).forEach(function(x,n){newNum[x.m.id]="MOM-"+String(n+1).padStart(3,"0");});
  });
  var byId={};
  (list||[]).forEach(function(m){byId[m.id]=newNum[m.id]||m.number||"";});
  return (list||[]).map(function(m){
    var o=Object.assign({},m);
    if(newNum[m.id]){o.number=newNum[m.id];o.numAuto=true;}
    if(m.previousMomId&&byId[m.previousMomId])o.previousMomNumber=byId[m.previousMomId];
    if(m.importedFromId&&byId[m.importedFromId])o.importedFromNumber=byId[m.importedFromId];
    return o;
  });
}
function newTenderReview(o){
  return newMom(Object.assign({
    momType:"tender-review",reviewStage:"mid",
    sections:MOM_TR_SECTIONS.map(function(t,i){
      var s={id:uuid(),index:String(i+1),title:t,items:[newMomItem()]};
      // The price section carries a fixed two-column table; its items are optional comments.
      if(t===MOM_FIN_SECTION){s.kind="finance";s.fin=newMomFin();s.items=[];}
      return s;
    })
  },o||{}));
}
// Amounts are typed as plain numbers; "1 250 000,50" is also accepted.
function momNum(v){
  if(v===""||v===null||v===undefined)return NaN;
  var n=typeof v==="number"?v:parseFloat(String(v).replace(/\s/g,"").replace(",","."));
  return isFinite(n)?n:NaN;
}
// One formatter for every amount: toLocaleString with options builds a new one on each call.
var _momEurFmt=null;
function momEur(v){
  var n=momNum(v);if(isNaN(n))return"";
  if(!_momEurFmt)_momEurFmt=new Intl.NumberFormat("en-GB",{minimumFractionDigits:2,maximumFractionDigits:2});
  return "€ "+_momEurFmt.format(n);
}
function momPct(part,whole){
  var a=momNum(part),b=momNum(whole);
  if(isNaN(a)||isNaN(b)||b<=0)return"";
  return (a/b*100).toFixed(2).replace(/\.?0+$/,"")+"%";
}
// One definition of the table, read by both the editor and the PDF, so they never drift.
// `value` is plain text: the PDF escapes it.
function momFinRows(fin){
  var f=newMomFin(fin);
  function yn(v){return v==="yes"?"Yes":v==="no"?"No":"";}
  var pct=String(f.perfBondPct||"7.5").trim();
  var bondAmt=(!isNaN(momNum(f.lumpSum))&&!isNaN(momNum(pct)))?momEur(momNum(f.lumpSum)*momNum(pct)/100):"";
  var advPct=momPct(f.advance,f.lumpSum);
  return [
    {key:"lumpSum",label:"Lump sum",value:momEur(f.lumpSum)},
    {key:"fixedPrice",label:"Fixed price",
      value:yn(f.fixedPrice)+(f.fixedPrice==="yes"&&String(f.fixedUntil||"").trim()?" – until "+f.fixedUntil.trim():"")},
    {key:"advance",label:"Advance payment required",note:"Amount and % of the Subcontract Price, subject to a bond",
      value:[momEur(f.advance)+(advPct?" ("+advPct+" of the Subcontract Price)":""),String(f.advanceNote||"").trim()].filter(Boolean).join(" – ")},
    {key:"perfBond",label:"Performance bond "+pct+"%",
      note:"If a Performance Bond is required this shall be provided by the Tenderer in the approved form as per the Subcontract conditions, this requirement is a condition precedent to any payment under the Subcontract. The Performance Security Bond shall be "+pct+"% of the Subcontract Price.",
      value:yn(f.perfBond)+(f.perfBond==="yes"?" – "+pct+"% of the Subcontract Price"+(bondAmt?" = "+bondAmt:""):"")},
    {key:"delayDamages",label:"Delay damages (€/day)",note:"Under the Subcontract (daily DDs for delays in Key Milestones and End/Completion of Subcontract Works)",
      value:momEur(f.delayDamages)?momEur(f.delayDamages)+" per day":""},
    {key:"defectsMonths",label:"Defects correction period",note:"In months after the Completion of the whole of the Subcontract works",
      value:String(f.defectsMonths||"").trim()?String(f.defectsMonths).trim()+" months after Completion of the Subcontract works":""},
    {key:"assessment",label:"Assessment and payment dates",value:String(f.assessment||"").trim()},
    {key:"retention",label:"Retention percentage",value:String(f.retention||"").trim()},
    {key:"mos",label:"Payment for materials on site",
      value:yn(f.mos)+(f.mos==="yes"&&momEur(f.mosAmount)?" – "+momEur(f.mosAmount):"")}
  ];
}
// "MOM-014 - ACME Construction - 2026-08-19"
// "MOM-015 - ACME Construction - Final Tender Review - 2026-09-18"
function momFileName(m){
  // Keep the name readable: only strip what a file system refuses.
  function clean(v){return String(v||"").trim().replace(/[\\/:*?"<>|]+/g,"-").replace(/\s+/g," ");}
  var num=clean(m.number)||"MOM";
  var sub=clean(m.subcontractor)||"NO SUBCON";
  var dt=(m.date||today());
  return num+" - "+sub+(isTenderReview(m)?" - "+momTitle(m):"")+" - "+dt;
}
// Colours lifted from the Word template's theme: accent1 #00578C is the header blue,
// accent3 #80ABC6 the section band, dk2 #404140 the ink, lt2 #F1F1F0 the light fill.
const MOM_CSS=`
:root{--mom-blue:#00578c;--mom-mid:#4081a9;--mom-light:#80abc6;--mom-ink:#404140;--mom-tint:#f1f1f0;}
/* Minutes print dense: narrow margins, tight rows, so a meeting fits on as few pages as possible */
@page{size:A4 portrait;margin:10mm 9mm 11mm}
body{color:var(--mom-ink);font-size:11px;line-height:1.35}
.mom-head{display:flex;align-items:flex-start;gap:14px;border-bottom:3px solid var(--mom-blue);padding:2px 0 7px;margin-bottom:8px;page-break-inside:avoid;page-break-after:avoid}
.mom-head .t{flex:1}
.mom-head h1{font-family:'IBM Plex Sans Condensed','IBM Plex Sans',sans-serif;font-weight:700;
  font-size:21px;color:var(--mom-blue);letter-spacing:-.01em;line-height:1.05}
.mom-head .sub{font-size:11px;color:var(--mom-ink);opacity:.75;margin-top:2px}
.mom-head .num{border:2px solid var(--mom-blue);border-radius:6px;padding:4px 12px;text-align:center;min-width:110px}
.mom-head .num b{display:block;font-family:'IBM Plex Mono',monospace;font-size:15px;color:var(--mom-blue);line-height:1.1}
.mom-head .num span{font-size:9px;text-transform:uppercase;letter-spacing:.1em;opacity:.7}
h2{font-family:'IBM Plex Sans Condensed','IBM Plex Sans',sans-serif;font-size:12px;font-weight:700;
  color:#fff;background:var(--mom-blue);padding:3px 9px;border-radius:4px;margin:10px 0 5px;
  text-transform:uppercase;letter-spacing:.06em;border:none;page-break-after:avoid;page-break-inside:avoid}
table{width:100%;border-collapse:collapse;margin-bottom:6px;font-size:10.5px}
th{background:var(--mom-blue);color:#fff;font-weight:600;text-align:left;padding:3px 6px;
  border:1px solid var(--mom-blue);font-size:9px;text-transform:uppercase;letter-spacing:.05em}
td{border:1px solid #ccd6de;padding:3px 6px;vertical-align:top}
tr:nth-child(even) td{background:#fafbfc}
table.hdr th{width:92px;background:var(--mom-tint);color:var(--mom-ink);border:1px solid #ccd6de;
  text-transform:none;letter-spacing:0;font-size:10px}
table.hdr td{font-weight:600}
table.hdr tr:nth-child(even) td{background:#fff}
tr.sec td{background:var(--mom-light)!important;color:#0b2d45;font-weight:700;border-color:var(--mom-mid)}
tr.sec td b{font-family:'IBM Plex Sans Condensed','IBM Plex Sans',sans-serif;letter-spacing:.03em;text-transform:uppercase;font-size:11px}
tr.sec td .none{font-weight:400;margin-left:8px;color:#0b2d45;opacity:.65}
td.no{font-family:'IBM Plex Mono',monospace;color:var(--mom-mid);font-weight:600;white-space:nowrap}
td.late{color:#b3302a;font-weight:700}
.st{display:inline-block;padding:1px 8px;border-radius:10px;font-size:9.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em}
.st-open{background:#fdf1e0;color:#b35c00}.st-ongoing{background:#e8f0fe;color:#0f5299}.st-closed{background:#e6f2e9;color:#1e6b3a}
.none{color:#9b968b;font-style:italic}
.foot{margin-top:10px;border-top:1px solid #ccd6de;padding-top:5px;font-size:9px;color:#9b968b;
  display:flex;justify-content:space-between}
td.fin-cell{padding:3px 0 4px!important;background:#fff!important}
table.fin{margin:0}
table.fin td{background:#fff!important}
table.fin td.l{width:42%}
table.fin td.l b{display:block}
table.fin td.l span{display:block;font-size:9.5px;opacity:.7;margin-top:2px;line-height:1.35}
table.fin td.v{font-weight:600}
`;
function buildMomHtml(m){
  var rows=(m.participants||[]).filter(function(p){return (p.name||"").trim()||(p.company||"").trim();}).map(function(p){
    return '<tr><td><b>'+esc(p.name)+'</b></td><td class="no">'+esc(p.initials)+'</td><td>'+esc(p.company)+'</td><td>'+esc(p.position)+'</td></tr>';
  }).join("");
  function stPill(v){
    var k=(v||"open").toLowerCase();
    var cls=k==="closed"?"st-closed":k==="ongoing"?"st-ongoing":"st-open";
    return '<span class="st '+cls+'">'+esc(k)+'</span>';
  }
  var body="",openCount=0;
  (m.sections||[]).forEach(function(sec){
    var items=(sec.items||[]).filter(function(it){return (it.notes||"").trim()||(it.actionWith||"").trim();});
    var empty=sec.kind!=="finance"&&items.length===0;
    body+='<tr class="sec"><td class="no">'+esc(sec.index)+'</td><td colspan="4"><b>'+esc(sec.title)+'</b>'+(empty?'<span class="none">— nothing raised</span>':'')+'</td></tr>';
    if(sec.kind==="finance"){
      body+='<tr><td></td><td colspan="4" class="fin-cell"><table class="fin">'+
        momFinRows(sec.fin).map(function(r){
          return '<tr><td class="l"><b>'+esc(r.label)+'</b>'+(r.note?'<span>'+esc(r.note)+'</span>':'')+'</td>'+
            '<td class="v">'+(r.value?esc(r.value).replace(/\n/g,"<br/>"):'<span class="none">—</span>')+'</td></tr>';
        }).join("")+'</table></td></tr>';
      if(items.length===0)return;
    }
    if(items.length===0)return;
    items.forEach(function(it,k){
      var late=it.dueBy&&it.dueBy<today()&&it.status!=="closed";
      if((it.actionWith||"").trim()&&it.status!=="closed")openCount++;
      body+='<tr><td class="no">'+esc(sec.index+"."+(k+1))+'</td>'+
        '<td>'+esc(it.notes).replace(/\n/g,"<br/>")+'</td>'+
        '<td>'+(it.actionWith?'<b>'+esc(it.actionWith)+'</b>':'<span class="none">—</span>')+'</td>'+
        '<td class="no'+(late?' late':'')+'">'+(it.dueBy?esc(fmtDate(it.dueBy)):"—")+'</td>'+
        '<td>'+stPill(it.status)+'</td></tr>';
    });
  });

  function hdrCell(k,v){return '<th>'+esc(k)+'</th><td>'+(v?esc(v):'<span class="none">—</span>')+'</td>';}
  function hdrRow(k1,v1,k2,v2){return '<tr>'+hdrCell(k1,v1)+hdrCell(k2,v2)+'</tr>';}

  return '<style>'+MOM_CSS+'</style>'+
    '<div class="mom-head">'+
      '<div class="t"><h1>'+esc(momTitle(m))+'</h1>'+
      '<div class="sub">'+esc(m.projectName||"")+(m.subcontractor?' &nbsp;·&nbsp; <b>'+esc(m.subcontractor)+'</b>':'')+
      (m.package?' &nbsp;·&nbsp; '+esc(m.package):'')+'</div></div>'+
      '<div class="num"><b>'+esc(m.number||"—")+'</b><span>'+esc(fmtDate(m.date))+'</span>'+
      (m.previousMomNumber?'<span style="font-size:8px;opacity:.6">follows '+esc(m.previousMomNumber)+'</span>':'')+'</div>'+
    '</div>'+
    '<table class="hdr">'+
      hdrRow("Date",fmtDate(m.date),"MoM Number",m.number)+hdrRow("Project name",m.projectName,"Subcontractor",m.subcontractor)+
      hdrRow("Package",m.package,"Prepared by",m.preparedBy)+hdrRow("Location",m.location,"Copies to",m.copiesTo)+
    '</table>'+
    '<h2>Participants</h2>'+
    '<table><tr><th>Name</th><th style="width:70px">Initials</th><th style="width:150px">Company</th><th>Position</th></tr>'+
    (rows||'<tr><td colspan="4" class="none">No participant recorded</td></tr>')+'</table>'+
    '<h2>Notes &amp; actions</h2>'+
    '<table><tr><th style="width:46px">No.</th><th>Notes</th><th style="width:120px">Action with</th>'+
    '<th style="width:82px">Due by</th><th style="width:76px">Status</th></tr>'+body+'</table>'+
    '<div class="foot"><span>'+esc(momFileName(m))+'</span>'+
    '<span>'+openCount+' open action'+(openCount!==1?"s":"")+' · generated '+esc(fmtDate(today()))+'</span></div>';
}

// ── MoM quick notes ─────────────────────────────────────────────
// Type the meeting as free text, then turn it into numbered MoM items in one go.
//   ## Design        → the MoM category with that title (or number); created before "Others" if missing
//   - text …         → one item
//   plain line       → one item too (a minute with no action)
//   @name / @dept    → "Action with" = one of our people or a department → an action is created
//   @Acme / @sub     → "Action with" = a subcontractor (@sub = this MoM's subcontractor) → action, owned by "Prepared by"
//   date !  ?        → same as Quick Add (20/10, fri, +7, s44 · blocking · prerequisite)
function parseMomQuickNotes(text,ctx){
  ctx=ctx||{};
  var secs=ctx.sections||[];
  var companies=ctx.companies||[];
  var cur=ctx.defaultSectionId||((secs[0]||{}).id||"");
  var curTitle="";
  var out=[];
  String(text||"").split(/\r?\n/).forEach(function(line,idx){
    var l=line.trim();if(!l)return;
    var m=l.match(/^#{1,3}\s+(.+)$/);
    if(m){
      var lab=m[1].trim(),f=_qaFold(lab);
      var hit=secs.find(function(s){return _qaFold(s.title)===f||String(s.index)===lab;})
        ||secs.find(function(s){return f.length>=3&&_qaFold(s.title).indexOf(f)===0;});
      if(hit){cur=hit.id;curTitle="";}else{cur="";curTitle=lab;}
      return;
    }
    var bm=l.match(/^(?:[-*•–]|\d{1,2}[.)]|\[\s?\])\s+(.+)$/);
    var body=bm?bm[1].trim():l;
    var toSub=false;
    body=body.replace(/(^|\s)@sub\b/ig,function(){toSub=true;return " ";}).trim();
    var p=parseQuickAction(body,{people:ctx.people,depts:ctx.depts,tags:ctx.tags,today:ctx.today});
    var owner=p.owner,kind=p.ownerKind;
    // People and departments come first; an @name they don't know is tried against the subcontractors
    p.unknown.slice().forEach(function(tok){
      var f=_qaFold(tok.slice(1));
      var hits=companies.filter(function(c){return _qaFold(c).indexOf(f)===0;});
      if(hits.length===1){
        if(!owner){owner=hits[0];kind="company";}
        p.unknown=p.unknown.filter(function(x){return x!==tok;});
        p.text=p.text.split(/\s+/).filter(function(w){return w!==tok;}).join(" ").trim();
      }
    });
    if(toSub&&ctx.subcontractor){owner=ctx.subcontractor;kind="company";}
    if(!p.text)return;
    var sec=cur?secs.find(function(s){return s.id===cur;}):null;
    out.push({key:"q"+idx,line:idx+1,sectionId:cur,sectionTitle:sec?sec.title:curTitle,isNewSection:!cur,
      text:p.text,owner:owner,ownerKind:kind,due:p.due,tags:p.tags,ambiguous:p.ambiguous,unknown:p.unknown,
      makeAction:!!owner,on:true});
  });
  return out;
}

// Pure: returns the new sections and the new tasks. The caller writes each collection once.
function momApplyQuickNotes(mom,rows,ctx){
  ctx=ctx||{};
  function has(it){return !!((it.notes||"").trim()||(it.actionWith||"").trim());}
  var secs=(mom.sections||[]).map(function(s){return Object.assign({},s,{items:(s.items||[]).slice()});});
  var touched={};
  function sectionFor(r){
    if(r.sectionId){var s=secs.find(function(x){return x.id===r.sectionId;});if(s)return s;}
    var title=r.sectionTitle||"Others";
    var ex=secs.find(function(x){return _qaFold(x.title)===_qaFold(title);});
    if(ex)return ex;
    var ns={id:uuid(),index:"",title:title,items:[]};
    var last=secs.length?secs[secs.length-1]:null;
    if(last&&_qaFold(last.title)==="others")secs.splice(secs.length-1,0,ns);else secs.push(ns);
    return ns;
  }
  var pending=[];
  rows.filter(function(r){return r.on&&String(r.text||"").trim();}).forEach(function(r){
    var s=sectionFor(r);
    if(!touched[s.id]){s.items=s.items.filter(has);touched[s.id]=true;}   // drop the empty placeholder row
    var it=newMomItem({notes:r.text.trim(),actionWith:r.owner||"",dueBy:r.due||"",
      taskId:(r.makeAction&&r.owner)?uuid():""});
    s.items.push(it);
    if(it.taskId)pending.push({it:it,r:r});
  });
  secs=reindexMomSections(secs);
  var where={};
  secs.forEach(function(s){(s.items||[]).forEach(function(it,k){where[it.id]="§"+s.index+"."+(k+1);});});
  var me=window._currentUser?window._currentUser.name:"";
  var tracker=mom.preparedBy||me;
  var tasks=pending.map(function(x){
    var r=x.r,company=r.ownerKind==="company";
    var tags=(r.tags||[]).filter(function(t){return t==="Blocking Point"||t==="Prerequisite";});
    return newTask({id:x.it.taskId,text:r.text.trim(),
      owner:company?tracker:r.owner,ownerDept:company?deptOf(tracker):deptOf(r.owner),
      contractorName:company?r.owner:"",trackedBy:tracker,handedAt:today(),
      due:r.due||"",tags:tags,package:mom.package||"",tenderRef:mom.tenderRef||"",momRef:mom.id,
      note:"From "+(mom.number||"MoM")+" · "+(mom.subcontractor||"")+" · "+fmtDate(mom.date)+" · "+(where[x.it.id]||"")+
        (company?"\nAction with: "+r.owner+" (subcontractor)":"")});
  });
  return{sections:secs,tasks:tasks};
}

// Panel inside one MoM. Raw text is kept in this browser until imported, so a closed tab loses nothing.
function MomQuickNotes({mom,people,companies,tags,tasks,saveTasks,onSections}){
  var lsKey="pp_momnotes_"+mom.id;
  const [open,setOpen]=useState(false);
  const [text,setText]=useState(function(){try{return localStorage.getItem(lsKey)||"";}catch(e){return "";}});
  const [defSec,setDefSec]=useState(((mom.sections||[])[0]||{}).id||"");
  const [rows,setRows]=useState(null);
  function keep(v){setText(v);try{if(v)localStorage.setItem(lsKey,v);else localStorage.removeItem(lsKey);}catch(e){}}
  function preview(){
    setRows(parseMomQuickNotes(text,{sections:mom.sections,people:people,depts:deptList(),companies:companies,
      tags:tags,subcontractor:mom.subcontractor,defaultSectionId:defSec}));
  }
  function setRow(i,patch){setRows(function(prev){return prev.map(function(r,j){
    if(j!==i)return r;var n=Object.assign({},r,patch);
    if(patch.owner!==undefined){
      n.ownerKind=!patch.owner?"":(people||[]).indexOf(patch.owner)>=0?"person":isDept(patch.owner)?"dept":"company";
      n.makeAction=!!patch.owner;
    }
    return n;});});}
  function apply(){
    if(blockIfReadOnly())return;
    var res=momApplyQuickNotes(mom,rows,{});
    if(res.tasks.length)saveTasks(res.tasks.concat(tasks||[]));
    onSections(res.sections);
    keep("");setRows(null);setOpen(false);
  }
  var nOn=rows?rows.filter(function(r){return r.on&&r.text.trim();}).length:0;
  var nAct=rows?rows.filter(function(r){return r.on&&r.makeAction&&r.owner;}).length:0;
  var inp={padding:"3px 6px",fontSize:11,border:"1px solid #ddd",borderRadius:5,fontFamily:"inherit"};

  if(!open)return <button className="btn btn-sm" onClick={function(){setOpen(true);}} style={{marginBottom:12}}
    title="Type the meeting as free text, then turn it into numbered items and actions">
    📝 Quick notes{text?" ● draft":""}</button>;

  return <div className="card" style={{marginBottom:14,border:"1.5px solid #c9a84c"}}>
    <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap",marginBottom:6}}>
      <b style={{fontSize:13}}>📝 Quick notes</b>
      <span style={{fontSize:11,color:"#888"}}>Lines without a heading go to</span>
      <select value={defSec} onChange={function(e){setDefSec(e.target.value);}} style={inp}>
        {(mom.sections||[]).map(function(s){return <option key={s.id} value={s.id}>{s.index}. {s.title}</option>;})}
      </select>
      <div style={{flex:1}}/>
      <button className="btn btn-sm" onClick={function(){setOpen(false);}}>Hide</button>
      <button className="btn btn-sm btn-gold" disabled={!text.trim()} onClick={preview}>Preview items</button>
    </div>
    <textarea value={text} onChange={function(e){keep(e.target.value);}}
      placeholder={"## Program\n- revised programme for level 12 @sub fri !\n- crane slots to confirm @Methods +7\n## Design\nShop drawings for the canopy are with the architect\n- chase the architect @Ballas 20/10"}
      style={{width:"100%",minHeight:200,padding:"9px 11px",fontFamily:"var(--font-mono, monospace)",fontSize:12.5,lineHeight:1.6,border:"1.5px solid #e8e6df",borderRadius:7,boxSizing:"border-box"}}/>
    <div style={{fontSize:10,color:"#aaa",marginTop:4,lineHeight:1.6}}>
      <b>## Design</b> category (title or number) · each line = one item · <b>@</b>person / department → action · <b>@sub</b> or <b>@Company</b> → action with the subcontractor · date <b>20/10 fri +7</b> · <b>!</b> blocking · <b>?</b> prerequisite
    </div>

    {rows&&<div className="overlay" style={{zIndex:700}}><div className="modal" style={{maxWidth:1000,width:"96vw"}}>
      <div className="modal-hdr"><div className="modal-title">⚡ {rows.length} item{rows.length!==1?"s":""} for {mom.number||"this MoM"}</div>
        <button onClick={function(){setRows(null);}} style={{background:"none",border:"none",fontSize:20,cursor:"pointer",color:"#bbb"}}>×</button></div>
      <div className="modal-body" style={{maxHeight:"65vh",overflowY:"auto"}}>
        <div style={{overflowX:"auto"}}><table style={{width:"100%",borderCollapse:"collapse",fontSize:12,minWidth:720}}>
          <thead><tr style={{textAlign:"left",color:"#999",fontSize:10,textTransform:"uppercase"}}>
            <th style={{width:24}}></th><th style={{width:140}}>Category</th><th>Item</th><th style={{width:170}}>Action with</th><th style={{width:120}}>Due</th><th style={{width:70,textAlign:"center"}}>Action</th></tr></thead>
          <tbody>{rows.map(function(r,i){return <tr key={r.key} style={{borderTop:"1px solid #f0ede6",opacity:r.on?1:.4,verticalAlign:"top"}}>
            <td style={{paddingTop:6}}><input type="checkbox" checked={r.on} onChange={function(e){setRow(i,{on:e.target.checked});}}/></td>
            <td style={{fontSize:11,paddingTop:6,color:r.isNewSection?"#b45309":"#555"}}>{r.sectionTitle||"—"}{r.isNewSection&&<div style={{fontSize:9}}>new category</div>}</td>
            <td style={{padding:"4px 6px 4px 0"}}>
              <input value={r.text} onChange={function(e){setRow(i,{text:e.target.value});}} style={Object.assign({},inp,{width:"100%",fontSize:12})}/>
              {(r.ambiguous.length>0||r.unknown.length>0)&&<div style={{fontSize:10,color:"#e65100",marginTop:2}}>
                {r.ambiguous.length>0?"⚠ which one? "+r.ambiguous.map(function(n){return n.split(",")[0];}).join(" / "):""}
                {r.unknown.length>0?" ⚠ unknown "+r.unknown.join(" "):""}</div>}
              {r.tags.length>0&&<div style={{marginTop:2}}>{r.tags.map(function(t){return <TagChip key={t} tag={t}/>;})}</div>}
            </td>
            <td><select value={r.owner} onChange={function(e){setRow(i,{owner:e.target.value});}} style={Object.assign({},inp,{width:"100%"})}>
              <option value="">— minute only —</option>
              {mom.subcontractor&&<option value={mom.subcontractor}>{mom.subcontractor}</option>}
              <optgroup label="Subcontractors">{(companies||[]).filter(function(c){return c!==mom.subcontractor;}).map(function(c){return <option key={"c"+c} value={c}>{c}</option>;})}</optgroup>
              <optgroup label="Our team">{(people||[]).map(function(p){return <option key={p} value={p}>{p.split(",")[0]}</option>;})}</optgroup>
              {deptList().length>0&&<optgroup label="Departments">{deptList().map(function(d){return <option key={"d"+d} value={d}>🏢 {d}</option>;})}</optgroup>}
            </select></td>
            <td><input type="date" min="1990-01-01" max="2200-12-31" value={r.due} onChange={function(e){setRow(i,{due:e.target.value});}} style={Object.assign({},inp,{width:"100%"})}/></td>
            <td style={{textAlign:"center",paddingTop:5}}><input type="checkbox" checked={!!(r.makeAction&&r.owner)} disabled={!r.owner} title={r.owner?"Also create an action in the app":"Pick who the action is with first"}
              onChange={function(e){setRow(i,{makeAction:e.target.checked});}}/></td>
          </tr>;})}</tbody>
        </table></div>
      </div>
      <div className="modal-footer">
        <span style={{fontSize:11,color:"#888",marginRight:"auto"}}>{nOn} item{nOn!==1?"s":""} · {nAct} action{nAct!==1?"s":""} in the app</span>
        <button className="btn" onClick={function(){setRows(null);}}>Back to the text</button>
        <button className="btn btn-gold" disabled={nOn===0} onClick={apply}>＋ Add to {mom.number||"the MoM"}</button>
      </div>
    </div></div>}
  </div>;
}

function MomView({moms,saveMoms,tenders,packages,people,contractors,tasks,saveTasks,onNavTender,memory,setMemory}){
  // The tender sheet reads the reviews from here to import their price table (see AwardsPanel).
  window._ppMoms=moms||[];
  var mem=memory||{};
  const [selId,setSelId]=useState(null);
  const [fSub,setFSub]=useState(mem.fSub||"all");
  const [fPkg,setFPkg]=useState(mem.fPkg||"all");
  const [fTender,setFTender]=useState(mem.fTender||"all");
  const [q,setQ]=useState(mem.q||"");
  useEffect(function(){if(setMemory)setMemory({fSub:fSub,fPkg:fPkg,fTender:fTender,q:q});},[fSub,fPkg,fTender,q]);

  var list=moms||[];
  var sel=list.find(function(m){return m.id===selId;});
  function save(next){saveMoms(next);}
  function updM(patch){
    // Numbers run per subcontractor: choosing (or changing) the subcontractor of a MoM whose number
    // was generated by the app gives it the next number of that subcontractor. A number typed by hand is kept.
    if(patch.subcontractor!==undefined&&patch.number===undefined&&sel&&patch.subcontractor!==sel.subcontractor&&(sel.numAuto||!sel.number)){
      patch=Object.assign({},patch,{number:patch.subcontractor?nextNumber(patch.subcontractor,sel.id):"",numAuto:true});
    }else if(patch.number!==undefined&&patch.numAuto===undefined){
      patch=Object.assign({},patch,{numAuto:false});
    }
    save(list.map(function(m){return m.id!==selId?m:Object.assign({},m,patch);}));
  }
  // A follow-up meeting repeats most of the previous one. Copy the header, the participants
  // and the items that are still open; leave behind what was closed, and the links to the
  // actions already created — otherwise the new MoM would claim someone else's actions.
  function duplicateMom(src){
    var kept=0,dropped=0;
    var sections=(src.sections||[]).map(function(sec){
      var items=(sec.items||[]).filter(function(it){
        var has=(it.notes||"").trim()||(it.actionWith||"").trim();
        if(!has)return false;
        if(it.status==="closed"){dropped++;return false;}
        kept++;return true;
      }).map(function(it){
        return newMomItem({notes:it.notes,actionWith:it.actionWith,dueBy:it.dueBy,status:it.status||"",taskId:""});
      });
      var out={id:uuid(),index:sec.index,title:sec.title,items:items.length?items:[newMomItem()]};
      if(sec.kind==="finance"){out.kind="finance";out.fin=newMomFin(sec.fin);if(!items.length)out.items=[];}
      return out;
    });
    var num=nextNumber(src.subcontractor);
    if(!safeConfirm("Create "+(num||"a new MoM")+" from "+(src.number||"this MoM")+"?\n\n"+
      "· header, subcontractor, package and participants are copied\n"+
      "· "+kept+" open item"+(kept!==1?"s":"")+" carried over"+(dropped>0?"\n· "+dropped+" closed item"+(dropped!==1?"s":"")+" left behind":"")+
      "\n· today's date, and no link to the actions already created"))return;
    var m=newMom({
      number:num,numAuto:true,date:today(),projectName:src.projectName,preparedBy:(window._currentUser?window._currentUser.name:src.preparedBy),
      location:src.location,subcontractor:src.subcontractor,package:src.package,tenderRef:src.tenderRef,
      copiesTo:src.copiesTo,
      participants:(src.participants||[]).map(function(p){return Object.assign({},p,{id:uuid()});}),
      sections:sections,
      momType:src.momType||"",reviewStage:src.reviewStage||"",
      previousMomId:src.id,previousMomNumber:src.number||""
    });
    save([m,...list]);
    setSelId(m.id);
  }
  // Next number within one subcontractor (MOM-001, 002… for each); no subcontractor yet = no number.
  function nextNumber(sub,exceptId){
    if(!sub)return "";
    var nums=list.filter(function(m){return m.subcontractor===sub&&m.id!==exceptId;}).map(function(m){var d=String(m.number||"").match(/(\d+)\s*$/);return d?parseInt(d[1],10):0;});
    var mx=nums.length?Math.max.apply(null,nums):0;
    return "MOM-"+String(mx+1).padStart(3,"0");
  }

  // ---- list view ----
  if(!sel){
    var subs=[...new Set(list.map(function(m){return m.subcontractor;}).filter(Boolean))].sort();
    var shown=list.filter(function(m){
      if(fSub!=="all"&&m.subcontractor!==fSub)return false;
      if(fPkg!=="all"&&(m.package||"")!==fPkg)return false;
      if(fTender!=="all"&&(m.tenderRef||"")!==fTender)return false;
      if(q.trim()){
        var hay=[m.number,m.subcontractor,m.package,m.location,m.preparedBy,momTitle(m)].join(" ").toLowerCase();
        if(hay.indexOf(q.trim().toLowerCase())<0)return false;
      }
      return true;
    }).sort(function(a,b){return (b.date||"").localeCompare(a.date||"");});

    function openCount(m){
      var n=0;
      (m.sections||[]).forEach(function(sec){(sec.items||[]).forEach(function(it){
        if((it.actionWith||"").trim()&&it.status!=="closed")n++;
      });});
      return n;
    }

    return <div>
      <div className="page-hdr">
        <div>
          <div className="page-title">Minutes of meeting</div>
          <div className="page-sub">{list.length} MoM{list.length!==1?"s":""}{subs.length?" · "+subs.length+" subcontractors":""}</div>
        </div>
        {!isReadOnly()&&<div style={{display:"flex",gap:8}}>
          {isAppAdmin(window._currentUser?window._currentUser.name:"")&&<button className="btn" title="Number each subcontractor's MoMs MOM-001, 002… in date order" onClick={function(){
            var next=momRenumberBySub(list),ch=next.filter(function(m,i){return m.number!==list[i].number;}).length;
            if(!ch){safeAlert("Numbers already follow each subcontractor.");return;}
            if(!safeConfirm("Renumber "+ch+" MoM"+(ch!==1?"s":"")+" per subcontractor, in date order?\n\nMoMs without a subcontractor keep their number. Actions keep their link to the MoM and show the new number. Numbers already printed or sent will no longer match."))return;
            save(next);
          }}>↻ Renumber by subcontractor</button>}
          <button className="btn" onClick={function(){
            var m=newTenderReview({number:"",numAuto:true,preparedBy:(window._currentUser?window._currentUser.name:"")});
            save([m,...list]);setSelId(m.id);
          }} title="Mid or Final tender review: program, scope, specs, responsibility matrix, price and financial conditions">＋ Tender review</button>
          <button className="btn btn-gold" onClick={function(){
            var m=newMom({number:"",numAuto:true,preparedBy:(window._currentUser?window._currentUser.name:"")});
            save([m,...list]);setSelId(m.id);
          }}>＋ New MoM</button>
        </div>}
      </div>

      <div className="filter-bar">
        <select value={fSub} onChange={function(e){setFSub(e.target.value);}} style={{width:"auto",fontSize:11,padding:"4px 8px"}}>
          <option value="all">All subcontractors</option>
          {subs.map(function(x){return <option key={x} value={x}>{x}</option>;})}
        </select>
        <select value={fPkg} onChange={function(e){setFPkg(e.target.value);}} style={{width:"auto",fontSize:11,padding:"4px 8px"}}>
          <option value="all">All departments</option>
          {(packages||[]).map(function(p){return <option key={p} value={p}>{p}</option>;})}
        </select>
        <select value={fTender} onChange={function(e){setFTender(e.target.value);}} style={{width:"auto",fontSize:11,padding:"4px 8px"}}>
          <option value="all">All packages</option>
          {(tenders||[]).map(function(t){return <option key={t.id} value={t.id}>{t.title}</option>;})}
        </select>
        <input type="text" value={q} onChange={function(e){setQ(e.target.value);}} placeholder="🔎 Search…" style={{width:170,padding:"4px 9px",fontSize:11}}/>
      </div>

      {shown.length===0
        ?<div className="empty"><div className="empty-ico">📝</div><div className="empty-txt">No minutes yet.</div></div>
        :<table className="tbl">
          <thead><tr><th style={{width:104}}>Number</th><th>Subcontractor</th><th>Package</th>
            <th style={{width:96}}>Date</th><th>Prepared by</th><th style={{width:96,textAlign:"center"}}>Open actions</th><th style={{width:150}}></th></tr></thead>
          <tbody>{shown.map(function(m){
            var oc=openCount(m);
            return <tr key={m.id}>
              <td><span onClick={function(){setSelId(m.id);}} style={{fontFamily:"var(--font-mono)",fontWeight:700,color:"var(--blue,#0f5299)",cursor:"pointer"}}>{m.number||"—"}</span>
                {isTenderReview(m)&&<div><span className="badge" style={{background:"var(--blue-soft,#e8f0fe)",color:"var(--blue,#0f5299)",fontSize:10}}>
                  {m.reviewStage==="final"?"Final review":"Mid review"}</span></div>}</td>
              <td style={{fontWeight:600}}>{m.subcontractor||"—"}</td>
              <td style={{color:"var(--ink-3,#6f6b62)"}}>{m.package||"—"}</td>
              <td style={{fontFamily:"var(--font-mono)"}}>{fmtDate(m.date)}</td>
              <td style={{color:"var(--ink-3,#6f6b62)"}}>{m.preparedBy||"—"}</td>
              <td style={{textAlign:"center"}}>{oc>0
                ?<span className="badge" style={{background:"var(--amber-soft,#fdf1e0)",color:"var(--amber,#b35c00)"}}>{oc}</span>
                :<span style={{color:"#ddd"}}>—</span>}</td>
              <td style={{textAlign:"right"}}>
                <button className="btn btn-sm" onClick={function(){setSelId(m.id);}}>Open</button>
                <button className="btn btn-sm" style={{marginLeft:4}} onClick={function(){duplicateMom(m);}} title="Start the next meeting from this one">⧉</button>
                <button className="btn btn-sm" style={{marginLeft:4}} onClick={function(){openReport(momFileName(m),buildMomHtml(m));}}>PDF</button>
              </td>
            </tr>;
          })}</tbody>
        </table>}
    </div>;
  }

  // ---- one MoM ----
  // Anyone who can carry an action: subcontractor records, the Settings list, and the
  // companies already used on this MoM. In a subcontractor meeting the action usually sits
  // with the company, not with one of our own people.
  var ctrNames=[...new Set([].concat(
    (contractors||[]).map(function(c){return c.name;}),
    (window._ppSubList||[]),
    (moms||[]).map(function(m){return m.subcontractor;})
  ).filter(Boolean))].sort(function(a,b){return a.localeCompare(b);});
  function updSection(si,patch){
    updM({sections:(sel.sections||[]).map(function(s2,i){return i!==si?s2:Object.assign({},s2,patch);})});
  }
  function updItem(si,ii,patch){
    var sec=(sel.sections||[])[si];
    updSection(si,{items:(sec.items||[]).map(function(it,k){return k!==ii?it:Object.assign({},it,patch);})});
  }
  function itemHas(it){return !!((it.notes||"").trim()||(it.actionWith||"").trim());}
  // Categories: add, move, remove. Numbers are recomputed each time.
  function moveSection(si,d){
    var s=(sel.sections||[]).slice(),j=si+d;
    if(j<0||j>=s.length)return;
    var t=s[si];s[si]=s[j];s[j]=t;
    updM({sections:reindexMomSections(s)});
  }
  function deleteSection(si){
    var sec=(sel.sections||[])[si];
    if(sec.kind==="finance"){safeAlert("The price and financial conditions table cannot be removed.");return;}
    var n=(sec.items||[]).filter(itemHas).length;
    if(n>0){safeAlert("“"+sec.title+"” still holds "+n+" item"+(n!==1?"s":"")+".\n\nDelete them first, or rename the category instead.");return;}
    if(!safeConfirm("Remove the category “"+(sec.title||"untitled")+"”?"))return;
    updM({sections:reindexMomSections((sel.sections||[]).filter(function(_,i){return i!==si;}))});
  }
  function addSection(){
    var s=(sel.sections||[]).slice();
    var ns={id:uuid(),index:"",title:"New category",items:[newMomItem()]};
    // "Others" stays last: a new category goes just before it.
    var last=s.length?s[s.length-1]:null;
    if(last&&String(last.title||"").trim().toLowerCase()==="others")s.splice(s.length-1,0,ns);else s.push(ns);
    updM({sections:reindexMomSections(s)});
  }
  // Final review: bring over the Mid review of the same tender (or, without a tender, the
  // same subcontractor). The table is replaced, open items are added; closed ones stay behind.
  function importFromMid(){
    var cands=list.filter(function(m){
      if(m.id===sel.id||!isTenderReview(m)||m.reviewStage==="final")return false;
      if(sel.tenderRef)return m.tenderRef===sel.tenderRef;
      return !!sel.subcontractor&&m.subcontractor===sel.subcontractor;
    }).sort(function(a,b){return (b.date||"").localeCompare(a.date||"");});
    if(!cands.length){
      safeAlert("No Mid tender review found for "+(sel.tenderRef?"this tender":sel.subcontractor?sel.subcontractor:"this review")+".\n\n"+
        "The Mid review is matched on the Tender, or on the Subcontractor when no tender is set.");
      return;
    }
    var src=cands[0];
    function norm(t){return String(t||"").trim().toLowerCase();}
    var used={},added=0,finDone=false;
    var srcFin=(src.sections||[]).find(function(x){return x.kind==="finance";});
    function openCopies(sec){
      return (sec.items||[]).filter(function(it){return itemHas(it)&&it.status!=="closed";}).map(function(it){
        added++;
        return newMomItem({notes:it.notes,actionWith:it.actionWith,dueBy:it.dueBy,status:it.status||"",taskId:""});
      });
    }
    var secs=(sel.sections||[]).map(function(sec){
      var match=sec.kind==="finance"&&srcFin?srcFin
        :(src.sections||[]).find(function(x){return !used[x.id]&&x.kind!=="finance"&&norm(x.title)===norm(sec.title);});
      if(!match)return sec;
      used[match.id]=true;
      var out=Object.assign({},sec);
      if(sec.kind==="finance"){out.fin=newMomFin(match.fin);finDone=true;}
      var items=(sec.items||[]).filter(itemHas).concat(openCopies(match));
      out.items=items.length?items:(sec.kind==="finance"?[]:[newMomItem()]);
      return out;
    });
    // Categories that exist only in the Mid review are appended, so nothing is lost.
    (src.sections||[]).forEach(function(x){
      if(used[x.id]||(x.kind==="finance"&&finDone))return;
      var items=openCopies(x);
      if(!items.length&&x.kind!=="finance")return;
      var ns={id:uuid(),index:"",title:x.title,items:items};
      if(x.kind==="finance"){ns.kind="finance";ns.fin=newMomFin(x.fin);finDone=true;}
      var last=secs.length?secs[secs.length-1]:null;
      if(last&&norm(last.title)==="others")secs.splice(secs.length-1,0,ns);else secs.push(ns);
    });
    var takePeople=(sel.participants||[]).filter(function(p){return (p.name||"").trim();}).length===0&&(src.participants||[]).length>0;
    if(!safeConfirm("Import from "+(src.number||"the Mid review")+" (Mid tender review, "+fmtDate(src.date)+")?\n\n"+
      (srcFin?"· price and financial conditions table replaced\n":"")+
      "· "+added+" open item"+(added!==1?"s":"")+" added"+
      (takePeople?"\n· participants copied":"")+
      "\n· no link to the actions already created"))return;
    var patch={sections:reindexMomSections(secs),importedFromId:src.id,importedFromNumber:src.number||""};
    if(takePeople)patch.participants=(src.participants||[]).map(function(p){return Object.assign({},p,{id:uuid()});});
    if(!sel.subcontractor&&src.subcontractor)patch.subcontractor=src.subcontractor;
    if(!sel.package&&src.package)patch.package=src.package;
    if(!sel.tenderRef&&src.tenderRef)patch.tenderRef=src.tenderRef;
    updM(patch);
  }
  function pushToActions(si,ii){
    var sec=(sel.sections||[])[si], it=(sec.items||[])[ii];
    if(!(it.notes||"").trim()){safeAlert("Write the note first — it becomes the action text.");return;}
    if(it.taskId&&(tasks||[]).some(function(t){return t.id===it.taskId;})){safeAlert("This item is already in the action list.");return;}
    // `owner` is one of our people; a company goes to contractorRef so the action still
    // shows who owes it without inventing a fake person.
    // A department is one of ours too: it owns the action instead of being filed as a company.
    var isPerson=(people||[]).indexOf(it.actionWith)>=0||isDept(it.actionWith);
    var t=newTask({
      text:it.notes.trim(),
      owner:isPerson?it.actionWith:(sel.preparedBy||""),
      ownerDept:deptOf(isPerson?it.actionWith:(sel.preparedBy||"")),
      contractorName:isPerson?"":(it.actionWith||""),
      trackedBy:sel.preparedBy||"",handedAt:today(),momRef:sel.id,
      due:it.dueBy||"",
      package:sel.package||"",tenderRef:sel.tenderRef||"",
      note:"From "+(sel.number||"MoM")+" · "+(sel.subcontractor||"")+" · "+fmtDate(sel.date)+" · §"+sec.index+"."+(ii+1)+
        (isPerson?"":"\nAction with: "+(it.actionWith||"—")+" (subcontractor)")
    });
    saveTasks([t,...(tasks||[])]);
    updItem(si,ii,{taskId:t.id});
  }

  return <div>
    <div className="page-hdr">
      <div style={{display:"flex",alignItems:"center",gap:10}}>
        <button className="btn btn-sm" onClick={function(){setSelId(null);}}>← All minutes</button>
      </div>
      <div style={{display:"flex",gap:8}}>
        {isTenderReview(sel)&&sel.reviewStage==="final"&&<button className="btn" onClick={importFromMid}
          title="Copy the price table and the open items of the Mid review of the same tender">⤓ Import from Mid review</button>}
        <button className="btn" onClick={function(){duplicateMom(sel);}} title="Create the next meeting from this one">⧉ Duplicate</button>
        <button className="btn" onClick={function(){openReport(momFileName(sel),buildMomHtml(sel));}}>Print / PDF</button>
        {mayDelete()&&<button className="btn btn-danger" onClick={function(){
          if(blockIfReadOnly())return;
          if(!safeConfirm("Delete "+(sel.number||"this MoM")+"?\n\nActions already pushed to the action list are kept, and keep their reference to this number.\n\nThis cannot be undone."))return;
          save(list.filter(function(m){return m.id!==sel.id;}));setSelId(null);
        }}>Delete MoM</button>}
      </div>
    </div>

    <div className="titleblock" style={{display:"flex",alignItems:"stretch",overflow:"hidden",
      border:"1.5px solid var(--ink,#16181d)",borderRadius:8,background:"#fff",marginBottom:16}}>
      <div className="tb-main" style={{flex:1,minWidth:0,padding:"12px 16px"}}>
        <div className="tb-eyebrow" style={{fontSize:11,fontWeight:600,letterSpacing:".09em",textTransform:"uppercase",color:"var(--ink-3,#6f6b62)",marginBottom:3}}>{momTitle(sel)}</div>
        <h2 style={{fontFamily:"var(--font-display)",fontWeight:700,fontSize:"var(--fs-page,24px)",lineHeight:1.08}}>
          {sel.number||"—"} · {sel.subcontractor||"no subcontractor"}</h2>
        <div className="tb-sub" style={{fontSize:12,color:"var(--ink-3,#6f6b62)",marginTop:3}}>
          File name: <span style={{fontFamily:"var(--font-mono)"}}>{momFileName(sel)}</span>
          {sel.previousMomNumber&&<span style={{marginLeft:8}}>· follows <b>{sel.previousMomNumber}</b></span>}
          {sel.importedFromNumber&&<span style={{marginLeft:8}}>· imported from <b>{sel.importedFromNumber}</b></span>}</div>
      </div>
    </div>

    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(190px,1fr))",gap:10,marginBottom:16}}>
      {(isTenderReview(sel)?[["reviewStage","Review","stage"]]:[]).concat([["number","MoM Number","text"],["date","Date","date"],["projectName","Project name","text"],
        ["preparedBy","Prepared by","people"],["location","Location","text"],["subcontractor","Subcontractor","sub"],
        ["package","Package","pkg"],["tenderRef","Tender","tender"],["copiesTo","Copies to","text"]]).map(function(f){
        return <div className="fg" key={f[0]}>
          <label>{f[1]}</label>
          {f[2]==="date"
            ?<input type="date" min="1990-01-01" max="2200-12-31" value={sel[f[0]]||""} onChange={function(e){updM({[f[0]]:e.target.value});}}/>
            :f[2]==="people"
              ?<select value={sel[f[0]]||""} onChange={function(e){updM({[f[0]]:e.target.value});}}>
                <option value="">—</option>{(people||[]).map(function(p){return <option key={p} value={p}>{p}</option>;})}</select>
            :f[2]==="sub"
              ?<select value={sel[f[0]]||""} onChange={function(e){updM({[f[0]]:e.target.value});}}>
                <option value="">—</option>{ctrNames.map(function(p){return <option key={p} value={p}>{p}</option>;})}</select>
            :f[2]==="pkg"
              ?<select value={sel[f[0]]||""} onChange={function(e){updM({[f[0]]:e.target.value});}}>
                <option value="">—</option>{(packages||[]).map(function(p){return <option key={p} value={p}>{p}</option>;})}</select>
            :f[2]==="stage"
              ?<select value={sel.reviewStage==="final"?"final":"mid"} onChange={function(e){updM({reviewStage:e.target.value});}} style={{fontWeight:700}}>
                <option value="mid">Mid Tender Review</option><option value="final">Final Tender Review</option></select>
            :f[2]==="tender"
              ?<select value={sel[f[0]]||""} onChange={function(e){
                  // Choosing a tender fills an empty package — one write, not two.
                  var v=e.target.value, td=(tenders||[]).find(function(t){return t.id===v;});
                  var patch={tenderRef:v};
                  if(td&&td.package&&!sel.package)patch.package=td.package;
                  updM(patch);
                }}>
                <option value="">—</option>{(tenders||[]).map(function(t){return <option key={t.id} value={t.id}>{t.title}</option>;})}</select>
            :<input type="text" value={sel[f[0]]||""} onChange={function(e){updM({[f[0]]:e.target.value});}}/>}
        </div>;
      })}
    </div>

    <div className="sheet-h" style={{display:"flex",alignItems:"baseline",gap:9,margin:"22px 0 9px",paddingBottom:6,borderBottom:"1.5px solid var(--rule,#ddd9cf)"}}>
      <h3 style={{fontFamily:"var(--font-display)",fontWeight:700,fontSize:"var(--fs-title,18px)"}}>Participants</h3>
      <button className="btn btn-sm" style={{marginLeft:"auto"}}
        onClick={function(){updM({participants:[...(sel.participants||[]),{id:uuid(),name:"",initials:"",company:"",position:""}]});}}>＋ Participant</button>
    </div>
    <table className="tbl" style={{fontSize:12,marginBottom:8}}>
      <thead><tr><th>Name</th><th style={{width:90}}>Initials</th><th style={{width:150}}>Company</th><th>Position</th><th style={{width:34}}></th></tr></thead>
      <tbody>{(sel.participants||[]).map(function(p,i){
        return <tr key={p.id||i}>
          {["name","initials","company","position"].map(function(k){
            return <td key={k}><input type="text" value={p[k]||""} style={{fontSize:11,padding:"4px 6px"}}
              onChange={function(e){updM({participants:(sel.participants||[]).map(function(x,j){return j!==i?x:Object.assign({},x,{[k]:e.target.value});})});}}/></td>;
          })}
          <td style={{textAlign:"center"}}><button onClick={function(){updM({participants:(sel.participants||[]).filter(function(_,j){return j!==i;})});}}
            style={{background:"none",border:"none",color:"#ccc",cursor:"pointer",fontSize:13}}>🗑</button></td>
        </tr>;
      })}
      {(sel.participants||[]).length===0&&<tr><td colSpan={5} style={{color:"var(--ink-4,#9b968b)",fontSize:12}}>No participant yet.</td></tr>}
      </tbody>
    </table>

    <div className="sheet-h" style={{display:"flex",alignItems:"baseline",gap:9,margin:"22px 0 9px",paddingBottom:6,borderBottom:"1.5px solid var(--rule,#ddd9cf)"}}>
      <h3 style={{fontFamily:"var(--font-display)",fontWeight:700,fontSize:"var(--fs-title,18px)"}}>Notes &amp; actions</h3>
      <span className="hint" style={{fontSize:"var(--fs-small,12px)",color:"var(--ink-3,#6f6b62)"}}>an item with an owner can be pushed into the action list</span>
    </div>
    {!isReadOnly()&&<MomQuickNotes key={sel.id} mom={sel} people={people} companies={ctrNames} tags={window._ppTags||[]} tasks={tasks} saveTasks={saveTasks} onSections={function(s){updM({sections:s});}}/>}

    {(sel.sections||[]).map(function(sec,si){
      return <div key={sec.id} style={{marginBottom:14}}>
        <div style={{display:"flex",alignItems:"center",gap:8,padding:"6px 10px",background:"#f0ede6",borderRadius:7,marginBottom:6}}>
          <span style={{fontFamily:"var(--font-mono)",fontWeight:700,fontSize:12}}>{sec.index}</span>
          <input type="text" value={sec.title||""} onChange={function(e){updSection(si,{title:e.target.value});}}
            style={{flex:1,border:"none",background:"transparent",fontWeight:700,fontSize:13,padding:"2px 0"}}/>
          <button className="btn btn-sm" onClick={function(){updSection(si,{items:[...(sec.items||[]),newMomItem()]});}}>＋ {sec.kind==="finance"?"Comment":"Item"}</button>
          <button className="btn btn-sm" disabled={si===0} onClick={function(){moveSection(si,-1);}} title="Move the category up">▲</button>
          <button className="btn btn-sm" disabled={si===(sel.sections||[]).length-1} onClick={function(){moveSection(si,1);}} title="Move the category down">▼</button>
          {sec.kind!=="finance"&&<button onClick={function(){deleteSection(si);}} title="Remove this category (only when it holds no item)"
            style={{background:"none",border:"none",color:"#bbb",cursor:"pointer",fontSize:13}}>🗑</button>}
        </div>
        {sec.kind==="finance"&&<MomFinEditor fin={sec.fin} onChange={function(patch){updSection(si,{fin:Object.assign({},newMomFin(sec.fin),patch)});}}/>}
        {(sec.kind!=="finance"||(sec.items||[]).length>0)&&<table className="tbl" style={{fontSize:12}}>
          <thead><tr><th style={{width:52}}>No.</th><th>Notes</th><th style={{width:140}}>Action with</th>
            <th style={{width:126}}>Due by</th><th style={{width:110}}>Status</th><th style={{width:120}}></th></tr></thead>
          <tbody>{(sec.items||[]).map(function(it,ii){
            var linked=it.taskId&&(tasks||[]).some(function(t){return t.id===it.taskId;});
            return <tr key={it.id}>
              <td style={{fontFamily:"var(--font-mono)",color:"var(--ink-3,#6f6b62)"}}>{sec.index}.{ii+1}</td>
              <td><textarea value={it.notes||""} onChange={function(e){updItem(si,ii,{notes:e.target.value});}}
                placeholder="What was said, decided or requested…" style={{minHeight:42,fontSize:12,padding:"5px 7px"}}/></td>
              <td><select value={it.actionWith||""} onChange={function(e){updItem(si,ii,{actionWith:e.target.value});}} style={{fontSize:11,padding:"4px 6px"}}>
                <option value="">—</option>
                {sel.subcontractor&&<option value={sel.subcontractor}>{sel.subcontractor}</option>}
                <optgroup label="Subcontractors">
                  {ctrNames.filter(function(p){return p!==sel.subcontractor;}).map(function(p){return <option key={"c"+p} value={p}>{p}</option>;})}
                </optgroup>
                <optgroup label="Our team">
                  {(people||[]).map(function(p){return <option key={p} value={p}>{p}</option>;})}
                </optgroup>
                {deptList().length>0&&<optgroup label="Departments">
                  {deptList().map(function(d){return <option key={"d"+d} value={d}>🏢 {d}</option>;})}
                </optgroup>}
              </select></td>
              <td><input type="date" min="1990-01-01" max="2200-12-31" value={it.dueBy||""} onChange={function(e){updItem(si,ii,{dueBy:e.target.value});}}
                style={{fontSize:11,padding:"3px 5px"}}/></td>
              <td><select value={it.status||""} onChange={function(e){updItem(si,ii,{status:e.target.value});}}
                style={{fontSize:11,padding:"4px 6px",fontWeight:700,
                  color:it.status==="closed"?"var(--green,#1e6b3a)":it.status==="ongoing"?"var(--amber,#b35c00)":"var(--ink-3,#6f6b62)"}}>
                <option value="">open</option><option value="ongoing">ongoing</option><option value="closed">closed</option>
              </select></td>
              <td style={{textAlign:"right"}}>
                {linked
                  ?<span className="badge" style={{background:"var(--green-soft,#e6f2e9)",color:"var(--green,#1e6b3a)"}}>✓ in actions</span>
                  :<button className="btn btn-sm" disabled={!(it.notes||"").trim()} onClick={function(){pushToActions(si,ii);}}
                    title="Create an action in the app from this item">→ action</button>}
                <button onClick={function(){updSection(si,{items:(sec.items||[]).filter(function(_,k){return k!==ii;})});}}
                  style={{background:"none",border:"none",color:"#ccc",cursor:"pointer",fontSize:13,marginLeft:4}}>🗑</button>
              </td>
            </tr>;
          })}</tbody>
        </table>}
      </div>;
    })}
    <button className="btn btn-sm" onClick={addSection} title="Add a category before “Others”; rename it in place">＋ Add category</button>
  </div>;
}

// The two-column table of a tender review. Column 1 is fixed; column 2 is typed, with the
// derived figures (advance %, bond amount) shown next to the input.
function MomFinEditor({fin,onChange}){
  var f=newMomFin(fin);
  var rows=momFinRows(f);
  var inp={fontSize:12,padding:"4px 7px"};
  var num=Object.assign({},inp,{width:150,fontFamily:"var(--font-mono)"});
  var derived={fontSize:11.5,color:"var(--ink-3,#6f6b62)",fontFamily:"var(--font-mono)"};
  function set(k){return function(e){onChange({[k]:e.target.value});};}
  function yn(k){
    return <select value={f[k]||""} onChange={set(k)} style={Object.assign({},inp,{width:80})}>
      <option value="">—</option><option value="yes">Yes</option><option value="no">No</option></select>;
  }
  function editor(key){
    var row={display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"};
    if(key==="lumpSum")return <div style={row}><input type="number" step="any" min="0" value={f.lumpSum} onChange={set("lumpSum")} placeholder="€" style={num}/>
      <span style={derived}>{momEur(f.lumpSum)}</span></div>;
    if(key==="fixedPrice")return <div style={row}>{yn("fixedPrice")}
      {f.fixedPrice==="yes"&&<><span style={{fontSize:12}}>until</span>
        <input type="text" value={f.fixedUntil} onChange={set("fixedUntil")} style={Object.assign({},inp,{flex:1,minWidth:180})}/></>}</div>;
    if(key==="advance")return <div style={{display:"grid",gap:5}}>
      <div style={row}><input type="number" step="any" min="0" value={f.advance} onChange={set("advance")} placeholder="€" style={num}/>
        <span style={derived}>{momPct(f.advance,f.lumpSum)?momPct(f.advance,f.lumpSum)+" of the lump sum":(f.advance?"enter the lump sum for the %":"")}</span></div>
      <input type="text" value={f.advanceNote} onChange={set("advanceNote")} placeholder="Conditions as per Subcontract (bond…)" style={inp}/></div>;
    if(key==="perfBond"){
      var amt=(!isNaN(momNum(f.lumpSum))&&!isNaN(momNum(f.perfBondPct)))?momEur(momNum(f.lumpSum)*momNum(f.perfBondPct)/100):"";
      return <div style={row}>{yn("perfBond")}
        <input type="number" step="any" min="0" value={f.perfBondPct} onChange={set("perfBondPct")} style={Object.assign({},num,{width:70})}/>
        <span style={{fontSize:12}}>% of the Subcontract Price</span>
        {amt&&<span style={derived}>= {amt}</span>}</div>;
    }
    if(key==="delayDamages")return <div style={row}><input type="number" step="any" min="0" value={f.delayDamages} onChange={set("delayDamages")} placeholder="€" style={num}/>
      <span style={{fontSize:12}}>per day</span></div>;
    if(key==="defectsMonths")return <div style={row}><input type="number" step="1" min="0" value={f.defectsMonths} onChange={set("defectsMonths")} style={Object.assign({},num,{width:80})}/>
      <span style={{fontSize:12}}>months after Completion of the Subcontract works</span></div>;
    if(key==="assessment")return <textarea value={f.assessment} onChange={set("assessment")} style={Object.assign({},inp,{minHeight:46,width:"100%"})}/>;
    if(key==="retention")return <input type="text" value={f.retention} onChange={set("retention")} style={Object.assign({},inp,{width:120})}/>;
    if(key==="mos")return <div style={row}>{yn("mos")}
      {f.mos==="yes"&&<><input type="number" step="any" min="0" value={f.mosAmount} onChange={set("mosAmount")} placeholder="€" style={num}/>
        <span style={derived}>{momEur(f.mosAmount)}</span></>}</div>;
    return null;
  }
  return <table className="tbl" style={{fontSize:12,marginBottom:8}}>
    <thead><tr><th style={{width:"38%"}}>Item</th><th>Agreed</th></tr></thead>
    <tbody>{rows.map(function(r){
      return <tr key={r.key}>
        <td><b>{r.label}</b>{r.note&&<div style={{fontSize:11,color:"var(--ink-3,#6f6b62)",marginTop:2,lineHeight:1.35}}>{r.note}</div>}</td>
        <td>{editor(r.key)}</td>
      </tr>;
    })}</tbody>
  </table>;
}

function TimelineView({tasks,tenders,people,packages,zones,saveTasks,onNavTender,memory,setMemory}){
  var mem=memory||{};
  const [groupBy,setGroupBy]=useState(mem.groupBy||"owner");     // owner | tender | zone | package
  const [weeksBack,setWeeksBack]=useState(mem.weeksBack||4);
  const [weeksFwd,setWeeksFwd]=useState(mem.weeksFwd||12);
  const [fKind,setFKind]=useState(mem.fKind||"open");            // open | blocking | all
  const [q,setQ]=useState(mem.q||"");
  const [sel,setSel]=useState(null);
  useEffect(function(){if(setMemory)setMemory({groupBy:groupBy,weeksBack:weeksBack,weeksFwd:weeksFwd,fKind:fKind,q:q});},
    [groupBy,weeksBack,weeksFwd,fKind,q]);

  var t=today();
  // Monday of the current week, then the window around it
  var mon=(function(){var d=new Date(t);var g=d.getDay();d.setDate(d.getDate()-((g===0?7:g)-1));return toISO(d);})();
  var weeks=[];
  for(var i=-weeksBack;i<=weeksFwd;i++)weeks.push(addCalDays(mon,i*7));
  var wStart=weeks[0],wEnd=addCalDays(weeks[weeks.length-1],6);

  var items=(tasks||[]).filter(function(a){
    if(fKind==="open"&&a.status==="done")return false;
    if(fKind==="blocking"&&(a.tags||[]).indexOf("Blocking Point")<0)return false;
    if(q.trim()){
      var hay=[a.text,a.owner,a.package,a.zone,(a.tags||[]).join(" ")].join(" ").toLowerCase();
      if(!q.trim().toLowerCase().split(/\s+/).every(function(w){return hay.indexOf(w)>=0;}))return false;
    }
    return true;
  });

  function laneOf(a){
    if(groupBy==="owner")return a.owner||"— unassigned —";
    if(groupBy==="zone")return a.zone||"— no zone —";
    if(groupBy==="package")return a.package||"— no package —";
    var td=(tenders||[]).find(function(x){return x.id===a.tenderRef;});
    return td?td.title:"— no tender —";
  }
  function weekIndex(due){
    if(!due)return -1;
    for(var k=0;k<weeks.length;k++){if(due>=weeks[k]&&due<=addCalDays(weeks[k],6))return k;}
    return -1;
  }

  var lanes={},order=[],undated=[],outside=0;
  items.forEach(function(a){
    var L=laneOf(a);
    if(!lanes[L]){lanes[L]={cells:{},total:0};order.push(L);}
    if(!a.due){undated.push(a);lanes[L].total++;return;}
    if(a.due<wStart||a.due>wEnd){outside++;lanes[L].total++;return;}
    var idx=weekIndex(a.due);
    if(idx<0){outside++;return;}
    (lanes[L].cells[idx]=lanes[L].cells[idx]||[]).push(a);
    lanes[L].total++;
  });
  order.sort(function(a,b){return lanes[b].total-lanes[a].total;});

  var COL=54, LANE=210;
  function dotColor(a){
    if(a.status==="done")return{bg:"#e6f2e9",fg:"#1e6b3a",br:"#cfe3d5"};
    if((a.tags||[]).indexOf("Blocking Point")>=0)return{bg:"#fbe6e8",fg:"#b3302a",br:"#f0cdc9"};
    if((a.tags||[]).indexOf("Prerequisite")>=0)return{bg:"#faf3e0",fg:"#8a6a1e",br:"#e6c48c"};
    if((a.tags||[]).indexOf("Warning")>=0)return{bg:"#fdf1e0",fg:"#b35c00",br:"#e6c48c"};
    return{bg:"#e8f0fe",fg:"#0f5299",br:"#c6d9f5"};
  }

  return <div>
    <div className="page-hdr">
      <div>
        <div className="page-title">Action timeline</div>
        <div className="page-sub">{items.length} actions across {order.length} {groupBy==="owner"?"people":groupBy==="tender"?"tenders":groupBy+"s"}
          {undated.length>0?" · "+undated.length+" with no date":""}{outside>0?" · "+outside+" outside the window":""}</div>
      </div>
    </div>

    <div className="filter-bar">
      <span style={{fontSize:11,fontWeight:700,color:"var(--ink-3,#6f6b62)",textTransform:"uppercase",letterSpacing:".06em"}}>Lanes</span>
      {[["owner","Person"],["tender","Tender"],["zone","Zone"],["package","Package"]].map(function(o){
        return <button key={o[0]} className={"fchip"+(groupBy===o[0]?" on":"")} onClick={function(){setGroupBy(o[0]);}}>{o[1]}</button>;
      })}
      <span style={{width:12}}></span>
      {[["open","Open only"],["blocking","Blocking only"],["all","Including done"]].map(function(o){
        return <button key={o[0]} className={"fchip"+(fKind===o[0]?" on gold":"")} onClick={function(){setFKind(o[0]);}}>{o[1]}</button>;
      })}
      <input type="text" value={q} onChange={function(e){setQ(e.target.value);}} placeholder="🔎 Search…" style={{width:170,padding:"4px 9px",fontSize:11}}/>
      <span style={{display:"flex",gap:4,alignItems:"center",marginLeft:"auto",fontSize:11,color:"var(--ink-3,#6f6b62)"}}>
        <button className="btn btn-sm" onClick={function(){setWeeksBack(Math.min(26,weeksBack+4));}}>◀ earlier</button>
        <span style={{fontFamily:"var(--font-mono)"}}>{weeksBack}w back · {weeksFwd}w ahead</span>
        <button className="btn btn-sm" onClick={function(){setWeeksFwd(Math.min(52,weeksFwd+4));}}>later ▶</button>
      </span>
    </div>

    {order.length===0
      ?<div className="empty"><div className="empty-ico">🗓</div><div className="empty-txt">No action matches these filters.</div></div>
      :<div style={{overflowX:"auto",border:"1.5px solid var(--rule,#ddd9cf)",borderRadius:10,background:"#fff"}}>
        <table style={{borderCollapse:"collapse",width:"max-content",minWidth:"100%"}}>
          <thead><tr>
            <th style={{position:"sticky",left:0,top:0,zIndex:3,background:"#faf9f7",width:LANE,minWidth:LANE,
              textAlign:"left",padding:"7px 10px",borderBottom:"1.5px solid var(--rule,#ddd9cf)",
              borderRight:"1.5px solid var(--rule,#ddd9cf)",fontSize:10,textTransform:"uppercase",
              letterSpacing:".06em",color:"var(--ink-3,#6f6b62)",fontFamily:"var(--font-mono)"}}>
              {groupBy==="owner"?"Person":groupBy==="tender"?"Tender":groupBy==="zone"?"Zone":"Package"}</th>
            {weeks.map(function(w,k){
              var isNow=w===mon;
              return <th key={w} title={"Week of "+fmtDate(w)+" — ends Sunday "+fmtDate(addCalDays(w,6))}
                style={{width:COL,minWidth:COL,padding:"5px 2px",textAlign:"center",
                background:isNow?"var(--ink,#16181d)":"#faf9f7",color:isNow?"#fff":"var(--ink-3,#6f6b62)",
                borderBottom:"1.5px solid var(--rule,#ddd9cf)",borderLeft:"1px solid var(--rule-2,#efece5)",
                borderRight:"7px solid "+(isNow?"#3a3d45":"#e4e1d8"),
                fontFamily:"var(--font-mono)",fontSize:9,fontWeight:600,lineHeight:1.3}}>
                {fmtDate(w).slice(0,5)}{isNow?<div style={{fontSize:8,opacity:.85}}>now</div>:null}
              </th>;
            })}
          </tr></thead>
          <tbody>{order.map(function(L){
            return <tr key={L}>
              <td style={{position:"sticky",left:0,zIndex:1,background:"#fff",width:LANE,minWidth:LANE,
                padding:"6px 10px",borderBottom:"1px solid var(--rule-2,#efece5)",
                borderRight:"1.5px solid var(--rule,#ddd9cf)"}}>
                <div style={{fontSize:12,fontWeight:600,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}} title={L}>{L}</div>
                <div style={{fontSize:10,color:"var(--ink-4,#9b968b)",fontFamily:"var(--font-mono)"}}>{lanes[L].total} action{lanes[L].total!==1?"s":""}</div>
              </td>
              {weeks.map(function(w,k){
                var cell=lanes[L].cells[k]||[];
                var isNow=w===mon;
                // A strip on the right edge of each column marks the Sunday, so weeks read
                // as blocks instead of an undifferentiated grid.
                return <td key={w} style={{width:COL,minWidth:COL,height:38,padding:2,verticalAlign:"middle",
                  borderBottom:"1px solid var(--rule-2,#efece5)",borderLeft:"1px solid var(--rule-2,#efece5)",
                  borderRight:"7px solid "+(isNow?"#e4e1d8":"#eeebe3"),
                  background:isNow?"#fbfaf7":"#fff"}}>
                  <div style={{display:"flex",gap:2,flexWrap:"wrap",justifyContent:"center"}}>
                    {cell.slice(0,4).map(function(a){
                      var c=dotColor(a);
                      var late=a.due&&a.due<t&&a.status!=="done";
                      return <span key={a.id} onClick={function(){setSel(a);}}
                        title={a.text+"\n"+(a.owner||"no owner")+" · due "+fmtDate(a.due)}
                        style={{width:11,height:11,borderRadius:"50%",cursor:"pointer",flexShrink:0,
                          background:c.fg,border:"1.5px solid "+(late?"#b3302a":c.br),
                          boxShadow:late?"0 0 0 1.5px #fbe6e8":"none"}}></span>;
                    })}
                    {cell.length>4&&<span style={{fontSize:9,fontFamily:"var(--font-mono)",color:"var(--ink-3,#6f6b62)"}}>+{cell.length-4}</span>}
                  </div>
                </td>;
              })}
            </tr>;
          })}</tbody>
        </table>
      </div>}

    {undated.length>0&&<div style={{marginTop:12,padding:"10px 12px",border:"1.5px solid var(--rule,#ddd9cf)",borderRadius:8,background:"#faf9f7"}}>
      <div style={{fontSize:11,fontWeight:700,color:"var(--ink-3,#6f6b62)",textTransform:"uppercase",letterSpacing:".06em",marginBottom:6}}>
        No due date — nowhere to place them ({undated.length})</div>
      <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
        {undated.slice(0,25).map(function(a){
          var c=dotColor(a);
          return <span key={a.id} onClick={function(){setSel(a);}}
            style={{fontSize:11,padding:"3px 9px",borderRadius:12,cursor:"pointer",background:c.bg,color:c.fg,border:"1px solid "+c.br}}>
            {(a.text||"").slice(0,42)}{(a.text||"").length>42?"…":""}</span>;
        })}
        {undated.length>25&&<span style={{fontSize:11,color:"var(--ink-4,#9b968b)"}}>+{undated.length-25} more</span>}
      </div>
    </div>}

    {sel&&<div className="overlay" style={{zIndex:1400}} onClick={function(e){if(e.target===e.currentTarget)setSel(null);}}>
      <div className="modal" style={{maxWidth:520}}>
        <div className="modal-hdr">
          <div className="modal-title">Action</div>
          <button className="btn btn-sm" onClick={function(){setSel(null);}}>✕</button>
        </div>
        <div className="modal-body">
          <div style={{fontSize:14,lineHeight:1.45,marginBottom:12}}>{sel.text}</div>
          <div style={{display:"flex",gap:7,flexWrap:"wrap",marginBottom:14}}>
            {(sel.tags||[]).map(function(tg){
              var c=tagColor(tg);
              return <span key={tg} className="badge" style={{background:c.bg,color:c.color}}>{tg}</span>;
            })}
          </div>
          <table className="tbl"><tbody>
            <tr><td style={{width:110,color:"var(--ink-3,#6f6b62)"}}>Owner</td>
              <td><select value={sel.owner||""} onChange={function(e){
                  var v=e.target.value;
                  saveTasks((tasks||[]).map(function(x){return x.id!==sel.id?x:stampModified(Object.assign({},x,{owner:v}));}));
                  setSel(Object.assign({},sel,{owner:v}));
                }} style={{width:"100%",fontSize:12,padding:"4px 7px"}}>
                <option value="">— unassigned —</option>
                {(people||[]).map(function(p){return <option key={p} value={p}>{p}</option>;})}
              </select></td></tr>
            <tr><td style={{color:"var(--ink-3,#6f6b62)"}}>Due</td>
              <td style={{display:"flex",gap:6,alignItems:"center",flexWrap:"wrap"}}>
                <input type="date" min="1990-01-01" max="2200-12-31" value={sel.due||""}
                  onChange={function(e){
                    var v=e.target.value;
                    saveTasks((tasks||[]).map(function(x){return x.id!==sel.id?x:stampModified(Object.assign({},x,{due:v}));}));
                    setSel(Object.assign({},sel,{due:v}));
                  }}
                  style={{width:150,fontSize:12,padding:"4px 7px",
                    borderColor:sel.due?"var(--rule,#ddd9cf)":"var(--amber,#b35c00)"}}/>
                {!sel.due&&[["this Friday",5],["in 2 weeks",14],["in a month",30]].map(function(o){
                  return <button key={o[0]} className="btn btn-sm" style={{padding:"3px 9px",fontSize:10}}
                    onClick={function(){
                      var v=o[1]===5?(function(){var d=new Date(today());var g=d.getDay();d.setDate(d.getDate()+((5-(g===0?7:g))+7)%7||7);return toISO(d);})()
                            :addCalDays(today(),o[1]);
                      saveTasks((tasks||[]).map(function(x){return x.id!==sel.id?x:stampModified(Object.assign({},x,{due:v}));}));
                      setSel(Object.assign({},sel,{due:v}));
                    }}>{o[0]}</button>;
                })}
                {!sel.due&&<div style={{fontSize:10,color:"var(--amber,#b35c00)",width:"100%"}}>Without a date this action cannot sit on the frieze.</div>}
              </td></tr>
            <tr><td style={{color:"var(--ink-3,#6f6b62)"}}>Status</td><td>{sel.status||"pending"}</td></tr>
            <tr><td style={{color:"var(--ink-3,#6f6b62)"}}>Zone</td><td>{sel.zone||"—"}</td></tr>
            <tr><td style={{color:"var(--ink-3,#6f6b62)"}}>Package</td><td>{sel.package||"—"}</td></tr>
            {sel.note&&<tr><td style={{color:"var(--ink-3,#6f6b62)"}}>Note</td><td style={{whiteSpace:"pre-wrap"}}>{sel.note}</td></tr>}
          </tbody></table>
        </div>
        <div className="modal-footer">
          {mayDelete()&&<button className="btn btn-danger" style={{marginRight:"auto"}}
            onClick={function(){
              if(blockIfReadOnly())return;
              if(!safeConfirm("Delete this action?\n\n“"+(sel.text||"")+"”\n\nThis cannot be undone."))return;
              saveTasks((tasks||[]).filter(function(x){return x.id!==sel.id;}));
              setSel(null);
            }}>Delete</button>}
          {sel.tenderRef&&onNavTender&&<button className="btn" onClick={function(){onNavTender(sel.tenderRef);setSel(null);}}>Open its tender →</button>}
          <button className="btn btn-pri" onClick={function(){
            saveTasks((tasks||[]).map(function(x){return x.id!==sel.id?x:stampModified(Object.assign({},x,
              {status:sel.status==="done"?"pending":"done",completedAt:sel.status==="done"?"":today()}));}));
            setSel(null);
          }}>{sel.status==="done"?"Reopen":"Mark done"}</button>
        </div>
      </div>
    </div>}
  </div>;
}

