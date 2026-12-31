/**
 * Q-메이커스 교사 연수용 서버 (Google Apps Script) — 그림 보고 질문 쏟아내기
 * - 학생 수업 서버와 완전히 따로 쓰는 서버예요. 새 스프레드시트에 붙여서 배포해요.
 * - 참가 선생님은 연수 기수·이름만 쓰고 들어와요(학번·모둠 없음).
 * - 진행자는 라운드 중에 잠깐 멈추고(일시정지) 다시 이어 가거나, 시간이 남아도 바로 끝낼 수 있어요(라운드 끝내기).
 * - 두 라운드가 끝나면 질문 10개를 뽑아 참가자가 각자 개방형·폐쇄형으로 나누고(질문 분류하기), 진행자 화면에서 모아 봐요.
 * - 연수 기수마다 타이머·라운드·점수·질문이 따로예요. 여러 연수가 동시에 열려도 섞이지 않아요.
 * - 라운드 1은 5분, 라운드 2는 2분. 같은 그림으로 두 라운드를 하고 총합 순위를 매겨요.
 * - See-Think-Wonder 활동(yeonsu2.html)도 이 서버를 함께 써요. 아래 stw_ 부분이에요.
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
const STW_MOUMS = 6;     // See-Think-Wonder 활동(yeonsu2.html)의 모둠 수
const STW_SEC = { see:180, think:180, wonder:300 };
const STW_STAGES = ["lobby", "see", "think", "info", "wonder", "sort", "moum", "final"];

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
  if(String(p.action || "").indexOf("stw") === 0) return stw_(p, room);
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

/* =====================================================================
 * See-Think-Wonder 활동 (yeonsu2.html) — 모둠 선택 → See → Think → 정보 받기 → Wonder → 분류 → 모둠 화면 → 모둠별 후보
 * 그림 보고 질문 쏟아내기(yeonsu.html)와 저장하는 곳이 달라서 서로 섞이지 않아요.
 * 글은 ‘STW 글’ 시트에, 모둠이 바꾸고 고른 질문은 ‘STW 모둠’ 시트에 쌓여요.
 * ===================================================================== */
const STW_HEAD = ["시각", "기수", "게임", "단계", "모둠", "이름", "참가자ID", "글번호", "글", "활동", "지움"];
const STW_GHEAD = ["시각", "기수", "게임", "모둠", "후보 1", "후보 2", "후보 3", "확정", "기록(JSON)", "활동"];

function stw_(p, room){
  const props = PropertiesService.getScriptProperties(), cache = CacheService.getScriptCache();
  const host = p.key ? (checkTeacher_(p.key), true) : false;
  const need = () => { if(!host) throw new Error("진행자만 할 수 있어요."); };
  const locked = fn => { const lock = LockService.getScriptLock(); lock.waitLock(25000); try{ return fn(); } finally { lock.releaseLock(); } };
  const put = st => { props.setProperty("STW:" + room, JSON.stringify(st)); return st; };
  const reply = (st, more) => Object.assign({ ok:true, st, sort:stwSort_(room), now:Date.now() }, more || {});
  const st0 = stwState_(room);

  switch(p.action){
    /* 화면마다 몇 초에 한 번 부르는 상태 확인 */
    case "stwState": {
      if(host){
        const more = stwPeople_(room, st0.game);
        if(STW_SEC[st0.stage]) more.n = stwItems_(room, st0.game, st0.stage).length;
        if(st0.stage === "moum" || st0.stage === "final") more.groups = stwGroups_(room, st0.game);
        return reply(st0, more);
      }
      const more = {};
      if(st0.stage === "moum") more.g = stwGroup_(room, st0.game, stwMoum_(p.moum), String(p.uid || ""));
      if(st0.stage === "final") more.groups = stwGroups_(room, st0.game);
      return reply(st0, more);
    }

    case "stwJoin": {
      const who = stwWho_(p), k = "ywp:" + room + ":" + st0.game;
      locked(() => { const all = JSON.parse(cache.get(k) || "{}"); all[who.uid] = [who.moum, who.name]; cache.put(k, JSON.stringify(all), CACHE_SEC); });
      return reply(st0);
    }
    /* 참가자가 나가면 들어온 사람 명단에서 뺌 (올린 글은 그대로 둠) */
    case "stwLeave": {
      const who = stwWho_(p), k = "ywp:" + room + ":" + st0.game;
      locked(() => { const all = JSON.parse(cache.get(k) || "{}"); if(!all[who.uid]) return; delete all[who.uid]; cache.put(k, JSON.stringify(all), CACHE_SEC); });
      return reply(st0);
    }

    /* 진행자: 단계 옮기기 */
    case "stwGo": {
      need(); if(STW_STAGES.indexOf(p.stage) < 0) throw new Error("없는 단계예요.");
      return reply(locked(() => { const st = stwState_(room); if(!st.game){ st.game = 1; stwOpen_(room, 1); } return put({ game:st.game, stage:p.stage, start:0, sec:STW_SEC[p.stage] || 0, info:p.stage === "info" ? Math.max(1, st.info || 0) : st.info || 0, act:st.act || "", kit:st.kit || "" }); }));
    }
    case "stwInfo": {
      need();
      return reply(locked(() => { const st = stwState_(room); st.info = Math.max(1, Math.min(20, +p.n || 1)); return put(st); }));
    }
    /* 진행자: 타이머 시작 · 1분 더 · 1분 빼기 · 멈춤 · 계속 · 끝내기 */
    case "stwTimer": {
      need();
      return reply(locked(() => {
        const st = stwState_(room), now = Date.now(), end = st.start + st.sec * 1000;
        if(!STW_SEC[st.stage]) throw new Error("타이머를 쓰는 단계가 아니에요.");
        const on = st.start && (st.pausedAt || now < end);
        if(p.op === "start"){ if(!st.act) st.act = stwAct_(room, st.game); st.start = now + 3000; st.sec = Math.max(30, Math.min(1800, +p.sec || STW_SEC[st.stage])); delete st.pausedAt; }
        else if(!on) throw new Error("진행 중이 아니에요.");
        else if(p.op === "more") st.sec += 60;
        /* 1분 줄이기 — 갑자기 끝나지 않게 10초는 남김 */
        else if(p.op === "less") st.sec -= Math.min(60, Math.max(0, (end - (st.pausedAt || now)) / 1000 - 10));
        else if(p.op === "pause"){ if(!st.pausedAt) st.pausedAt = Math.max(now, st.start); }
        else if(p.op === "resume"){ if(st.pausedAt){ st.start += now - st.pausedAt; delete st.pausedAt; } }
        else if(p.op === "end"){ const at = st.pausedAt || now; if(at < st.start) st.start = at; st.sec = (at - st.start) / 1000; delete st.pausedAt; }
        return put(st);
      }));
    }
    case "stwNew": {
      need();
      return reply(locked(() => {
        const st = put({ game:(st0.game || 1) + 1, stage:"lobby", start:0, sec:0, info:0, kit:st0.kit || "" });
        stwOpen_(room, st.game); return st;
      }));
    }

    /* 진행자: 질문 초점 사진과 ‘정보 받기’ 자료 바꾸기. 이 기수에만 쓰이고, 시작한 뒤에는 바꾸지 못함 (kit가 비어 있으면 기본 자료로) */
    case "stwKitSet": {
      need();
      const kit = p.kit ? JSON.stringify({ pic:String(p.kit.pic || ""), info:Array.isArray(p.kit.info) ? p.kit.info.slice(0, 12) : null, note:String(p.kit.note || "").trim().slice(0, 80) }) : "";
      if(kit.length > 30000) throw new Error("글이 너무 길어요. 설명을 줄여 주세요.");
      return reply(locked(() => {
        const st = stwState_(room);
        if(st.stage !== "lobby" || st.act) throw new Error("활동을 시작한 뒤에는 자료를 바꿀 수 없어요. [처음부터 새로]를 누른 뒤 바꿔 주세요.");
        st.kit = kit ? stwKitSave_(room, kit) : ""; st.info = 0;
        return put(st);
      }));
    }
    case "stwKitGet": return { ok:true, id:st0.kit || "", kit:st0.kit ? stwKitLoad_(st0.kit) : null };
    case "stwPicPut": {
      need();
      const img = String(p.img || "");
      if(img.length > 500000 || !/^\/9j\/[A-Za-z0-9+\/]+=*$/.test(img)) throw new Error("쓸 수 없는 사진이에요.");
      return { ok:true, id:stwPicSave_(room, img) };
    }
    case "stwPicGet": return { ok:true, img:/^p[0-9a-f]{8}$/.test(p.id) ? stwPicLoad_(p.id) : "" };

    /* 참가자: 글 올리기 */
    case "stwAdd": {
      const who = stwWho_(p), text = String(p.text || "").trim().slice(0, 200), now = Date.now(), st = st0;
      if(text.length < (st.stage === "see" ? 1 : 2)) throw new Error("내용을 써 주세요.");   /* See는 ‘책’처럼 한 글자도 받음 */
      if(st.pausedAt) throw new Error("진행자가 잠깐 멈췄어요. 다시 시작하면 써 주세요.");
      if(p.stage !== st.stage || !STW_SEC[st.stage] || !st.start || now < st.start - 1000 || now > st.start + st.sec * 1000 + 4000) throw new Error("지금은 글을 올리는 시간이 아니에요.");
      const it = { id:"q" + Utilities.getUuid().slice(0, 8), u:who.uid, nm:who.name, m:who.moum, t:text };
      const out = locked(() => {
        const list = stwOf_(room, st.game, st.stage, who.moum);
        if(list.some(x => x.u === who.uid && x.t === text)) return { ok:true, dup:true, n:list.filter(x => x.u === who.uid).length };
        list.push(it);
        cache.put(stwKey_(room, st.game, st.stage, who.moum), JSON.stringify(list), CACHE_SEC);
        return { ok:true, n:list.filter(x => x.u === who.uid).length };
      });
      /* 시트에는 잠금을 푼 뒤에 적음 — 여러 명이 한꺼번에 올려도 밀리지 않게 */
      if(!out.dup) sheet_("STW 글", STW_HEAD).appendRow([new Date(), room + "기", st.game, st.stage, who.moum, stwCell_(who.name), who.uid, it.id, stwCell_(text), st.act || ""]);
      return out;
    }
    /* 내가 올린 글 (다시 들어왔을 때) */
    case "stwMine": {
      const who = stwWho_(p);
      return reply(st0, { mine:STW_SEC[p.stage] ? stwItems_(room, st0.game, p.stage).filter(x => x.u === who.uid).map(x => x.t) : [] });
    }
    /* 단계에 올라온 전체 글 (이름과 글번호는 진행자에게만 보냄) */
    case "stwWall": {
      if(!STW_SEC[p.stage]) throw new Error("없는 단계예요.");
      return reply(st0, { stage:p.stage, items:stwItems_(room, st0.game, p.stage).map(x => host ? { t:x.t, m:x.m, id:x.id, nm:x.nm } : { t:x.t, m:x.m }) });
    }
    /* 진행자: 글 지우기 — 화면과 순위, 분류, 모둠 활동에서 빠짐. 시트의 줄은 남기고 K열에 ‘지움’이라고 적음 */
    case "stwDel": {
      need(); if(!STW_SEC[p.stage]) throw new Error("없는 단계예요.");
      const ids = (Array.isArray(p.ids) ? p.ids : []).map(String).slice(0, 300);
      locked(() => {
        const o = stwLoad_(room, st0.game, p.stage, stwRange_());
        stwRange_().forEach(m => { const left = o[m].filter(x => ids.indexOf(x.id) < 0); if(left.length !== o[m].length) cache.put(stwKey_(room, st0.game, p.stage, m), JSON.stringify(left), CACHE_SEC); });
      });
      const sh = book_().getSheetByName("STW 글");
      if(sh && sh.getLastRow() >= 2){
        if(!sh.getRange(1, 11).getValue()) sh.getRange(1, 11).setValue("지움");
        sh.getRange(2, 8, sh.getLastRow() - 1, 1).getValues().forEach((r, i) => { if(ids.indexOf(String(r[0])) >= 0) sh.getRange(i + 2, 11).setValue("지움"); });
      }
      return reply(st0);
    }

    /* 진행자: 글을 많이 쓴 사람 3위까지 (단계마다, 세 단계 합계) */
    case "stwTop": need(); return reply(st0, { top:stwTop_(room, st0.game) });

    /* 분류하기 — 진행자가 고른 질문(ids)으로. 고르지 않았으면 Wonder 질문 가운데 10개를 무작위로 뽑음 */
    case "stwSortStart": {
      need();
      const seen = {}, pool = [], ids = (Array.isArray(p.ids) ? p.ids : []).map(String).slice(0, SORT_N);
      let src = stwItems_(room, st0.game, "wonder");
      if(ids.length) src = ids.map(id => src.filter(x => x.id === id)[0]).filter(Boolean);
      src.forEach(x => { const k = x.t.replace(/\s+/g, "").replace(/[?？.!]+$/, ""); if(k && !seen[k]){ seen[k] = 1; pool.push({ t:x.t }); } });
      if(pool.length < (ids.length ? 1 : 2)) throw new Error("분류할 질문이 너무 적어요.");
      if(!ids.length) for(let i = pool.length - 1; i > 0; i--){ const j = Math.floor(Math.random() * (i + 1)), x = pool[i]; pool[i] = pool[j]; pool[j] = x; }
      const items = pool.slice(0, SORT_N), id = String(Date.now());
      sheet_("분류세트", ["시각", "기수", "분류번호", "게임", "질문(JSON)"]).appendRow([new Date(), room + "기", id, "STW" + st0.game, JSON.stringify(items)]);
      cache.put("ysi:" + id, JSON.stringify(items), CACHE_SEC);
      props.setProperty("STWSORT:" + room, JSON.stringify({ id, game:st0.game, open:true, n:items.length }));
      return reply(st0, { items });
    }
    case "stwSortGet": { const m = stwSort_(room); return reply(st0, { items:m ? sortItems_(m.id) : [] }); }
    case "stwSortSave": {
      const who = stwWho_(p), m = stwSort_(room), a = {}, src = p.a || {};
      if(!m || String(p.id) !== m.id) throw new Error("분류 활동이 바뀌었어요. 화면을 새로 고쳐 주세요.");
      if(!m.open) throw new Error("분류가 마감됐어요.");
      Object.keys(src).forEach(k => { if(/^\d+$/.test(k) && +k < m.n && (src[k] === "o" || src[k] === "c")) a[k] = src[k]; });
      locked(() => { const all = sortAns_(room, m.id); all[who.uid] = { name:who.name, m:who.moum, a }; cache.put("ysa:" + room + ":" + m.id, JSON.stringify(all), CACHE_SEC); });
      try{ sheet_("분류", ["시각", "기수", "분류번호", "이름", "참가자ID", "답(JSON)"]).appendRow([new Date(), room + "기", m.id, stwCell_(who.name), who.uid, JSON.stringify(a)]); }catch(err){ console.error(err); }
      return { ok:true, now:Date.now() };
    }
    case "stwSortClose": {
      need(); const m = stwSort_(room); if(!m) throw new Error("분류 활동이 없어요.");
      m.open = !!p.open; props.setProperty("STWSORT:" + room, JSON.stringify(m)); return reply(st0);
    }
    case "stwSortResult": {
      const m = stwSort_(room); if(!m) return reply(st0, { items:[], res:[], n:0 });
      const items = sortItems_(m.id), all = sortAns_(room, m.id), res = items.map(() => ({ o:0, c:0 }));
      Object.keys(all).forEach(u => { const a = all[u].a || {}; Object.keys(a).forEach(k => { if(res[k]) res[k][a[k]]++; }); });
      return reply(st0, { items, res, n:Object.keys(all).length });
    }

    /* 진행자가 [이름 보기]를 눌렀을 때만: 이 질문을 개방형(o)·폐쇄형(c)으로 고른 사람 */
    case "stwSortWho": {
      need(); const m = stwSort_(room), who = { o:[], c:[] }, all = m ? sortAns_(room, m.id) : {};
      Object.keys(all).forEach(u => { const v = (all[u].a || {})[p.i]; if(who[v]) who[v].push({ nm:all[u].name, m:all[u].m || 0 }); });
      return reply(st0, { who });
    }

    /* 모둠 화면 — 👍(like, 개수 제한 없음) · 다듬기(edit) · 후보 3개 고르기(pick) · 확정(done) */
    case "stwMoum": {
      const who = stwWho_(p);
      if(st0.stage !== "moum") throw new Error("지금은 모둠 질문을 고치는 시간이 아니에요.");
      return locked(() => {
        const items = stwOf_(room, st0.game, "wonder", who.moum), g = stwG_(room, st0.game, who.moum), id = String(p.id || "");
        const has = items.some(x => x.id === id);
        g.pick = g.pick.filter(i => items.some(x => x.id === i));
        if(p.op === "done"){ if(p.on && !g.pick.length) throw new Error("후보 질문을 먼저 골라 주세요."); g.done = !!p.on; }
        else {
          if(g.done) throw new Error("이미 확정했어요. [다시 고치기]를 누르면 바꿀 수 있어요.");
          if(!has) throw new Error("질문을 찾을 수 없어요.");
          if(p.op === "edit"){ const t = String(p.text || "").trim().slice(0, 200), o = items.filter(x => x.id === id)[0].t; if(t && t !== o) g.edit[id] = t; else delete g.edit[id]; }
          else if(p.op === "like"){
            /* 여러 명이 잇달아 누르므로 시트에는 적지 않고, 다듬거나 고를 때 함께 적음 */
            const L = g.like = g.like || {}, a = (L[id] || []).filter(u => u !== who.uid); if(p.on) a.push(who.uid);
            if(a.length) L[id] = a; else delete L[id];
            cache.put(stwGKey_(room, st0.game, who.moum), JSON.stringify(g), CACHE_SEC);
            return reply(st0, { g:stwGView_(items, g, who.uid) });
          }
          else if(p.op === "pick"){
            g.pick = g.pick.filter(x => x !== id);
            if(p.on){ if(g.pick.length >= 3) throw new Error("후보는 3개까지 고를 수 있어요. 하나를 빼고 골라 주세요."); g.pick.push(id); }
          }
        }
        stwGSave_(room, st0.game, who.moum, g, items);
        return reply(st0, { g:stwGView_(items, g, who.uid) });
      });
    }
  }
  throw new Error("알 수 없는 요청입니다.");
}

function stwState_(room){
  let st = null; try{ st = JSON.parse(PropertiesService.getScriptProperties().getProperty("STW:" + room) || "null"); }catch(e){}
  return st || { game:0, stage:"lobby", start:0, sec:0, info:0 };
}
function stwSort_(room){
  let m = null; try{ m = JSON.parse(PropertiesService.getScriptProperties().getProperty("STWSORT:" + room) || "null"); }catch(e){}
  return m && m.game === stwState_(room).game ? m : null;
}
function stwMoum_(v){ const m = +v; if(!(m >= 1 && m <= STW_MOUMS && m === Math.floor(m))) throw new Error("모둠을 골라 주세요."); return m; }
function stwWho_(p){ const w = person_(p); return { uid:w.uid, name:w.name, moum:stwMoum_(p.moum) }; }
/* =로 시작하는 글이 시트에서 수식이 되지 않게 함 */
const stwCell_ = t => /^[=+\-@']/.test(t) ? "'" + t : t;
const stwKey_ = (room, game, stage, m) => ["yw", room, game, stage, m].join(":");
const stwGKey_ = (room, game, m) => ["ywg", room, game, m].join(":");
const stwRange_ = () => Array.from({ length:STW_MOUMS }, (_, i) => i + 1);

/* 진행자가 바꾼 자료 — ‘STW 자료’ 시트에 바꿀 때마다 한 줄씩 */
function stwKitSave_(room, kit){
  const id = "k" + Utilities.getUuid().slice(0, 8);
  sheet_("STW 자료", ["시각", "기수", "자료번호", "자료(JSON)"]).appendRow([new Date(), room + "기", id, kit]);
  CacheService.getScriptCache().put("ywkit:" + id, kit, CACHE_SEC);
  return id;
}
function stwKitLoad_(id){
  const cache = CacheService.getScriptCache(); let kit = cache.get("ywkit:" + id);
  if(!kit){
    const sh = book_().getSheetByName("STW 자료"), at = stwIdRow_(sh, id); if(!at) return null;
    kit = String(sh.getRange(at, 4).getValue()); cache.put("ywkit:" + id, kit, CACHE_SEC);
  }
  return JSON.parse(kit);
}
function stwIdRow_(sh, id){
  if(!sh || sh.getLastRow() < 2) return 0;
  const i = sh.getRange(2, 3, sh.getLastRow() - 1, 1).getValues().map(r => String(r[0])).lastIndexOf(id);
  return i < 0 ? 0 : i + 2;
}
/* 사진 — 한 칸에 5만 자까지만 들어가서 ‘STW 사진’ 시트의 여러 칸에 나누어 둠. 수식이 되지 않게 칸마다 앞에 x를 붙임 */
const STW_PIC_CUT = 45000;
function stwPicSave_(room, img){
  const id = "p" + Utilities.getUuid().slice(0, 8), cut = [];
  for(let i = 0; i < img.length; i += STW_PIC_CUT) cut.push("x" + img.slice(i, i + STW_PIC_CUT));
  sheet_("STW 사진", ["시각", "기수", "사진번호", "사진(앱이 쓰는 글자)"]).appendRow([new Date(), room + "기", id].concat(cut));
  stwPicCache_(id, cut);
  return id;
}
function stwPicCache_(id, cut){
  const o = {}; cut.forEach((c, i) => { o["ywpic:" + id + ":" + i] = c; }); o["ywpic:" + id] = String(cut.length);
  CacheService.getScriptCache().putAll(o, CACHE_SEC);
}
function stwPicLoad_(id){
  const cache = CacheService.getScriptCache(), n = +cache.get("ywpic:" + id) || 0;
  if(n){
    const keys = Array.from({ length:n }, (_, i) => "ywpic:" + id + ":" + i), hit = cache.getAll(keys);
    if(keys.every(k => hit[k])) return keys.map(k => hit[k].slice(1)).join("");
  }
  const sh = book_().getSheetByName("STW 사진"), at = stwIdRow_(sh, id); if(!at) return "";
  const cut = sh.getRange(at, 4, 1, sh.getLastColumn() - 3).getValues()[0].map(String).filter(Boolean);
  stwPicCache_(id, cut);
  return cut.map(c => c.slice(1)).join("");
}

/* 시트에서 활동별로 나누어 볼 이름 — 예: 2번째 활동 (2026-12-28 10:30 시작). 순서는 글이 남은 활동만 기수별로 셈 */
function stwAct_(room, game){
  const sh = book_().getSheetByName("STW 글"), seen = {};
  const rows = sh && sh.getLastRow() >= 2 ? sh.getRange(2, 1, sh.getLastRow() - 1, 10).getValues().filter(r => String(r[1]) === room + "기") : [];
  const same = rows.filter(r => String(r[2]) === String(game) && r[9])[0];
  if(same) return String(same[9]);
  rows.forEach(r => { if(String(r[2]) !== String(game)) seen[r[2]] = 1; });
  return (Object.keys(seen).length + 1) + "번째 활동 (" + Utilities.formatDate(new Date(), "Asia/Seoul", "yyyy-MM-dd HH:mm") + " 시작)";
}

/* 새로 시작할 때 빈 칸을 미리 만들어 두어 시트를 다시 읽는 일을 줄임 */
function stwOpen_(room, game){
  const o = {}; stwRange_().forEach(m => { Object.keys(STW_SEC).forEach(s => { o[stwKey_(room, game, s, m)] = "[]"; }); o[stwGKey_(room, game, m)] = JSON.stringify({ edit:{}, pick:[], done:false }); });
  CacheService.getScriptCache().putAll(o, CACHE_SEC);
}
/* 모둠별 글 — 캐시에 없으면 시트에서 다시 모음 */
function stwLoad_(room, game, stage, moums){
  const hit = CacheService.getScriptCache().getAll(moums.map(m => stwKey_(room, game, stage, m))), out = {}, miss = [];
  moums.forEach(m => { const v = hit[stwKey_(room, game, stage, m)]; if(v){ out[m] = JSON.parse(v); } else { out[m] = []; miss.push(m); } });
  if(miss.length){
    const sh = book_().getSheetByName("STW 글");
    if(sh && sh.getLastRow() >= 2) sh.getRange(2, 1, sh.getLastRow() - 1, 11).getValues().forEach(r => {
      if(r[10] === "지움" || String(r[1]) !== room + "기" || String(r[2]) !== String(game) || String(r[3]) !== stage || miss.indexOf(+r[4]) < 0) return;
      out[+r[4]].push({ id:String(r[7]), u:String(r[6]), nm:String(r[5]), m:+r[4], t:String(r[8]) });
    });
  }
  return out;
}
const stwOf_ = (room, game, stage, m) => stwLoad_(room, game, stage, [m])[m];
function stwItems_(room, game, stage){ const o = stwLoad_(room, game, stage, stwRange_()); return stwRange_().reduce((a, m) => a.concat(o[m]), []); }
/* 글을 많이 쓴 사람 — 같은 사람이 똑같은 글을 되풀이한 것은 한 번만 셈. 나갔다 들어온 사람은 모둠과 이름이 같으면 합침. 글 수가 같으면 같은 순위 */
function stwTop_(room, game){
  const all = {}, keys = Object.keys(STW_SEC), top = {};
  keys.forEach((k, i) => {
    const seen = {};
    stwItems_(room, game, k).forEach(x => {
      const who = x.m + "|" + x.nm, t = who + "|" + x.t.replace(/[\s?？.!~…]+/g, ""); if(seen[t]) return; seen[t] = 1;
      const o = all[who] = all[who] || { nm:x.nm, m:x.m, by:keys.map(() => 0) }; o.by[i]++;
    });
  });
  const rank = (num, more) => {
    const L = Object.keys(all).map(w => all[w]).filter(o => num(o)).sort((a, b) => num(b) - num(a) || a.m - b.m || (a.nm < b.nm ? -1 : 1));
    return L.map(o => Object.assign({ nm:o.nm, m:o.m, n:num(o), r:1 + L.filter(z => num(z) > num(o)).length }, more ? { by:o.by } : {})).filter(o => o.r <= 3).slice(0, 30);
  };
  keys.forEach((k, i) => { top[k] = rank(o => o.by[i]); });
  top.total = rank(o => o.by.reduce((a, b) => a + b, 0), true);
  return top;
}
/* 모둠별 들어온 인원과 이름 (진행자 화면에만 보냄) */
function stwPeople_(room, game){
  const all = JSON.parse(CacheService.getScriptCache().get("ywp:" + room + ":" + game) || "{}"), people = {}, names = {};
  Object.keys(all).forEach(u => {
    const [m, nm] = [].concat(all[u]);
    people[m] = (people[m] || 0) + 1;
    (names[m] = names[m] || []).push(nm || "");
  });
  return { people, names };
}
function stwGRow_(sh, room, game, m){
  if(sh && sh.getLastRow() >= 2){ const v = sh.getRange(2, 2, sh.getLastRow() - 1, 3).getValues();
    for(let i = v.length - 1; i >= 0; i--) if(String(v[i][0]) === room + "기" && String(v[i][1]) === String(game) && String(v[i][2]) === String(m)) return i + 2; }
  return 0;
}
function stwG_(room, game, m){
  const hit = CacheService.getScriptCache().get(stwGKey_(room, game, m));
  if(hit) return JSON.parse(hit);
  const sh = book_().getSheetByName("STW 모둠"), r = stwGRow_(sh, room, game, m);
  if(r){ try{ return JSON.parse(sh.getRange(r, 9).getValue()); }catch(e){} }
  return { edit:{}, pick:[], done:false };
}
function stwGSave_(room, game, m, g, items){
  const sh = sheet_("STW 모둠", STW_GHEAD), pk = stwPicks_(g, items);
  const row = [new Date(), room + "기", game, m].concat([0, 1, 2].map(i => pk[i] ? stwCell_(pk[i].t) : ""), g.done ? "확정" : "", JSON.stringify(g)), r = stwGRow_(sh, room, game, m);
  row.push(stwState_(room).act || (r ? sh.getRange(r, row.length + 1).getValue() : ""));
  if(r) sh.getRange(r, 1, 1, row.length).setValues([row]); else sh.appendRow(row);
  CacheService.getScriptCache().put(stwGKey_(room, game, m), JSON.stringify(g), CACHE_SEC);
}
/* 고른 순서대로 — 바꾼 질문이면 처음 질문(o)도 함께 */
function stwPicks_(g, items){
  return g.pick.map(id => { const x = items.filter(i => i.id === id)[0]; return x ? (g.edit[id] ? { t:g.edit[id], o:x.t } : { t:x.t }) : null; }).filter(Boolean);
}
/* 모둠 화면에 보낼 것 — 👍는 개수(lk)와 내가 누른 것(my)만 보내고, 누가 눌렀는지는 보내지 않음 */
function stwGView_(items, g, uid){
  const has = {}, L = g.like || {}, lk = {}; items.forEach(x => { has[x.id] = 1; });
  Object.keys(L).forEach(id => { if(has[id]) lk[id] = L[id].length; });
  return { items:items.map(x => ({ id:x.id, nm:x.nm, t:x.t })), edit:g.edit, pick:g.pick.filter(id => has[id]), done:g.done, lk, my:Object.keys(lk).filter(id => L[id].indexOf(uid) >= 0) };
}
function stwGroup_(room, game, m, uid){ return stwGView_(stwOf_(room, game, "wonder", m), stwG_(room, game, m), uid); }
function stwGroups_(room, game){
  const o = stwLoad_(room, game, "wonder", stwRange_());
  return stwRange_().map(m => { const g = stwG_(room, game, m); return { m, n:o[m].length, e:Object.keys(g.edit).length, lk:o[m].filter(x => (g.like || {})[x.id]).length, done:g.done, picks:stwPicks_(g, o[m]) }; });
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
