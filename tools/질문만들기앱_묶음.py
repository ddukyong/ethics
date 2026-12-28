"""질문 만들기 앱(yeonsu2.html)을 다른 선생님께 드릴 폴더로 만듦: python3 tools/질문만들기앱_묶음.py <만들 폴더>
서버 주소, 이메일, 미리보기 그림 주소와 다시 나누기 어려운 사진을 빼고, 받는 분이 config.js만 고치면 되게 함."""
import re, shutil, sys
from pathlib import Path
R = Path(__file__).resolve().parent.parent
out = Path(sys.argv[1]); app = out / "앱_올릴폴더"; (app / "stw").mkdir(parents=True, exist_ok=True)

def change(t, pairs):
    for a, b in pairs:
        n = len(re.findall(a, t, re.S)); assert n == 1, (n, a[:80])
        t = re.sub(a, lambda m: b, t, flags=re.S)
    return t

t = (R / "yeonsu2.html").read_text(encoding="utf-8")
t = re.sub(r'<meta (property|name)="(og:image[^"]*|twitter:[^"]*|og:url)"[^\n]*\n', "", t)
t = t.replace("질문중심수업 선도교원 연수", "질문 만들기 활동")
t = t.replace("연수 기수", "기수").replace("연수용 서버 주소 (연수_서버/Code.gs를", "서버 주소 (서버코드.txt를").replace("학생이 되어 사진", "사진").replace("기 연수 · 모둠과", "기 · 모둠과")
t = change(t, [
    (r'<title>[^\n]*</title>', '<title>See · Think · Wonder 질문 만들기</title>'),
    (r'<meta property="og:title"[^\n]*', '<meta property="og:title" content="See · Think · Wonder 질문 만들기">'),
    (r'<b>질문 만들기 활동</b>', '<b id="appName">질문 만들기 활동</b>'),
    (r'<footer id="foot">.*?</footer>', '<footer id="foot"></footer>'),
    (r'<script src="qrcode\.js"></script>', '<script src="qrcode.js"></script>\n<script src="config.js"></script>'),
    (r'const API_URL = "[^"]*";', 'const APP = window.APP || {}, API_URL = String(APP.server || "").trim();\nif(APP.name) document.getElementById("appName").textContent = APP.name;\nif(APP.contact) document.getElementById("foot").textContent = "의견 보내기: " + APP.contact;'),
    (r'시험용: yeonsu2\.html\?api=', '시험용: index.html?api='),
    (r'const LS = "qm-stw"', 'const LS = "stw-app"'),
    (r'  if\(!me\) throw new Error\("다시 들어와 주세요\."\);\n  const who', '  if(!API) throw new Error("서버 주소가 비어 있어요. config.js에 웹 앱 주소를 넣어 주세요.");\n  if(!me) throw new Error("다시 들어와 주세요.");\n  const who'),
    (r'연수용 서버를 새 코드로 다시 배포해야 해요\. \(연수_서버_만들기\.md\)', '서버를 새 코드로 다시 배포해야 해요. (설치 안내의 ‘고쳤는데 그대로예요’)'),
    (r'alt:"위에서 내려다본[^"]*"', 'alt:"질문 초점 사진"'),
    (r'c\.img\[0\]\.length > 1 \? c\.img : \[\[c\.img, 1, 1\]\]', '!c.img ? [] : c.img[0].length > 1 ? c.img : [[c.img, 1, 1]]'),
    # 정보 받기: 글과 출처 주소만 남기고 다시 나누기 어려운 사진은 뺌
    (r' img:"stw/focus\.jpg", dark:1, head:\[[^\]]*\],', ''),
    (r' img:"stw/focus\.jpg", dark:1,', ''),
    (r' img:\[\["stw/i1a[^\n]*?\]\],', ''), (r' img:\[\["stw/i2a[^\n]*?\]\],', ''),
    (r' img:"stw/i4\.jpg",', ''), (r' img:"stw/i5\.jpg",', ''),
    (r'이 사진은 심규동 작가가 신림동 고시텔에서 열 달을 살며 찍은 것이에요\.', '심규동 작가는 신림동 고시텔에서 열 달을 살며 사진을 찍었어요.'),
    (r's:"사진: 네이버 블로그"', 's:"참고: 네이버 블로그"'),
    (r's:"글·사진: 국가기록원', 's:"글: 국가기록원'),
    (r's:"글·사진: 국립민속박물관 한국민속대백과사전, 「옥탑방」 \(간추림\) · 사진: 감천문화마을의 옥탑방"', 's:"글: 국립민속박물관 한국민속대백과사전, 「옥탑방」 (간추림)"'),
    (r's:"글·사진: 나무위키', 's:"글: 나무위키'),
])
(app / "index.html").write_text(t, encoding="utf-8")
(app / "config.js").write_text('''/* 이 파일만 고치면 돼요. 큰따옴표(")는 지우지 마세요. */
window.APP = {
  server: "",                      // 웹 앱 주소 (https://script.google.com/macros/s/ 로 시작해서 /exec 로 끝나요)
  name: "질문 만들기 활동",          // 첫 화면 맨 위에 나오는 이름
  contact: ""                      // 화면 맨 아래에 넣을 연락처 (비워 두면 나오지 않아요)
};
''', encoding="utf-8")
shutil.copy(R / "tools" / "초점사진_자리.jpg", app / "stw" / "focus.jpg")
shutil.copy(R / "qrcode.js", app); shutil.copy(R / "icon_yeonsu.png", app)

s = (R / "연수_서버" / "Code.gs").read_text(encoding="utf-8")
s = change(s, [
    (r'^/\*\*.*?\*/', '''/**
 * See · Think · Wonder 질문 만들기 앱의 서버 (Google Apps Script)
 * - 이 글 전체를 내 구글 시트의 Apps Script(Code.gs)에 붙여 넣어요.
 * - 아래 TEACHER_KEY의 큰따옴표 안에 진행자 비밀번호를 정해 넣고, [배포 → 새 배포 → 웹 앱]으로 배포해요.
 */'''),
    (r'const TEACHER_KEY = "";[^\n]*\n[^\n]*\n', 'const TEACHER_KEY = "";   // ← 큰따옴표 안에 진행자 비밀번호를 정해서 써 주세요\n'),
    (r'Q-메이커스 교사 연수 서버가 작동 중입니다\.', '질문 만들기 앱의 서버가 작동 중이에요.'),
    (r'Apps Script의 스크립트 속성에 TEACHER_KEY를 넣어 주세요\.', '서버 코드 위쪽 TEACHER_KEY에 비밀번호를 넣고 새 버전으로 배포해 주세요.'),
])
s = s.replace("yeonsu2.html", "index.html").replace("연수 기수", "기수")
(out / "서버코드.txt").write_text(s, encoding="utf-8")
