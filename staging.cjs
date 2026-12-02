const http=require('node:http'),fs=require('node:fs'),vm=require('node:vm');
const {createHash}=require('node:crypto');
const db=process.env.CAMP_TEST_DB;
if (!db) throw new Error('CAMP_TEST_DB required');
let rows=fs.existsSync(db)?JSON.parse(fs.readFileSync(db,'utf8')):[];
function commit(next) {
  const temp=db+'.tmp'; fs.writeFileSync(temp,JSON.stringify(next),{mode:0o600});
  fs.renameSync(temp,db); rows=next;
}
const sheet={getLastRow:()=>rows.length,getRange(r,c,h,w){
  return {
    setNumberFormat(){},
    getValues(){return Array.from({length:h},(_,i)=>Array.from({length:w},(_,j)=>rows[r+i-1]?.[c+j-1]??''));},
    setValues(v){const next=structuredClone(rows); v.forEach((line,i)=>{
      const row=next[r+i-1]??=[];line.forEach((x,j)=>row[c+j-1]=typeof x==='string'&&x.startsWith("'")?x.slice(1):x);
    });commit(next);}
  };
}};
const context=vm.createContext({
  ContentService:{MimeType:{JSON:'json'},createTextOutput:text=>({setMimeType:()=>text})},
  LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},
  PropertiesService:{getScriptProperties:()=>({getProperty:()=> 'staging-only'})},
  SpreadsheetApp:{flush(){},openById:()=>({getSheetByName:()=>sheet})},
  Utilities:{formatDate:()=> '2026-12-02 22:00:00',DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'utf8'},computeDigest:(alg,s)=>createHash(alg).update(s).digest(),base64EncodeWebSafe:b=>b.toString('base64url')}
});
vm.runInContext(fs.readFileSync('Code.gs','utf8'),context);
const html=fs.readFileSync('index.html','utf8').replace("const REGISTRATION_ENDPOINT = ''","const REGISTRATION_ENDPOINT = '/api/register'");
let faulty=process.env.CAMP_TEST_INJECT==='yes';
http.createServer(async(req,res)=>{
  if (req.method==='GET'&&req.url==='/') {
    res.setHeader('Content-Type','text/html;charset=utf-8');res.end(html);return;
  }
  if(req.method!=='POST'||req.url!=='/api/register'){res.writeHead(404).end();return;}
  let raw='';for await (const chunk of req) raw+=chunk;
  const p=JSON.parse(raw);
  const result=context.doPost({postData:{contents:raw}});
  if(p.notes==='測試：回應中斷' && faulty){faulty=false;res.destroy();return;}
  res.setHeader('Content-Type','application/json');res.end(result);
}).listen(Number(process.env.CAMP_TEST_PORT||8786),'127.0.0.1');
