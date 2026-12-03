const TAB = '報名名單';
const MAX_STUDENTS = 30;
const HEAD = ['學員編號','報名編號','時間','學員姓名','學校與年級','飲食需求','加購選手註冊','家長姓名','聯絡電話','LINE ID','應繳費用','備註','對帳狀態','送出識別碼','送出內容指紋'];
function json_(v) {
  return ContentService.createTextOutput(JSON.stringify(v)).setMimeType(ContentService.MimeType.JSON);
}
function doPost(e) {
  try {
    const raw = e && e.postData && e.postData.contents;
    if (!raw || raw.length > 8000) return json_({ok:false,code:'invalid'});
    return json_(save_(JSON.parse(raw)));
  } catch (_) {
    return json_({ok:false,code:'unavailable'});
  }
}
function field_(value, max, optional) {
  if (typeof value !== 'string' || value.length > max || (!optional && !value.trim())) throw new Error('invalid');
  return value.trim();
}
function cell_(v) {
  return typeof v === 'string' && /^[=+@'\-]/.test(v) ? "'" + v : v;
}
function save_(p) {
  let parent, kids;
  try {
    if (!p || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(p.requestId) ||
        !Array.isArray(p.students) || p.students.length < 1 || p.students.length > 4) throw new Error('invalid');
    parent = [field_(p.parentName,80), field_(p.parentPhone,35), field_(p.parentLine,80), field_(p.notes,500,true)];
    kids = p.students.map(s => {
      if (typeof s.hasMembership !== 'boolean') throw new Error('invalid');
      return [field_(s.studentName,80),field_(s.studentGrade,100),field_(s.diet,150),s.hasMembership];
    });
  } catch (_) {
    return {ok:false,code:'invalid'};
  }
  const id = PropertiesService.getScriptProperties().getProperty('ROSTER_ID');
  if (!id) return {ok:false,code:'unavailable'};
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const book = SpreadsheetApp.openById(id);
    const sheet = book.getSheetByName(TAB) || book.insertSheet(TAB);
    if (!sheet.getLastRow()) sheet.getRange(1,1,1,HEAD.length).setValues([HEAD]);
    if (JSON.stringify(sheet.getRange(1,1,1,HEAD.length).getValues()[0]) !== JSON.stringify(HEAD)) {
      return {ok:false,code:'unavailable'};
    }
    const lastRow = sheet.getLastRow();
    const ids = lastRow > 1 ? sheet.getRange(2,14,lastRow-1,1).getValues() : [];
    const digest = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify([parent,kids]), Utilities.Charset.UTF_8));
    const expected = kids.map((_,i) => p.requestId + '-' + (i+1));
    const found = ids.flatMap(([key],i) => key === p.requestId ? [i+2] : []);
    if (found.length) {
      const previous = found.map(n => sheet.getRange(n,1,1,HEAD.length).getValues()[0]);
      if (previous.some(r => r[14] !== digest)) return {ok:false,code:'conflict'};
      if (previous.length !== expected.length || previous.some((r,i) => r[0] !== expected[i])) {
        return {ok:false,code:'unavailable'};
      }
      return receipt_(previous, p.requestId);
    }
    if (lastRow - 1 + kids.length > MAX_STUDENTS) return {ok:false,code:'full'};
    const stamp = Utilities.formatDate(new Date(),'Asia/Taipei','yyyy-MM-dd HH:mm:ss');
    const order = 'KL-' + p.requestId.replace(/-/g,'').slice(0,12).toUpperCase();
    const rows = kids.map((k,i) => [
      expected[i],order,stamp,k[0],k[1],k[2],k[3] ? '是' : '否',
      parent[0],parent[1],parent[2],4000 + (k[3] ? 250 : 0),parent[3],'待主辦方確認',p.requestId,digest
    ]);
    // Store text fields as text; keep the price numeric.
    const range = sheet.getRange(lastRow+1,1,rows.length,HEAD.length);
    sheet.getRange(lastRow+1,1,rows.length,10).setNumberFormat('@');
    sheet.getRange(lastRow+1,12,rows.length,4).setNumberFormat('@');
    range.setValues(rows.map(row => row.map(cell_)));
    SpreadsheetApp.flush();
    const written = range.getValues();
    if (written.length !== expected.length ||
        written.some((r,i) => r[0] !== expected[i] || r[13] !== p.requestId || r[10] !== rows[i][10])) {
      return {ok:false,code:'unavailable'};
    }
    return receipt_(written, p.requestId);
  } finally {
    lock.releaseLock();
  }
}
function receipt_(rows, requestId) {
  return {ok:true,requestId,orderId:rows[0][1],timestamp:rows[0][2],rowIds:rows.map(r=>r[0]),total:rows.reduce((sum,r)=>sum+Number(r[10]),0)};
}

