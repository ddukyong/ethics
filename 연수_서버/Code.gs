/**
 * Q-메이커스 교사 연수용 서버 (Google Apps Script) — 그림 보고 질문 쏟아내기
 * - 학생 수업 서버와 완전히 따로 쓰는 서버예요. 새 스프레드시트에 붙여서 배포해요.
 * - 참가 선생님은 연수 기수·이름만 쓰고 들어와요(학번·모둠 없음).
 * - 진행자는 라운드 중에 잠깐 멈추고(일시정지) 다시 이어 가거나, 시간이 남아도 바로 끝낼 수 있어요(라운드 끝내기).
 * - 두 라운드가 끝나면 질문 10개를 뽑아 참가자가 각자 개방형·폐쇄형으로 나누고(질문 분류하기), 진행자 화면에서 모아 봐요.
 * - 연수 기수마다 타이머·라운드·점수·질문이 따로예요. 여러 연수가 동시에 열려도 섞이지 않아요.
 * - 라운드 1은 5분, 라운드 2는 2분. 같은 그림으로 두 라운드를 하고 총합 순위를 매겨요.
 * - 이 파일 전체를 Apps Script의 Code.gs에 붙여 넣고, [배포 → 새 배포 → 웹 앱]으로 배포해요.
 */

/* ===== 진행자가 바꾸는 곳 ===== */
const TEACHER_KEY = "";   // 비워 두기 — 비밀번호는 이 파일에 쓰지 않아요(사이트에서 누구나 볼 수 있어서)
                          // Apps Script ⚙️ 프로젝트 설정 → 스크립트 속성에 TEACHER_KEY 로 넣어 둔 값을 씀
const SHEET_ID = "";                           // 스프레드시트에 붙은 스크립트면 비워 둠
/* ============================== */

const WARM_SEC = { 1:300, 2:120 };
const SORT_N = 10;       // 질문 분류하기에 뽑는 질문 수
const CACHE_SEC = 21600; // 6시간

function doGet(){
  return ContentService.createTextOutput("Q-메이커스 교사 연수 서버가 작동 중입니다.");
}

function doPost(e){
  let out;
  try{ out = handle_(JSON.parse(e.postData.contents)); }
  catch(err){ out = { ok:false, error:String(err && err.message || err) }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function handle_(p){
  const room = room_(p);
  switch(p.action){
    case "state":
      return { ok:true, warm:getWarm_(room), sort:sortMeta_(room), now:Date.now() };

    case "teacher":
      checkTeacher_(p.key);
      return { ok:true, warm:getWarm_(room), sort:sortMeta_(room), now:Date.now() };

    /* ----- 질문 분류하기: 두 라운드 질문 가운데 10개를 뽑아 각자 개방형·폐쇄형으로 나눔 ----- */
    case "sortStart": {
      checkTeacher_(p.key);
      const w = getWarm_(room);
      if(!w.game) throw new Error("아직 올라온 질문이 없어요.");
      const seen = {}, pool = [];
      [1, 2].forEach(r => { const cs = counts_(room, w.game, r); Object.keys(cs).forEach(u => (cs[u].last || []).forEach(t => {
        const k = String(t).replace(/\s+/g, "").replace(/[?？.!]+$/, ""); if(!k || seen[k]) return; seen[k] = 1; pool.push({ t:String(t).slice(0, 200), r });
      })); });
      if(pool.length < 2) throw new Error("분류할 질문이 너무 적어요.");
      for(let i = pool.length - 1; i > 0; i--){ const j = Math.floor(Math.random() * (i + 1)); const x = pool[i]; pool[i] = pool[j]; pool[j] = x; }
      const items = pool.slice(0, SORT_N), id = String(Date.now());
      sheet_("분류세트", ["시각", "기수", "분류번호", "게임", "질문(JSON)"]).appendRow([new Date(), room + "기", id, w.game, JSON.stringify(items)]);
      CacheService.getScriptCache().put("ysi:" + id, JSON.stringify(items), CACHE_SEC);
      const meta = { id, game:w.game, open:true, n:items.length };
      PropertiesService.getScriptProperties().setProperty("SORT:" + room, JSON.stringify(meta));
      return { ok:true, sort:meta, items, now:Date.now() };
    }

    case "sortGet": {
      const meta = sortMeta_(room);
      if(!meta) return { ok:true, sort:null, items:[] };
      return { ok:true, sort:meta, items:sortItems_(meta.id), now:Date.now() };
    }

    case "sortSave": {
      const who = person_(p), meta = sortMeta_(room);
      if(!meta || String(p.id) !== meta.id) throw new Error("분류 활동이 바뀌었어요. 화면을 새로 고쳐 주세요.");
      if(!meta.open) throw new Error("분류가 마감됐어요.");
      const a = {}, src = p.a || {};
      Object.keys(src).forEach(k => { if(/^\d+$/.test(k) && +k < meta.n && (src[k] === "o" || src[k] === "c")) a[k] = src[k]; });
      const lock = LockService.getScriptLock();
      lock.waitLock(20000);
      try{
        const all = sortAns_(room, meta.id);
        all[who.uid] = { name:who.name, a };
        CacheService.getScriptCache().put("ysa:" + room + ":" + meta.id, JSON.stringify(all), CACHE_SEC);
      } finally { lock.releaseLock(); }
      try{ sheet_("분류", ["시각", "기수", "분류번호", "이름", "참가자ID", "답(JSON)"]).appendRow([new Date(), room + "기", meta.id, who.name, who.uid, JSON.stringify(a)]); }catch(err){ console.error(err); }
      return { ok:true, now:Date.now() };
    }

    case "sortClose": {
      checkTeacher_(p.key);
      const meta = sortMeta_(room);
      if(!meta) throw new Error("분류 활동이 없어요.");
      meta.open = !!p.open;
      PropertiesService.getScriptProperties().setProperty("SORT:" + room, JSON.stringify(meta));
      return { ok:true, sort:meta, now:Date.now() };
    }

    case "sortResult": {
      const meta = sortMeta_(room);
      if(!meta) return { ok:true, sort:null, items:[], res:[], n:0 };
      const items = sortItems_(meta.id), all = sortAns_(room, meta.id), res = items.map(() => ({ o:0, c:0 }));
      Object.keys(all).forEach(u => { const a = all[u].a || {}; Object.keys(a).forEach(k => { if(res[k]) res[k][a[k]]++; }); });
      return { ok:true, sort:meta, items, res, n:Object.keys(all).length, mine:(all[String(p.uid || "")] || {}).a || null, now:Date.now() };
    }

    case "warmStart": {
      checkTeacher_(p.key);
      const lock = LockService.getScriptLock();
      lock.waitLock(20000);
      try{
        const w = getWarm_(room);
        const r = Math.min(2, Math.max(1, +p.round || 1));
        const game = p.newGame || !w.game ? (w.game || 0) + 1 : w.game;
        const nw = { game, round:r, start:p.reset ? 0 : Date.now() + 3000, sec:WARM_SEC[r] };
        PropertiesService.getScriptProperties().setProperty("WARM:" + room, JSON.stringify(nw));
        return { ok:true, warm:nw, now:Date.now() };
      } finally { lock.releaseLock(); }
    }

    /* 일시정지(p.resume 없음) · 다시 시작(p.resume:true) — 멈춘 동안은 타이머가 흐르지 않음 */
    case "warmPause": {
      checkTeacher_(p.key);
      const lock = LockService.getScriptLock();
      lock.waitLock(20000);
      try{
        const w = getWarm_(room), now = Date.now();
        if(p.resume){
          if(w.pausedAt){ w.start += now - w.pausedAt; delete w.pausedAt; }
        } else {
          if(!w.start || now < w.start || now >= w.start + w.sec * 1000) throw new Error("라운드가 진행 중일 때만 멈출 수 있어요.");
          if(!w.pausedAt) w.pausedAt = now;
        }
        PropertiesService.getScriptProperties().setProperty("WARM:" + room, JSON.stringify(w));
        return { ok:true, warm:w, now:Date.now() };
      } finally { lock.releaseLock(); }
    }

    /* 라운드 끝내기 — 시간이 남아 있어도 지금 바로 이 라운드를 끝냄 */
    case "warmEnd": {
      checkTeacher_(p.key);
      const lock = LockService.getScriptLock();
      lock.waitLock(20000);
      try{
        const w = getWarm_(room), now = Date.now();
        if(!w.start || (!w.pausedAt && now >= w.start + w.sec * 1000)) throw new Error("진행 중인 라운드가 없어요.");
        const at = w.pausedAt || now;
        if(at < w.start){ w.start = at; w.sec = 0; }
        else w.sec = Math.min(w.sec, (at - w.start) / 1000);
        delete w.pausedAt;
        PropertiesService.getScriptProperties().setProperty("WARM:" + room, JSON.stringify(w));
        return { ok:true, warm:w, now:Date.now() };
      } finally { lock.releaseLock(); }
    }

    case "warm": {
      const who = person_(p);
      const w = getWarm_(room), now = Date.now();
      if(w.pausedAt) throw new Error("진행자가 잠깐 멈췄어요. 다시 시작하면 써 주세요.");
      if(!w.game || !w.start || now < w.start - 1000 || now > w.start + w.sec * 1000 + 2500) throw new Error("지금은 질문을 올리는 시간이 아니에요.");
      const text = String(p.text || "").trim().slice(0, 200);
      if(text.length < 2) throw new Error("질문을 써 주세요.");
      const lock = LockService.getScriptLock();
      lock.waitLock(20000);
      let counts;
      try{
        counts = counts_(room, w.game, w.round);
        const c = counts[who.uid] = counts[who.uid] || { name:who.name, moum:who.moum, n:0, last:[] };
        if(c.last.indexOf(text) >= 0) return { ok:true, n:c.n, dup:true };
        c.n++; c.last = c.last.concat(text).slice(-50); c.name = who.name; c.moum = who.moum;
        CacheService.getScriptCache().put(ckey_(room, w.game, w.round), JSON.stringify(counts), CACHE_SEC);
      } finally { lock.releaseLock(); }
      try{ sheet_("질문", ["시각", "기수", "게임", "라운드", "모둠", "이름", "참가자ID", "질문"]).appendRow([new Date(), room + "기", w.game, w.round, who.moum, who.name, who.uid, text]); }catch(err){ console.error(err); }
      return { ok:true, n:counts[who.uid].n };
    }

    case "warmRank": {
      const w = getWarm_(room);
      if(!w.game) return { ok:true, game:0, round:0, rank:[], total:[], qs:[[], []] };
      const list = cs => Object.keys(cs).map(u => ({ uid:u, name:cs[u].name, moum:cs[u].moum, n:cs[u].n, r1:cs[u].r1, r2:cs[u].r2 })).sort((a, b) => b.n - a.n);
      const per = [1, 2].map(r => counts_(room, w.game, r)), sum = {};
      per.forEach(cs => Object.keys(cs).forEach(u => { const x = sum[u] = sum[u] || { name:cs[u].name, moum:cs[u].moum, n:0, r1:0, r2:0 }; x.n += cs[u].n; }));
      per.forEach((cs, i) => Object.keys(cs).forEach(u => { sum[u]["r" + (i + 1)] = cs[u].n; }));
      const qs = per.map(cs => Object.keys(cs).reduce((a, u) => a.concat(cs[u].last || []), []));
      return { ok:true, game:w.game, round:w.round, rank:list(per[(w.round || 1) - 1]), total:list(sum), qs, now:Date.now() };
    }
  }
  throw new Error("알 수 없는 요청입니다.");
}

function person_(p){
  const uid = String(p.uid || "").trim().slice(0, 40);
  const name = String(p.name || "").trim().slice(0, 12);
  const moum = "";   // 모둠은 쓰지 않음 (시트의 모둠 열은 비워 둠)
  if(!/^[a-z0-9]{6,40}$/.test(uid)) throw new Error("다시 들어와 주세요.");
  if(!name) throw new Error("이름을 써 주세요.");
  return { uid, name, moum };
}

function sortMeta_(room){
  try{ return JSON.parse(PropertiesService.getScriptProperties().getProperty("SORT:" + room) || "null"); }catch(e){ return null; }
}
/* 뽑힌 질문 — 캐시에 없으면 ‘분류세트’ 시트에서 찾음 */
function sortItems_(id){
  const hit = CacheService.getScriptCache().get("ysi:" + id);
  if(hit){ try{ return JSON.parse(hit); }catch(e){} }
  const sh = book_().getSheetByName("분류세트");
  if(sh && sh.getLastRow() >= 2){
    const rows = sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues();
    for(let i = rows.length - 1; i >= 0; i--) if(String(rows[i][2]) === String(id)){ try{ return JSON.parse(rows[i][4]); }catch(e){ return []; } }
  }
  return [];
}
/* 참가자별 분류 — 캐시에 없으면 ‘분류’ 시트에서 사람마다 마지막 기록으로 다시 모음 */
function sortAns_(room, id){
  const hit = CacheService.getScriptCache().get("ysa:" + room + ":" + id);
  if(hit){ try{ return JSON.parse(hit); }catch(e){} }
  const all = {}, sh = book_().getSheetByName("분류");
  if(sh && sh.getLastRow() >= 2){
    sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues().forEach(r => {
      if(String(r[1]) !== room + "기" || String(r[2]) !== String(id)) return;
      try{ all[String(r[4])] = { name:String(r[3]), a:JSON.parse(r[5]) }; }catch(e){}
    });
  }
  return all;
}

/* 연수 기수 — 숫자만 (‘3기’라고 써도 3) */
function room_(p){
  const r = String(p.room || "").replace(/\D/g, "").replace(/^0+/, "").slice(0, 3);
  if(!r) throw new Error("연수 기수를 숫자로 써 주세요.");
  return r;
}
function getWarm_(ROOM){
  try{ return JSON.parse(PropertiesService.getScriptProperties().getProperty("WARM:" + ROOM) || "null") || { game:0 }; }catch(e){ return { game:0 }; }
}
const ckey_ = (ROOM, game, round) => "yc:" + ROOM + ":" + game + ":" + round;

/* 기수·라운드별 질문 수 — 캐시에 없으면 ‘질문’ 시트에서 다시 셈 */
function counts_(ROOM, game, round){
  const hit = CacheService.getScriptCache().get(ckey_(ROOM, game, round));
  if(hit){ try{ return JSON.parse(hit); }catch(e){} }
  const counts = {}, sh = book_().getSheetByName("질문");
  if(sh && sh.getLastRow() >= 2){
    sh.getRange(2, 1, sh.getLastRow() - 1, 8).getValues().forEach(r => {
      if(String(r[1]) !== ROOM + "기" || String(r[2]) !== String(game) || String(r[3]) !== String(round)) return;
      const u = String(r[6]);
      const c = counts[u] = counts[u] || { name:String(r[5]), moum:String(r[4]), n:0, last:[] };
      c.n++; c.last.push(String(r[7]));
    });
  }
  return counts;
}

function checkTeacher_(key){
  const real = PropertiesService.getScriptProperties().getProperty("TEACHER_KEY") || TEACHER_KEY;
  if(!real) throw new Error("진행자 비밀번호가 아직 정해지지 않았어요. Apps Script의 스크립트 속성에 TEACHER_KEY를 넣어 주세요.");
  if(!key || String(key) !== real) throw new Error("진행자 비밀번호가 맞지 않아요.");
}

function book_(){ return SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActive(); }
function sheet_(name, header){
  const b = book_();
  let sh = b.getSheetByName(name);
  if(!sh){ sh = b.insertSheet(name); if(header) sh.appendRow(header); }
  return sh;
}

/* 모든 기수의 점수를 0부터 새로 시작하고 싶을 때 ▶ 실행 (진행자 화면의 [새 게임]과 같음, 시트의 질문 기록은 그대로 남음) */
function resetGame(){
  const props = PropertiesService.getScriptProperties();
  props.getKeys().filter(k => k.indexOf("WARM:") === 0).forEach(k => {
    let w = { game:0 }; try{ w = JSON.parse(props.getProperty(k)) || w; }catch(e){}
    props.setProperty(k, JSON.stringify({ game:(w.game || 0) + 1, round:1, start:0, sec:WARM_SEC[1] }));
  });
}
