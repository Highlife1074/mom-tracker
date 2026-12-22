// ===========================================================================
// app-steel.js — Steel (rebar + welded mesh) follow-up.
//
// Three delivery flows, one register of dockets:
//   1. straight bars  -> site          counts as delivered on site
//   2. straight bars  -> processor     JV steel issued to the rebar subcontractor
//                                      for cutting and bending ("free issue")
//   3. cut & bend     -> site          delivered on site; when it was shaped from JV
//                                      steel at a processor, it also comes OFF that
//                                      processor's balance. When the supplier sold its
//                                      own steel (a stockist), it is a straight purchase.
//
// SITE balance, at the date of a financial point:
//   Delivered on site − site stock = consumed on site   vs   Σ progress × WBS theoretical
// PROCESSOR balance, per processor:
//   Issued − returned on site = processor stock + processing loss
// OVERALL JV balance:
//   Purchased − site stock − processors' stock = consumed incl. processing loss
//
// Loaded after app-reports.js and BEFORE app-mount.js. Same shared scope as the
// other parts: uuid, today, toISO, parseISODate, fmtDate, newTask, addWorkingDays,
// isAppAdmin come from app-core.js. Everything is stored in kg and shown in tonnes.
// ===========================================================================

var STEEL_VERSION="2026-11-30-a";
var STEEL_DIAMETERS=["8","10","12","14","16","18","20","22","25","28","32"];
var STEEL_MESH="Mesh";
var STEEL_UNSPLIT="Not split";
var STEEL_WARN_PCT=5;       // |site variance| above this % of the theoretical deserves a look
var STEEL_PROC_WARN_PCT=3;  // processing loss above this % of the steel processed deserves a look
var STEEL_CERT_DAYS=14;     // a docket still without a mill certificate after this many days is flagged
console.log("Steel module",STEEL_VERSION);

// kind: "straight" | "cutbend"     dest: "site" | "processor" (straight bars only)
// processor: who received the bars (dest "processor"), or who shaped a cut & bend
//            docket out of JV steel (freeIssue true)
function newSteelDocket(o){return Object.assign({id:uuid(),no:"",date:today(),supplier:"",orderRef:"",bbs:"",zone:"",kind:"straight",dest:"site",processor:"",freeIssue:false,totalKg:0,lines:[],heat:"",cert:"",testResult:"",link:"",note:"",createdAt:new Date().toISOString(),createdBy:window._currentUser?window._currentUser.name:""},o||{});}
function newSteelLine(o){return Object.assign({id:uuid(),mesh:false,dia:"12",ref:"",sheets:0,kgPerSheet:0,kg:0},o||{});}
function newSteelWbs(o){return Object.assign({id:uuid(),code:"",description:"",zone:"",level:"",mesh:false,theoKg:0,bySplit:false,split:{},start:"",finish:""},o||{});}
// procStock: {PROCESSOR KEY: kg} — stock declared by each processor at this point
// rts: {wbsId: kg} — remain to be spent, real, typed by hand per WBS line (as the concrete RTS real)
// notes: {wbsId: text} — explanation per WBS line, editable even on a validated point
function newSteelPeriod(o){return Object.assign({id:uuid(),date:today(),label:"",stockKg:0,stockBySplit:false,stockSplit:{},procStock:{},progress:{},rts:{},notes:{},status:"draft",note:"",enteredBy:window._currentUser?window._currentUser.name:"",validatedBy:"",validatedAt:"",frozen:null},o||{});}

// ---------------------------------------------------------------- calculations
function _stNum(v){var n=Number(v);return isFinite(n)?n:0;}
function _stSum(obj){return Object.keys(obj||{}).reduce(function(s,k){return s+_stNum(obj[k]);},0);}
function steelCatOrder(c){
  if(c===STEEL_MESH)return 900;
  if(c===STEEL_UNSPLIT)return 999;
  var i=STEEL_DIAMETERS.indexOf(String(c).replace("Ø",""));
  return i<0?800:i;
}
function steelCats(){return STEEL_DIAMETERS.map(function(d){return"Ø"+d;}).concat([STEEL_MESH]);}
// A mesh line is normally entered as sheets × kg per sheet; a direct kg value is accepted too.
function steelLineKg(l){
  if(l.mesh&&_stNum(l.sheets)>0&&_stNum(l.kgPerSheet)>0)return _stNum(l.sheets)*_stNum(l.kgPerSheet);
  return _stNum(l.kg);
}
function steelLineCat(l){return l.mesh?STEEL_MESH:"Ø"+l.dia;}
// With lines, the docket total IS the sum of its lines. Without, the typed total counts as "not split".
function steelDocketKg(d){
  var ls=d.lines||[];
  return ls.length?ls.reduce(function(s,l){return s+steelLineKg(l);},0):_stNum(d.totalKg);
}
function steelDocketByCat(d){
  var ls=d.lines||[],out={};
  if(!ls.length){if(_stNum(d.totalKg))out[STEEL_UNSPLIT]=_stNum(d.totalKg);return out;}
  ls.forEach(function(l){var c=steelLineCat(l);out[c]=(out[c]||0)+steelLineKg(l);});
  return out;
}
// Processor names are typed by hand: "ΕΛΛ.ΚΑΤ. GROUP " and "ελλ.κατ. group" are the same company.
function steelProcKey(name){return String(name||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toUpperCase().replace(/\s+/g," ").trim();}
function steelDocketProcessor(d){return d.processor||d.supplier||"";}
// Dockets saved before the flows existed have no kind/dest: they were deliveries to site.
function steelFlow(d){
  if(d.kind==="cutbend")return d.freeIssue?"cutbend-proc":"cutbend";
  return d.dest==="processor"?"to-proc":"straight-site";
}
var STEEL_FLOWS={
  "straight-site":{label:"Straight → site",short:"Straight",bg:"#e8f0fe",fg:"#0f5299"},
  "to-proc":{label:"Straight → processor",short:"→ processor",bg:"#f2f0ec",fg:"#4a4740"},
  "cutbend-proc":{label:"Cut & bend from processor",short:"C&B · JV steel",bg:"#e6f2e9",fg:"#1e6b3a"},
  "cutbend":{label:"Cut & bend, supplier's steel",short:"C&B · purchased",bg:"#faf3e0",fg:"#b35c00"}
};
function steelOnSite(d){return steelFlow(d)!=="to-proc";}
// Bought by the JV: everything except cut & bend made from steel the JV had already issued.
function steelPurchased(d){return steelFlow(d)!=="cutbend-proc";}
// Every processor that appears in the register, keyed, with the spelling seen first.
function steelProcessors(dockets){
  var out={};
  (dockets||[]).forEach(function(d){
    var f=steelFlow(d);
    if(f!=="to-proc"&&f!=="cutbend-proc")return;
    var n=steelDocketProcessor(d),k=steelProcKey(n);
    if(k&&!out[k])out[k]=n.trim();
  });
  return out;
}
function steelWbsKg(w){return(!w.mesh&&w.bySplit)?_stSum(w.split):_stNum(w.theoKg);}
function steelWbsByCat(w){
  var out={};
  if(w.mesh){if(_stNum(w.theoKg))out[STEEL_MESH]=_stNum(w.theoKg);return out;}
  if(w.bySplit){Object.keys(w.split||{}).forEach(function(c){if(_stNum(w.split[c]))out[c]=_stNum(w.split[c]);});return out;}
  if(_stNum(w.theoKg))out[STEEL_UNSPLIT]=_stNum(w.theoKg);
  return out;
}
function steelPeriodStock(p){return p.stockBySplit?_stSum(p.stockSplit):_stNum(p.stockKg);}
function steelPct(p,wbsId){return Math.max(0,Math.min(100,_stNum((p.progress||{})[wbsId])));}
function steelRtsHas(p,wbsId){var r=p.rts||{};return Object.prototype.hasOwnProperty.call(r,wbsId)&&r[wbsId]!==null&&r[wbsId]!=="";}

// All the figures at the date of a financial point. A per-diameter figure is only given
// when the data behind it is split; otherwise null, with the reason in `why`, so the
// screen never shows a number that means nothing.
function steelFigures(p,dockets,wbs){
  var date=p.date||"";
  var delivered=0,delCat={},nDockets=0,purchased=0;
  var procs={},names=steelProcessors(dockets);
  function proc(k){
    if(!procs[k])procs[k]={key:k,name:names[k]||k,issued:0,issuedCat:{},returned:0};
    return procs[k];
  }
  (dockets||[]).forEach(function(d){
    if(!d.date||d.date>date)return;
    var kg=steelDocketKg(d),f=steelFlow(d);
    if(steelPurchased(d))purchased+=kg;
    if(f==="to-proc"){
      var pr=proc(steelProcKey(steelDocketProcessor(d)));
      pr.issued+=kg;
      var bc=steelDocketByCat(d);
      Object.keys(bc).forEach(function(c){pr.issuedCat[c]=(pr.issuedCat[c]||0)+bc[c];});
      return;
    }
    if(f==="cutbend-proc")proc(steelProcKey(steelDocketProcessor(d))).returned+=kg;
    nDockets++;
    var by=steelDocketByCat(d);
    Object.keys(by).forEach(function(c){delCat[c]=(delCat[c]||0)+by[c];delivered+=by[c];});
  });
  var stock=steelPeriodStock(p);
  var stockCat=p.stockBySplit?Object.assign({},p.stockSplit||{}):null;
  var theo=0,theoCat={};
  (wbs||[]).forEach(function(w){
    var fr=steelPct(p,w.id)/100;
    if(!fr)return;
    var by=steelWbsByCat(w);
    Object.keys(by).forEach(function(c){var v=by[c]*fr;theoCat[c]=(theoCat[c]||0)+v;theo+=v;});
  });
  // Budget (all WBS, whatever their progress) and the remain to be spent, real (typed per WBS).
  // A WBS with budget left and no RTS real typed is "to type" and counts 0, as in the concrete.
  var budget=0,budCat={},rtsReal=0,rtsCat={},nRtsMissing=0,rtsMissing=[],rtsTyped=0;
  (wbs||[]).forEach(function(w){
    var b=steelWbsKg(w),by=steelWbsByCat(w),fr=steelPct(p,w.id)/100;
    budget+=b;
    Object.keys(by).forEach(function(c){budCat[c]=(budCat[c]||0)+by[c];});
    var has=steelRtsHas(p,w.id),rr=has?_stNum(p.rts[w.id]):0;
    if(has)rtsTyped++;
    else if(b*(1-fr)>0.5){nRtsMissing++;rtsMissing.push(w.id);}
    rtsReal+=rr;
    // RTS real per diameter: the WBS remain spread over its budget breakdown
    if(rr&&b>0)Object.keys(by).forEach(function(c){rtsCat[c]=(rtsCat[c]||0)+rr*by[c]/b;});
  });
  var consumed=delivered-stock;
  var variance=theo-consumed;        // reference − real: < 0 loss (more steel used than earned), > 0 gain
  var delSplit=!delCat[STEEL_UNSPLIT],theoSplit=!theoCat[STEEL_UNSPLIT];
  var keys={};
  [delCat,theoCat,stockCat||{},budCat].forEach(function(o){Object.keys(o).forEach(function(k){if(k!==STEEL_UNSPLIT&&_stNum(o[k]))keys[k]=true;});});
  var rows=Object.keys(keys).sort(function(a,b){return steelCatOrder(a)-steelCatOrder(b);}).map(function(c){
    var dl=delCat[c]||0,st=stockCat?_stNum(stockCat[c]):null,th=theoCat[c]||0;
    var cons=(delSplit&&stockCat)?dl-st:null;
    var vr=(cons!==null&&theoSplit)?th-cons:null;
    return{cat:c,delivered:dl,stock:st,consumed:cons,theo:th,variance:vr,variancePct:(vr!==null&&th>0)?vr/th*100:null,budget:budCat[c]||0,rts:rtsCat[c]||0};
  });
  var why=[];
  if(!delSplit)why.push(steelFmtT(delCat[STEEL_UNSPLIT])+" t delivered on dockets without a diameter breakdown");
  if(!stockCat)why.push("site stock counted as a total only");
  if(!theoSplit)why.push(steelFmtT(theoCat[STEEL_UNSPLIT])+" t of theoretical on WBS lines without a diameter breakdown");

  // Processors. Loss = what went in, minus what came back, minus what is still there.
  var ps=p.procStock||{},missingStock=[];
  var procList=Object.keys(procs).sort().map(function(k){
    var r=procs[k],balance=r.issued-r.returned;
    var has=Object.prototype.hasOwnProperty.call(ps,k);
    var st=has?_stNum(ps[k]):null;
    var loss=has?balance-st:null;
    var processed=has?r.issued-st:null;
    if(!has&&Math.abs(balance)>0.5)missingStock.push(r.name);
    var lossPct=(loss!==null&&processed>0)?loss/processed*100:null;
    // shown as loss / gain = declared stock − balance (< 0 loss), as every variance
    return Object.assign(r,{balance:balance,stock:st,loss:loss,lossPct:lossPct,lg:loss===null?null:-loss,lgPct:lossPct===null?null:-lossPct});
  });
  var procStockTotal=procList.reduce(function(s,r){return s+(r.stock||0);},0);
  var overall=null;
  if(!missingStock.length){
    var oc=purchased-stock-procStockTotal;
    overall={purchased:purchased,stock:stock+procStockTotal,consumed:oc,variance:theo-oc,variancePct:theo>0?(theo-oc)/theo*100:null};
  }
  return{
    date:date,nDockets:nDockets,delivered:delivered,stock:stock,consumed:consumed,theo:theo,
    variance:variance,variancePct:theo>0?variance/theo*100:null,
    rows:rows,delUnsplit:delCat[STEEL_UNSPLIT]||0,theoUnsplit:theoCat[STEEL_UNSPLIT]||0,
    splitComplete:why.length===0,why:why,
    purchased:purchased,procs:procList,overall:overall,missingProcStock:missingStock,
    budget:budget,rtsReal:rtsReal,nRtsMissing:nRtsMissing,rtsMissing:rtsMissing,rtsTyped:rtsTyped,
    budUnsplit:budCat[STEEL_UNSPLIT]||0,rtsUnsplit:rtsCat[STEEL_UNSPLIT]||0
  };
}
function steelPrevPeriod(p,periods){
  var best=null;
  (periods||[]).forEach(function(q){
    if(q.id===p.id||!q.date||q.date>=p.date)return;
    if(!best||q.date>best.date)best=q;
  });
  return best;
}
// Dockets typed in after a point was validated, but dated on or before it: they change
// that point's figures. Shown, never silently absorbed.
function steelLateDockets(p,dockets){
  if(p.status!=="validated"||!p.validatedAt)return[];
  return(dockets||[]).filter(function(d){return d.date&&d.date<=p.date&&(d.createdAt||"")>p.validatedAt;});
}
// A mill certificate is expected for every steel the JV buys. Cut & bend made from JV
// steel already came with its certificate on the docket that issued it.
function steelCertMissing(d){
  if(d.cert||steelFlow(d)==="cutbend-proc")return false;
  var due=typeof parseISODate==="function"?parseISODate(d.date):new Date(d.date);
  if(isNaN(due.getTime()))return false;
  due.setDate(due.getDate()+STEEL_CERT_DAYS);
  return toISO(due)<today();
}
function steelFmtT(kg){
  var t=_stNum(kg)/1000;
  return t.toLocaleString("en-GB",{minimumFractionDigits:1,maximumFractionDigits:1});
}
function steelFmtPct(v){return v===null||v===undefined?"—":(v>0?"+":"")+v.toFixed(1)+"%";}
// Every variance = reference − real: < 0 loss (red), > 0 gain (green), coloured by its SIGN
// whatever its size, as in the concrete (conLossCol).
function steelVarColour(v){
  if(v===null||v===undefined)return"#888";
  return v<-0.05?"#b3302a":v>0.05?"#1e6b3a":"var(--ink)";
}
function steelLossCol(kg){return kg===null||kg===undefined?undefined:kg<-0.5?"#b3302a":kg>0.5?"#1e6b3a":undefined;}
function steelFmtSigned(kg){if(kg===null||kg===undefined)return"—";var v=_stNum(kg);return(v>0.05?"+":"")+steelFmtT(v);}

// ---- The standard cost-control columns, the same as the concrete cut-offs (CON_STD_COLS), in tonnes:
// BUDGET · PROGRESS % · EARNED · CONSUMED · LOSS / GAIN · % · BUDGET REMAIN · REAL REMAIN · VAR ON THE REMAIN ·
// EOS TOTAL · VAR EOS · % VAR. Every variance = reference − real (loss < 0):
//   earned = Σ budget × %, consumed = delivered − stock, loss / gain = earned − consumed,
//   budget remain = budget − earned, real remain = RTS real typed per WBS, var on the remain = budget remain − real remain,
//   EOS = consumed + real remain, var EOS = budget − EOS, % var = var EOS ÷ budget.
var STEEL_STD_COLS=[
  ["B","Budget","Theoretical of the steel WBS lines (t)"],["P","Progress %","Earned ÷ budget"],
  ["E","Earned","Σ WBS theoretical × progress %"],["R","Consumed","Delivered − stock at the date of the point"],
  ["LG","Loss / gain","Earned − consumed: < 0 loss, > 0 gain"],["LGp","%","Loss / gain ÷ earned"],
  ["BR","Budget remain","Budget − earned"],["RR","Real remain","Remain to be spent, real: typed by hand per WBS (RTS real)"],
  ["VR","Var on the remain","Budget remain − real remain: < 0 more steel to place than the budget left"],
  ["EOS","EOS total","Consumed + real remain"],["VE","Var EOS","Budget − EOS (= loss / gain + var on the remain)"],["VEp","% var","Var EOS ÷ budget"]];
// o: {B, E, R (null = not known), RR, nMiss}
function steelStd(o){
  var B=_stNum(o.B),E=_stNum(o.E),R=o.R===null||o.R===undefined?null:_stNum(o.R),RR=_stNum(o.RR);
  var LG=R===null?null:E-R,BR=B-E,VR=BR-RR,EOS=R===null?null:R+RR,VE=EOS===null?null:B-EOS;
  return{B:B,P:B>0.5?E/B*100:null,E:E,R:R,LG:LG,LGp:(LG!==null&&E>0.5)?LG/E*100:null,BR:BR,RR:RR,nMiss:o.nMiss||0,
    VR:VR,EOS:EOS,VE:VE,VEp:(VE!==null&&B>0.5)?VE/B*100:null};
}
function steelStdSite(f){return steelStd({B:f.budget,E:f.theo,R:f.consumed,RR:f.rtsReal,nMiss:f.nRtsMissing});}
function steelStdOverall(f){return f.overall?steelStd({B:f.budget,E:f.theo,R:f.overall.consumed,RR:f.rtsReal,nMiss:f.nRtsMissing}):null;}
function steelStdCat(r){return steelStd({B:r.budget,E:r.theo,R:r.consumed,RR:r.rts});}
function steelStdTxt(s,k){
  if(!s)return"—";
  var v=s[k];if(v===null||v===undefined)return"—";
  if(k==="P")return v.toFixed(1)+"%";
  if(k==="LGp"||k==="VEp")return steelFmtPct(v);
  if(k==="LG"||k==="VR"||k==="VE")return steelFmtSigned(v);
  return steelFmtT(v);
}
function steelStdCol(s,k){
  if(!s)return null;
  if(k==="LG"||k==="LGp")return steelLossCol(s.LG);
  if(k==="VR")return steelLossCol(s.VR);
  if(k==="VE"||k==="VEp")return steelLossCol(s.VE);
  if(k==="RR"&&s.nMiss)return"#b35c00";
  return null;
}
function steelStdBold(k){return k==="LG"||k==="VE"||k==="EOS";}

// pt-docket/1 — what Claude returns when asked to read a delivery docket (PDF or photo).
// {format:"pt-docket/1", no, date:"YYYY-MM-DD", supplier, orderRef, bbs, zone,
//  kind:"straight"|"cutbend", dest:"site"|"processor", processor, freeIssue,
//  heat, cert, totalKg, lines:[{dia:"12", kg:1520} | {mesh:true, ref:"T131", sheets:20, kgPerSheet:37.4, kg:748}], note}
// One object or an array of them. Extraction rules for Greek dockets:
//  - only weight lines count: service lines (unit ΥΠΗΡ: ΕΞΟΔΑ ΚΟΠΗΣ-ΤΑΞΙΝΟΜΗΣΗΣ, ΕΞΟΔΑ
//    ΑΠΟΣΤΟΛΗΣ…) are left out, otherwise the weight is counted twice;
//  - weights in kg: TN × 1000; Greek decimals (23.150,00 = 23150);
//  - a range like Φ8-32 with one weight = cut & bend without breakdown: totalKg, no lines;
//  - "ΠΡΟΣ ΚΑΤΕΡΓΑΣΙΑ" or a rebar subcontractor as receiver = dest "processor";
//  - the docket number is series + number when the mill certificate quotes it that way;
//  - never a tax number (ΑΦΜ) or an IBAN.
function steelParseImport(text,existing){
  var raw;try{raw=JSON.parse(text);}catch(e){return{error:"Not valid JSON: "+e.message};}
  var list=Array.isArray(raw)?raw:[raw];
  var key=function(s,n){return steelProcKey(s)+"|"+String(n||"").replace(/\s/g,"");};
  var known={};(existing||[]).forEach(function(d){if(d.no)known[key(d.supplier,d.no)]=true;});
  var ok=[],skipped=[];
  list.forEach(function(o,i){
    if(!o||typeof o!=="object"){skipped.push("item "+(i+1)+": not an object");return;}
    if(o.format&&o.format!=="pt-docket/1"){skipped.push("item "+(i+1)+": format "+o.format);return;}
    if(!o.date||!/^\d{4}-\d{2}-\d{2}$/.test(o.date)){skipped.push("item "+(i+1)+": missing or invalid date");return;}
    var k=key(o.supplier,o.no);
    if(o.no&&known[k]){skipped.push("docket "+o.no+": already in the register");return;}
    known[k]=true;
    var lines=(o.lines||[]).map(function(l){
      return newSteelLine({mesh:!!l.mesh,dia:l.dia!==undefined&&l.dia!==null?String(l.dia).replace(/[^0-9]/g,""):"12",ref:l.ref||"",sheets:_stNum(l.sheets),kgPerSheet:_stNum(l.kgPerSheet),kg:_stNum(l.kg)});
    });
    var kind=o.kind==="cutbend"?"cutbend":"straight";
    var dest=kind==="straight"&&o.dest==="processor"?"processor":"site";
    var freeIssue=kind==="cutbend"&&!!o.freeIssue;
    if((dest==="processor"||freeIssue)&&!(o.processor||o.supplier)){skipped.push("docket "+(o.no||i+1)+": processor name missing");return;}
    ok.push(newSteelDocket({no:String(o.no||""),date:o.date,supplier:o.supplier||"",orderRef:o.orderRef||"",bbs:o.bbs||"",zone:o.zone||"",
      kind:kind,dest:dest,freeIssue:freeIssue,processor:(dest==="processor"||freeIssue)?(o.processor||o.supplier||""):"",
      heat:o.heat||"",cert:o.cert||"",totalKg:_stNum(o.totalKg),lines:lines,note:o.note||""}));
  });
  return{dockets:ok,skipped:skipped};
}

// Excel copies the number as displayed, so the separators depend on the PC's locale:
// 12,500 / 12.500 / 12 500 / 12.500,5 / 12,500.5 / 3200,5 must all come out right.
function _stParseNum(v){
  var s=String(v===undefined||v===null?"":v).replace(/[\s\u00a0\u202f]/g,"").replace(/kg$/i,"");
  if(/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s))s=s.replace(/,/g,"");
  else if(/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s))s=s.replace(/\./g,"").replace(",",".");
  else s=s.replace(",",".");
  return _stNum(s);
}
// ---------------------------------------------------------------- WBS import, columns of your choice
// Any BOQ / BBS summary laid out any way (Excel / CSV file, or cells pasted): each column is
// given a role by hand, guessed from its header and remembered per header (localStorage
// pp_steel_wbsimp). Layouts, mixable:
//   - one row per WBS with a theoretical total (+ a Type / mesh column);
//   - one row per WBS with one column per diameter (Ø8 … Ø32, Mesh) → split by diameter;
//   - one row per WBS × diameter (Diameter + Weight columns): rows with the same code
//     (or description) make one WBS line; a row with no code / description = the line above.
// A WBS already in the list with the same code (else same description) is updated, never
// duplicated: its id — and so its progress and RTS on every financial point — is kept.
var STEEL_WBSIMP_FIELDS=[
  {k:"",l:"— ignore —"},
  {k:"code",l:"Code"},{k:"description",l:"Description"},{k:"zone",l:"Zone"},{k:"level",l:"Level"},
  {k:"start",l:"Planned start"},{k:"finish",l:"Planned finish"},
  {k:"type",l:"Type: mesh or rebar (Y/N, \"mesh\"…)"},
  {k:"theoKg",l:"Theoretical total"},
  {k:"dia",l:"Diameter of the row (Ø12, T16, Mesh…)"},{k:"kg",l:"Weight of the row"}
].concat(STEEL_DIAMETERS.map(function(d){return{k:"d:Ø"+d,l:"Weight Ø"+d};})).concat([{k:"d:"+STEEL_MESH,l:"Weight mesh"}]);
function steelImpKey(s){return String(s===undefined||s===null?"":s).normalize("NFD").replace(/[̀-ͯ]/g,"").toLowerCase().replace(/[^a-z0-9Ͱ-Ͽø]+/g," ").trim();}
function steelImpText(v){return String(v===undefined||v===null?"":v).trim();}
function steelImpNum(v){return typeof v==="number"?v:_stParseNum(v);}
// "Ø12" / "T 12" / "12mm" / "Φ12" / "D12 (kg)" → "12" (only a known diameter)
function steelImpDiaOf(s){
  var m=/^(?:ø|o|φ|phi|t|d|y|h|b|hy|dia(?:meter)?|diam)?\s*(\d{1,2})\s*(?:mm)?(?:\s*(?:kg|t|tn|tons?))?$/i.exec(String(s||"").replace(/[()\[\]]/g," ").trim());
  var d=m?String(Number(m[1])):"";
  return STEEL_DIAMETERS.indexOf(d)>=0?d:"";
}
// value of a Diameter cell → "Ø12" / "Mesh" / "" (range "8-32" or unknown)
function steelImpCat(v){
  var s=steelImpText(v);
  if(/(mesh|treillis|πλεγμ|ΠΛΕΓΜ)/i.test(s))return STEEL_MESH;
  if(/\d\s*[-–\/]\s*\d/.test(s))return"";
  var d=steelImpDiaOf(s.replace(/[^\dA-Za-zøØΦφ ]/g," ").trim());
  return d?"Ø"+d:"";
}
function steelWbsImpGuess(h){
  var raw=steelImpText(h),k=steelImpKey(raw);
  if(!k)return"";
  var d=steelImpDiaOf(raw);if(d)return"d:Ø"+d;
  if(/(mesh|treillis|πλεγμ)/.test(k))return /(type|y n|yes)/.test(k)?"type":"d:"+STEEL_MESH;
  if(/(diam|^ø$|^φ$|^dia$|bar size|^size$)/.test(k))return"dia";
  if(/(^code|^wbs|^item|^ref|^n$|^no$|κωδ)/.test(k))return"code";
  if(/(desc|designation|libelle|element|title|name|nom|περιγρ)/.test(k))return"description";
  if(/\b(start|debut|begin|εναρξη)\b/.test(k))return"start";
  if(/\b(finish|end|fin|ληξη)\b/.test(k))return"finish";
  if(/(zone|area|ζωνη)/.test(k))return"zone";
  if(/(level|niveau|floor|etage|σταθμ|οροφ)/.test(k))return"level";
  if(/(type|kind|nature|category)/.test(k))return"type";
  if(/(theo|budget|total|boq|qty|quantit|weight|poids|kg|tonn|βαρος|ποσοτ)/.test(k))return"theoKg";
  return"";
}
function steelWbsImpPrefs(){try{var o=JSON.parse(localStorage.getItem("pp_steel_wbsimp")||"{}");return o&&typeof o==="object"?o:{};}catch(e){return{};}}
function steelImpRowsFromText(text){
  var rows=String(text||"").replace(/\r/g,"").split("\n").map(function(l){return l.split("\t");});
  while(rows.length&&rows[rows.length-1].join("")==="")rows.pop();
  return rows;
}
function steelImpGuessHdr(rows,guess){
  var best=0,bs=0;
  for(var i=0;i<Math.min(rows.length,20);i++){
    var sc=(rows[i]||[]).filter(function(c){return typeof c==="string"&&guess(c);}).length;
    if(sc>bs){bs=sc;best=i;}
  }
  return best;
}
function steelImpWbsKey(code,desc){return code?"c|"+steelImpKey(code):"d|"+steelImpKey(desc);}
// rows (arrays, header row included) + map {col: field} + opts {hdr, unit, fill, update} → {add, upd, skipped, warn}
function steelWbsImpBuild(rows,map,opts,existing,zones){
  var mult=opts.unit==="t"?1000:1;
  var cols={};Object.keys(map).forEach(function(c){var f=map[c];if(f)(cols[f]=cols[f]||[]).push(Number(c));});
  function get(r,f){return(cols[f]||[]).map(function(c){return steelImpText(r[c]);}).filter(Boolean).join(f==="description"?" — ":" ");}
  function num(r,f){return(cols[f]||[]).reduce(function(s,c){return s+steelImpNum(r[c]);},0)*mult;}
  var zoneBy={};(zones||[]).forEach(function(z){zoneBy[steelImpKey(z)]=z;});
  var groups={},order=[],skipped=[],warn=[],last=null,nRows=0;
  for(var i=(opts.hdr||0)+1;i<rows.length;i++){
    var r=rows[i]||[],rn=i+1;
    if(!r.some(function(c){return steelImpText(c)!=="";}))continue;
    var code=get(r,"code"),desc=get(r,"description");
    if(/^(sub ?-?total|total|sous ?-?total|grand total|συνολο)\b/i.test(steelImpKey(code||desc))){skipped.push("row "+rn+": total line");continue;}
    var split={},tot=cols.theoKg?num(r,"theoKg"):0,unk=0;
    Object.keys(cols).forEach(function(f){if(f.indexOf("d:")===0){var v=num(r,f);if(v)split[f.slice(2)]=(split[f.slice(2)]||0)+v;}});
    if(cols.dia&&cols.kg){
      var w=num(r,"kg");
      if(w){var cat=steelImpCat(r[cols.dia[0]]);
        if(cat)split[cat]=(split[cat]||0)+w;
        else unk+=w;}
    }else if(cols.kg&&!cols.dia)tot+=num(r,"kg");
    var hasQty=tot>0||unk>0||Object.keys(split).length>0;
    if(!code&&!desc){
      if(hasQty&&opts.fill&&last){var g0=groups[last];addTo(g0,r,split,tot,unk,rn);continue;}
      if(hasQty)skipped.push("row "+rn+": no code nor description");
      continue;
    }
    if(!hasQty){skipped.push("row "+rn+" ("+(code||desc)+"): no quantity");continue;}
    var key=steelImpWbsKey(code,desc);
    if(!groups[key]){groups[key]={code:code,description:desc,zone:"",level:"",type:"",start:"",finish:"",split:{},tot:0,unk:0,rows:[]};order.push(key);}
    addTo(groups[key],r,split,tot,unk,rn);
    last=key;
  }
  function addTo(g,r,split,tot,unk,rn){
    nRows++;g.rows.push(rn);
    if(!g.description)g.description=get(r,"description");
    ["zone","level","type"].forEach(function(f){if(!g[f])g[f]=get(r,f);});
    ["start","finish"].forEach(function(f){if(!cols[f])return;var v=conImpDate(r[cols[f][0]]);if(isValidDate(v)&&(!g[f]||(f==="start"?v<g[f]:v>g[f])))g[f]=v;});
    Object.keys(split).forEach(function(c){g.split[c]=(g.split[c]||0)+split[c];});
    g.tot+=tot;g.unk+=unk;
  }
  var byKey={};(existing||[]).forEach(function(w){var k=steelImpWbsKey(w.code,w.description);if(!byKey[k])byKey[k]=w;});
  var add=[],upd=[];
  order.forEach(function(key){
    var g=groups[key],lbl=g.code||g.description;
    var cats=Object.keys(g.split),meshOnly=cats.length===1&&cats[0]===STEEL_MESH;
    var typeMesh=/^(y|yes|o|oui|1|x|mesh|treillis|welded mesh|tsm|πλεγμα)$/i.test(g.type)||/(mesh|treillis|πλεγμ)/i.test(g.type);
    var patch;
    // weights on a row whose diameter is not recognised ("8-32"…): kept only on a line without split
    if(g.unk){if(cats.length)warn.push(lbl+": "+steelFmtT(g.unk)+" t on rows without a known diameter not counted (the line is split by diameter)");else g.tot+=g.unk;}
    if(cats.length&&!meshOnly){
      var sum=_stSum(g.split);
      if(g.tot&&Math.abs(g.tot-sum)>Math.max(1,sum*0.01))warn.push(lbl+": total "+steelFmtT(g.tot)+" t ≠ Σ diameters "+steelFmtT(sum)+" t → the diameters are kept");
      patch={mesh:false,bySplit:true,split:g.split,theoKg:sum};
    }else if(meshOnly)patch={mesh:true,bySplit:false,split:{},theoKg:g.split[STEEL_MESH]};
    else patch={mesh:typeMesh,bySplit:false,split:{},theoKg:g.tot};
    patch.theoKg=Math.round(patch.theoKg*100)/100;
    if(g.zone)patch.zone=zoneBy[steelImpKey(g.zone)]||g.zone;
    if(g.level)patch.level=g.level;
    if(g.start)patch.start=g.start;if(g.finish)patch.finish=g.finish;
    var ex=opts.update?byKey[key]:null;
    if(ex){
      if(g.description&&g.code)patch.description=g.description;
      var next=Object.assign({},ex,patch);
      upd.push({before:ex,after:next});
    }else add.push(newSteelWbs(Object.assign({code:g.code,description:g.description},patch)));
  });
  return{add:add,upd:upd,skipped:skipped,warn:warn,nRows:nRows};
}

function SteelWbsImportModal({wbs,zones,onImport,onClose}){
  const prefs0=useState(steelWbsImpPrefs)[0];
  const [book,setBook]=useState(null);
  const [sheet,setSheet]=useState("");
  const [paste,setPaste]=useState("");
  const [hdr,setHdr]=useState(0);
  const [map,setMap]=useState({});
  const [unit,setUnit]=useState(prefs0.unit||"kg");
  const [fill,setFill]=useState(prefs0.fill!==false);
  const [update,setUpdate]=useState(prefs0.update!==false);
  const [err,setErr]=useState("");
  var rows=book?(book.sheets[sheet]||[]):(paste.trim()?steelImpRowsFromText(paste):[]);
  var nCols=rows.slice(0,80).reduce(function(m,r){return Math.max(m,(r||[]).length);},0);
  function initMap(rs,h){
    var head=rs[h]||[],m={},used={},mem=steelWbsImpPrefs().cols||{};
    for(var c=0;c<head.length;c++){
      var hk=steelImpKey(head[c]);
      var f=hk&&mem[hk]!==undefined?mem[hk]:steelWbsImpGuess(head[c]);
      if(f&&used[f]&&!/^d:|^description$/.test(f))f="";
      if(f){m[c]=f;used[f]=1;}
    }
    setMap(m);
  }
  function useRows(rs){var h=steelImpGuessHdr(rs,steelWbsImpGuess);setHdr(h);initMap(rs,h);}
  function onFile(e){
    var f=e.target.files&&e.target.files[0];if(!f)return;setErr("");
    if(!window.XLSX||!window.XLSX.read){setErr("The Excel library is not loaded: copy the cells and paste them below.");return;}
    var rd=new FileReader();
    rd.onload=function(){
      try{
        var wb=window.XLSX.read(new Uint8Array(rd.result),{type:"array"});
        var sheets={};
        wb.SheetNames.forEach(function(n){sheets[n]=window.XLSX.utils.sheet_to_json(wb.Sheets[n],{header:1,defval:"",raw:true});});
        var pick=wb.SheetNames.find(function(n){return sheets[n].length>1;})||wb.SheetNames[0];
        setBook({name:f.name,sheets:sheets,order:wb.SheetNames});setSheet(pick);useRows(sheets[pick]||[]);
      }catch(x){setErr("Could not read the file: "+x.message);}
    };
    rd.readAsArrayBuffer(f);
  }
  var fields={};Object.keys(map).forEach(function(c){if(map[c])fields[map[c]]=1;});
  var hasName=fields.code||fields.description;
  var hasQty=fields.theoKg||(fields.kg)||Object.keys(fields).some(function(f){return f.indexOf("d:")===0;});
  var res=rows.length>hdr+1&&hasName&&hasQty?steelWbsImpBuild(rows,map,{hdr:hdr,unit:unit,fill:fill,update:update},wbs,zones):null;
  var n=res?res.add.length+res.upd.length:0;
  function doImport(){
    var head=rows[hdr]||[],mem=Object.assign({},steelWbsImpPrefs().cols||{});
    for(var c=0;c<head.length;c++){var hk=steelImpKey(head[c]);if(hk)mem[hk]=map[c]||"";}
    try{localStorage.setItem("pp_steel_wbsimp",JSON.stringify({cols:mem,unit:unit,fill:fill,update:update}));}catch(e){}
    var updBy={};res.upd.forEach(function(u){updBy[u.before.id]=u.after;});
    onImport(wbs.map(function(w){return updBy[w.id]||w;}).concat(res.add));
  }
  function tOf(list,f){return steelFmtT(list.reduce(function(s,w){return s+steelWbsKg(f?f(w):w);},0));}
  function wLine(w,before){var by=steelWbsByCat(w);return <div key={w.id} style={{marginTop:2}}>
    <b>{w.code||"—"}</b> {w.description} {w.zone?"· "+w.zone:""}{w.level?" · "+w.level:""} · <b>{steelFmtT(steelWbsKg(w))} t</b>{w.start||w.finish?" · "+fmtDate(w.start)+" → "+fmtDate(w.finish):""}
    {before&&<span style={{color:"#888"}}> (was {steelFmtT(steelWbsKg(before))} t)</span>}
    <span style={{color:"#888"}}> — {w.mesh?"Welded mesh":Object.keys(by).sort(function(a,b){return steelCatOrder(a)-steelCatOrder(b);}).map(function(c){return c+" "+steelFmtT(by[c]);}).join(" · ")}</span>
  </div>;}
  var sel={fontSize:11,padding:"2px 3px",maxWidth:150,width:"100%"};
  return <div className="overlay"><div className="modal" style={{maxWidth:1100,width:"96vw"}}>
    <div className="modal-hdr"><div className="modal-title">⤓ Import WBS lines from Excel — columns of your choice</div>
      <button onClick={onClose} style={{background:"none",border:"none",fontSize:20,cursor:"pointer",color:"#bbb"}}>×</button></div>
    <div className="modal-body">
      <div style={{fontSize:12,color:"#555",marginBottom:8}}>Open the Excel / CSV file (or paste the cells, header row included), then say under each column what it holds. Theoretical quantities either as a <b>total</b>, or <b>one column per diameter</b> (Weight Ø12, Weight mesh…), or <b>one row per diameter</b> (Diameter + Weight of the row). Your choices are remembered for the next file with the same headers.</div>
      <div style={{display:"flex",gap:10,flexWrap:"wrap",alignItems:"center",marginBottom:8}}>
        <input type="file" accept=".xlsx,.xls,.xlsm,.csv" onChange={onFile}/>
        {book&&book.order.length>1&&<label style={{fontSize:12}}>Sheet <select value={sheet} onChange={function(e){setSheet(e.target.value);useRows(book.sheets[e.target.value]||[]);}}>{book.order.map(function(nm){return <option key={nm}>{nm}</option>;})}</select></label>}
        {book&&<button className="btn btn-sm" onClick={function(){setBook(null);setMap({});}}>✕ Close the file</button>}
      </div>
      {!book&&<textarea rows={4} value={paste} placeholder="…or paste the cells copied from Excel (header row included)" onChange={function(e){setPaste(e.target.value);var rs=steelImpRowsFromText(e.target.value);if(rs.length)useRows(rs);}} style={{width:"100%",fontFamily:"monospace",fontSize:11,marginBottom:8}}/>}
      {err&&<div style={{color:"#b3302a",fontSize:12,marginBottom:6}}>{err}</div>}
      {rows.length>0&&<>
        <div style={{display:"flex",gap:14,flexWrap:"wrap",alignItems:"center",fontSize:12,marginBottom:8,padding:"8px 10px",background:"#f7f5ef",borderRadius:8}}>
          <label>Header row <input type="number" min={1} max={rows.length} value={hdr+1} onChange={function(e){var h=Math.max(0,Math.min(rows.length-1,(Number(e.target.value)||1)-1));setHdr(h);initMap(rows,h);}} style={{width:56}}/></label>
          <label>Quantities in <select value={unit} onChange={function(e){setUnit(e.target.value);}}><option value="kg">kg</option><option value="t">tonnes</option></select></label>
          <label title="One row per diameter: the rows under a WBS, with no code nor description, belong to it"><input type="checkbox" checked={fill} onChange={function(){setFill(!fill);}}/> Row with no code / description = WBS above</label>
          <label title="Same code (else same description) as a WBS already in the list: its quantities are replaced, its progress and RTS are kept"><input type="checkbox" checked={update} onChange={function(){setUpdate(!update);}}/> Update the lines already in the list</label>
        </div>
        <div style={{overflow:"auto",maxHeight:300,border:"1px solid #e8e6df",borderRadius:8}}>
          <table className="tbl" style={{fontSize:11}}>
            <thead><tr>{Array.from({length:nCols}).map(function(_,c){var f=map[c]||"";return <th key={c} style={{minWidth:110,verticalAlign:"top",background:f?"#e8f0fe":undefined}}>
              <select value={f} onChange={function(e){var m=Object.assign({},map);if(e.target.value)m[c]=e.target.value;else delete m[c];setMap(m);}} style={Object.assign({},sel,{fontWeight:f?700:400})}>
                {STEEL_WBSIMP_FIELDS.map(function(o){return <option key={o.k} value={o.k}>{o.l}</option>;})}
              </select></th>;})}</tr></thead>
            <tbody>{rows.slice(hdr,hdr+9).map(function(r,i){return <tr key={i} style={i===0?{fontWeight:700,background:"#fafaf8"}:{}}>
              {Array.from({length:nCols}).map(function(_,c){return <td key={c} style={{whiteSpace:"nowrap",maxWidth:200,overflow:"hidden",textOverflow:"ellipsis",color:map[c]?"var(--ink)":"#aaa"}}>{steelImpText((r||[])[c])}</td>;})}
            </tr>;})}</tbody>
          </table>
        </div>
        <div style={{fontSize:11,color:"var(--ink-3)",marginTop:4}}>Row {hdr+1} = headers (in bold), then the first rows. Unmapped columns are greyed out and ignored.</div>
        {(!hasName||!hasQty)&&<div style={{fontSize:12,color:"#ef6c00",marginTop:6}}>Map at least {!hasName?"a Code or Description column":""}{!hasName&&!hasQty?" and ":""}{!hasQty?"a quantity column (Theoretical total, Weight Ø…, or Diameter + Weight of the row)":""}.</div>}
        {res&&<div style={{fontSize:12,marginTop:8}}>
          <b>{res.add.length}</b> new line{res.add.length===1?"":"s"} · {tOf(res.add)} t
          {res.upd.length>0&&<> · <b>{res.upd.length}</b> updated · {tOf(res.upd,function(u){return u.before;})} t → {tOf(res.upd,function(u){return u.after;})} t</>}
          <span style={{color:"#888"}}> · from {res.nRows} row{res.nRows===1?"":"s"}</span>
          <div style={{maxHeight:200,overflow:"auto",marginTop:4}}>
            {res.upd.slice(0,150).map(function(u){return wLine(u.after,u.before);})}
            {res.add.slice(0,300).map(function(w){return wLine(w);})}
          </div>
          {res.skipped.length>0&&<div style={{color:"#ef6c00",marginTop:4}}>Skipped ({res.skipped.length}): {res.skipped.slice(0,30).join("; ")}{res.skipped.length>30?"…":""}</div>}
          {res.warn.length>0&&<div style={{color:"#8a5a00",marginTop:4}}>⚠ {res.warn.slice(0,20).join("; ")}{res.warn.length>20?"…":""}</div>}
        </div>}
      </>}
    </div>
    <div className="modal-footer">
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn btn-pri" disabled={!res||!n} onClick={doImport}>Import {n?n+" line"+(n===1?"":"s"):""}</button>
    </div>
  </div></div>;
}

// ---------------------------------------------------------------- shared bits
function _stCan(){return !window._ppReadOnly;}
function SteelBig({label,kg,colour,sub}){
  return <div className="kpi" style={{flex:"1 1 130px",background:"var(--surface)",border:"1px solid var(--rule)",borderRadius:"var(--r-sm)"}}>
    <div className="kpi-l">{label}</div>
    <div className="kpi-v" style={{color:colour||"var(--ink)"}}>{kg===null?"—":steelFmtT(kg)}<small>t</small></div>
    {sub&&<div className="kpi-s">{sub}</div>}
  </div>;
}
function SteelKgInput({value,onChange,disabled,width}){
  return <input type="number" step="1" min="0" value={value===0||value?value:""} disabled={disabled}
    onChange={function(e){onChange(e.target.value===""?0:Number(e.target.value));}}
    style={{width:width||90,textAlign:"right",fontVariantNumeric:"tabular-nums"}}/>;
}
// One input per diameter + mesh. Used for the WBS split and for the stock count.
function SteelSplitInputs({split,onChange,disabled}){
  return <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
    {steelCats().map(function(c){
      return <label key={c} style={{display:"flex",flexDirection:"column",fontSize:10,fontWeight:700,color:"#888",gap:2}}>
        {c}
        <SteelKgInput width={70} disabled={disabled} value={(split||{})[c]||0} onChange={function(v){var s=Object.assign({},split||{});if(v)s[c]=v;else delete s[c];onChange(s);}}/>
      </label>;
    })}
  </div>;
}

var STEEL_BG="#eef3fb",STEEL_HB="#d6e3f6",STEEL_INK="var(--brand-ink,#173b63)";
// The 12 standard figures as small tiles, in the standard order (same look as the concrete ConStdStrip).
function SteelStdStrip({s,title,note,bg}){
  return <div style={{background:bg||STEEL_BG,borderRadius:8,padding:"8px 10px",marginBottom:10}}>
    <div style={{fontSize:10.5,fontWeight:700,letterSpacing:".06em",textTransform:"uppercase",color:STEEL_INK,marginBottom:6}}>{title}{note&&<span style={{fontWeight:400,textTransform:"none",letterSpacing:0,color:"#777",marginLeft:8}}>{note}</span>}</div>
    {!s?<div style={{fontSize:12,color:"#888"}}>Nothing to show.</div>:
    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(104px,1fr))",gap:6}}>
      {STEEL_STD_COLS.map(function(c){var k=c[0],col=steelStdCol(s,k);
        return <div key={k} title={c[2]} style={{background:"#fff",borderRadius:6,padding:"5px 8px",border:"1px solid rgba(0,0,0,.06)"}}>
          <div style={{fontSize:9.5,fontWeight:700,letterSpacing:".04em",textTransform:"uppercase",color:"#777",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{c[1]}</div>
          <div style={{fontSize:16,fontWeight:steelStdBold(k)?800:600,color:col||"var(--ink)",fontVariantNumeric:"tabular-nums"}}>{steelStdTxt(s,k)}{k!=="P"&&k!=="LGp"&&k!=="VEp"&&s[k]!==null&&s[k]!==undefined?<small style={{fontSize:10,fontWeight:400,color:"#888"}}> t</small>:null}</div>
          {k==="RR"&&s.nMiss?<div style={{fontSize:10,color:"#b35c00"}}>{s.nMiss} WBS to type</div>:null}</div>;})}
    </div>}
  </div>;
}
// A table of the standard columns: one line per item. items: [{key, label, sub, s, bold, hl, onClick, extra}]
// extraHead / extra: optional columns after the 12 standard ones.
function SteelStdTable({title,note,first,items,extraHead,foot}){
  if(!items.length)return null;
  var R={textAlign:"right"};
  return <div style={{marginBottom:14}}>
    {title&&<div className="card-title" style={{fontSize:14}}>{title}{note&&<span style={{fontSize:12,fontWeight:400,color:"#888",marginLeft:6}}>{note}</span>}</div>}
    <div style={{overflowX:"auto"}}><table className="tbl" style={{fontSize:12}}>
      <thead><tr><th>{first}</th>{STEEL_STD_COLS.map(function(c){return <th key={c[0]} style={Object.assign({background:STEEL_HB},R)} title={c[2]}>{c[1]}{c[0]!=="P"&&c[0]!=="LGp"&&c[0]!=="VEp"?" t":""}</th>;})}{(extraHead||[]).map(function(h,i){return <th key={"x"+i}>{h}</th>;})}</tr></thead>
      <tbody>{items.map(function(x){var s=x.s;
        return <tr key={x.key} onClick={x.onClick} style={{cursor:x.onClick?"pointer":undefined,fontWeight:x.bold?700:undefined,outline:x.hl?"2px solid var(--gold)":undefined}}>
          <td style={{whiteSpace:"nowrap"}}>{x.label}{x.sub&&<div style={{fontSize:10,fontWeight:400,color:"#888"}}>{x.sub}</div>}</td>
          {STEEL_STD_COLS.map(function(c){var k=c[0];
            return <td key={k} style={Object.assign({background:x.bold?STEEL_HB:STEEL_BG,fontWeight:steelStdBold(k)||x.bold?700:undefined,color:steelStdCol(s,k)||undefined,whiteSpace:"nowrap"},R)}>
              {steelStdTxt(s,k)}{k==="RR"&&s&&s.nMiss?<div style={{fontSize:9.5,fontWeight:400,color:"#b35c00"}}>{s.nMiss} to type</div>:null}</td>;})}
          {(x.extra||[]).map(function(v,i){return <td key={"x"+i}>{v}</td>;})}
        </tr>;})}</tbody>
    </table></div>
    {foot}
  </div>;
}

// ---------------------------------------------------------------- main view
function SteelView({dockets,saveDockets,wbs,saveWbs,periods,savePeriods,zones,tasks,saveTasks,canEdit,isAdmin,currentUser,schedules}){
  const [tab,setTab]=useState((periods||[]).length?"analysis":"dockets");
  dockets=dockets||[];wbs=wbs||[];periods=periods||[];
  var edit=canEdit&&_stCan();
  var sortedPeriods=periods.slice().sort(function(a,b){return a.date<b.date?1:-1;});
  var latest=sortedPeriods[0]||null;
  var nCert=dockets.filter(steelCertMissing).length;
  var schedIx=conSchedIndex(schedules);

  function raiseAction(text,note){
    var t=newTask({text:text,note:note||"",tags:["Warning"],owner:currentUser||"",due:addWorkingDays(today(),5)||""});
    saveTasks([t].concat(tasks||[]));
    return t.id;
  }

  var TABS=[["analysis","📊 Analysis"],["points","🗓 Financial points"],["dockets","🚚 Dockets"+(nCert?" ("+nCert+" ⚠)":"")],["wbs","🧱 WBS"]];
  return <div>
    <div className="page-hdr">
      <div>
        <div className="page-title">Steel</div>
        <div className="page-sub">Delivered − site stock = consumed, against the theoretical earned on the steel WBS. Rebar and welded mesh, in tonnes.</div>
      </div>
      {!edit&&<span className="pill" style={{background:"#eceae3",color:"#555"}}>👁 read only{canEdit?"":" — ask the admin for “Steel editor”"}</span>}
    </div>
    <div className="filter-bar">
      {TABS.map(function(t){return <button key={t[0]} className={"fchip"+(tab===t[0]?" on":"")} onClick={function(){setTab(t[0]);}}>{t[1]}</button>;})}
    </div>
    {tab==="analysis"&&<SteelAnalysis periods={sortedPeriods} dockets={dockets} wbs={wbs} edit={edit} savePeriods={savePeriods} allPeriods={periods} raiseAction={raiseAction} schedIx={schedIx} onGoWbs={function(){setTab("wbs");}} onGoPoints={function(){setTab("points");}}/>}
    {tab==="points"&&<SteelPoints periods={sortedPeriods} allPeriods={periods} savePeriods={savePeriods} dockets={dockets} wbs={wbs} edit={edit} isAdmin={isAdmin}/>}
    {tab==="dockets"&&<SteelDockets dockets={dockets} saveDockets={saveDockets} zones={zones} edit={edit} periods={periods} raiseAction={raiseAction}/>}
    {tab==="wbs"&&<SteelWbs wbs={wbs} saveWbs={saveWbs} zones={zones} edit={edit} latest={latest} schedules={schedules} schedIx={schedIx}/>}
  </div>;
}

// ---------------------------------------------------------------- analysis
function SteelAnalysis({periods,dockets,wbs,edit,savePeriods,allPeriods,raiseAction,onGoPoints,schedIx,onGoWbs}){
  const [pid,setPid]=useState(periods[0]?periods[0].id:"");
  const [byDia,setByDia]=useState(false);
  if(!periods.length)return <div><div className="empty"><div className="empty-ico">🗓</div><div className="empty-txt">No financial point yet.</div>
    <div style={{marginTop:12}}><button className="btn btn-pri" onClick={onGoPoints}>Go to Financial points</button></div></div>
    <SteelCurve d={steelCurveData(wbs,dockets,[],schedIx)} onDates={onGoWbs}/></div>;
  var p=periods.find(function(q){return q.id===pid;})||periods[0];
  var f=steelFigures(p,dockets,wbs);
  var sSite=steelStdSite(f),sAll=steelStdOverall(f);
  var late=steelLateDockets(p,dockets);
  var frozenDrift=p.frozen&&(Math.abs(p.frozen.delivered-f.delivered)>0.5||(p.frozen.purchased!==undefined&&Math.abs(p.frozen.purchased-f.purchased)>0.5));
  var flagged=f.variancePct!==null&&Math.abs(f.variancePct)>STEEL_WARN_PCT;
  var procFlagged=f.procs.filter(function(r){return r.lossPct!==null&&(r.lossPct<0||r.lossPct>STEEL_PROC_WARN_PCT);});

  function raise(){
    var id=raiseAction("Steel reconciliation at financial point "+fmtDate(p.date)+" — site loss / gain "+steelFmtPct(f.variancePct)+(procFlagged.length?", processing loss out of range":"")+" — investigate",
      "Site: budget "+steelFmtT(f.budget)+" t, earned "+steelFmtT(f.theo)+" t, delivered "+steelFmtT(f.delivered)+" t, stock "+steelFmtT(f.stock)+" t, consumed "+steelFmtT(f.consumed)+" t, loss / gain "+steelFmtSigned(f.variance)+" t, EOS "+steelStdTxt(sSite,"EOS")+" t, var EOS "+steelStdTxt(sSite,"VE")+" t."
      +f.procs.map(function(r){return" "+r.name+": issued "+steelFmtT(r.issued)+" t, returned "+steelFmtT(r.returned)+" t, stock "+(r.stock===null?"not declared":steelFmtT(r.stock)+" t")+", loss / gain "+steelFmtPct(r.lgPct)+".";}).join(""));
    savePeriods(allPeriods.map(function(q){return q.id===p.id?Object.assign({},q,{actionRef:id}):q;}));
  }

  var hist=periods.slice().reverse().map(function(q){return{p:q,f:steelFigures(q,dockets,wbs)};});
  var curve=steelCurveData(wbs,dockets,hist,schedIx);
  var R={textAlign:"right"};
  // per diameter: standard columns; consumed (and so loss / gain, EOS) only when the data behind it is split
  var diaItems=f.rows.map(function(r){return{key:r.cat,label:<b>{r.cat}</b>,s:steelStdCat(r),sub:"delivered "+steelFmtT(r.delivered)+" t · stock "+(r.stock===null?"—":steelFmtT(r.stock)+" t")};});
  if(f.delUnsplit>0||f.theoUnsplit>0||f.budUnsplit>0)diaItems.push({key:"_un",label:<span style={{color:"#888"}}>{STEEL_UNSPLIT}</span>,s:steelStd({B:f.budUnsplit,E:f.theoUnsplit,R:null,RR:f.rtsUnsplit}),sub:"delivered "+steelFmtT(f.delUnsplit)+" t"});
  diaItems.push({key:"_tot",label:"Total",s:sSite,bold:true});
  var histItems=hist.slice().reverse().map(function(h){var o=steelStdOverall(h.f);
    return{key:h.p.id,label:<b>{fmtDate(h.p.date)}</b>,sub:(h.p.label?h.p.label+" · ":"")+(h.p.status==="validated"?"✓ validated":"draft"),s:steelStdSite(h.f),hl:h.p.id===p.id,
      onClick:function(){setPid(h.p.id);},
      extra:[<span style={{fontWeight:700,color:o?steelLossCol(o.VE):"#888"}} title="Overall JV balance (site + processors): var EOS">{o?steelStdTxt(o,"VE")+" t · "+steelStdTxt(o,"VEp"):"—"}</span>]};});
  return <div>
    <div style={{display:"flex",gap:10,alignItems:"center",flexWrap:"wrap",marginBottom:12}}>
      <select value={p.id} onChange={function(e){setPid(e.target.value);}} style={{minWidth:220}}>
        {periods.map(function(q){return <option key={q.id} value={q.id}>{fmtDate(q.date)}{q.label?" · "+q.label:""}{q.status==="validated"?" ✓":" (draft)"}</option>;})}
      </select>
      <span className="pill" style={{background:p.status==="validated"?"#e6f2e9":"#faf3e0",color:p.status==="validated"?"#1e6b3a":"#b35c00"}}>{p.status==="validated"?"✓ validated by "+(p.validatedBy||"").split(",")[0]:"draft"}</span>
      <label style={{display:"flex",gap:5,alignItems:"center",fontSize:12,fontWeight:600,cursor:"pointer"}}>
        <input type="checkbox" checked={byDia} onChange={function(){setByDia(!byDia);}}/> By diameter
      </label>
      <div style={{flex:1}}/>
      <button className="btn btn-sm" onClick={function(){steelOpenReport(p,f,hist,wbs,curve);}}>Report</button>
      {edit&&(flagged||procFlagged.length>0)&&!p.actionRef&&<button className="btn btn-sm" onClick={raise}>⚑ Raise action</button>}
      {p.actionRef&&<span className="pill" style={{background:"#fff3e0",color:"#ef6c00"}}>⚑ action raised</span>}
    </div>

    {late.length>0&&<div className="card" style={{borderColor:"#ffb74d",background:"#faf3e0",fontSize:12}}>
      ⚠ {late.length} docket{late.length>1?"s":""} ({steelFmtT(late.reduce(function(s,d){return s+steelDocketKg(d);},0))} t) entered <b>after</b> this point was validated but dated on or before {fmtDate(p.date)}: {late.map(function(d){return d.no||"(no number)";}).join(", ")}.
    </div>}
    {frozenDrift&&<div className="card" style={{borderColor:"#ffb74d",background:"#faf3e0",fontSize:12}}>
      ⚠ The register changed since validation: delivered on site was {steelFmtT(p.frozen.delivered)} t and is now {steelFmtT(f.delivered)} t{p.frozen.purchased!==undefined?", purchased was "+steelFmtT(p.frozen.purchased)+" t and is now "+steelFmtT(f.purchased)+" t":""}. The figures below are today's.
    </div>}

    <div style={{fontSize:12.5,color:"#555",marginBottom:8}}>Delivered on site <b>{steelFmtT(f.delivered)} t</b> ({f.nDockets} docket{f.nDockets===1?"":"s"} to {fmtDate(p.date)}) − site stock <b>{steelFmtT(f.stock)} t</b> = consumed <b style={{color:f.consumed<0?"#b3302a":undefined}}>{steelFmtT(f.consumed)} t</b></div>
    <SteelStdStrip s={sSite} title="Site — analysis vs budget" note="every variance = reference − real: < 0 loss (red), > 0 gain (green)"/>
    {f.nRtsMissing>0&&<div style={{fontSize:12,color:"#b35c00",marginBottom:8}}>⚠ {f.nRtsMissing} WBS line{f.nRtsMissing>1?"s":""} with budget left and no real remain typed (counted 0) — <a href="#" onClick={function(e){e.preventDefault();onGoPoints();}}>type it in the financial point</a>.</div>}
    {f.consumed<0&&<div className="card" style={{borderColor:"#ef9a9a",background:"#fff5f5",fontSize:12}}>Stock above delivered: a docket is missing from the register, or the stock count is wrong.</div>}
    {flagged&&f.variancePct<0&&<div style={{fontSize:12,color:"#b3302a",marginBottom:10}}>Loss above {STEEL_WARN_PCT}% of earned: off-cuts, losses, or progress under-declared.</div>}
    {flagged&&f.variancePct>0&&<div style={{fontSize:12,color:"#1e6b3a",marginBottom:10}}>Gain above {STEEL_WARN_PCT}% of earned — check it: progress overstated, a docket missing, or stock overcounted.</div>}

    {byDia&&<div style={{marginBottom:6}}>
      {!f.splitComplete&&<div style={{fontSize:12,color:"#888",marginBottom:6}}>Per-diameter consumption and loss / gain need every figure split. Missing: {f.why.join("; ")}.</div>}
      <SteelStdTable title="Per diameter" note="real remain of each WBS spread over its budget breakdown" first="Category" items={diaItems}/>
    </div>}

    {f.procs.length>0&&<div style={{marginBottom:16}}>
      <div className="card-title" style={{fontSize:15}}>At processors <span style={{fontSize:12,fontWeight:400,color:"#888"}}>— JV steel issued as straight bars, returned to site as cut &amp; bend</span></div>
      <div style={{overflowX:"auto"}}><table className="tbl">
        <thead><tr><th>Processor</th><th style={R}>Issued t</th><th>Issued by Ø</th><th style={R}>Returned t</th><th style={R}>Balance t</th><th style={R}>Declared stock t</th><th style={R} title="Declared stock − balance: < 0 loss">Loss / gain</th></tr></thead>
        <tbody>{f.procs.map(function(r){
          return <tr key={r.key}>
            <td><b>{r.name}</b></td>
            <td style={R}>{steelFmtT(r.issued)}</td>
            <td style={{fontSize:11,color:"#555"}}>{Object.keys(r.issuedCat).sort(function(a,b){return steelCatOrder(a)-steelCatOrder(b);}).map(function(c){return c+" "+steelFmtT(r.issuedCat[c]);}).join(" · ")}</td>
            <td style={R}>{steelFmtT(r.returned)}</td>
            <td style={Object.assign({fontWeight:700,color:r.balance<0?"#b3302a":undefined},R)}>{steelFmtT(r.balance)}</td>
            <td style={R}>{r.stock===null?<span style={{color:"#ef6c00"}}>not declared</span>:steelFmtT(r.stock)}</td>
            <td style={Object.assign({fontWeight:700,color:steelVarColour(r.lgPct)},R)}>{r.lg===null?"—":steelFmtSigned(r.lg)+" t · "+steelFmtPct(r.lgPct)}</td>
          </tr>;
        })}</tbody>
      </table></div>
      {f.procs.some(function(r){return r.balance<0;})&&<div style={{fontSize:12,color:"#b3302a",marginTop:6}}>A negative balance means more cut &amp; bend came back than straight bars were issued: an issue docket is missing, or a stockist's cut &amp; bend was marked as made from JV steel.</div>}
      {procFlagged.some(function(r){return r.lossPct<0;})&&<div style={{fontSize:12,color:"#b3302a",marginTop:6}}>A gain at a processor means the declared stock is higher than what can still be there.</div>}
    </div>}

    {f.procs.length>0&&(f.overall
      ?<SteelStdStrip s={sAll} bg="#f2f0ec" title="Overall JV balance — site + processors" note={"purchased "+steelFmtT(f.overall.purchased)+" t − all stock "+steelFmtT(f.overall.stock)+" t = consumed incl. processing loss"}/>
      :<div className="card" style={{fontSize:12,color:"#ef6c00",marginBottom:16}}>Overall JV balance: needs the stock declared by {f.missingProcStock.join(", ")} at this point (🗓 Financial points).</div>)}

    <SteelCurve d={curve} onDates={onGoWbs}/>
    <SteelStdTable title="Loss / gain of steel, per financial point" note="site · click a line to open it" first="Point" items={histItems} extraHead={["Overall var EOS"]}/>
  </div>;
}

// Cumulative delivered / consumed / earned across the financial points. Plain SVG.
// Curve over time, one column per week at real dates (same layout as the concrete, KPI and
// Manpower curves): planned = budget of each WBS spread over its dates (typed, or those of its
// linked schedule tasks), delivered = dockets of the week, earned and consumed = one point per
// financial point, placed on its day. A WBS without dates is not in the planned line.
var STEEL_COL={plan:"#c9a84c",del:"#0f5299",earn:"#2e7a57",cons:"#14171c",bud:"#8b8578"};
function steelCurveData(wbs,dockets,hist,ix){
  var t=today(),eff=conEffectiveWbs(wbs||[],ix||{}),plan={},undated=[],dated=[],total=0;
  eff.forEach(function(w){
    var kg=steelWbsKg(w);if(!(kg>0))return;total+=kg;
    if(conSpread(kg,w.start,w.finish,plan,true))dated.push(w);else undated.push(w);
  });
  var del={};(dockets||[]).forEach(function(d){if(!steelOnSite(d)||!isValidDate(d.date)||d.date>t)return;var m=kpiMonday(d.date);del[m]=(del[m]||0)+steelDocketKg(d);});
  var pts=(hist||[]).filter(function(h){return isValidDate(h.p.date);}).map(function(h){
    return{id:h.p.id,date:h.p.date,label:h.p.label||"",earned:h.f.theo,consumed:h.f.consumed,
      earnedDated:dated.reduce(function(s,w){return s+steelWbsKg(w)*steelPct(h.p,w.id)/100;},0),
      plan:dated.length?dated.reduce(function(s,w){return s+conShareUpTo(steelWbsKg(w),w.start,w.finish,h.p.date);},0):null};
  });
  var keys=Object.keys(plan).concat(Object.keys(del),pts.map(function(p){return kpiMonday(p.date);})).sort(),weeks=[];
  if(!keys.length)return{weeks:[],pts:[],undated:undated,dated:dated,total:total};
  var now=kpiMonday(t),cp=0,cd=0,hasDel=Object.keys(del).length>0,end=keys[keys.length-1];
  if(now>=keys[0]&&now>end)end=now;
  for(var m=keys[0],i=0;m<=end&&i<KPI_MAX_WEEKS;m=addCalDays(m,7),i++){
    cp+=plan[m]||0;cd+=del[m]||0;
    weeks.push({week:m,plan:plan[m]||0,del:del[m]||0,cumP:dated.length?cp:null,cumD:hasDel&&m<=now?cd:null});
  }
  var fin=dated.reduce(function(s,w){var r=_conRange(w.start,w.finish);return r.b>s?r.b:s;},"");
  return{weeks:weeks,pts:pts,undated:undated,dated:dated,total:total,finish:fin};
}
// Column position (0…n, in weeks) of a date.
function steelCurveAt(d,iso){return invDays(d.weeks[0].week,iso)/7+1/7;}
function steelCurveNote(d){
  var p=d.pts[d.pts.length-1];if(!p||p.plan===null)return null;
  var g=p.earnedDated-p.plan;
  return{g:g,txt:"At "+fmtDate(p.date)+": planned "+steelFmtT(p.plan)+" t, earned "+steelFmtT(p.earnedDated)+" t → "+(Math.abs(g)<50?"on the plan":steelFmtT(Math.abs(g))+" t "+(g<0?"behind the plan":"ahead of the plan"))+(d.undated.length?" (WBS with dates only)":"")};
}
function steelCurvePrefs(){try{var o=JSON.parse(localStorage.getItem("pp_steel_curve")||"{}");return Object.assign({h:1,z:0,fit:false,bars:true},o&&typeof o==="object"?o:{});}catch(e){return{h:1,z:0,fit:false,bars:true};}}
function SteelCurve({d,onDates}){
  const [hi,setHi]=useState(null);
  const [pref,setPref]=useState(steelCurvePrefs);
  function setP(k,v){var o=Object.assign({},pref);o[k]=v;setPref(o);try{localStorage.setItem("pp_steel_curve",JSON.stringify(o));}catch(e){}}
  var ws=d.weeks,n=ws.length,nowIdx=ws.findIndex(function(w){return w.week===kpiMonday(today());});
  var L=52,Rm=14,T=34,B=40,hs=pref.h>=0&&pref.h<KPI_CURVE_H.length?pref.h:1,H=KPI_CURVE_H[hs]+T,zs=pref.z>=0&&pref.z<KPI_CURVE_Z.length?pref.z:0,fit=!!pref.fit,bars=pref.bars!==false;
  var lay=useConCols(Math.max(1,n),true,nowIdx,L,Rm,KPI_CURVE_Z[zs]),slot=lay.slot,Wp=lay.Wp;
  var hide=pref.hide||{},pts=d.pts,pos=pts.map(function(p){return n?steelCurveAt(d,p.date):0;});
  var all=[["bud","Budget",STEEL_COL.bud,1.4,"6 3",d.dated.length||pts.length],["plan","Planned",STEEL_COL.plan,2.4,"",d.dated.length],["del","Delivered",STEEL_COL.del,2.4,"",ws.some(function(w){return w.cumD!==null;})],
    ["earn","Earned",STEEL_COL.earn,2.2,"",pts.length],["cons","Consumed",STEEL_COL.cons,2.2,"5 3",pts.length]].filter(function(s){return s[5];});
  var has=function(k){return !hide[k]&&all.some(function(s){return s[0]===k;});};
  var warn=d.undated.length>0&&<div style={{fontSize:12,color:"#8a4b00",background:"#fff4dc",border:"1px solid #f0d9a8",borderRadius:8,padding:"6px 10px",marginBottom:8,display:"flex",gap:8,flexWrap:"wrap",alignItems:"center"}}>
    <span>{d.dated.length?<><b>{d.undated.length} WBS without dates</b>, {steelFmtT(d.undated.reduce(function(s,w){return s+steelWbsKg(w);},0))} t of {steelFmtT(d.total)} t not in the planned line.</>:<><b>No planned line yet:</b> the steel WBS have no dates.</>} Type a start and a finish, or link the schedule tasks, in the WBS tab.</span>
    {onDates&&<button className="btn btn-sm" onClick={onDates}>Go to the WBS</button>}</div>;
  if(!n)return warn?<div className="card">{warn}</div>:null;
  var a0=fit?Math.max(0,lay.i0-1):0,a1=fit?Math.min(n-1,lay.i1):n-1,vals=[];
  for(var i=a0;i<=a1;i++){if(has("plan")&&ws[i].cumP!==null)vals.push(ws[i].cumP);if(has("del")&&ws[i].cumD!==null)vals.push(ws[i].cumD);}
  pts.forEach(function(p,k){if(pos[k]>=a0&&pos[k]<=a1+1){if(has("earn"))vals.push(p.earned);if(has("cons"))vals.push(p.consumed);}});
  if(has("bud")&&!fit)vals.push(d.total);
  if(!vals.length)vals=[0,1];
  var vMax=Math.max.apply(null,vals),vMin=Math.min.apply(null,vals),rng;
  if(fit)rng=_conNiceRange(Math.max(0,vMin),vMin+(vMax-vMin)/1.07);else{var mx=_conNiceMax(Math.max(vMax,1));rng={lo:0,hi:mx,ticks:[0,.25,.5,.75,1].map(function(g){return mx*g;})};}
  var lo=rng.lo,max=rng.hi,x=function(k){return k*slot;},y=function(v){return T+(H-T-B)*(1-(v-lo)/(max-lo));};
  var cBot=H-B,BH=bars?Math.round((H-T)*0.32):0,bTop=cBot+(bars?16:0),bBot=bTop+BH,Ht=bBot+B,bMax=1;
  for(var q=a0;q<=a1;q++)bMax=Math.max(bMax,has("plan")?ws[q].plan:0,has("del")?ws[q].del:0);bMax=_conNiceMax(bMax);
  var yb=function(v){return bBot-(BH-6)*Math.min(v,bMax)/bMax;},bw=Math.max(1.5,Math.min(20,slot>8?(slot-8)/2:slot*0.4));
  function poly(p,s){return p.length>1?<polyline key={s[0]} points={p.map(function(c){return x(c[0])+","+y(c[1]);}).join(" ")} fill="none" stroke={s[2]} strokeWidth={s[3]} strokeDasharray={s[4]} strokeLinejoin="round"/>:null;}
  var ser=function(k){return k==="plan"?[[0,0]].concat(ws.map(function(w,i){return[i+1,w.cumP];})):k==="del"?[[0,0]].concat(ws.map(function(w,i){return[i+1,w.cumD];}).filter(function(c){return c[1]!==null;}))
    :k==="bud"?[[0,d.total],[n,d.total]]:pts.map(function(p,i){return[pos[i],k==="earn"?p.earned:p.consumed];});};
  var sf={months:ws.map(function(w){return w.week;}),week:true,nowIdx:nowIdx},bt={padding:"1px 7px",fontSize:11,minWidth:0},hw=hi===null?null:ws[hi],note=steelCurveNote(d);
  var hp=hw?pts.filter(function(p){return kpiMonday(p.date)===hw.week;}):[],lastP=pts.length-1;
  return <div className="card" style={{marginBottom:16}}>
    <div style={{display:"flex",gap:10,flexWrap:"wrap",alignItems:"baseline",marginBottom:6}}><div className="card-title" style={{fontSize:15}}>Planned and real, over time</div>
      {note&&<b style={{fontSize:12.5,color:note.g<-50?"#b3302a":"#1e6b3a"}}>{note.txt}</b>}</div>
    {warn}
    <div style={{display:"flex",gap:6,flexWrap:"wrap",alignItems:"center"}}>
      {all.map(function(s){var off=!!hide[s[0]];return <button key={s[0]} type="button" title={off?"Show this line":"Hide this line"} onClick={function(){var h=Object.assign({},hide);h[s[0]]=!off;setP("hide",h);}}
        style={{background:"none",border:"none",cursor:"pointer",fontFamily:"inherit",fontSize:11.5,color:"#555",opacity:off?.4:1,padding:"1px 4px",textDecoration:off?"line-through":"none"}}>
        <svg width="22" height="8"><line x1="0" x2="22" y1="4" y2="4" stroke={s[2]} strokeWidth={s[3]} strokeDasharray={s[4]}/></svg> {s[1]}</button>;})}
      {lay.scrolls&&<span style={{color:"#888",fontSize:11.5}}>← scroll sideways →</span>}
    </div>
    <div style={{display:"flex",gap:6,flexWrap:"wrap",alignItems:"center",fontSize:11,color:"#666",margin:"6px 0"}}>
      <span>Vertical scale</span>
      <button className={"fchip"+(!fit?" on":"")} style={bt} onClick={function(){setP("fit",false);}}>From 0</button>
      <button className={"fchip"+(fit?" on":"")} style={bt} onClick={function(){setP("fit",true);}}>Fit to view</button>
      <span style={{marginLeft:10}}>Zoom</span>
      <button className="btn btn-sm" style={bt} disabled={zs<=0} onClick={function(){setP("z",zs-1);}} title="More weeks in view">−</button>
      <button className="btn btn-sm" style={bt} disabled={zs>=KPI_CURVE_Z.length-1} onClick={function(){var k=zs+1;while(k<KPI_CURVE_Z.length-1&&KPI_CURVE_Z[k]<=slot)k++;setP("z",k);}} title="Wider weeks">＋</button>
      <button className={"fchip"+(zs===0?" on":"")} style={bt} onClick={function(){setP("z",0);}}>All</button>
      <span style={{marginLeft:10}}>Height</span>
      {["S","M","L"].map(function(s,k){return <button key={s} className={"fchip"+(hs===k?" on":"")} style={bt} onClick={function(){setP("h",k);}}>{s}</button>;})}
      <button className={"fchip"+(bars?" on":"")} style={Object.assign({},bt,{marginLeft:10})} onClick={function(){setP("bars",!bars);}}>Tonnes per week</button>
    </div>
    <div ref={lay.boxRef} style={{position:"relative",display:"flex"}}>
      <svg width={L} height={Ht} style={{flex:"0 0 auto",display:"block"}}>
        {rng.ticks.map(function(g){return <text key={g} x={L-6} y={y(g)+3} fontSize="10" textAnchor="end" fill="#888">{steelFmtT(g)}</text>;})}
        {lo>0&&<text x={L-6} y={cBot+12} fontSize="9" textAnchor="end" fill="#b35c00">not from 0</text>}
        <text x={2} y={12} fontSize="10" fill="#888">tonnes</text>
        {bars&&<g><text x={L-6} y={yb(bMax)+3} fontSize="10" textAnchor="end" fill="#888">{steelFmtT(bMax)}</text><text x={L-6} y={bBot} fontSize="10" textAnchor="end" fill="#888">0</text></g>}
      </svg>
      <div ref={lay.scRef} style={{overflowX:"auto",overflowY:"hidden",flex:"1 1 auto",position:"relative"}}>
        <div style={{position:"relative",width:Wp}}>
        <svg width={Wp} height={Ht} style={{display:"block"}} onMouseLeave={function(){setHi(null);}}>
          <defs><clipPath id="stclip"><rect x={0} y={T-6} width={Wp} height={cBot-T+10}/></clipPath></defs>
          {ws.map(function(w,i){return <ConColFrame key={w.week} s={sf} i={i} slot={slot} top={T-4} base={bBot} H={Ht}/>;})}
          <line x1={n*slot} x2={n*slot} y1={T-4} y2={bBot} stroke="#e6e2d8"/><line x1={0} x2={n*slot} y1={bBot+18} y2={bBot+18} stroke="#e6e2d8"/>
          {rng.ticks.map(function(g,k){return <line key={g} x1={0} x2={n*slot} y1={y(g)} y2={y(g)} stroke={k===0?"#bbb":"#eee"}/>;})}
          {bars&&ws.map(function(w,i){var cx=i*slot+slot/2;return <g key={w.week}>
            {has("plan")&&w.plan>0&&<rect x={cx-bw-1} y={yb(w.plan)} width={bw} height={bBot-yb(w.plan)} fill={STEEL_COL.plan} opacity=".8"/>}
            {has("del")&&w.del>0&&<rect x={cx+1} y={yb(w.del)} width={bw} height={bBot-yb(w.del)} fill={STEEL_COL.del} opacity=".8"/>}</g>;})}
          {bars&&<line x1={0} x2={n*slot} y1={bBot} y2={bBot} stroke="#bbb"/>}
          {d.finish&&has("plan")&&(function(){var px=x(steelCurveAt(d,d.finish)),tx="Planned end "+fmtDate(d.finish),e=px>tx.length*5.6+8;return <g><line x1={px} x2={px} y1={14} y2={cBot} stroke="#7a611d" strokeWidth="1.2" strokeDasharray="4 3"/><text x={e?px-4:px+4} y={12} fontSize="10" fontWeight="700" textAnchor={e?"end":"start"} fill="#7a611d">{tx}</text></g>;})()}
          <g clipPath="url(#stclip)">
            {all.filter(function(s){return !hide[s[0]];}).map(function(s){return poly(ser(s[0]),s);})}
            {["cons","earn"].filter(has).map(function(k){return pts.map(function(p,i){var v=k==="earn"?p.earned:p.consumed,c=STEEL_COL[k],o=k==="earn"?p.consumed:p.earned,up=v>o||(v===o&&k==="earn");
              return <g key={k+p.id}><circle cx={x(pos[i])} cy={y(v)} r="3.2" fill={c}/>{(i===lastP||(pos[i+1]-pos[i])*slot>40)&&<text x={x(pos[i])-5} y={y(v)+(up?-7:14)} fontSize="9.5" textAnchor={x(pos[i])<40?"start":"end"} fill={c} fontWeight="700" stroke="#fff" strokeWidth="3" paintOrder="stroke">{steelFmtT(v)}</text>}</g>;});})}
          </g>
          {hi!==null&&<line x1={x(hi+1)} x2={x(hi+1)} y1={T-4} y2={bBot} stroke="#888"/>}
          {ws.map(function(w,i){return <rect key={w.week} x={i*slot} y={T-4} width={slot} height={bBot-T+4} fill="transparent" onMouseEnter={function(){setHi(i);}}/>;})}
        </svg>
        {hw&&<div style={{position:"absolute",top:6,left:x(hi+1),transform:x(hi+1)>Wp/2?"translateX(calc(-100% - 12px))":"translateX(12px)",background:"#fff",border:"1px solid #ddd",borderRadius:8,padding:"6px 10px",fontSize:12,pointerEvents:"none",boxShadow:"0 2px 8px rgba(0,0,0,.08)",whiteSpace:"nowrap",zIndex:2}}>
          <b>Week of {fmtDate(hw.week)}</b> <span style={{color:"#888"}}>— cumulative at its end</span>
          {hw.cumP!==null&&<div>Planned: <b>{steelFmtT(hw.cumP)} t</b> <span style={{color:"#888"}}>(+{steelFmtT(hw.plan)})</span></div>}
          {hw.cumD!==null&&<div>Delivered: <b>{steelFmtT(hw.cumD)} t</b> <span style={{color:"#888"}}>(+{steelFmtT(hw.del)})</span></div>}
          {hp.map(function(p){return <div key={p.id}>Point {fmtDate(p.date)}: earned <b>{steelFmtT(p.earned)} t</b>, consumed <b>{steelFmtT(p.consumed)} t</b></div>;})}
        </div>}
        </div>
      </div>
    </div>
  </div>;
}
// The same curve for the printed report (static SVG, months on the axis).
function steelCurveSvg(d){
  var ws=d.weeks,n=ws.length;if(!n)return"";
  var W=1000,H=270,L=46,R=8,T=10,B=22,mx=_conNiceMax(Math.max.apply(null,[1,d.total].concat(ws.map(function(w){return Math.max(w.cumP||0,w.cumD||0);}),d.pts.map(function(p){return Math.max(p.earned,p.consumed);}))));
  var x=function(k){return(L+k*(W-L-R)/n).toFixed(1);},y=function(v){return(T+(H-T-B)*(1-v/mx)).toFixed(1);};
  var line=function(c,col,da){return c.length>1?'<polyline points="'+c.map(function(q){return x(q[0])+","+y(q[1]);}).join(" ")+'" fill="none" stroke="'+col+'" stroke-width="2"'+(da?' stroke-dasharray="'+da+'"':"")+"/>":"";};
  var s='<svg viewBox="0 0 '+W+" "+H+'" style="width:100%;height:auto">';
  [0,.25,.5,.75,1].forEach(function(g){s+='<line x1="'+L+'" x2="'+(W-R)+'" y1="'+y(mx*g)+'" y2="'+y(mx*g)+'" stroke="#ddd"/><text x="'+(L-5)+'" y="'+y(mx*g)+'" font-size="10" text-anchor="end" fill="#555">'+steelFmtT(mx*g)+"</text>";});
  var lx=-99;ws.forEach(function(w,i){if(i&&w.week.slice(0,7)===ws[i-1].week.slice(0,7))return;var px=Number(x(i));s+='<line x1="'+px+'" x2="'+px+'" y1="'+T+'" y2="'+(H-B+4)+'" stroke="#eee"/>';if(px-lx>42){s+='<text x="'+(px+2)+'" y="'+(H-6)+'" font-size="10" fill="#555">'+conFmtMonth(w.week.slice(0,7))+"</text>";lx=px;}});
  if(d.dated.length)s+=line([[0,0]].concat(ws.map(function(w,i){return[i+1,w.cumP];})),STEEL_COL.plan);
  s+=line([[0,0]].concat(ws.map(function(w,i){return[i+1,w.cumD];}).filter(function(c){return c[1]!==null;})),STEEL_COL.del);
  s+=line(d.pts.map(function(p){return[steelCurveAt(d,p.date),p.earned];}),STEEL_COL.earn)+line(d.pts.map(function(p){return[steelCurveAt(d,p.date),p.consumed];}),STEEL_COL.cons,"5 3");
  d.pts.forEach(function(p){s+='<circle cx="'+x(steelCurveAt(d,p.date))+'" cy="'+y(p.earned)+'" r="3" fill="'+STEEL_COL.earn+'"/><circle cx="'+x(steelCurveAt(d,p.date))+'" cy="'+y(p.consumed)+'" r="3" fill="'+STEEL_COL.cons+'"/>';});
  var k=function(c,l){return'<span style="margin-right:14px"><span style="display:inline-block;width:18px;height:3px;background:'+c+';vertical-align:middle;-webkit-print-color-adjust:exact;print-color-adjust:exact"></span> '+l+"</span>";},note=steelCurveNote(d);
  return s+"</svg><div>"+(d.dated.length?k(STEEL_COL.plan,"Planned"):"")+k(STEEL_COL.del,"Delivered")+k(STEEL_COL.earn,"Earned")+k(STEEL_COL.cons,"Consumed (dashed)")+" — tonnes, cumulative</div>"
    +(note?"<div><b>"+note.txt+"</b></div>":"")+(d.undated.length&&d.dated.length?'<div style="color:#b35c00">'+d.undated.length+" WBS without dates, not in the planned line.</div>":"");
}

// ---------------------------------------------------------------- financial points
function SteelPoints({periods,allPeriods,savePeriods,dockets,wbs,edit,isAdmin}){
  const [openId,setOpenId]=useState(null);
  var open=allPeriods.find(function(q){return q.id===openId;})||null;
  function create(){
    var prev=periods[0];
    var p=newSteelPeriod({progress:prev?Object.assign({},prev.progress||{}):{},stockBySplit:prev?!!prev.stockBySplit:false});
    savePeriods(allPeriods.concat([p]));
    setOpenId(p.id);
  }
  if(open)return <SteelPointEditor key={open.id} period={open} allPeriods={allPeriods} savePeriods={savePeriods} dockets={dockets} wbs={wbs} edit={edit} isAdmin={isAdmin} onClose={function(){setOpenId(null);}}/>;
  return <div>
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
      <div style={{fontSize:12,color:"#888"}}>A financial point holds the site stock count and the progress of every steel WBS line, at the date you choose.</div>
      {edit&&<button className="btn btn-pri btn-sm" onClick={create} disabled={!wbs.length} title={wbs.length?"":"Create the steel WBS lines first"}>+ New financial point</button>}
    </div>
    {!periods.length?<div className="empty"><div className="empty-ico">🗓</div><div className="empty-txt">{wbs.length?"No financial point yet.":"Start with the 🧱 WBS tab: progress is entered against its lines."}</div></div>:
    <table className="tbl"><thead><tr><th>Date</th><th>Label</th><th>Status</th><th style={{textAlign:"right"}}>Delivered</th><th style={{textAlign:"right"}}>Stock</th><th style={{textAlign:"right"}}>Consumed</th><th style={{textAlign:"right"}}>Earned</th><th style={{textAlign:"right"}}>Loss / gain</th><th style={{textAlign:"right"}}>EOS</th><th style={{textAlign:"right"}}>Var EOS</th><th style={{textAlign:"right"}}>Overall var EOS</th><th>Entered by</th></tr></thead>
      <tbody>{periods.map(function(p){
        var f=steelFigures(p,dockets,wbs),st=steelStdSite(f),ov=steelStdOverall(f);
        return <tr key={p.id} onClick={function(){setOpenId(p.id);}} style={{cursor:"pointer"}}>
          <td><b>{fmtDate(p.date)}</b></td><td>{p.label}</td>
          <td>{p.status==="validated"?<span className="pill" style={{background:"#e6f2e9",color:"#1e6b3a"}}>✓ validated</span>:<span className="pill" style={{background:"#faf3e0",color:"#b35c00"}}>draft</span>}</td>
          <td style={{textAlign:"right"}}>{steelFmtT(f.delivered)} t</td>
          <td style={{textAlign:"right"}}>{steelFmtT(f.stock)} t</td>
          <td style={{textAlign:"right"}}>{steelFmtT(f.consumed)} t</td>
          <td style={{textAlign:"right"}}>{steelFmtT(f.theo)} t</td>
          <td style={{textAlign:"right",fontWeight:700,color:steelLossCol(st.LG)}}>{steelStdTxt(st,"LG")} t · {steelStdTxt(st,"LGp")}</td>
          <td style={{textAlign:"right",fontWeight:700}}>{steelStdTxt(st,"EOS")} t{f.nRtsMissing?<div style={{fontSize:10,fontWeight:400,color:"#b35c00"}}>{f.nRtsMissing} RTS to type</div>:null}</td>
          <td style={{textAlign:"right",fontWeight:700,color:steelLossCol(st.VE)}}>{steelStdTxt(st,"VE")} t · {steelStdTxt(st,"VEp")}</td>
          <td style={{textAlign:"right",color:ov?steelLossCol(ov.VE):"#888"}}>{ov?steelStdTxt(ov,"VE")+" t · "+steelStdTxt(ov,"VEp"):f.procs.length?"stock missing":"—"}</td>
          <td>{(p.enteredBy||"").split(",")[0]}</td>
        </tr>;
      })}</tbody></table>}
  </div>;
}

// Works on a local copy: nothing is written until Save, so typing forty percentages does
// not produce forty writes, and Cancel really cancels.
function SteelPointEditor({period,allPeriods,savePeriods,dockets,wbs,edit,isAdmin,onClose}){
  const [d,setD]=useState(period);
  const [dirty,setDirty]=useState(false);
  const [zoneF,setZoneF]=useState("");
  var locked=d.status==="validated";
  var canType=edit&&!locked;
  function set(patch){setD(Object.assign({},d,patch));setDirty(true);}
  function setPct(id,v){var pr=Object.assign({},d.progress||{});if(v===""||v===null)delete pr[id];else pr[id]=Math.max(0,Math.min(100,Number(v)));set({progress:pr});}
  function setRts(id,v){var r=Object.assign({},d.rts||{});if(v===""||v===null)delete r[id];else r[id]=Math.max(0,Number(v)||0);set({rts:r});}
  function setNote(id,v){var n=Object.assign({},d.notes||{});if(v)n[id]=v;else delete n[id];set({notes:n});}
  // ⇩ Fill RTS real: the budget remain (budget − earned) copied into EVERY line, then each one is adjusted
  function fillRts(){
    var typed=wbs.filter(function(w){return steelRtsHas(d,w.id);}).length;
    if(typed&&!confirm("Replace the "+typed+" real remain already typed with the budget remain of each line?"))return;
    var r={};wbs.forEach(function(w){r[w.id]=Math.max(0,Math.round(steelWbsKg(w)*(1-steelPct(d,w.id)/100)));});
    set({rts:r});
  }
  var f=steelFigures(d,dockets,wbs);
  var prev=steelPrevPeriod(d,allPeriods);
  var lastValidated=null;
  allPeriods.forEach(function(q){if(q.id!==d.id&&q.status==="validated"&&(!lastValidated||q.date>lastValidated.date))lastValidated=q;});
  var beforeValidated=lastValidated&&d.date<=lastValidated.date&&!locked;
  var sameDate=allPeriods.some(function(q){return q.id!==d.id&&q.date===d.date;});
  var sSite=steelStdSite(f);
  var drops=wbs.filter(function(w){return prev&&steelPct(d,w.id)<steelPct(prev,w.id);});
  var zonesInWbs=[...new Set(wbs.map(function(w){return w.zone;}).filter(Boolean))].sort();
  var shown=wbs.filter(function(w){return !zoneF||w.zone===zoneF;});
  var allProcs=steelProcessors(dockets);
  function setProcStock(k,v){var ps=Object.assign({},d.procStock||{});if(v===null)delete ps[k];else ps[k]=v;set({procStock:ps});}

  function persist(patch){
    var next=Object.assign({},d,patch||{});
    savePeriods(allPeriods.map(function(q){return q.id===next.id?next:q;}));
    setD(next);setDirty(false);
  }
  function validate(){
    var warn=f.missingProcStock.length?"\n\nNo stock declared yet for: "+f.missingProcStock.join(", ")+". The overall balance will stay blank.":"";
    if(!confirm("Validate the financial point of "+fmtDate(d.date)+"?\nIt is then locked; only the admin can reopen it."+warn))return;
    persist({status:"validated",validatedBy:window._currentUser?window._currentUser.name:"",validatedAt:new Date().toISOString(),
      frozen:{delivered:f.delivered,stock:f.stock,consumed:f.consumed,theo:f.theo,purchased:f.purchased,budget:f.budget,rtsReal:f.rtsReal,
        procs:f.procs.map(function(r){return{key:r.key,issued:r.issued,returned:r.returned,stock:r.stock};})}});
  }
  function reopen(){if(confirm("Reopen this financial point? It goes back to draft."))persist({status:"draft",validatedBy:"",validatedAt:"",frozen:null});}
  function remove(){
    if(!confirm("Delete the financial point of "+fmtDate(d.date)+"? There is no undo."))return;
    savePeriods(allPeriods.filter(function(q){return q.id!==d.id;}));onClose();
  }
  function close(){if(dirty&&!confirm("Leave without saving?"))return;onClose();}

  return <div>
    <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap",marginBottom:12}}>
      <button className="btn btn-sm" onClick={close}>← Back</button>
      <div className="card-title" style={{margin:0}}>Financial point</div>
      <div style={{flex:1}}/>
      {edit&&(canType||dirty)&&<button className="btn btn-pri btn-sm" disabled={!dirty} onClick={function(){persist();}}>Save</button>}
      {isAdmin&&!locked&&<button className="btn btn-gold btn-sm" disabled={dirty} title={dirty?"Save first":""} onClick={validate}>✓ Validate</button>}
      {isAdmin&&locked&&<button className="btn btn-sm" onClick={reopen}>Reopen</button>}
      {(isAdmin||(edit&&!locked&&window._ppMayDelete))&&<button className="btn btn-danger btn-sm" onClick={remove}>🗑</button>}
    </div>

    <div className="card">
      <div className="frow">
        <div className="fg"><label>Date of the point</label>
          <input type="date" value={d.date} disabled={!canType} onChange={function(e){if(e.target.value)set({date:e.target.value});}}/></div>
        <div className="fg"><label>Label</label>
          <input type="text" value={d.label||""} disabled={!canType} placeholder="e.g. Valuation 07" onChange={function(e){set({label:e.target.value});}}/></div>
      </div>
      <div style={{fontSize:13}}>Delivered on site up to {fmtDate(d.date)}: <b>{steelFmtT(f.delivered)} t</b> from {f.nDockets} docket{f.nDockets===1?"":"s"}{f.procs.length?" · issued to processors: "+steelFmtT(f.procs.reduce(function(s,r){return s+r.issued;},0))+" t":""} <span style={{color:"#888"}}>— recalculated from the register as you change the date</span></div>
      {beforeValidated&&<div style={{fontSize:12,color:"#ef6c00",marginTop:6}}>⚠ This date is on or before the last validated point ({fmtDate(lastValidated.date)}).</div>}
      {sameDate&&<div style={{fontSize:12,color:"#ef6c00",marginTop:6}}>⚠ Another financial point already has this date.</div>}
    </div>

    <div className="card">
      <div style={{display:"flex",alignItems:"center",gap:12,marginBottom:8,flexWrap:"wrap"}}>
        <div className="card-title" style={{margin:0,fontSize:15}}>Site stock</div>
        <label style={{display:"flex",gap:5,alignItems:"center",fontSize:12,fontWeight:600}}>
          <input type="checkbox" disabled={!canType} checked={!!d.stockBySplit} onChange={function(){set({stockBySplit:!d.stockBySplit});}}/> Counted by diameter
        </label>
      </div>
      {d.stockBySplit
        ?<div><SteelSplitInputs split={d.stockSplit} disabled={!canType} onChange={function(s){set({stockSplit:s});}}/>
          <div style={{fontSize:12,marginTop:6}}>Total: <b>{steelFmtT(steelPeriodStock(d))} t</b></div></div>
        :<div style={{display:"flex",alignItems:"center",gap:8,fontSize:13}}><SteelKgInput width={120} disabled={!canType} value={d.stockKg} onChange={function(v){set({stockKg:v});}}/> kg <span style={{color:"#888"}}>= {steelFmtT(d.stockKg)} t</span></div>}
    </div>

    {Object.keys(allProcs).length>0&&<div className="card">
      <div className="card-title" style={{margin:0,fontSize:15}}>Stock at processors</div>
      <div style={{fontSize:12,color:"#888",marginBottom:8}}>JV steel still at each processor on {fmtDate(d.date)}, as they declare it. Leave empty if not declared: the processing loss and the overall balance then stay blank.</div>
      <table className="tbl">
        <thead><tr><th>Processor</th><th style={{textAlign:"right"}}>Issued t</th><th style={{textAlign:"right"}}>Returned t</th><th style={{textAlign:"right"}}>Balance t</th><th style={{textAlign:"right"}}>Declared stock (kg)</th><th style={{textAlign:"right"}} title="Declared stock − balance: < 0 loss">Loss / gain</th></tr></thead>
        <tbody>{Object.keys(allProcs).sort().map(function(k){
          var r=f.procs.find(function(x){return x.key===k;})||{issued:0,returned:0,balance:0,stock:null,loss:null,lossPct:null,lg:null,lgPct:null};
          var has=Object.prototype.hasOwnProperty.call(d.procStock||{},k);
          return <tr key={k}>
            <td><b>{allProcs[k]}</b></td>
            <td style={{textAlign:"right"}}>{steelFmtT(r.issued)}</td>
            <td style={{textAlign:"right"}}>{steelFmtT(r.returned)}</td>
            <td style={{textAlign:"right",fontWeight:700}}>{steelFmtT(r.balance)}</td>
            <td style={{textAlign:"right"}}><input type="number" min="0" step="1" disabled={!canType} value={has?d.procStock[k]:""} placeholder="not declared"
              onChange={function(e){setProcStock(k,e.target.value===""?null:Math.max(0,Number(e.target.value)||0));}} style={{width:120,textAlign:"right"}}/></td>
            <td style={{textAlign:"right",fontWeight:700,color:steelVarColour(r.lgPct)}}>{r.lg===null?"—":steelFmtSigned(r.lg)+" t · "+steelFmtPct(r.lgPct)}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>}

    <div className="card">
      <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:8,flexWrap:"wrap"}}>
        <div className="card-title" style={{margin:0,fontSize:15}}>Progress &amp; remain per WBS line</div>
        <span style={{fontSize:12,color:"#888"}}>{prev?"previous point: "+fmtDate(prev.date):"first point"}</span>
        <div style={{flex:1}}/>
        {canType&&<button className="btn btn-sm" onClick={fillRts} title="Copies the budget remain (budget − earned) into the real remain of every line; then adjust each one">⇩ Fill RTS real</button>}
        {zonesInWbs.length>1&&<select value={zoneF} onChange={function(e){setZoneF(e.target.value);}}><option value="">All zones</option>{zonesInWbs.map(function(z){return <option key={z}>{z}</option>;})}</select>}
      </div>
      {drops.length>0&&<div style={{fontSize:12,color:"#ef6c00",marginBottom:6}}>⚠ {drops.length} line{drops.length>1?"s":""} below the previous point: {drops.map(function(w){return w.code||w.description;}).join(", ")}.</div>}
      {f.nRtsMissing>0&&<div style={{fontSize:12,color:"#b35c00",marginBottom:6}}>⚠ {f.nRtsMissing} line{f.nRtsMissing>1?"s":""} with budget left and no real remain typed (orange “to type”, counted 0 in the EOS).</div>}
      <div style={{overflowX:"auto"}}><table className="tbl" style={{fontSize:12}}>
        <thead><tr><th>Code</th><th>Description</th><th>Zone</th><th style={{textAlign:"right",background:STEEL_HB}}>Budget t</th><th style={{textAlign:"right"}}>Prev. %</th><th style={{textAlign:"right",background:STEEL_HB}}>Progress %</th><th style={{textAlign:"right",background:STEEL_HB}}>Earned t</th><th style={{textAlign:"right",background:STEEL_HB}}>Budget remain t</th><th style={{textAlign:"right",background:STEEL_HB}} title="Remain to be spent, real, typed by hand (kg)">Real remain (kg)</th><th style={{textAlign:"right",background:STEEL_HB}} title="Budget remain − real remain: < 0 more steel to place than the budget left">Var on the remain t</th><th>Explanation</th></tr></thead>
        <tbody>{shown.map(function(w){
          var b=steelWbsKg(w),pc=steelPct(d,w.id),pv=prev?steelPct(prev,w.id):0,has=(d.progress||{})[w.id]!==undefined;
          var br=b*(1-pc/100),hasR=steelRtsHas(d,w.id),rr=hasR?_stNum(d.rts[w.id]):null,miss=!hasR&&br>0.5;
          var vr=hasR?br-rr:null,dp=pc-pv;
          return <tr key={w.id}>
            <td><b>{w.code}</b></td>
            <td>{w.description}{w.mesh&&<span className="pill" style={{marginLeft:6,background:"#eceae3",color:"#555"}}>mesh</span>}</td>
            <td>{w.zone}{w.level?" · "+w.level:""}</td>
            <td style={{textAlign:"right",background:STEEL_BG}}>{steelFmtT(b)}</td>
            <td style={{textAlign:"right",color:"#888",whiteSpace:"nowrap"}}>{prev?pv+"%":"—"}{prev&&has&&Math.abs(dp)>0.001?<div style={{fontSize:10,color:dp<0?"#ef6c00":"#1e6b3a"}}>{(dp>0?"+":"")+(Math.round(dp*10)/10)} pts</div>:null}</td>
            <td style={{textAlign:"right",background:STEEL_BG}}><input type="number" min="0" max="100" step="1" disabled={!canType} value={has?pc:""} placeholder={prev?String(pv):"0"}
              onChange={function(e){setPct(w.id,e.target.value);}}
              style={{width:64,textAlign:"right",borderColor:prev&&pc<pv?"#ef6c00":undefined}}/></td>
            <td style={{textAlign:"right",background:STEEL_BG}}>{steelFmtT(b*pc/100)}</td>
            <td style={{textAlign:"right",background:STEEL_BG}}>{steelFmtT(br)}</td>
            <td style={{textAlign:"right",background:STEEL_BG}}><input type="number" min="0" step="1" disabled={!canType} value={hasR?d.rts[w.id]:""} placeholder={miss?"to type":""}
              onChange={function(e){setRts(w.id,e.target.value);}}
              title={hasR?steelFmtT(rr)+" t":""}
              style={{width:92,textAlign:"right",borderColor:miss?"#ef6c00":undefined,background:miss?"#fff3e0":undefined}}/></td>
            <td style={{textAlign:"right",background:STEEL_BG,fontWeight:700,color:steelLossCol(vr)}}>{steelFmtSigned(vr)}</td>
            <td style={{minWidth:180}}><textarea rows={1} disabled={!edit} value={(d.notes||{})[w.id]||""} placeholder={edit?"explanation…":""}
              onChange={function(e){setNote(w.id,e.target.value);}} style={{width:"100%",fontSize:12,resize:"vertical",minHeight:26}}/></td>
          </tr>;
        })}</tbody>
        <tfoot><tr style={{fontWeight:700}}>
          <td colSpan={3}>Total{zoneF?" ("+zoneF+")":""}</td>
          {(function(){var B=0,E=0,RR=0,nR=0;shown.forEach(function(w){var b=steelWbsKg(w);B+=b;E+=b*steelPct(d,w.id)/100;if(steelRtsHas(d,w.id)){RR+=_stNum(d.rts[w.id]);nR++;}});
            return [<td key="b" style={{textAlign:"right",background:STEEL_HB}}>{steelFmtT(B)}</td>,<td key="pv"/>,
              <td key="p" style={{textAlign:"right",background:STEEL_HB}}>{B>0.5?(E/B*100).toFixed(1)+"%":"—"}</td>,
              <td key="e" style={{textAlign:"right",background:STEEL_HB}}>{steelFmtT(E)}</td>,
              <td key="br" style={{textAlign:"right",background:STEEL_HB}}>{steelFmtT(B-E)}</td>,
              <td key="rr" style={{textAlign:"right",background:STEEL_HB}}>{steelFmtT(RR)} t</td>,
              <td key="vr" style={{textAlign:"right",background:STEEL_HB,color:steelLossCol(B-E-RR)}}>{steelFmtSigned(B-E-RR)}</td>,<td key="n"/>];})()}
        </tr></tfoot>
      </table></div>
      <div style={{marginTop:10}}><SteelStdStrip s={sSite} title="Site — standard figures at this point" note={"delivered "+steelFmtT(f.delivered)+" t − stock "+steelFmtT(f.stock)+" t = consumed"}/></div>
    </div>
    <div className="fg"><label>Note</label><textarea rows={2} value={d.note||""} disabled={!canType} onChange={function(e){set({note:e.target.value});}}/></div>
  </div>;
}

// ---------------------------------------------------------------- dockets
function SteelDockets({dockets,saveDockets,zones,edit,periods,raiseAction}){
  const [q,setQ]=useState("");
  const [editing,setEditing]=useState(null);
  const [importOpen,setImportOpen]=useState(false);
  const [onlyIssues,setOnlyIssues]=useState(false);
  const [flowF,setFlowF]=useState("");
  var processors=steelProcessors(dockets);
  var validatedAt={};
  periods.forEach(function(p){if(p.status==="validated")validatedAt[p.id]=p;});
  function afterValidation(d){
    return Object.keys(validatedAt).some(function(k){var p=validatedAt[k];return d.date<=p.date&&(d.createdAt||"")>p.validatedAt;});
  }
  var ql=q.trim().toLowerCase();
  var list=dockets.filter(function(d){
    if(onlyIssues&&!steelCertMissing(d)&&d.testResult!=="fail")return false;
    if(flowF&&steelFlow(d)!==flowF)return false;
    if(!ql)return true;
    return[d.no,d.supplier,d.processor,d.orderRef,d.bbs,d.zone,d.heat,d.cert].join(" ").toLowerCase().indexOf(ql)>=0;
  }).sort(function(a,b){return a.date<b.date?1:a.date>b.date?-1:0;});
  var totalSite=list.reduce(function(s,d){return s+(steelOnSite(d)?steelDocketKg(d):0);},0);
  var totalProc=list.reduce(function(s,d){return s+(steelOnSite(d)?0:steelDocketKg(d));},0);

  function upsert(doc){
    var exists=dockets.some(function(x){return x.id===doc.id;});
    saveDockets(exists?dockets.map(function(x){return x.id===doc.id?doc:x;}):[doc].concat(dockets));
    setEditing(null);
  }
  function remove(doc){
    if(!confirm("Delete docket "+(doc.no||"")+"? There is no undo."))return;
    saveDockets(dockets.filter(function(x){return x.id!==doc.id;}));setEditing(null);
  }
  function raiseCert(doc){
    var id=raiseAction("Mill certificate missing for steel docket "+(doc.no||"")+" ("+(doc.supplier||"")+", "+fmtDate(doc.date)+")","Heat/cast: "+(doc.heat||"—"));
    saveDockets(dockets.map(function(x){return x.id===doc.id?Object.assign({},x,{actionRef:id}):x;}));
  }

  return <div>
    <div className="filter-bar">
      <input type="text" placeholder="Search number, supplier, processor, PO, heat…" value={q} onChange={function(e){setQ(e.target.value);}} style={{minWidth:240}}/>
      <button className={"fchip"+(flowF===""?" on":"")} onClick={function(){setFlowF("");}}>All</button>
      {Object.keys(STEEL_FLOWS).map(function(k){return <button key={k} className={"fchip"+(flowF===k?" on":"")} onClick={function(){setFlowF(flowF===k?"":k);}}>{STEEL_FLOWS[k].label}</button>;})}
      <button className={"fchip"+(onlyIssues?" on":"")} onClick={function(){setOnlyIssues(!onlyIssues);}}>⚠ Certificate or test</button>
      <span style={{fontSize:12,color:"#888"}}>{list.length} docket{list.length===1?"":"s"} · on site {steelFmtT(totalSite)} t{totalProc?" · to processors "+steelFmtT(totalProc)+" t":""}</span>
      <div style={{flex:1}}/>
      {edit&&<button className="btn btn-sm" onClick={function(){setImportOpen(true);}}>⤓ Import pt-docket/1</button>}
      {edit&&<button className="btn btn-pri btn-sm" onClick={function(){setEditing(newSteelDocket({lines:[newSteelLine()]}));}}>+ New docket</button>}
    </div>
    {!list.length?<div className="empty"><div className="empty-ico">🚚</div><div className="empty-txt">No docket{q||onlyIssues?" matches":" yet"}.</div></div>:
    <div style={{overflowX:"auto"}}><table className="tbl">
      <thead><tr><th>Date</th><th>Docket</th><th>Flow</th><th>Supplier</th><th>PO / BBS</th><th>Zone</th><th style={{textAlign:"right"}}>Total t</th><th>Breakdown</th><th>Cert. 3.1</th><th>Test</th><th/></tr></thead>
      <tbody>{list.map(function(d){
        var by=steelDocketByCat(d),missing=steelCertMissing(d);
        return <tr key={d.id} onClick={function(){setEditing(d);}} style={{cursor:"pointer"}}>
          <td>{fmtDate(d.date)}</td>
          <td><b>{d.no||"—"}</b>{afterValidation(d)&&<span className="pill" title="Entered after a financial point covering this date was validated" style={{marginLeft:6,background:"#fff3e0",color:"#ef6c00"}}>late entry</span>}</td>
          <td><span className="pill" style={{background:STEEL_FLOWS[steelFlow(d)].bg,color:STEEL_FLOWS[steelFlow(d)].fg}}>{STEEL_FLOWS[steelFlow(d)].short}</span>
            {(steelFlow(d)==="to-proc"||steelFlow(d)==="cutbend-proc")&&<div style={{fontSize:10,color:"#888",marginTop:2}}>{steelFlow(d)==="to-proc"?"to ":"by "}{steelDocketProcessor(d)}</div>}</td>
          <td>{d.supplier}</td><td style={{fontSize:11}}>{[d.orderRef,d.bbs].filter(Boolean).join(" · ")}</td><td>{d.zone}</td>
          <td style={{textAlign:"right",fontWeight:700}}>{steelFmtT(steelDocketKg(d))}</td>
          <td style={{fontSize:11,color:"#555"}}>{Object.keys(by).sort(function(a,b){return steelCatOrder(a)-steelCatOrder(b);}).map(function(c){return c+" "+steelFmtT(by[c]);}).join(" · ")}</td>
          <td>{steelFlow(d)==="cutbend-proc"?<span style={{color:"#888"}} title="Certified on the docket that issued the bars to the processor">via issue</span>:d.cert?<span style={{color:"#1e6b3a"}}>✓ {d.cert}</span>:missing?<span style={{color:"#ef6c00",fontWeight:700}}>⚠ missing</span>:<span style={{color:"#888"}}>pending</span>}</td>
          <td>{d.testResult==="pass"?<span style={{color:"#1e6b3a"}}>✓ pass</span>:d.testResult==="fail"?<span style={{color:"#b3302a",fontWeight:700}}>✗ fail</span>:d.testResult==="sampled"?"sampled":"—"}</td>
          <td onClick={function(e){e.stopPropagation();}}>
            {d.link&&/^https:\/\//.test(d.link)&&<a href={d.link} target="_blank" rel="noopener noreferrer" title="Open the scan">📄</a>}
            {edit&&missing&&!d.actionRef&&<button className="btn btn-sm" style={{marginLeft:4}} onClick={function(){raiseCert(d);}}>⚑</button>}
          </td>
        </tr>;
      })}</tbody>
    </table></div>}
    {editing&&<SteelDocketEditor docket={editing} zones={zones} processors={processors} edit={edit} onSave={upsert} onDelete={dockets.some(function(x){return x.id===editing.id;})&&edit&&(window._ppMayDelete||isAppAdmin(window._currentUser&&window._currentUser.name))?remove:null} onClose={function(){setEditing(null);}}/>}
    {importOpen&&<SteelImportModal dockets={dockets} onImport={function(news){saveDockets(news.concat(dockets));setImportOpen(false);}} onClose={function(){setImportOpen(false);}}/>}
  </div>;
}

function SteelDocketEditor({docket,zones,processors,edit,onSave,onDelete,onClose}){
  const [d,setD]=useState(Object.assign({kind:"straight",dest:"site",processor:"",freeIssue:false,orderRef:""},docket));
  function set(patch){setD(Object.assign({},d,patch));}
  function setLine(id,patch){set({lines:(d.lines||[]).map(function(l){return l.id===id?Object.assign({},l,patch):l;})});}
  var lines=d.lines||[];
  var ro=!edit;
  var badLink=d.link&&!/^https:\/\//.test(d.link);
  var flow=steelFlow(d);
  var needProc=flow==="to-proc"||flow==="cutbend-proc";
  var procMissing=needProc&&!(d.processor||"").trim();
  var segBtn=function(on){return{flex:1,padding:"7px 10px",border:"1.5px solid "+(on?"#14171c":"#ddd"),background:on?"#14171c":"#fff",color:on?"#fff":"#555",fontFamily:"inherit",fontSize:12,fontWeight:700,cursor:ro?"default":"pointer",borderRadius:6};};
  function setKind(k){
    if(ro)return;
    // Cut & bend never goes to a processor; straight bars are never "made from JV steel".
    set(k==="cutbend"?{kind:"cutbend",dest:"site"}:{kind:"straight",freeIssue:false});
  }
  return <div className="overlay"><div className="modal" style={{maxWidth:720}}>
    <div className="modal-hdr"><div className="modal-title">🚚 Steel docket</div>
      <button onClick={onClose} style={{background:"none",border:"none",fontSize:20,cursor:"pointer",color:"#bbb"}}>×</button></div>
    <div className="modal-body">
      <div className="frow">
        <div className="fg"><label>Docket no.</label><input type="text" disabled={ro} value={d.no} onChange={function(e){set({no:e.target.value});}} autoFocus/></div>
        <div className="fg"><label>Delivery date</label><input type="date" disabled={ro} value={d.date} onChange={function(e){set({date:e.target.value});}}/></div>
        <div className="fg"><label>Supplier</label><input type="text" disabled={ro} value={d.supplier} onChange={function(e){set({supplier:e.target.value});}}/></div>
      </div>

      <div style={{background:"#f7f5ef",borderRadius:8,padding:"10px 12px",marginBottom:12}}>
        <div style={{display:"flex",gap:6,marginBottom:8}}>
          <button type="button" style={segBtn(d.kind!=="cutbend")} onClick={function(){setKind("straight");}}>Straight bars (12 m…)</button>
          <button type="button" style={segBtn(d.kind==="cutbend")} onClick={function(){setKind("cutbend");}}>Cut &amp; bend</button>
        </div>
        {d.kind!=="cutbend"
          ?<div style={{display:"flex",gap:6,alignItems:"center",flexWrap:"wrap"}}>
            <span style={{fontSize:12,fontWeight:600}}>Delivered to</span>
            <button type="button" style={Object.assign(segBtn(d.dest!=="processor"),{flex:"0 0 auto"})} onClick={function(){if(!ro)set({dest:"site"});}}>Site</button>
            <button type="button" style={Object.assign(segBtn(d.dest==="processor"),{flex:"0 0 auto"})} onClick={function(){if(!ro)set({dest:"processor"});}}>A processor, for cutting &amp; bending</button>
          </div>
          :<label style={{display:"flex",gap:6,alignItems:"center",fontSize:12,fontWeight:600}}>
            <input type="checkbox" disabled={ro} checked={!!d.freeIssue} onChange={function(){set({freeIssue:!d.freeIssue,processor:!d.freeIssue&&!d.processor?d.supplier:d.processor});}}/>
            Shaped from JV steel issued to the processor <span style={{fontWeight:400,color:"#888"}}>— untick for a stockist selling its own steel</span>
          </label>}
        {needProc&&<div className="fg" style={{marginTop:8,marginBottom:0}}><label>Processor</label>
          <input type="text" list="steel-processors" disabled={ro} value={d.processor||""} placeholder="Rebar subcontractor" onChange={function(e){set({processor:e.target.value});}}/>
          <datalist id="steel-processors">{Object.keys(processors||{}).map(function(k){return <option key={k} value={processors[k]}/>;})}</datalist>
          {procMissing&&<span style={{fontSize:11,color:"#b3302a"}}>Name the processor: its balance is computed from it.</span>}</div>}
        <div style={{fontSize:11,color:"#555",marginTop:8}}>{
          flow==="straight-site"?"Counts as delivered on site, and as purchased.":
          flow==="to-proc"?"Not delivered on site: issued to the processor, and counted as purchased.":
          flow==="cutbend-proc"?"Counts as delivered on site, and comes off the processor's balance. Not purchased again.":
          "Counts as delivered on site, and as purchased."}</div>
      </div>

      <div className="frow">
        <div className="fg"><label>PO / work order</label><input type="text" disabled={ro} value={d.orderRef||""} onChange={function(e){set({orderRef:e.target.value});}}/></div>
        <div className="fg"><label>BBS ref.</label><input type="text" disabled={ro} value={d.bbs} onChange={function(e){set({bbs:e.target.value});}}/></div>
        <div className="fg"><label>Zone</label><select disabled={ro} value={d.zone} onChange={function(e){set({zone:e.target.value});}}><option value="">—</option>{(zones||[]).map(function(z){return <option key={z}>{z}</option>;})}</select></div>
        <div className="fg"><label>Heat / cast no.</label><input type="text" disabled={ro} value={d.heat} onChange={function(e){set({heat:e.target.value});}}/></div>
      </div>

      <div style={{fontSize:11,fontWeight:700,color:"#888",textTransform:"uppercase",margin:"6px 0"}}>Content</div>
      {lines.map(function(l){
        return <div key={l.id} style={{display:"flex",gap:8,alignItems:"center",marginBottom:6,flexWrap:"wrap",padding:"6px 8px",background:l.mesh?"#f7f5ef":"#fafafa",borderRadius:8}}>
          <label style={{display:"flex",gap:4,alignItems:"center",fontSize:12,fontWeight:600,minWidth:118}}>
            <input type="checkbox" disabled={ro} checked={!!l.mesh} onChange={function(){setLine(l.id,{mesh:!l.mesh});}}/> Welded mesh
          </label>
          {l.mesh
            ?<>
              <input type="text" disabled={ro} value={l.ref} placeholder="Ref. (e.g. T131)" onChange={function(e){setLine(l.id,{ref:e.target.value});}} style={{width:110}}/>
              <SteelKgInput disabled={ro} width={70} value={l.sheets} onChange={function(v){setLine(l.id,{sheets:v});}}/><span style={{fontSize:11}}>sheets ×</span>
              <input type="number" step="0.01" disabled={ro} value={l.kgPerSheet||""} onChange={function(e){setLine(l.id,{kgPerSheet:Number(e.target.value)||0});}} style={{width:70,textAlign:"right"}}/><span style={{fontSize:11}}>kg/sheet</span>
              {!(l.sheets>0&&l.kgPerSheet>0)&&<><span style={{fontSize:11,color:"#888"}}>or</span><SteelKgInput disabled={ro} value={l.kg} onChange={function(v){setLine(l.id,{kg:v});}}/><span style={{fontSize:11}}>kg</span></>}
            </>
            :<>
              <span style={{fontSize:12}}>Ø</span>
              <select disabled={ro} value={l.dia} onChange={function(e){setLine(l.id,{dia:e.target.value});}}>{STEEL_DIAMETERS.map(function(x){return <option key={x}>{x}</option>;})}</select>
              <SteelKgInput disabled={ro} value={l.kg} onChange={function(v){setLine(l.id,{kg:v});}}/><span style={{fontSize:11}}>kg</span>
            </>}
          <span style={{marginLeft:"auto",fontSize:12,fontWeight:700}}>{steelFmtT(steelLineKg(l))} t</span>
          {!ro&&<button className="btn btn-sm" onClick={function(){set({lines:lines.filter(function(x){return x.id!==l.id;})});}}>×</button>}
        </div>;
      })}
      {!ro&&<button className="btn btn-sm" onClick={function(){set({lines:lines.concat([newSteelLine()])});}}>+ Line</button>}
      {!lines.length&&<div className="fg" style={{marginTop:8}}><label>Total without breakdown (kg)</label>
        <SteelKgInput disabled={ro} width={140} value={d.totalKg} onChange={function(v){set({totalKg:v});}}/>
        <span style={{fontSize:11,color:"#888"}}>Counts in every total, but not in the per-diameter analysis.</span></div>}
      <div style={{fontSize:14,fontWeight:800,margin:"10px 0"}}>Docket total: {steelFmtT(steelDocketKg(d))} t</div>

      <div className="frow">
        <div className="fg"><label>Mill certificate 3.1 ref.</label><input type="text" disabled={ro} value={d.cert} placeholder={flow==="cutbend-proc"?"carried by the issue docket":"empty = not received"} onChange={function(e){set({cert:e.target.value});}}/></div>
        <div className="fg"><label>Lab test</label><select disabled={ro} value={d.testResult||""} onChange={function(e){set({testResult:e.target.value});}}>
          <option value="">not sampled</option><option value="sampled">sampled, result pending</option><option value="pass">pass</option><option value="fail">fail</option></select></div>
      </div>
      <div className="fg"><label>Scan (SharePoint link)</label><input type="text" disabled={ro} value={d.link} placeholder="https://…" onChange={function(e){set({link:e.target.value.trim()});}}/>
        {badLink&&<span style={{fontSize:11,color:"#b3302a"}}>The link must start with https://</span>}</div>
      <div className="fg"><label>Note</label><textarea rows={2} disabled={ro} value={d.note} onChange={function(e){set({note:e.target.value});}}/></div>
    </div>
    <div className="modal-footer">
      {onDelete&&<button className="btn btn-danger" onClick={function(){onDelete(d);}} style={{marginRight:"auto"}}>Delete</button>}
      <button className="btn" onClick={onClose}>{ro?"Close":"Cancel"}</button>
      {!ro&&<button className="btn btn-pri" disabled={!d.date||badLink||procMissing||steelDocketKg(d)<=0} onClick={function(){onSave(Object.assign({},d,{processor:needProc?d.processor.trim():"",dest:d.kind==="cutbend"?"site":d.dest,freeIssue:d.kind==="cutbend"&&!!d.freeIssue}));}}>✓ Save</button>}
    </div>
  </div></div>;
}

function SteelImportModal({dockets,onImport,onClose}){
  const [text,setText]=useState("");
  var res=text.trim()?steelParseImport(text,dockets):null;
  return <div className="overlay"><div className="modal" style={{maxWidth:640}}>
    <div className="modal-hdr"><div className="modal-title">⤓ Import dockets (pt-docket/1)</div>
      <button onClick={onClose} style={{background:"none",border:"none",fontSize:20,cursor:"pointer",color:"#bbb"}}>×</button></div>
    <div className="modal-body">
      <div style={{fontSize:12,color:"#555",marginBottom:8}}>Paste the JSON produced from the docket PDF or photo. One docket or an array. A docket already in the register (same supplier and number) is skipped.</div>
      <textarea rows={10} value={text} onChange={function(e){setText(e.target.value);}} style={{width:"100%",fontFamily:"monospace",fontSize:11}} placeholder='{"format":"pt-docket/1","no":"…","date":"2026-10-05","supplier":"…","kind":"straight","dest":"site","lines":[{"dia":"12","kg":1520}]}'/>
      {res&&res.error&&<div style={{color:"#b3302a",fontSize:12}}>{res.error}</div>}
      {res&&!res.error&&<div style={{fontSize:12,marginTop:6}}>
        <b>{res.dockets.length}</b> docket{res.dockets.length===1?"":"s"} ready · {steelFmtT(res.dockets.reduce(function(s,d){return s+steelDocketKg(d);},0))} t
        {res.dockets.map(function(d){var fl=STEEL_FLOWS[steelFlow(d)];return <div key={d.id} style={{marginTop:3}}>
          <span className="pill" style={{background:fl.bg,color:fl.fg}}>{fl.label}</span> {d.no||"(no number)"} · {fmtDate(d.date)} · {d.supplier}{d.processor?" → "+d.processor:""} · <b>{steelFmtT(steelDocketKg(d))} t</b>
        </div>;})}
        {res.skipped.length>0&&<div style={{color:"#ef6c00",marginTop:4}}>Skipped: {res.skipped.join("; ")}</div>}
      </div>}
    </div>
    <div className="modal-footer">
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn btn-pri" disabled={!res||!!res.error||!res.dockets.length} onClick={function(){onImport(res.dockets);}}>Import</button>
    </div>
  </div></div>;
}

// ---------------------------------------------------------------- WBS
function SteelWbs({wbs,saveWbs,zones,edit,latest,schedules,schedIx}){
  var eff={};conEffectiveWbs(wbs,schedIx||{}).forEach(function(w){eff[w.id]=w;});
  var nUn=wbs.filter(function(w){return !_conRange(eff[w.id].start,eff[w.id].finish);}).length;
  function setDate(w,k,v){var o={};o[k]=v;saveWbs(wbs.map(function(x){return x.id===w.id?Object.assign({},x,o):x;}));}
  const [editing,setEditing]=useState(null);
  const [imp,setImp]=useState(false);
  var total=wbs.reduce(function(s,w){return s+steelWbsKg(w);},0);
  var earned=latest?wbs.reduce(function(s,w){return s+steelWbsKg(w)*steelPct(latest,w.id)/100;},0):0;
  function upsert(w){
    var exists=wbs.some(function(x){return x.id===w.id;});
    saveWbs(exists?wbs.map(function(x){return x.id===w.id?w:x;}):wbs.concat([w]));
    setEditing(null);
  }
  function remove(w){
    if(!confirm("Delete WBS line "+(w.code||w.description)+"? Its progress disappears from every financial point."))return;
    saveWbs(wbs.filter(function(x){return x.id!==w.id;}));setEditing(null);
  }
  return <div>
    <div className="filter-bar">
      <span style={{fontSize:12,color:"#555"}}>{wbs.length} line{wbs.length===1?"":"s"} · budget <b>{steelFmtT(total)} t</b>{latest?" · earned at "+fmtDate(latest.date)+": "+steelFmtT(earned)+" t · budget remain "+steelFmtT(total-earned)+" t":""}{nUn>0&&<b style={{color:"#b35c00"}}> · {nUn} without dates (not in the planned curve)</b>}</span>
      <div style={{flex:1}}/>
      {edit&&<button className="btn btn-sm" title="Excel / CSV file or pasted cells, any layout: you say what each column holds" onClick={function(){setImp(true);}}>⤓ Import Excel</button>}
      {edit&&<button className="btn btn-pri btn-sm" onClick={function(){setEditing(newSteelWbs());}}>+ WBS line</button>}
    </div>
    {!wbs.length?<div className="empty"><div className="empty-ico">🧱</div><div className="empty-txt">No steel WBS line yet. Import them from the BOQ or the BBS summary (⤓ Import Excel).</div></div>:
    <div style={{overflowX:"auto"}}><table className="tbl">
      <thead><tr><th>Code</th><th>Description</th><th>Zone</th><th>Level</th><th>Type</th><th>Planned start → finish</th><th style={{textAlign:"right"}}>Budget t</th><th style={{textAlign:"right"}}>Progress</th><th style={{textAlign:"right"}}>Earned t</th><th style={{textAlign:"right"}}>Budget remain t</th><th style={{textAlign:"right"}} title="RTS real typed at the latest financial point">Real remain t</th><th style={{textAlign:"right"}}>Var on the remain t</th><th>Explanation</th></tr></thead>
      <tbody>{wbs.map(function(w){
        var pc=latest?steelPct(latest,w.id):0,br=steelWbsKg(w)*(1-pc/100);
        var hasR=!!latest&&steelRtsHas(latest,w.id),rr=hasR?_stNum(latest.rts[w.id]):0,miss=!!latest&&!hasR&&br>0.5;
        return <tr key={w.id} onClick={function(){setEditing(w);}} style={{cursor:"pointer"}}>
          <td><b>{w.code}</b></td><td>{w.description}</td><td>{w.zone}</td><td>{w.level}</td>
          <td>{w.mesh?"Welded mesh":w.bySplit?"Rebar · by Ø":"Rebar"}</td>
          <td style={{whiteSpace:"nowrap",fontSize:11}}>{eff[w.id]._schedDates||!edit?<span title={eff[w.id]._schedDates?"Dates of the linked schedule tasks":""}>{eff[w.id]._schedDates?"🗓 ":""}{eff[w.id].start||eff[w.id].finish?fmtDate(eff[w.id].start)+" → "+fmtDate(eff[w.id].finish):"—"}</span>
            :<span onClick={function(e){e.stopPropagation();}}><DraftDateInput value={w.start||""} onCommit={function(v){setDate(w,"start",v);}} style={{fontSize:11,padding:"2px 3px",width:112}}/> → <DraftDateInput value={w.finish||""} onCommit={function(v){setDate(w,"finish",v);}} style={{fontSize:11,padding:"2px 3px",width:112}}/></span>}</td>
          <td style={{textAlign:"right"}}>{steelFmtT(steelWbsKg(w))}</td>
          <td style={{textAlign:"right"}}>{latest?pc+"%":"—"}</td>
          <td style={{textAlign:"right"}}>{steelFmtT(steelWbsKg(w)*pc/100)}</td>
          <td style={{textAlign:"right"}}>{steelFmtT(br)}</td>
          <td style={{textAlign:"right",color:miss?"#b35c00":undefined}}>{hasR?steelFmtT(rr):miss?"to type":"—"}</td>
          <td style={{textAlign:"right",fontWeight:700,color:steelLossCol(hasR?br-rr:null)}}>{hasR?steelFmtSigned(br-rr):"—"}</td>
          <td style={{fontSize:11,color:"#555",maxWidth:260}}>{latest&&(latest.notes||{})[w.id]||""}</td>
        </tr>;
      })}</tbody>
    </table></div>}
    {editing&&<SteelWbsEditor line={editing} schedules={schedules} schedIx={schedIx} zones={zones} edit={edit} onSave={upsert} onDelete={wbs.some(function(x){return x.id===editing.id;})&&edit?remove:null} onClose={function(){setEditing(null);}}/>}
    {imp&&<SteelWbsImportModal wbs={wbs} zones={zones} onImport={function(next){saveWbs(next);setImp(false);}} onClose={function(){setImp(false);}}/>}
  </div>;
}

function SteelWbsEditor({line,schedules,schedIx,zones,edit,onSave,onDelete,onClose}){
  const [w,setW]=useState(line);
  function set(p){setW(Object.assign({},w,p));}
  var ro=!edit;
  return <div className="overlay"><div className="modal" style={{maxWidth:640}}>
    <div className="modal-hdr"><div className="modal-title">🧱 Steel WBS line</div>
      <button onClick={onClose} style={{background:"none",border:"none",fontSize:20,cursor:"pointer",color:"#bbb"}}>×</button></div>
    <div className="modal-body">
      <div className="frow">
        <div className="fg"><label>Code</label><input type="text" disabled={ro} value={w.code} onChange={function(e){set({code:e.target.value});}} autoFocus/></div>
        <div className="fg" style={{flex:2}}><label>Description</label><input type="text" disabled={ro} value={w.description} onChange={function(e){set({description:e.target.value});}}/></div>
      </div>
      <div className="frow">
        <div className="fg"><label>Zone</label><select disabled={ro} value={w.zone} onChange={function(e){set({zone:e.target.value});}}><option value="">—</option>{(zones||[]).map(function(z){return <option key={z}>{z}</option>;})}{w.zone&&(zones||[]).indexOf(w.zone)<0&&<option>{w.zone}</option>}</select></div>
        <div className="fg"><label>Level</label><input type="text" disabled={ro} value={w.level} onChange={function(e){set({level:e.target.value});}}/></div>
      </div>
      <div className="frow">
        <div className="fg"><label>Planned start</label><input type="date" disabled={ro||!!w.datesFromSched} value={w.start||""} onChange={function(e){set({start:e.target.value});}}/></div>
        <div className="fg"><label>Planned finish</label><input type="date" disabled={ro||!!w.datesFromSched} value={w.finish||""} onChange={function(e){set({finish:e.target.value});}}/></div>
      </div>
      <ConSchedLinks w={w} ix={schedIx||{}} edit={!ro} schedules={schedules} onChange={function(p){if(p.schedLinks&&!p.schedLinks.length)p.datesFromSched=false;set(p);}}/>
      <label style={{display:"flex",gap:6,alignItems:"center",fontSize:13,fontWeight:600,marginBottom:10}}>
        <input type="checkbox" disabled={ro} checked={!!w.mesh} onChange={function(){set({mesh:!w.mesh});}}/> Welded mesh line
      </label>
      {!w.mesh&&<label style={{display:"flex",gap:6,alignItems:"center",fontSize:13,fontWeight:600,marginBottom:10}}>
        <input type="checkbox" disabled={ro} checked={!!w.bySplit} onChange={function(){set({bySplit:!w.bySplit});}}/> Theoretical split by diameter
      </label>}
      {!w.mesh&&w.bySplit
        ?<div><SteelSplitInputs split={w.split} disabled={ro} onChange={function(s){set({split:s});}}/>
          <div style={{fontSize:12,marginTop:6}}>Theoretical total: <b>{steelFmtT(steelWbsKg(w))} t</b> (sum of the diameters)</div></div>
        :<div className="fg"><label>Theoretical quantity (kg)</label><SteelKgInput disabled={ro} width={140} value={w.theoKg} onChange={function(v){set({theoKg:v});}}/>
          <span style={{fontSize:11,color:"#888"}}>= {steelFmtT(w.theoKg)} t</span></div>}
    </div>
    <div className="modal-footer">
      {onDelete&&<button className="btn btn-danger" onClick={function(){onDelete(w);}} style={{marginRight:"auto"}}>Delete</button>}
      <button className="btn" onClick={onClose}>{ro?"Close":"Cancel"}</button>
      {!ro&&<button className="btn btn-pri" disabled={!(w.code||w.description)||steelWbsKg(w)<=0} onClick={function(){onSave(w);}}>✓ Save</button>}
    </div>
  </div></div>;
}

// ---------------------------------------------------------------- report
function steelOpenReport(p,f,hist,wbs,curve){
  var E=typeof esc==="function"?esc:function(s){return String(s===undefined||s===null?"":s).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});};
  var td=function(v,b,col,bg){return'<td style="text-align:right;white-space:nowrap;'+(b?"font-weight:700;":"")+(col?"color:"+col+";":"")+(bg?"background:"+bg+";":"")+'">'+v+"</td>";};
  // standard columns (STEEL_STD_COLS), same as the screen
  var stdHead=function(first,extra){return"<tr><th>"+E(first)+"</th>"+STEEL_STD_COLS.map(function(c){return'<th style="background:#d6e3f6;text-align:right">'+E(c[1])+(c[0]!=="P"&&c[0]!=="LGp"&&c[0]!=="VEp"?" t":"")+"</th>";}).join("")+(extra||[]).map(function(x){return"<th>"+E(x)+"</th>";}).join("")+"</tr>";};
  var stdRow=function(label,st,bold,extra){return"<tr"+(bold?' style="font-weight:700"':"")+"><td>"+label+"</td>"+STEEL_STD_COLS.map(function(c){var k=c[0];
    return td(steelStdTxt(st,k)+(k==="RR"&&st&&st.nMiss?' <span style="color:#b35c00;font-weight:400">('+st.nMiss+" to type)</span>":""),bold||steelStdBold(k),steelStdCol(st,k),bold?"#d6e3f6":"#f3f7fd");}).join("")+(extra||[]).map(function(x){return"<td>"+x+"</td>";}).join("")+"</tr>";};
  var sSite=steelStdSite(f),sAll=steelStdOverall(f);
  var dia=f.rows.map(function(r){return stdRow(E(r.cat),steelStdCat(r));}).join("")
    +((f.delUnsplit>0||f.theoUnsplit>0||f.budUnsplit>0)?stdRow(E(STEEL_UNSPLIT),steelStd({B:f.budUnsplit,E:f.theoUnsplit,R:null,RR:f.rtsUnsplit})):"")
    +stdRow("Total",sSite,true);
  var histRows=hist.map(function(h){var o=steelStdOverall(h.f);
    return stdRow(E(fmtDate(h.p.date))+(h.p.label?" · "+E(h.p.label):"")+" <small>("+(h.p.status==="validated"?"validated":"draft")+")</small>",steelStdSite(h.f),false,
      [o?'<b style="color:'+(steelLossCol(o.VE)||"inherit")+'">'+steelStdTxt(o,"VE")+" t · "+steelStdTxt(o,"VEp")+"</b>":"—"]);
  }).join("");
  var wbsRows=(wbs||[]).map(function(w){
    var b=steelWbsKg(w),pc=steelPct(p,w.id),br=b*(1-pc/100),hasR=steelRtsHas(p,w.id),rr=hasR?_stNum(p.rts[w.id]):0,miss=!hasR&&br>0.5;
    return"<tr><td>"+E(w.code)+"</td><td>"+E(w.description)+"</td><td>"+E(w.zone||"")+"</td>"+td(steelFmtT(b))+td(pc+"%")+td(steelFmtT(b*pc/100))+td(steelFmtT(br))
      +td(hasR?steelFmtT(rr):miss?"to type":"—",false,miss?"#b35c00":null)+td(hasR?steelFmtSigned(br-rr):"—",true,hasR?steelLossCol(br-rr):null)
      +"<td>"+E((p.notes||{})[w.id]||"")+"</td></tr>";
  }).join("");
  var html='<style>body{font-family:"IBM Plex Sans",Arial,sans-serif;font-size:11px;color:#14171c;margin:24px}h1{font-size:20px;margin:0 0 4px}h2{font-size:14px;margin:22px 0 6px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #d9d5ca;padding:4px 6px}th{background:#f2f0eb;text-align:left;font-size:9.5px;text-transform:uppercase}tbody tr:nth-child(even) td{filter:brightness(.97)}@media print{thead{display:table-header-group}}</style>'
    +"<h1>Steel — financial point "+E(fmtDate(p.date))+(p.label?" · "+E(p.label):"")+"</h1>"
    +"<div>Status: "+(p.status==="validated"?"validated by "+E(p.validatedBy):"draft")+" · entered by "+E(p.enteredBy||"")+"</div>"
    +"<div>Delivered on site <b>"+steelFmtT(f.delivered)+" t</b> ("+f.nDockets+" dockets up to this date) − site stock <b>"+steelFmtT(f.stock)+" t</b> = consumed <b>"+steelFmtT(f.consumed)+" t</b>. Every variance = reference − real: &lt; 0 loss (red), &gt; 0 gain (green).</div>"
    +"<h2>Site — analysis vs budget</h2><table>"+stdHead("")+stdRow("Site",sSite,true)+(sAll?stdRow("Overall JV (site + processors)",sAll,false):"")+"</table>"
    +(f.nRtsMissing?'<div style="color:#b35c00">'+f.nRtsMissing+" WBS line(s) with budget left and no real remain typed (counted 0).</div>":"")
    +(f.rows.length?"<h2>Per diameter</h2>"+(f.splitComplete?"":"<div>Incomplete split: "+E(f.why.join("; "))+".</div>")
      +"<table>"+stdHead("Category")+dia+"</table>":"")
    +(f.procs.length?"<h2>At processors</h2><table><tr><th>Processor</th><th>Issued t</th><th>Returned t</th><th>Balance t</th><th>Declared stock t</th><th>Loss / gain</th></tr>"
      +f.procs.map(function(r){return"<tr><td>"+E(r.name)+"</td>"+td(steelFmtT(r.issued))+td(steelFmtT(r.returned))+td(steelFmtT(r.balance),true)+td(r.stock===null?"not declared":steelFmtT(r.stock))+td(r.lg===null?"—":steelFmtSigned(r.lg)+" · "+steelFmtPct(r.lgPct),true,r.lg===null?null:steelLossCol(r.lg))+"</tr>";}).join("")+"</table>"
      +(f.overall?"<div>Overall JV: purchased "+steelFmtT(f.overall.purchased)+" t − stock site + processors "+steelFmtT(f.overall.stock)+" t = consumed "+steelFmtT(f.overall.consumed)+" t.</div>"
        :"<div>Overall JV balance not computed: no stock declared by "+E(f.missingProcStock.join(", "))+".</div>"):"")
    +(wbsRows?"<h2>Per WBS line</h2><table><tr><th>Code</th><th>Description</th><th>Zone</th><th>Budget t</th><th>Progress</th><th>Earned t</th><th>Budget remain t</th><th>Real remain t</th><th>Var on the remain t</th><th>Explanation</th></tr>"+wbsRows+"</table>":"")
    +(curve&&curve.weeks.length?"<h2>Planned and real, over time</h2>"+steelCurveSvg(curve):"")
    +"<h2>Loss / gain of steel, per financial point</h2><table>"+stdHead("Point",["Overall var EOS"])+histRows+"</table>"
    +(p.note?"<h2>Note</h2><div>"+E(p.note)+"</div>":"");
  var title="STEEL - "+(p.date||"")+(p.label?" - "+p.label:"");
  if(typeof openReport==="function")openReport(title,html);
  else{var w=window.open("","_blank");if(w){w.document.write("<title>"+E(title)+"</title>"+html);w.document.close();}}
}
