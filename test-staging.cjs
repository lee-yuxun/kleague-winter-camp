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
const makeNode=(value='')=>({value,disabled:false,textContent:'',classList:new Set(['hidden'])});
function formVM(notes, failBeforeSave=false, endpoint='/api/register'){
 const fields=Object.fromEntries(['registrationForm','submitBtn','registrationStatus','successModal','summaryOutput'].map(n=>[n,makeNode()]));
 Object.assign(fields,Object.fromEntries(Object.entries({studentCount:'2',parentName:'測試家長',parentPhone:'0900000000',parentLine:'test-only',notes}).map(([k,v])=>[k,makeNode(v)])));
 fields.successModal.classList.remove=fields.successModal.classList.delete.bind(fields.successModal.classList);
 let submit;
 const students={};
 for(let i=1;i<=2;i++){
   students['studentName_'+i]=makeNode('假資料學員'+i);
   students['studentGrade_'+i]=makeNode('測試國小五年級');
   students['studentDiet_'+i]=makeNode('葷食');
   students['studentMember_'+i]={...makeNode(),checked:i===2};
 }
 Object.assign(fields.registrationForm,{querySelector:s=>students[s.split('"')[1]],querySelectorAll:()=>Object.values(students),addEventListener:(_,f)=>{submit=f;},reportValidity:()=>true,reset(){}});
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
       fetch:(url,data)=>{lastBody=data.body;return failBeforeSave?Promise.resolve(new Response('',{status:503})):fetch(base+url,data);}
     });
   },
   click:()=>submit({preventDefault(){}}),
 };
}
const roster=()=>JSON.parse(fs.readFileSync(db)).slice(1);
(async()=>{
 await start();
 const offline=formVM('',false,'');offline.fields.submitBtn.disabled=true;await offline.load();await offline.click();
 assert.equal(offline.lastBody(),undefined);assert.equal(offline.fields.submitBtn.disabled,true);
 const two=formVM('測試：回應中斷');await two.load();await two.click();
 assert.match(two.fields.registrationStatus.textContent,/無法確認/);assert.equal(two.fields.successModal.classList.has('hidden'),true);
 assert.equal(two.students.studentName_2.value,'假資料學員2');
 const saved=roster();assert.equal(saved.length,2);assert.equal(saved[0][1],saved[1][1]);assert.notEqual(saved[0][0],saved[1][0]);
 assert.deepEqual(saved.map(r=>[r[3],r[8],r[10]]),[['假資料學員1','0900000000',4000],['假資料學員2','0900000000',4250]]);
 await two.click();assert.match(two.fields.summaryOutput.textContent,/8,250/);assert.equal(two.fields.successModal.classList.has('hidden'),false);assert.deepEqual(roster(),saved);
 console.log('PASS: form handler, one row per child, lost response blocks success; retry does not duplicate');
 await stop();await start();
 const receipt=await (await fetch(base+'/api/register',{method:'POST',body:two.lastBody()})).json();
 assert.deepEqual(receipt.rowIds,saved.map(r=>r[0])); assert.deepEqual(roster(),saved);
 const altered={...JSON.parse(two.lastBody()),notes:'changed'};
 assert.equal((await (await fetch(base+'/api/register',{method:'POST',body:JSON.stringify(altered)})).json()).ok,false);
 console.log('PASS: restart preserves exactly two rows; same ID plus changed data does not confirm');
 const unavailable=formVM('',true);await unavailable.load();await unavailable.click();
 assert.match(unavailable.fields.registrationStatus.textContent,/無法確認/);assert.equal(unavailable.fields.successModal.classList.has('hidden'),true);assert.deepEqual(roster(),saved);
 console.log('PASS: missing configuration or HTTP 503 never reports success');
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
