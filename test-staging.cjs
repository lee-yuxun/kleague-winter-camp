const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process'),vm=require('node:vm');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'camp-test-'));
const db=path.join(dir,'test-roster.json'), base='http://127.0.0.1:8786';
const html=fs.readFileSync('index.html','utf8');
let svc;
async function start(){
 svc=cp.spawn(process.execPath,['staging.cjs'],{env:{...process.env,CAMP_TEST_DB:db,CAMP_TEST_INJECT:fs.existsSync(db)?'no':'yes'}});
 for(let i=0;i<50;i++){try{if((await fetch(base)).ok)return;}catch{}await new Promise(r=>setTimeout(r,100));}
 throw Error('staging did not start');
}
async function stop(){if(svc&&svc.exitCode===null)await new Promise(resolve=>{svc.once('exit',resolve);svc.kill();});}
const makeNode=(value='')=>({value,disabled:false,hidden:true,textContent:'',classList:new Set(['hidden']),focus(){},addEventListener(){}});
function formVM(notes, failBeforeSave=false, endpoint='/api/register', storage=new Map()){
 const fields=Object.fromEntries(['registrationForm','submitBtn','registrationStatus','successModal','summaryOutput','registrationReview','reviewHeading','reviewSummary','submitLabel','editRegistrationBtn'].map(n=>[n,makeNode()]));
 Object.assign(fields,Object.fromEntries(Object.entries({studentCount:'2',parentName:'測試家長',parentPhone:'0900000000',parentLine:'test-only',notes}).map(([k,v])=>[k,makeNode(v)])));
 fields.successModal.classList.remove=fields.successModal.classList.delete.bind(fields.successModal.classList);
 const listeners={};
 const students={};
 for(let i=1;i<=2;i++){
   students['studentName_'+i]=makeNode('假資料學員'+i);
   students['studentGrade_'+i]=makeNode('測試國小五年級');
   students['studentDiet_'+i]=makeNode('葷食');
   students['studentMember_'+i]={...makeNode(),checked:i===2};
 }
 Object.assign(fields.registrationForm,{querySelector:s=>students[s.split('"')[1]],querySelectorAll:()=>Object.values(students),addEventListener:(event,f)=>{listeners[event]=f;},reportValidity:()=>true,reset(){}});
 const get=async()=> endpoint ? (await (await fetch(base)).text()).match(/<script type="module">([\s\S]*?)<\/script>/)[1] : html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
 let lastBody;
 return {
   fields,students,
   lastBody:()=>lastBody,
   async load(){
     const script=await get();
     // Execute the actual generated page's submission handler, stubbing DOM and presentation only.
     const start=script.indexOf('    const BASE_FEE');
     assert.ok(start>=0);
     vm.runInNewContext(script.slice(start),{
       document:{getElementById:id=>fields[id]},window:{updatePriceCalculation(){}},
       renderStudentFields(){},crypto,AbortSignal,
       sessionStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
       fetch:(url,data)=>{lastBody=data.body;return failBeforeSave?Promise.resolve(new Response('',{status:503})):fetch(base+url,data);}
     });
   },
   click:()=>listeners.submit({preventDefault(){}}),
   input:()=>listeners.input(),
 };
}
const roster=()=>JSON.parse(fs.readFileSync(db)).slice(1);
(async()=>{
 await start();
 const offline=formVM('',false,'');offline.fields.submitBtn.disabled=true;await offline.load();await offline.click();
 assert.equal(offline.lastBody(),undefined);assert.equal(offline.fields.submitBtn.disabled,true);
 const storage=new Map();
 const two=formVM('測試：回應中斷',false,'/api/register',storage);await two.load();await two.click();
 assert.match(two.fields.reviewSummary.textContent,/8,250/);
 assert.match(two.fields.reviewSummary.textContent,/假資料學員2/);
 assert.equal(two.lastBody(),undefined);assert.equal(storage.size,0);assert.equal(fs.existsSync(db),false);
 two.fields.parentName.value='更新後測試家長';two.input();
 assert.equal(two.fields.registrationReview.hidden,true);
 await two.click();assert.match(two.fields.reviewSummary.textContent,/更新後測試家長/);
 assert.equal(two.lastBody(),undefined);await two.click();
 console.log('PASS: review does not submit; edits require fresh review');
 assert.match(two.fields.registrationStatus.textContent,/無法確認/);assert.equal(two.fields.successModal.classList.has('hidden'),true);
 assert.equal(two.students.studentName_2.value,'假資料學員2');
 const saved=roster();assert.equal(saved.length,2);assert.equal(saved[0][1],saved[1][1]);assert.notEqual(saved[0][0],saved[1][0]);
 assert.deepEqual(saved.map(r=>[r[3],r[8],r[10]]),[['假資料學員1','0900000000',4000],['假資料學員2','0900000000',4250]]);
 const firstId=JSON.parse(two.lastBody()).requestId;
 assert.deepEqual([...storage.values()],[firstId]);
 two.fields.notes.value='changed in the same page';
 await two.click();
 assert.match(two.fields.registrationStatus.textContent,/恢復原內容/);
 const reload=formVM('重整後輸入不同內容',false,'/api/register',storage);
 await reload.load();assert.match(reload.fields.registrationStatus.textContent,/上次送出結果尚未確認/);
 await reload.click();assert.equal(reload.lastBody(),undefined);await reload.click();assert.equal(JSON.parse(reload.lastBody()).requestId,firstId);
 assert.match(reload.fields.registrationStatus.textContent,/無法確認這次填寫/);
 assert.equal(reload.fields.successModal.classList.has('hidden'),true);
 assert.deepEqual([...storage.values()],[firstId]);assert.deepEqual(roster(),saved);
 reload.fields.notes.value='測試：回應中斷';reload.fields.parentName.value='更新後測試家長';reload.input();
 await reload.click();await reload.click();assert.equal(JSON.parse(reload.lastBody()).requestId,firstId);
 assert.match(reload.fields.summaryOutput.textContent,/8,250/);
 assert.equal(reload.fields.successModal.classList.has('hidden'),false);
 assert.deepEqual(roster(),saved);assert.equal(storage.size,0);
 console.log('PASS: lost response + same-tab reload; changed input blocked; original input gets one order and two existing rows');
 await stop();await start();
 const receipt=await (await fetch(base+'/api/register',{method:'POST',body:two.lastBody()})).json();
 assert.deepEqual(receipt.rowIds,saved.map(r=>r[0])); assert.deepEqual(roster(),saved);
 const altered={...JSON.parse(two.lastBody()),notes:'changed'};
 assert.equal((await (await fetch(base+'/api/register',{method:'POST',body:JSON.stringify(altered)})).json()).ok,false);
 console.log('PASS: restart preserves exactly two rows; same ID plus changed data does not confirm');
 const unavailable=formVM('',true);await unavailable.load();await unavailable.click();await unavailable.click();
 assert.match(unavailable.fields.registrationStatus.textContent,/無法確認/);assert.equal(unavailable.fields.successModal.classList.has('hidden'),true);assert.deepEqual(roster(),saved);
 const disabledStorage=new Map();
 disabledStorage.set=()=>{throw Error('storage blocked');};
 const blocked=formVM('',false,'/api/register',disabledStorage);await blocked.load();await blocked.click();await blocked.click();
 assert.equal(blocked.lastBody(),undefined);
 assert.match(blocked.fields.registrationStatus.textContent,/資料尚未送出/);
 assert.deepEqual(roster(),saved);
 console.log('PASS: missing configuration, HTTP 503 or blocked browser storage never reports success');
 const sendGroup=async (count, requestId=crypto.randomUUID())=>{
   const data={...JSON.parse(two.lastBody()),requestId,notes:'容量測試'};
   data.students=Array.from({length:count},(_,i)=>({...data.students[0],studentName:'測試學員'+i}));
   return (await fetch(base+'/api/register',{method:'POST',body:JSON.stringify(data)})).json();
 };
 for (let i=0;i<6;i++) assert.equal((await sendGroup(4)).ok,true);
 assert.equal((await sendGroup(2)).ok,true);
 assert.equal(roster().length,28);
 assert.equal((await sendGroup(3)).code,'full');assert.equal(roster().length,28);
 const lastRequest=crypto.randomUUID(), last=await sendGroup(2,lastRequest);
 assert.equal(last.ok,true);assert.equal(roster().length,30);
 assert.equal((await sendGroup(1)).code,'full');
 assert.deepEqual(await sendGroup(2,lastRequest),last);
 assert.equal(roster().length,30);
 assert.equal((await sendGroup(5)).code,'invalid');
 console.log('PASS: 28 + 3 rejected atomically; 28 + 2 reaches 30; full and retry handled; per-submission cap remains 4');
})().finally(async()=>{await stop();fs.rmSync(dir,{recursive:true,force:true});}).catch(e=>{console.error(e);process.exitCode=1;});
