import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { runFictionalReconciliation } from "./fictional-reconciliation.mjs";

const chromePath = process.env.CLOSEOUT_BROWSER_PATH ?? process.env.CHROME_PATH ?? (process.platform === "win32"
 ? path.join(process.env.ProgramFiles ?? "C:/Program Files","Google/Chrome/Application/chrome.exe")
 : process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "google-chrome");
const temporaryRoot = await fs.realpath(os.tmpdir());
const run = await fs.mkdtemp(path.join(temporaryRoot, "closeout-browser-"));
console.log("Temporary test workspace:",run);
const out = path.resolve(".");
const downloads = path.join(run,"downloads");
await fs.mkdir(downloads);
const chrome = spawn(chromePath, ["--headless=new","--disable-gpu","--no-sandbox","--disable-software-rasterizer","--disable-gpu-watchdog","--no-first-run","--no-default-browser-check","--disable-background-networking","--remote-debugging-port=0","--user-data-dir="+path.join(run,"profile"),"about:blank"], {stdio:"ignore",windowsHide:true});
let launchError;
chrome.on("error", error=>{launchError=error;});
const chromeClosed = new Promise(resolve=>chrome.once("close",()=>resolve(true)));
let ws;
let closeBrowser;
let passed = false;
try {
let port;
for(let i=0;i<100;i++){
  if(launchError) throw new Error("Could not start the test browser. Check CLOSEOUT_BROWSER_PATH.",{cause:launchError});
  try { port=(await fs.readFile(path.join(run,"profile/DevToolsActivePort"),"utf8")).split(/\r?\n/)[0]; break; } catch { await delay(100); }
}
assert(port,"Chrome did not start");
const endpoint = "http://localhost:" + port;
const pages = await (await fetch(endpoint+"/json/list")).json();
const connections = [];
const requests = [];
const pageConsoleCalls = [];
async function connect(page) {
 const socket = new WebSocket(page.webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{socket.addEventListener("open",resolve);socket.addEventListener("error",event=>reject(event.error ?? new Error(event.message)));});
 connections.push(socket);
 let id=0;
 const tasks=new Map();
 socket.addEventListener("message",({data})=>{
  const msg=JSON.parse(data);
  if (msg.method === "Network.requestWillBeSent") requests.push(new URL(msg.params.request.url).protocol);
  if (msg.method === "Runtime.consoleAPICalled") pageConsoleCalls.push(msg.params.type);
  const task=tasks.get(msg.id);
  if(task){tasks.delete(msg.id); msg.error?task.reject(Error(JSON.stringify(msg.error))):task.resolve(msg.result);}
 });
 socket.addEventListener("close",()=>{
  for (const task of tasks.values()) task.reject(new Error("Chrome debugging connection closed"));
 });
 return function command(method,params={}) {
  return new Promise((resolve,reject)=>{tasks.set(++id,{resolve,reject});socket.send(JSON.stringify({id,method,params}));});
 };
}
const mainTab = await connect(pages.find(page=>page.type==="page"));
let send = mainTab;
ws = connections;
async function evaluate(expression) {
 const res=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
 if(res.exceptionDetails) throw Error(JSON.stringify(res.exceptionDetails));
 return res.result.value;
}
async function until(expression){
 for(let i=0;i<100;i++){const value=await evaluate(expression);if(value)return value;await delay(50);}
 throw Error("Timed out: "+expression);
}
async function loadOfflineApp() {
 await send("Network.enable");
 await send("Runtime.enable");
 await send("Network.emulateNetworkConditions",{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
 await send("Page.navigate",{url:pathToFileURL(path.join(out,"index.html")).href});
 await until("document.readyState === 'complete' && Boolean(document.querySelector('#demo'))");
 assert.equal(await evaluate("navigator.onLine"),false);
}
await send("Browser.setDownloadBehavior",{behavior:"allow",downloadPath:downloads});
await loadOfflineApp();
assert.equal(await evaluate("getComputedStyle(document.body).backgroundColor"),"rgb(238, 243, 241)");
const click = id=>evaluate("document.getElementById("+JSON.stringify(id)+").click()");
const inspect = ()=>evaluate("({ revision:document.querySelector('#revision').innerText, mismatch:document.querySelector('#scope-status').textContent, identity:document.querySelector('#identity').innerText, issues:document.querySelector('#issues').innerText, measures:document.querySelector('#measures').innerText, approve:!document.querySelector('#approve').disabled, export:!document.querySelector('#export').disabled, status:document.querySelector('#status').innerText })");
async function upload(file){
 const {root}=await send("DOM.getDocument");
 const {nodeId}=await send("DOM.querySelector",{nodeId:root.nodeId,selector:"#upload"});
 await send("DOM.setFileInputFiles",{files:[file],nodeId});
 await until("!document.querySelector('#identity').innerText.startsWith('Reading') && !document.querySelector('#status').innerText.startsWith('Checking')");
 return inspect();
}
async function verifyFile(file){
 await evaluate("document.querySelector('.verify-export').open = true");
 const {root}=await send("DOM.getDocument");
 const {nodeId}=await send("DOM.querySelector",{nodeId:root.nodeId,selector:"#verify-file"});
 await send("DOM.setFileInputFiles",{files:[file],nodeId});
 return until("document.querySelector('#verify-status').textContent !== 'Checking the selected file…' && document.querySelector('#verify-status').textContent");
}
async function dropFiles(files){
 const point=await evaluate(`(() => {
   const zone = document.querySelector('#import-drop');
   zone.scrollIntoView({block:"center"});
   const box = zone.getBoundingClientRect();
   return {x:box.x + box.width/2, y:box.y + box.height/2};
 })()`);
 const data={items:[], files, dragOperationsMask:1};
 for (const type of ["dragEnter","dragOver"]) {
  await send("Input.dispatchDragEvent",{type,...point,data});
 }
 assert(await evaluate("document.querySelector('#import-drop').hasAttribute('data-dragging')"));
 await send("Input.dispatchDragEvent",{type:"drop",...point,data});
 await until("!document.querySelector('#identity').innerText.startsWith('Reading') && !document.querySelector('#status').innerText.startsWith('Checking')");
 assert(!(await evaluate("document.querySelector('#import-drop').hasAttribute('data-dragging')")));
 return inspect();
}
async function scope(store, date){
 await evaluate(`for (const [id,value] of Object.entries(${JSON.stringify({"expected-store":store,"expected-date":date})})) {
   const field=document.getElementById(id);
   field.value=value;
   field.dispatchEvent(new Event("input",{bubbles:true}));
 }`);
 await until("!document.querySelector('#status').innerText.startsWith('Checking')");
}
async function confirmFirstApproval(){
 if (await evaluate("!document.querySelector('#first-approval-warning').hidden && !document.querySelector('#first-approval').checked")) await click("first-approval");
}
async function approve(){
 await confirmFirstApproval();
 await click("approve");
 await until("!document.querySelector('#export').disabled");
}
const clean=path.join(out,"sample-clean.csv");
const errors=path.join(out,"sample-errors.csv");
const base=(await fs.readFile(clean,"utf8")).replace(/^\uFEFF/,"");
async function fixture(name,csv){const file=path.join(run,name+".csv");await fs.writeFile(file,csv);return file;}
async function download(id,extension=".csv"){
 const old=await fs.readdir(downloads);
 await click(id);
 for(let i=0;i<100;i++){
  const names=await fs.readdir(downloads);
  const name=names.find(name=>name.endsWith(extension)&&!old.includes(name));
  if(name)return {name,text:await fs.readFile(path.join(downloads,name),"utf8")};
  await delay(50);
 }
 throw Error("No download for "+id);
}
async function note(text){
 await evaluate("document.querySelector('#note').focus();document.querySelector('#note').select()");
 await send("Input.insertText",{text});
}

await evaluate(`(() => {
 document.querySelector('#timer-heading').parentElement.open = true;
 window.pilotTestClock = 1000;
 Object.defineProperty(performance, "now", {configurable:true,value:()=>window.pilotTestClock});
})()`);
assert(await evaluate("document.querySelector('#timer-start-prep').disabled"));
await scope("TIMING-1","2026-12-08");
await click("timer-start-prep");
await evaluate("window.pilotTestClock += 35000");
await click("timer-pause");
await evaluate("window.pilotTestClock += 120000");
await click("timer-start-prep");
await evaluate("window.pilotTestClock += 10000");
await click("timer-start-correction");
await evaluate("window.pilotTestClock += 12000");
await scope("TIMING-1","2026-12-09");
assert.match(await evaluate("document.querySelector('#timer-status').textContent"),/Timing paused.*2026-12-08/);
assert(await evaluate("document.querySelector('#timer-start-prep').disabled"));
const timing = await download("timer-download");
assert.equal(timing.text,'store_id,business_date,workflow,prep_seconds,correction_seconds\r\n"TIMING-1","2026-12-08","baseline",45,12\r\n');
await click("timer-next");
assert.equal(await evaluate("document.querySelector('#timer-prep').textContent"),"Untimed");
assert(!(await evaluate("document.querySelector('#timer-workflow').disabled")));
await scope("TIMING-1","2026-12-08");
await evaluate("document.querySelector('#timer-workflow').value = 'prototype'");
await click("timer-start-prep");
await evaluate("window.pilotTestClock += 35000");
await click("timer-pause");
const appTiming = await download("timer-download");
assert.match(appTiming.text,/"prototype",35,\r\n$/);
async function compareTiming(id,file){
 await evaluate(`document.querySelector(${JSON.stringify("#"+id)}).closest("details").open = true`);
 const {root}=await send("DOM.getDocument");
 const {nodeId}=await send("DOM.querySelector",{nodeId:root.nodeId,selector:"#"+id});
 await send("DOM.setFileInputFiles",{files:[file],nodeId});
}
await compareTiming("compare-baseline",path.join(downloads,timing.name));
await until("document.querySelector('#timing-comparison-status').textContent.includes('other workflow')");
await compareTiming("compare-prototype",path.join(downloads,appTiming.name));
await until("!document.querySelector('#timing-comparison').hidden");
assert.deepEqual(await evaluate("Array.from(document.querySelector('#timing-comparison-rows').rows, row=>Array.from(row.cells, cell=>cell.textContent))"),
 [["Preparation","45","35","-10"],["Corrections","12","Untimed","Unavailable"],["Total active time","57","Untimed","Unavailable"]]);
await compareTiming("compare-prototype",await fixture("different-close-timing", appTiming.text.replace("2026-12-08","2026-12-09")));
await until("document.querySelector('#timing-comparison-status').textContent.includes('same store and business date')");
assert(await evaluate("document.querySelector('#timing-comparison').hidden"));
await compareTiming("compare-prototype",path.join(downloads,timing.name));
await until("document.querySelector('#timing-comparison-status').textContent.includes('Closeout app workflow')");
await click("clear-close");
assert.equal(await evaluate("document.querySelector('#timing-comparison-status').textContent"),"");
console.log("Timing comparison reports paired prep differences, preserves untimed phases, and rejects mismatched dates and workflows.");
await evaluate("delete performance.now; delete window.pilotTestClock");
await scope("","");
console.log("Pilot timing separates prep and corrections, excludes pauses, and keeps exported durations on their original date.");

let state=await upload(clean);
assert(await evaluate("document.querySelector('#download-template').disabled"));
assert(!state.approve && !state.export);
assert.match(state.mismatch,/Enter a valid expected store ID and business date/);
await click("check-scope");
assert.equal(await evaluate("document.activeElement.id"),"expected-store");
await scope("","2026-12-08");
await evaluate("document.querySelector('#expected-store').focus()");
await send("Input.insertText",{text:"A".repeat(65)});
assert.equal(await evaluate("document.querySelector('#expected-store').value.length"),65);
assert(await evaluate("document.querySelector('#download-template').disabled"));
assert.match((await inspect()).mismatch,/Enter a valid expected store ID/);
assert.equal(await evaluate("document.querySelector('#expected-store').getAttribute('aria-invalid')"),"true");
await scope("DEMO-202","2026-12-08");
assert.match((await inspect()).mismatch,/Expected DEMO-202.*DEMO-101/);
assert(!(await inspect()).approve);
await click("scope-upload");
assert.equal(await evaluate("document.activeElement.id"),"upload");
await scope("DEMO-101","2026-12-07");
assert.match((await inspect()).mismatch,/2026-12-07.*2026-12-08/);
assert(!(await inspect()).approve);
await click("check-scope");
assert.equal(await evaluate("document.activeElement.id"),"expected-date");
await scope("DEMO-101","2026-12-08");
assert(await evaluate("document.querySelector('#scope-feedback').hidden"));
state=await inspect();
assert(!state.approve && !state.export);
assert.match(state.status,/Check the official archive/);
await confirmFirstApproval();
assert((await inspect()).approve);
for(const value of ["DEMO-101","2026-12-08","sample-clean.csv"])assert(state.identity.includes(value));
for(const value of ["$6,400.00","$1,920.00","30.00%","82.50 h","80.00 h","+2.50 h","CSV line 2"])assert(state.measures.includes(value));
assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('#approval-context dd'), field=>field.textContent)"),
 ["DEMO-101","2026-12-08","sample-clean.csv"]);
assert(await evaluate("Boolean(document.querySelector('#prepare-handoff').compareDocumentPosition(document.querySelector('#archive-heading')) & Node.DOCUMENT_POSITION_FOLLOWING)"));
assert.equal(await evaluate("document.querySelectorAll('#measures th[scope=row]').length"),6);
assert.match(state.issues,/over schedule/);
await note('Count checked, "ready"');
await approve();
const first=await download("export");
assert.equal(await evaluate("document.querySelector('#status').dataset.tone"),"approved");
assert.equal(first.text.split("\r\n")[0],"store_id,business_date,net_sales_usd,food_cost_usd,food_cost_percent,actual_labor_hours,scheduled_labor_hours,labor_variance_hours,manager_note,source_file,approved_at_utc,revision,report_id,replaces_report_id");
assert.match(first.text,/"DEMO-101","2026-12-08",6400.00,1920.00,30.00,82.50,80.00,2.50,"Count checked, ""ready""","sample-clean.csv","\d{4}-/);
const retainedFirst = await evaluate('readRevisions("DEMO-101","2026-12-08")');
assert.equal(retainedFirst.length,1);
assert.deepEqual(Object.keys(retainedFirst[0]).sort(),["amounts","approvedAt","fingerprint","foodCostPercent","id","number","replaces","source","sourceTrace"]);
assert.deepEqual(retainedFirst[0].sourceTrace.map(({filename,line})=>[filename,line]),
 [["sample-clean.csv",2],["sample-clean.csv",3],["sample-clean.csv",4],["sample-clean.csv",5]]);
assert.equal(retainedFirst[0].foodCostPercent,"30.00");
assert.equal(retainedFirst[0].amounts,"[6400,1920,82.5,80]");
assert.match(retainedFirst[0].fingerprint,/^[0-9a-f]{64}$/);
assert(!JSON.stringify(retainedFirst).includes("Count checked"));
const firstId = first.text.match(/,1,"([0-9a-f-]{36})",""\r?\n$/)[1];
assert.match(first.name,/closeout-DEMO-101-2026-12-08-r1-/);
await note("Revised note");
assert.deepEqual([(await inspect()).approve,(await inspect()).export],[true,false]);
await approve();
assert.match((await inspect()).status,/Approved revision 2/);
const noteUpdate = await download("export");
const noteUpdateId = noteUpdate.text.match(/,2,"([0-9a-f-]{36})","[0-9a-f-]{36}"/)[1];
assert(noteUpdate.text.includes(firstId));
await scope("DEMO-101","2026-12-07");
assert(!(await inspect()).export);
await scope("DEMO-101","2026-12-08");
assert(!(await inspect()).export);
state=await upload(clean);
assert(state.approve&&!state.export);
state=await upload(errors);
for(const value of ["duplicate net_sales","missing food_cost value","invalid actual_labor_hours value","Mixed store IDs","Mixed business dates","Missing scheduled_labor_hours row"])assert(state.issues.includes(value),value);
assert(!state.approve&&!state.export);
assert(await evaluate("document.querySelector('#manual-recovery').hidden"));
assert(await evaluate("document.querySelector('#approval-context').hidden"));
assert.equal(await evaluate("document.activeElement.id"),"review-heading");
await send("Input.dispatchKeyEvent",{type:"keyDown",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
await send("Input.dispatchKeyEvent",{type:"keyUp",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
assert.equal(await evaluate("document.activeElement.id"),"retry-import");
await send("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
await send("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
assert.equal(await evaluate("document.activeElement.id"),"upload");
console.log("Closing manager: clean upload, approved download bytes, note/input invalidation, and all six error messages pass.");

state=await dropFiles([clean]);
assert.match(state.measures,/30\.00%/);
await note("Revised note");
await approve();
assert.match((await inspect()).status,/match approved revision 2/);
state=await dropFiles([clean,errors]);
assert.match(state.issues,/Drop one CSV file at a time/);
assert(!state.approve && !state.export);
state=await dropFiles([errors]);
assert.match(state.issues,/duplicate net_sales/);
assert(!state.approve && !state.export);
console.log("Dropped CSVs use the same file and scope validation. An ambiguous multi-file drop blocks the old approval.");

await scope("DEMO-COMB","2026-12-08");
const [combineHeader,...combineRows] = base.trim().replaceAll("DEMO-101","DEMO-COMB").split(/\r?\n/);
const salesFile = await fixture("fictional-sales-cost",[combineHeader,...combineRows.slice(0,2)].join("\n"));
const laborFile = await fixture("fictional-labor",[combineHeader,...combineRows.slice(2)].join("\n"));
async function combineFiles(files) {
 await evaluate("document.querySelector('#combine-entry').open = true");
 const {root}=await send("DOM.getDocument");
 const {nodeId}=await send("DOM.querySelector",{nodeId:root.nodeId,selector:"#combine-files"});
 await send("DOM.setFileInputFiles",{files,nodeId});
 await until("!document.querySelector('#status').innerText.startsWith('Checking')");
 return inspect();
}
state = await combineFiles([salesFile,laborFile]);
assert.match(state.measures,/fictional-sales-cost\.csv · CSV line 2/);
assert.match(state.measures,/fictional-labor\.csv · CSV line 3/);
await approve();
const combinedExport = await download("export");
assert.match(combinedExport.text,/"DEMO-COMB","2026-12-08",6400.00,1920.00,30.00,82.50,80.00,2.50/);
assert(combinedExport.text.includes("Combined CSV: fictional-sales-cost.csv + fictional-labor.csv"));
const combinedHistory = await evaluate('readRevisions("DEMO-COMB","2026-12-08")');
assert.deepEqual(combinedHistory[0].sourceTrace.map(({filename,line})=>[filename,line]),
 [["fictional-sales-cost.csv",2],["fictional-sales-cost.csv",3],["fictional-labor.csv",2],["fictional-labor.csv",3]]);
const duplicateSource = await fixture("duplicated-labor",[combineHeader,...combineRows.slice(2),combineRows[0]].join("\n"));
state = await combineFiles([salesFile,duplicateSource]);
assert.match(state.issues,/duplicated-labor\.csv · line 4: duplicate net_sales/);
assert(!state.approve && !state.export);
await click("retry-import");
assert.equal(await evaluate("document.activeElement.id"),"combine-files");
const otherDateLabor = await fixture("different-date-labor",[combineHeader,...combineRows.slice(2)].join("\n").replaceAll("2026-12-08","2026-12-09"));
state = await combineFiles([salesFile,otherDateLabor]);
assert.match(state.issues,/Mixed business dates/);
assert(!state.approve && !state.export);
state = await combineFiles([salesFile]);
assert.match(state.issues,/Select exactly two/);
console.log("Combined source reports preserve file/row provenance. Duplicate, mixed-date, and single-file combinations are blocked.");

await scope("00017","2026-12-08");
const blankTemplate = await download("download-template");
assert.equal(blankTemplate.name,"closeout-template-00017-2026-12-08.csv");
const [templateHeader, ...templateRows] = blankTemplate.text.trimEnd().split("\r\n");
assert.equal(templateHeader,"store_id,business_date,metric,value");
assert.deepEqual(templateRows, ["net_sales","food_cost","actual_labor_hours","scheduled_labor_hours"]
 .map(metric=>'"00017","2026-12-08",'+metric+","));
state=await upload(path.join(downloads,blankTemplate.name));
assert.equal((state.issues.match(/missing .+ value/g)??[]).length,4);
assert(!state.approve && !state.export);
const values = ["4200.00","1260.00","69.00","70.00"];
const filledTemplate = [templateHeader,...templateRows.map((row,index)=>row+values[index])].join("\r\n");
state=await upload(await fixture("filled-template",filledTemplate));
assert.match(state.identity,/Store 00017/);
assert.match(state.measures,/30\.00%/);
await approve();
assert.match((await download("export")).text,/"00017","2026-12-08",4200.00,1260.00,30.00,69.00,70.00,-1.00/);
console.log("Blank CSV template preserves the selected store/date, blocks missing values, and works when filled.");

await scope("MANUAL-201","2026-12-08");
await evaluate("document.querySelector('#manual-entry').open = true");
async function enterAmount(metric,text){
 await evaluate(`document.querySelector('#manual-${metric}').focus();document.querySelector('#manual-${metric}').select();`);
 await send("Input.insertText",{text});
}
await enterAmount("net_sales","4000");
await enterAmount("actual_labor_hours","79.25");
await enterAmount("scheduled_labor_hours","80");
const partialDraft = await download("download-draft");
assert.equal(partialDraft.name,"closeout-draft-MANUAL-201-2026-12-08.csv");
assert.match(partialDraft.text,/food_cost,\r\n/);
assert(!partialDraft.text.includes("report_id"));
async function resumeManualDraft() {
 const {root}=await send("DOM.getDocument");
 const {nodeId}=await send("DOM.querySelector",{nodeId:root.nodeId,selector:"#load-draft"});
 await send("DOM.setFileInputFiles",{files:[path.join(downloads,partialDraft.name)],nodeId});
 return until("!document.querySelector('#load-draft').disabled && document.querySelector('#draft-status').textContent");
}
await scope("MANUAL-201","2026-12-09");
assert.match(await resumeManualDraft(),/different store or business date/);
assert.equal(await evaluate("document.querySelector('#manual-net_sales').value"),"");
await scope("MANUAL-201","2026-12-08");
assert.match(await resumeManualDraft(),/Draft loaded/);
assert.equal(await evaluate("document.querySelector('#manual-net_sales').value"),"4000");
assert.equal(await evaluate("document.querySelector('#manual-food_cost').value"),"");
assert(!(await inspect()).export);
await click("manual-submit");
await until("document.querySelector('#issues').innerText.includes('missing Food cost')");
assert(!(await inspect()).approve);
assert.equal(await evaluate("document.querySelector('#manual-food_cost').getAttribute('aria-invalid')"),"true");
assert.match(await evaluate("document.querySelector('#error-food_cost').innerText"),/Use 0 only if/);
await click("manual-return");
assert.equal(await evaluate("document.activeElement.id"),"manual-food_cost");
await enterAmount("food_cost","$1000");
await click("manual-submit");
await until("document.querySelector('#issues').innerText.includes('invalid Food cost')");
await enterAmount("food_cost","000000000000000oops");
assert.equal(await evaluate("document.querySelector('#manual-food_cost').value"),"000000000000000oops");
await click("manual-submit");
await until("document.querySelector('#issues').innerText.includes('invalid Food cost')");
await enterAmount("food_cost","1000");
assert(await evaluate("document.querySelector('#error-food_cost').hidden"));
await click("manual-submit");
await until("document.querySelector('#status').innerText.includes('Check the official archive')");
assert.match((await inspect()).measures,/25\.00%/);
await approve();
const manualFirst = await download("export");
assert.match(manualFirst.text,/"MANUAL-201","2026-12-08",4000.00,1000.00,25.00,79.25,80.00,-0.75,"","Manual entry"/);
await enterAmount("food_cost","1100");
assert.deepEqual([(await inspect()).approve,(await inspect()).export],[false,false]);
assert.match((await inspect()).status,/Review the updated manual entries/);
await click("manual-submit");
await until("document.querySelector('#status').innerText.startsWith('Ready for review')");
await approve();
assert.match((await download("export")).text,/"MANUAL-201","2026-12-08",4000.00,1100.00,27.50/);
await scope("MANUAL-201","2026-12-09");
assert.equal(await evaluate("document.querySelector('#manual-food_cost').value"),"");
state=await inspect();
assert(!state.approve && !state.export && !state.measures);
console.log("Manual draft resumes the intended scope with blanks intact; approval still requires complete, reviewed figures.");

await click("demo");
await until("!document.querySelector('#approve').disabled");
assert.match((await inspect()).identity,/Fictional demo/);
await scope("DEMO-202","2026-12-08");
const normal=await fixture("normal",base.replaceAll("DEMO-101","DEMO-202").replace("82.50","78.00"));
state=await upload(normal);
assert.match(state.measures,/-2.00 h/);
assert.equal(state.issues,"");
assert(!state.approve&&!state.export);
await approve();
assert((await inspect()).export);
await download("export");
await scope("DEMO-505","2026-12-08");
const zero=await fixture("zero",base.replaceAll("DEMO-101","DEMO-505").replace("6400.00","0.00"));
state=await upload(zero);
assert.match(state.issues,/Net sales are zero/);
assert.match(state.measures,/Unavailable/);
await approve();
assert.match((await download("export")).text,/0.00,1920.00,,82.50/);
await scope("DEMO-515","2026-12-08");
const roundingTie = base.replaceAll("DEMO-101","DEMO-515").replace("6400.00","200.00").replace("1920.00","2.01");
state = await upload(await fixture("rounding-tie",roundingTie));
assert.match(state.measures,/1\.01%/);
await approve();
const rounded = await download("export");
assert.match(rounded.text,/200.00,2.01,1.01,82.50/);
const legacyId = await evaluate(`withRevisionHistory("DEMO-515","2026-12-08","readwrite", history => {
 const first = history[0];
 delete first.foodCostPercent;
 return {created:true, id:first.id};
}).then(result => result.id)`);
state = await upload(await fixture("rounding-legacy-reimport",roundingTie));
assert.match(state.revision,/Food cost percentage: 1\.00% → 1\.01%/);
assert(!state.export);
await approve();
const roundingReplacement = await download("export");
assert.match(roundingReplacement.name,/-r2-/);
assert(roundingReplacement.text.trimEnd().endsWith(',"'+legacyId+'"'));
console.log("Food cost rounds a half-cent percentage boundary consistently and updates legacy output only in a linked replacement.");
console.log("General manager: under schedule, over schedule, invalid report, and zero-sales review/export pass.");

await scope("DEMO-303","2026-12-08");
const incomplete=await fixture("incomplete",base.replaceAll("DEMO-101","DEMO-303").replace(/^.*food_cost.*\r?\n/m,""));
state=await upload(incomplete);
assert.match(state.identity,/DEMO-303/);
assert.match(state.issues,/Missing food_cost row/);
assert(!state.approve&&!state.export);
assert(await evaluate("!document.querySelector('#manual-recovery').hidden"));
await scope("DEMO-303","2026-12-09");
assert(await evaluate("document.querySelector('#manual-recovery').hidden"));
await scope("DEMO-303","2026-12-08");
await click("repair-source");
assert.equal(await evaluate("document.activeElement.id"),"manual-food_cost");
assert.equal(await evaluate("document.querySelector('#manual-net_sales').value"),"6400.00");
assert.equal(await evaluate("document.querySelector('#manual-food_cost').value"),"");
assert(!(await inspect()).export);
await enterAmount("food_cost","2000");
await click("manual-submit");
await until("document.querySelector('#status').innerText.includes('Check the official archive')");
assert.match((await inspect()).measures,/31\.25%/);
await approve();
assert.match((await download("export")).text,/"DEMO-303","2026-12-08",6400.00,2000.00,31.25/);
console.log("A partial CSV for the expected close carries valid figures into manual review and leaves missing figures blank.");
await scope("DEMO-101","2026-12-08");
const corrected=path.join(out,"sample-corrected.csv");
state=await upload(corrected);
assert.match(state.measures,/29.00%/);
assert.match(state.revision,/revision 2/);
assert.match(state.revision,/\$1,920\.00 → \$1,856\.00/);
await note("Corrected food cost after source review");
await approve();
const second=await download("export");
assert.notEqual(first.name,second.name);
assert.match(second.text,/1856.00,29.00.*Corrected food cost/);
assert.equal(first.text,await fs.readFile(path.join(downloads,first.name),"utf8"));
const correctedId = second.text.match(/,3,"([0-9a-f-]{36})","[0-9a-f-]{36}"/)[1];
await evaluate("window.print = () => { window.closeoutPrintRequested = true; }");
await click("print-approved");
await until("window.closeoutPrintRequested");
assert(await evaluate("getComputedStyle(document.querySelector('#printed-close')).display === 'none'"));
await send("Emulation.setEmulatedMedia",{media:"print"});
assert(await evaluate("getComputedStyle(document.querySelector('main')).display === 'none'"));
const printText = await evaluate("document.querySelector('#printed-close').innerText");
for (const part of ["DEMO-101","2026-12-08","29.00%","$1,856.00",correctedId,noteUpdateId,"Corrected food cost after source review"]) {
 assert(printText.includes(part),part);
}
const pdf = await send("Page.printToPDF",{preferCSSPageSize:true});
assert.equal(Buffer.from(pdf.data,"base64").toString("ascii",0,5),"%PDF-");
await evaluate("window.dispatchEvent(new Event('afterprint'))");
assert(await evaluate("document.querySelector('#printed-close').hidden && !document.querySelector('#print-note').textContent"));
assert(await evaluate("getComputedStyle(document.querySelector('#print-instruction')).display === 'block'"));
await send("Emulation.setEmulatedMedia",{media:""});
console.log("Print view contains the corrected figures and both revision IDs, hides working controls, and clears after printing.");
assert(second.text.includes(noteUpdateId));
assert.match(second.name,/closeout-DEMO-101-2026-12-08-r3-/);
assert.match(second.text,/"DEMO-101","2026-12-08",6400.00,1856.00,29.00,82.50,80.00,2.50/);
const currentPath = path.join(downloads,second.name);
assert.match(await verifyFile(currentPath),/matches current local revision 3/);
assert.match(await verifyFile(path.join(downloads,first.name)),/superseded revision 1.*revision 3/);
const changedExport = await fixture("changed-export",second.text.replace("1856.00","1857.00"));
assert.match(await verifyFile(changedExport),/file differs in these fields: Food cost \(USD\)\./);
const changedNote = await fixture("changed-note",second.text.replace("Corrected food cost","Confirmed food cost"));
const noteMessage = await verifyFile(changedNote);
assert.match(noteMessage,/file differs in these fields: Manager note\./);
assert(!noteMessage.includes("Confirmed food cost"));
const changedSourceAndHours = await fixture("changed-source-hours",second.text.replace("82.50","82.00").replace("sample-corrected.csv","other.csv"));
assert.match(await verifyFile(changedSourceAndHours),/file differs in these fields: Actual labor \(hours\), Source\./);
assert.match(await verifyFile(clean),/approved closeout format/);
await scope("DEMO-202","2026-12-08");
assert.match(await verifyFile(currentPath),/different store\./);
await scope("DEMO-101","2026-12-09");
assert.match(await verifyFile(currentPath),/different business date\./);
console.log("Verify downloaded CSV identifies current, superseded, changed, wrong-scope and invalid-format files.");
await send("Page.reload");
await until("document.readyState === 'complete' && document.querySelector('#status').innerText === 'Import a complete report to approve it.'");
await scope("DEMO-101","2026-12-08");
assert.match((await inspect()).revision,/revision 3/);
assert(await evaluate("document.querySelector('#archive-totals').hidden"));
async function selectArchivedRevision(id) {
 return evaluate(`(() => {
   document.querySelector("#revision-history").open = true;
   const picker = document.querySelector("#archive-revision");
   picker.value = ${JSON.stringify(id)};
   picker.dispatchEvent(new Event("change",{bubbles:true}));
   return Array.from(document.querySelectorAll("#archive-totals dd"), item=>item.textContent);
 })()`);
}
assert.deepEqual(await selectArchivedRevision(firstId),["$6,400.00","$1,920.00","30.00%","82.50 h","80.00 h","+2.50 h"]);
assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('#archive-source-rows dd'), item=>item.textContent)"),
 ["sample-clean.csv · CSV line 2","sample-clean.csv · CSV line 3","sample-clean.csv · CSV line 4","sample-clean.csv · CSV line 5"]);
assert.deepEqual(await evaluate("Array.from(document.querySelector('#archive-changes').rows, row=>Array.from(row.cells, cell=>cell.textContent))"),
 [["Food cost (USD)","$1,920.00","$1,856.00"],["Food cost (% of net sales)","30.00%","29.00%"]]);
assert.match(await evaluate("document.querySelector('#archive-comparison-note').textContent"),/manager note changed/);
assert.deepEqual(await selectArchivedRevision(correctedId),["$6,400.00","$1,856.00","29.00%","82.50 h","80.00 h","+2.50 h"]);
assert(await evaluate("document.querySelector('#archive-comparison').hidden"));
assert(!(await inspect()).export);
await scope("DEMO-202","2026-12-08");
assert(await evaluate("document.querySelector('#archive-totals').hidden"));
await scope("DEMO-101","2026-12-08");
console.log("Read-only archive shows exact figures for older and current revisions after reload, with no export enabled.");
state=await upload(clean);
assert(!state.approve && !state.export);
assert(await evaluate("!document.querySelector('#restore-warning').hidden"));
await click("restore");
assert((await inspect()).approve);
const correctedText = await fs.readFile(corrected,"utf8");
const [header, ...rows] = correctedText.replace(/^\uFEFF/,"").trim().split(/\r?\n/);
const equivalentRows = rows.reverse().map(row=>row.replace("1856.00","1856"));
const duplicate = await fixture("renamed-reordered", [header, ...equivalentRows].join("\n"));
state=await upload(duplicate);
assert(state.approve && !state.export);
assert.match(state.revision,/imported totals match/);
await note("Corrected food cost after source review");
await approve();
assert.match((await inspect()).status,/match approved revision 3/);
await fs.unlink(path.join(downloads,second.name));
assert.deepEqual(await download("export"),second);
assert.match(correctedId,/^[0-9a-f-]{36}$/);
console.log("District: store/date guard, linked replacements, reload persistence, duplicate re-export, and superseded figures guard pass.");

const crewIssue=await fixture("missing-count",base.replace("1920.00",""));
state=await upload(crewIssue);
assert.match(state.issues,/Line 3: missing food_cost/);
assert(!state.approve);
await upload(corrected);
assert((await inspect()).approve);
console.log("Crew/shift lead: simulated missing count upstream; manager upload blocked before and eligible after upstream correction.");
const schemaBad=await fixture("invalid-date",base.replaceAll("2026-12-08","2026-02-30"));
assert.match((await upload(schemaBad)).issues,/real date/);
const quoteBad=await fixture("invalid-quotes",base.replace(",1920.00",',"1920.00'));
assert.match((await upload(quoteBad)).issues,/unclosed quoted/);
await scope("DEMO-606","2026-12-08");
const quoted=await fixture("quoted",base.replaceAll("DEMO-101","DEMO-606").replace("1920.00",'"1920.00"'));
assert.match((await upload(quoted)).measures,/30.00%/);
await note("=1+1");
await approve();
assert.match((await download("export")).text,/"'=1\+1"/);
for(const filename of ["sample-clean.csv","sample-corrected.csv","sample-errors.csv"]){
 const old=await fs.readdir(downloads);
 await evaluate("document.querySelector('a[href="+JSON.stringify(filename)+"]').click()");
 for(let i=0;i<100;i++){
   if((await fs.readdir(downloads)).includes(filename))break;
   await delay(50);
 }
 assert(!(old.includes(filename)));
 assert.deepEqual(await fs.readFile(path.join(downloads,filename)),await fs.readFile(path.join(out,filename)));
}
for (const [width,height,mobile] of [[1366,768,false],[768,1024,true],[390,844,true]]) {
 await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile,hasTouch:mobile});
 assert(await evaluate("document.documentElement.scrollWidth <= innerWidth"), "Page fits " + width + " px");
 assert(await evaluate("!document.querySelector('#review-next').hidden"));
}
await send("Emulation.clearDeviceMetricsOverride");
console.log("Additional checks: keyboard recovery, next action, sample links, CSV quoting, and laptop/tablet/phone widths pass.");

const badFiles = [
 ["oversized",Buffer.alloc(1024*1024+1,0x61),/File exceeds 1 MB/],
 ["large-field",base.replace("1920.00","9".repeat(257)),/Line 3: a CSV field exceeds 256 characters/],
 ["many-rows",base.trim()+"\n"+("DEMO-101,2026-12-08,net_sales,6400.00\n").repeat(30),/Too many CSV records/],
 ["extra-column",base.replace("1920.00","1920.00,extra"),/expected 4 columns/],
 ["bad-header",base.replace("store_id,business_date","business_date,store_id"),/Use the header/],
 ["control-character",base.replace("1920.00","1920\u0000.00"),/unsupported control characters/],
 ["invalid-utf8",Buffer.concat([Buffer.from(base),Buffer.from([0xc3,0x28])]),/not valid UTF-8/],
];
await scope("DEMO-101","2026-12-08");
for (const [name,bytes,message] of badFiles) {
 state=await upload(await fixture(name,bytes));
 assert.match(state.issues,message,name);
 assert(!state.approve && !state.export,name);
}
const literalName = '+<em data-closeout-demo="literal">file</em>.csv';
await scope("DEMO-808","2026-12-08");
await evaluate(`(() => {
 const transfer = new DataTransfer();
 transfer.items.add(new File([${JSON.stringify(base.replaceAll("DEMO-101","DEMO-808"))}], ${JSON.stringify(literalName)}));
 const field = document.querySelector("#upload");
 field.files = transfer.files;
 field.dispatchEvent(new Event("change",{bubbles:true}));
})()`);
await until("document.querySelector('#status').innerText.includes('Check the official archive')");
assert((await inspect()).identity.includes(literalName));
assert(!(await evaluate("Boolean(document.querySelector('[data-closeout-demo]'))")));
await note("a".repeat(501));
await confirmFirstApproval();
assert.equal(await evaluate("document.querySelector('#note').value.length"),501);
assert.match((await inspect()).status,/Shorten the manager note/);
assert(!(await inspect()).approve);
await evaluate(`(() => {
 const note = document.querySelector("#note");
 note.value = "Checked" + String.fromCharCode(7);
 note.dispatchEvent(new Event("input",{bubbles:true}));
})()`);
assert.match((await inspect()).status,/Remove unsupported characters/);
assert(!(await inspect()).approve);
await note("\u200B ＝1+1");
await approve();
const safeExport = await download("export");
assert(safeExport.text.includes("\"'\u200B ＝1+1\""));
assert(safeExport.text.includes(',"\'+' + literalName.slice(1).replaceAll('"','""') + '",'));
assert.match(safeExport.text,/net_sales_usd,food_cost_usd,food_cost_percent/);
assert.match(await verifyFile(path.join(downloads,safeExport.name)),/matches current local revision 1/);
await note("😀".repeat(500));
assert.equal(await evaluate("document.querySelector('#note-count').textContent"),"500 / 500 characters");
await approve();
const unicodeExport = await download("export");
assert.match(await verifyFile(path.join(downloads,unicodeExport.name)),/matches current local revision 2/);
console.log("CSV boundaries, UTF-8, literal filename display, note length, and spreadsheet-safe note and filename pass.");
await runFictionalReconciliation({scope, fixture, upload, approve, download, click, inspect, note, evaluate, until});
await scope("DEMO-RECON","");
await click("find-recent");
await until("!document.querySelector('#recent-label').hidden");
assert.deepEqual(await evaluate("Array.from(document.querySelector('#recent-date').options, option=>option.value)"),
 ["","2026-12-04","2026-12-03","2026-12-02","2026-12-01"]);
assert.equal(await evaluate("document.activeElement.id"),"recent-date");
await evaluate("document.querySelector('#download-register').closest('details').open = true");
const register = await download("download-register");
assert.equal(register.name,"closeout-approval-register-DEMO-RECON.csv");
const [registerHeader, ...registerRows] = register.text.trimEnd().split("\r\n");
assert.equal(registerHeader,"store_id,business_date,revision,report_id,replaces_report_id,approved_at_utc");
assert.deepEqual(registerRows.map(row=>row.split(",").slice(0,3)),
 [['"DEMO-RECON"','"2026-12-04"',"1"],['"DEMO-RECON"','"2026-12-03"',"2"],['"DEMO-RECON"','"2026-12-02"',"1"],['"DEMO-RECON"','"2026-12-01"',"1"]]);
const lastClose = await evaluate('readRevisions("DEMO-RECON","2026-12-03")');
assert(registerRows[1].includes(lastClose[1].id) && registerRows[1].includes(lastClose[0].id));
assert(!register.text.includes("Fictional inventory") && !register.text.includes("1938.00"));
await evaluate(`(() => {
 const picker=document.querySelector("#recent-date");
 picker.value="2026-12-03";
 picker.dispatchEvent(new Event("change",{bubbles:true}));
})()`);
await until("document.querySelector('#revision').innerText.includes('revision 2')");
assert.equal(await evaluate("document.querySelector('#expected-date').value"),"2026-12-03");
assert(!(await inspect()).export);
await scope("DEMO-NO-HISTORY","");
assert(await evaluate("document.querySelector('#recent-label').hidden"));
await click("find-recent");
await until("document.querySelector('#recent-status').innerText.includes('No approved dates')");
await click("download-register");
await until("document.querySelector('#register-status').innerText.includes('No local approvals found')");
assert(!(await inspect()).export);
console.log("Recent local dates stay store-scoped, newest first, and open the existing history without enabling export.");
console.log("The approval register exports only latest IDs and timestamps for its selected store.");
const concurrent = await fixture("concurrent",base.replaceAll("DEMO-101","DEMO-707"));
await scope("DEMO-707","2026-12-08");
await upload(concurrent);
await approve();
const concurrentFirst = await download("export");
const otherTarget = await send("Target.createTarget",{url:"about:blank"});
const openPages = await (await fetch(endpoint+"/json/list")).json();
const otherTab = await connect(openPages.find(page=>page.id===otherTarget.targetId));
send = otherTab;
await loadOfflineApp();
await scope("DEMO-707","2026-12-08");
await upload(concurrent);
send = mainTab;
await note("Corrected in the first tab");
await approve();
send = otherTab;
await until("!document.querySelector('#history-alert').hidden");
assert.match((await inspect()).revision,/Last reviewed approval.*revision 1/);
await note("This tab still has revision 1");
await click("approve");
await until("document.querySelector('#status').innerText.includes('changed in another tab')");
assert(!(await inspect()).export);
assert.match((await inspect()).revision,/revision 2/);
await approve();
send = mainTab;
const beforeStale = await fs.readdir(downloads);
await click("export");
await until("document.querySelector('#status').innerText.includes('no longer current')");
assert(!(await inspect()).export);
assert.match((await inspect()).revision,/revision 3/);
assert.deepEqual(await fs.readdir(downloads),beforeStale);
assert(beforeStale.includes(concurrentFirst.name));
console.log("Two tabs: stale approval attempt requires review; superseded approved snapshot cannot download.");

send = otherTab;
await evaluate("document.querySelector('#revision-history').open = true");
await click("refresh-history");
await until("document.querySelector('#status').innerText.includes('No change found')");
assert((await inspect()).export);
send = mainTab;
await note("New handoff after comparing revisions");
await approve();
send = otherTab;
await until("!document.querySelector('#history-alert').hidden");
await click("review-newer");
await until("document.querySelector('#status').innerText.includes('Local history changed')");
assert(await evaluate("document.querySelector('#history-alert').hidden"));
assert(!(await inspect()).export);
assert.match((await inspect()).revision,/revision 4/);
assert.equal(await evaluate("document.querySelector('#note').value"),"This tab still has revision 1");
console.log("Refreshing the history on the same scope spots newer approvals before handoff and preserves the working note.");
send = mainTab;
await click("prepare-handoff");
await until("!document.querySelector('#handoff').hidden");
send = otherTab;
await note("Replacement approved after the first handoff draft");
await approve();
send = mainTab;
await until("!document.querySelector('#history-alert').hidden");
assert(await evaluate("document.querySelector('#handoff').hidden && document.querySelector('#handoff-message').value === ''"));
await click("prepare-handoff");
await until("document.querySelector('#status').innerText.includes('no longer current')");
assert(!(await inspect()).export);
assert(await evaluate("document.querySelector('#handoff').hidden && document.querySelector('#handoff-message').value === ''"));
console.log("Admin handoff checks the current revision before preparing IDs and clears a superseded draft.");

const simultaneous = await fixture("simultaneous",base.replaceAll("DEMO-101","DEMO-909"));
for (const tab of [mainTab,otherTab]) {
 send = tab;
 await scope("DEMO-909","2026-12-08");
 await upload(simultaneous);
 await confirmFirstApproval();
}
await Promise.all([mainTab,otherTab].map(tab=>tab("Runtime.evaluate",{expression:"document.querySelector('#approve').click()"})));
const tabStates = [];
for (const tab of [mainTab,otherTab]) {
 send = tab;
 await until("!document.querySelector('#status').innerText.startsWith('Checking')");
 tabStates.push(await inspect());
}
assert.equal(tabStates.filter(tab=>tab.export).length,1);
assert.match(tabStates.find(tab=>!tab.export).status,/changed in another tab/);
assert.equal((await evaluate('readRevisions("DEMO-909","2026-12-08")')).length,1);
send = mainTab;
console.log("Simultaneous approval in two tabs creates one first revision and requires the losing tab to review it.");

const browser = await connect(await (await fetch(endpoint+"/json/version")).json());
closeBrowser = () => browser("Browser.close");
await scope("DEMO-101","2026-12-08");
await evaluate("document.querySelector('#history-backup').open = true");
const backup = await download("backup-download",".json");
assert.equal(backup.name,"closeout-history-DEMO-101-2026-12-08.json");
const backupData = JSON.parse(backup.text);
assert.equal(backupData.revisions.at(-1).id,correctedId);
assert(!backup.text.includes("Corrected food cost after source review"));
const {browserContextId} = await browser("Target.createBrowserContext");
const {targetId: freshTarget} = await browser("Target.createTarget", {
 url:"about:blank",
 browserContextId,
});
const contextPages = await (await fetch(endpoint+"/json/list")).json();
send = await connect(contextPages.find(page=>page.id===freshTarget));
await loadOfflineApp();
await scope("DEMO-101","2026-12-08");
state=await upload(corrected);
assert.match(state.status,/Check the official archive/);
assert(!state.approve && !state.export);
assert.equal(state.revision,"");
assert.match(await verifyFile(currentPath),/not in this browser’s approval history/);
await evaluate("document.querySelector('#history-backup').open = true");
assert(await evaluate("document.querySelector('#backup-restore').disabled"));
async function restoreFile(file){
 await click("restore-confirm");
 const {root}=await send("DOM.getDocument");
 const {nodeId}=await send("DOM.querySelector",{nodeId:root.nodeId,selector:"#backup-restore"});
 await send("DOM.setFileInputFiles",{files:[file],nodeId});
 return until("!document.querySelector('#restore-confirm').disabled || document.querySelector('#backup-status').textContent.includes('restored')");
}
await scope("DEMO-101","2026-12-07");
await restoreFile(path.join(downloads,backup.name));
assert.match(await evaluate("document.querySelector('#backup-status').textContent"),/different store or business date/);
await scope("DEMO-101","2026-12-08");
const malformedBackup = await fixture("malformed-history","{");
await restoreFile(malformedBackup);
assert.match(await evaluate("document.querySelector('#backup-status').textContent"),/valid closeout history backup/);
for (const [name, update, message] of [
 ["incorrect-percentage", {foodCostPercent:"30.00"}, /stored food cost percentage does not agree/],
 ["sub-cent-amount", {amounts:"[6400,1856.001,82.5,80]"}, /Invalid local revision amounts/],
 ["normalized-invalid-date", {approvedAt:"2026-02-30T10:35:00.000Z"}, /Invalid local revision timestamp/],
]) {
 const editedBackup = JSON.parse(backup.text);
 Object.assign(editedBackup.revisions.at(-1),update);
 await scope("DEMO-101","2026-12-08");
 await restoreFile(await fixture(name,JSON.stringify(editedBackup)));
 assert.match(await evaluate("document.querySelector('#backup-status').textContent"),message);
 assert.equal((await inspect()).revision,"");
}
await scope("DEMO-101","2026-12-08");
await restoreFile(path.join(downloads,backup.name));
assert.match((await inspect()).revision,/revision 3/);
assert(!(await inspect()).export);
assert(await evaluate("document.querySelector('#restore-confirm').disabled"));
assert.deepEqual(await evaluate('restoreRevisionBackup("DEMO-101","2026-12-08",[])'),{created:false});
assert.match(await verifyFile(currentPath),/matches current local revision 3/);
await selectArchivedRevision(correctedId);
assert.match(await evaluate("document.querySelector('#archive-source-rows').textContent"),/sample-corrected\.csv · CSV line 3/);
await browser("Target.disposeBrowserContext",{browserContextId});
send = mainTab;
console.log("A fresh browser requires an archive check. A same-scope backup restores verification, rejects bad files, and cannot overwrite history.");

await scope("DEMO-101","2026-12-08");
await upload(corrected);
await note("Corrected food cost after source review");
await approve();
await click("clear-close");
assert.deepEqual(await evaluate("['expected-store','expected-date','upload','note'].map(id=>document.getElementById(id).value)"),["","","",""]);
state=await inspect();
assert(!state.approve && !state.export);
assert.equal(state.measures,"");
assert.equal(state.revision,"");
await scope("DEMO-101","2026-12-08");
assert.match((await inspect()).revision,/revision 3/);
await upload(corrected);
await note("Corrected food cost after source review");
await approve();
await evaluate(`new Promise((resolve, reject) => {
 const request = indexedDB.deleteDatabase("restaurant-closeout");
 request.onsuccess = resolve;
 request.onerror = () => reject(request.error);
 request.onblocked = () => reject(new Error("Browser could not clear test history"));
})`);
await click("export");
await until("document.querySelector('#status').innerText.includes('no longer has the approval history')");
assert.deepEqual([(await inspect()).approve,(await inspect()).export],[false,false]);
await send("Page.enable");
await send("Page.reload");
await until("document.readyState === 'complete' && document.querySelector('#status').innerText === 'Import a complete report to approve it.'");
await click("demo");
await until("document.querySelector('#status').innerText.includes('Check the official archive')");
assert.deepEqual([(await inspect()).approve,(await inspect()).export],[false,false]);
console.log("Clearing the working screen preserves history; cleared browser storage blocks stale exports and requires the archive check after reload.");
await evaluate(`(async () => {
 const database = await openRevisionDatabase();
 await new Promise((resolve, reject) => {
   const transaction = database.transaction("approved-revisions","readwrite");
   transaction.objectStore("approved-revisions").put([{ number: 9 }], '["DEMO-101","2026-12-08"]');
   transaction.oncomplete = resolve;
   transaction.onabort = () => reject(transaction.error);
 });
})()`);
await click("demo");
await until("document.querySelector('#status').innerText.includes('Local revision history is unavailable')");
assert.deepEqual([(await inspect()).approve,(await inspect()).export],[false,false]);
console.log("Malformed local history blocks approval and directs the closer to the existing process.");

await send("Page.enable");
await send("Page.addScriptToEvaluateOnNewDocument",{source:"window.closeoutStorageDeniedForTest = true; IDBFactory.prototype.open = () => { throw new Error('Storage denied for test'); };"});
await send("Page.reload");
await until("document.readyState === 'complete' && document.querySelector('#status').innerText === 'Import a complete report to approve it.'");
await click("demo");
await until("document.querySelector('#status').innerText.includes('Local revision history is unavailable')");
assert(await evaluate("window.closeoutStorageDeniedForTest"));
assert.deepEqual([(await inspect()).approve,(await inspect()).export],[false,false]);
console.log("Storage denial: approval and export stay blocked with an existing-process fallback.");
const connectionPolicy = await evaluate(`new Promise(resolve => {
 const timeout = setTimeout(() => resolve("no policy event"), 1000);
 document.addEventListener("securitypolicyviolation", event => {
   clearTimeout(timeout);
   resolve(event.effectiveDirective);
 }, {once:true});
 fetch(location.href).catch(() => {});
})`);
assert.equal(connectionPolicy,"connect-src");
assert(requests.includes("file:"));
assert.deepEqual([...new Set(requests.filter(protocol=>!["file:","blob:","data:"].includes(protocol)))],[]);
assert.deepEqual(pageConsoleCalls,[]);
assert.equal(await evaluate("navigator.onLine"),false);
console.log("All browser contexts ran offline. Observed only local file/blob/data activity and no page console calls.");
passed = true;
} finally {
 if (closeBrowser) void closeBrowser().catch(()=>{});
 if (!closeBrowser || !(await Promise.race([chromeClosed,delay(1500,false,{ref:false})]))) {
  chrome.kill();
  await Promise.race([chromeClosed,delay(1500,false,{ref:false})]);
 }
 ws?.forEach(socket=>socket.close());
 if (passed && process.env.CLOSEOUT_KEEP_ARTIFACTS !== "1") {
  try {
   const resolvedRun = await fs.realpath(run);
   if (resolvedRun !== run || path.dirname(resolvedRun) !== temporaryRoot || !path.basename(resolvedRun).startsWith("closeout-browser-")) {
    throw new Error("Unexpected test directory path");
   }
   await fs.rm(resolvedRun,{recursive:true,maxRetries:5,retryDelay:150});
   console.log("Removed temporary test workspace.");
  } catch (error) {
   console.warn("Cleanup skipped. Temporary test workspace is at " + run + " (" + error.message + ")");
  }
 } else {
  console.log("Kept temporary test workspace:",run);
 }
}
