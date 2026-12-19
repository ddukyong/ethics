/**
 * Q-메이커스 교사 연수용 서버 (Google Apps Script) — 그림 보고 질문 쏟아내기
 * - 학생 수업 서버와 완전히 따로 쓰는 서버예요. 새 스프레드시트에 붙여서 배포해요.
 * - 참가 선생님은 연수 기수·이름만 쓰고 들어와요(학번·모둠 없음).
 * - 진행자는 라운드 중에 잠깐 멈추고(일시정지) 다시 이어 가거나, 시간이 남아도 바로 끝낼 수 있어요(라운드 끝내기).
 * - 연수 기수마다 타이머·라운드·점수·질문이 따로예요. 여러 연수가 동시에 열려도 섞이지 않아요.
 * - 라운드 1은 5분, 라운드 2는 2분. 같은 그림으로 두 라운드를 하고 총합 순위를 매겨요.
 * - 이 파일 전체를 Apps Script의 Code.gs에 붙여 넣고, [배포 → 새 배포 → 웹 앱]으로 배포해요.
 */

/* ===== 진행자가 바꾸는 곳 ===== */
const TEACHER_KEY = "여기에-진행자-비밀번호";   // 진행자 화면에 들어갈 때 쓰는 비밀번호 (꼭 바꾸기)
                                               // 스크립트 속성 TEACHER_KEY가 있으면 그것을 먼저 씀
const SHEET_ID = "";                           // 스프레드시트에 붙은 스크립트면 비워 둠
/* ============================== */

const WARM_SEC = { 1:300, 2:120 };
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
      return { ok:true, warm:getWarm_(room), now:Date.now() };

    case "teacher":
      checkTeacher_(p.key);
      return { ok:true, warm:getWarm_(room), now:Date.now() };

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
