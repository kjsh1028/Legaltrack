/**
 * LegalTrack → 구글 드라이브 「율촌 사건」 폴더 자동 정리
 *
 * 1) 즉시 정리: LegalTrack 앱에서 사건 상태를 바꿔 저장하면, 앱이 이 스크립트의
 *    웹 앱 주소를 불러 해당 사건 폴더를 바로 맞는 상태 폴더로 옮긴다.
 * 2) 하루 1회 점검: 매일 새벽 3시(상해 시간)에 전체 사건을 다시 대조한다
 *    (앱 밖에서 바뀐 것까지 맞춤).
 * 3) 드라이브 정리 작업함: 매일 새벽 3시 40분(상해 시간)에 GitHub의 tools/drive-ops.json을 읽어,
 *    아직 안 한 작업(폴더 만들기·옮기기·이름 바꾸기·휴지통)을 실행한다. 바로 반영하려면 runDriveOps를 직접 실행.
 *    휴지통은 30일 안에 되살릴 수 있고, 영구 삭제는 하지 않는다. (2)의 '이름은 바꾸지 않음' 원칙은 자동 정리에만 해당)
 *
 * 설치 순서
 *  ① setup 실행 → 권한 허용 (하루 1회 예약 등록 + 비밀 키 생성 + 1회 전체 정리)
 *  ② 배포 → 새 배포 → 유형: 웹 앱 / 다음 사용자로 실행: 나 / 액세스 권한: 모든 사용자 → 배포
 *  ③ showAppLink 실행 → 실행 로그에 나온 주소를 앱 설정의 「드라이브 동기화 주소」에 붙여 넣기
 * 중지하려면: removeTriggers 실행 + 배포 관리에서 웹 앱 보관(삭제)
 *
 * 안전장치
 *  - 폴더 이름은 바꾸지 않고 위치만 옮긴다.
 *  - 지금 아래 5개 상태 폴더 중 한 곳에 있는 폴더만 옮긴다 (다른 곳의 폴더는 건드리지 않음).
 *  - 웹 앱은 비밀 키가 맞을 때만 동작한다.
 *  - 하루 1회 점검에서 같은 폴더에 상태가 다른 사건이 연결되어 있으면 옮기지 않고 기록만 남긴다.
 *  - 옮긴 내역은 「율촌 사건」 폴더의 '_LegalTrack 동기화 기록' 시트에 남는다.
 *
 * 4) 문서 목록(읽기 전용): 앱의 사건 상세 「문서」 탭이 ?op=list&folder=폴더ID 로 부르면
 *    그 사건 폴더 안 파일 이름·링크·수정일을 돌려준다. 「구버전」이 이름에 들어간 폴더는 건너뛴다.
 *    「율촌 사건」 폴더 아래에 있는 폴더만 읽고, 파일을 옮기거나 바꾸지 않는다.
 *    이 기능을 처음 쓸 때는 배포 → 배포 관리 → 연필(수정) → 버전: 새 버전 → 배포 (주소는 그대로).
 * 5) 문서 꼬리표: ?op=tag&file=파일ID&tag=최신본|보냄|받음|없음&note=메모 → 파일 「설명」 첫 줄에
 *    「#보냄 · 2026-12-06 · 메모」를 적거나 뺀다. 파일 이름·내용·위치는 바꾸지 않는다. 「율촌 사건」 아래 파일만.
 *    작업함(drive-ops.json)의 {"op":"tag","target":"파일ID","tag":"받음","note":"…"} 도 같은 일을 한다.
 */

const DATA_URL = 'https://raw.githubusercontent.com/kjsh1028/Legaltrack/main/legaltrack-data.json';
const ROOT_FOLDER_ID = '1R8OuQyYo2OkfWQlF7t7GnnHTjKHIR_5l'; // 율촌 사건

// LegalTrack 상태 → 드라이브 상태 폴더
const STATUS_FOLDERS = {
  prospect: '1PuOSytg87_XffOQNW-aC2OryGfOOpwdR', // 10_수임준비
  active:   '1HFCHlu3ioJy2DovuV3jIIAsISaGVYHq5', // 20_진행중
  closed:   '1v6YKg5uXef12RnX61koRvUdSqLj5U11q', // 30_클로징
  failed:   '12ZmzHfILWZBruTU-b16K9_2T5A0EGQa9', // 40_수임실패
  hold:     '1avb0Wlw_xFlLO1zsvo2GW64OB_jSJ9Rl', // 50_보류·장기중단
};
const STATUS_FOLDER_IDS = new Set(Object.values(STATUS_FOLDERS));

/* ── 설치·관리 ── */

function setup() {
  removeTriggers();
  ScriptApp.newTrigger('syncLegalTrackFolders').timeBased()
    .everyDays(1).atHour(3).inTimezone('Asia/Shanghai').create();
  ScriptApp.newTrigger('runDriveOps').timeBased()
    .everyDays(1).atHour(3).nearMinute(40).inTimezone('Asia/Shanghai').create();
  getKey_();
  syncLegalTrackFolders();
  runDriveOps();
}

function removeTriggers() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'syncLegalTrackFolders' || t.getHandlerFunction() === 'runDriveOps')
    .forEach(t => ScriptApp.deleteTrigger(t));
}

/** 앱 설정에 붙여 넣을 주소를 실행 로그에 출력 (웹 앱 배포 후 실행) */
function showAppLink() {
  const url = ScriptApp.getService().getUrl();
  if (!url) { Logger.log('먼저 웹 앱으로 배포하세요 (배포 → 새 배포 → 웹 앱).'); return; }
  Logger.log('앱 설정 「드라이브 동기화 주소」에 붙여 넣을 주소:\n' + url + '?key=' + getKey_());
  if (/\/dev$/.test(url)) Logger.log('※ 주소가 /dev로 끝나면, 배포 관리 화면의 /exec 주소 뒤에 ?key=' + getKey_() + ' 를 붙여 쓰세요.');
}

function getKey_() {
  const props = PropertiesService.getScriptProperties();
  let key = props.getProperty('SYNC_KEY');
  if (!key) {
    key = Utilities.getUuid().replace(/-/g, '');
    props.setProperty('SYNC_KEY', key);
  }
  return key;
}

/* ── 1) 앱에서 상태를 바꾸면 즉시 호출되는 웹 앱 ──
 * GET ...?key=비밀키&items=폴더ID:상태,폴더ID:상태 */
function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.key !== getKey_()) return json_({ error: '키가 맞지 않습니다' });
  if (p.op === 'list') return json_(listFolder_(p.folder));
  if (p.op === 'tag') return json_(tagFile_(p.file, p.tag, p.note));
  const moved = [], rows = [];
  String(p.items || '').split(',').filter(Boolean).forEach(it => {
    const [folderId, status] = it.split(':');
    const target = STATUS_FOLDERS[status];
    if (!folderId || !target) return;
    const r = moveIfNeeded_(folderId, target);
    if (r) { moved.push(r.folderName + ' → ' + r.destName); rows.push(['이동(앱)', '', r.folderName, '→ ' + r.destName]); }
  });
  if (rows.length) log_(rows);
  return json_({ ok: true, moved: moved });
}

/* ── 2) 하루 1회 전체 점검 ── */
function syncLegalTrackFolders() {
  const res = UrlFetchApp.fetch(DATA_URL + '?t=' + Date.now(), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) {
    log_([['오류', '', '', 'GitHub 데이터 읽기 실패: HTTP ' + res.getResponseCode()]]);
    return;
  }
  const data = JSON.parse(res.getContentText('UTF-8'));

  const byFolder = {};
  (data.matters || []).forEach(m => {
    const target = STATUS_FOLDERS[m.status];
    if (!target) return; // internal 등은 제외
    const id = folderIdOf_(m.driveLink);
    if (!id) return;
    (byFolder[id] = byFolder[id] || []).push({ name: m.name, status: m.status, target: target });
  });

  const rows = [];
  Object.keys(byFolder).forEach(folderId => {
    const list = byFolder[folderId];
    const targets = [...new Set(list.map(x => x.target))];
    const names = list.map(x => x.name).join(' / ');
    if (targets.length > 1) {
      rows.push(['건너뜀', names, '', '같은 폴더에 상태가 다른 사건이 연결됨: ' + list.map(x => x.status).join(', ')]);
      return;
    }
    const r = moveIfNeeded_(folderId, targets[0]);
    if (r) rows.push(['이동(정기)', names, r.folderName, '→ ' + r.destName]);
  });
  if (rows.length) log_(rows);
}

/* ── 4) 문서 목록 (읽기 전용) ── */

/** 폴더가 「율촌 사건」 아래에 있는지(최대 6단계 위까지) */
function underRoot_(folder) {
  let cur = [folder];
  for (let d = 0; d < 6 && cur.length; d++) {
    const next = [];
    for (const f of cur) {
      const ps = f.getParents();
      while (ps.hasNext()) {
        const p = ps.next();
        if (p.getId() === ROOT_FOLDER_ID) return true;
        next.push(p);
      }
    }
    cur = next;
  }
  return false;
}

/* ── 5) 문서 꼬리표 (파일 설명 첫 줄) ── */
const TAGS = ['최신본', '보냄', '받음'];
const TAG_LINE = /^#(최신본|보냄|받음)[^\n]*\n?/;

function fileUnderRoot_(file) {
  const ps = file.getParents();
  while (ps.hasNext()) {
    const p = ps.next();
    if (p.getId() === ROOT_FOLDER_ID || underRoot_(p)) return true;
  }
  return false;
}

function tagFile_(id, tag, note) {
  if (!id || !/^[\w-]+$/.test(id)) return { error: '파일 ID가 없습니다' };
  if (tag !== '없음' && TAGS.indexOf(tag) < 0) return { error: '알 수 없는 꼬리표: ' + tag };
  let f;
  try { f = DriveApp.getFileById(id); } catch (e) { return { error: '파일을 열 수 없습니다' }; }
  if (f.isTrashed()) return { error: '휴지통에 있는 파일입니다' };
  if (!fileUnderRoot_(f)) return { error: '「율촌 사건」 폴더 밖의 파일은 바꾸지 않습니다' };
  const rest = String(f.getDescription() || '').replace(TAG_LINE, '');
  let line = '';
  if (tag !== '없음') {
    const today = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
    note = String(note || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 120);
    line = '#' + tag + ' · ' + (/^\d{4}-\d{2}-\d{2}/.test(note) ? note : today + (note ? ' · ' + note : ''));
  }
  const desc = line ? line + (rest ? '\n' + rest : '') : rest;
  f.setDescription(desc);
  return { ok: true, tagged: tag, id: id, desc: desc };
}

function listFolder_(id) {
  id = folderIdOf_(id) || id;
  if (!id || !/^[\w-]+$/.test(id)) return { error: '폴더 주소가 없습니다' };
  let root;
  try { root = DriveApp.getFolderById(id); } catch (e) { return { error: '폴더를 열 수 없습니다' }; }
  if (root.isTrashed()) return { error: '휴지통에 있는 폴더입니다' };
  if (!underRoot_(root)) return { error: '「율촌 사건」 폴더 밖의 폴더는 읽지 않습니다' };
  const files = [], MAX = 400;
  let skipped = 0;
  (function walk(folder, path, depth) {
    const fs = folder.getFiles();
    while (fs.hasNext() && files.length < MAX) {
      const f = fs.next();
      if (f.isTrashed()) continue;
      files.push({ id: f.getId(), name: f.getName(), url: f.getUrl(), path: path, mod: Utilities.formatDate(f.getLastUpdated(), 'Asia/Seoul', 'yyyy-MM-dd'), mime: f.getMimeType(), desc: String(f.getDescription() || '').slice(0, 300) });
    }
    if (depth >= 4) return;
    const ds = folder.getFolders();
    while (ds.hasNext() && files.length < MAX) {
      const d = ds.next();
      if (d.isTrashed()) continue;
      if (/구버전/.test(d.getName())) { skipped++; continue; }
      walk(d, path ? path + ' / ' + d.getName() : d.getName(), depth + 1);
    }
  })(root, '', 0);
  return { ok: true, folder: root.getName(), url: root.getUrl(), files: files, skipped: skipped, more: files.length >= MAX };
}

/* ── 공통 ── */

function folderIdOf_(link) {
  const g = /folders\/([\w-]+)/.exec(link || '') || /[?&]id=([\w-]+)/.exec(link || '');
  return g ? g[1] : null;
}

/** 상태 폴더 안에 있고 위치가 다르면 옮긴다. 옮겼으면 {folderName, destName} 반환 */
function moveIfNeeded_(folderId, targetId) {
  let folder;
  try { folder = DriveApp.getFolderById(folderId); } catch (e) { return null; }
  if (folder.isTrashed()) return null;
  const parents = folder.getParents(), parentIds = [];
  while (parents.hasNext()) parentIds.push(parents.next().getId());
  if (!parentIds.some(id => STATUS_FOLDER_IDS.has(id))) return null; // 상태 폴더 밖이면 건드리지 않음
  if (parentIds.includes(targetId)) return null; // 이미 맞는 위치
  const dest = DriveApp.getFolderById(targetId);
  folder.moveTo(dest);
  return { folderName: folder.getName(), destName: dest.getName() };
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function log_(rows) {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('LOG_SHEET_ID');
  let ss = null;
  try { if (id) ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; }
  if (!ss) {
    ss = SpreadsheetApp.create('_LegalTrack 동기화 기록');
    DriveApp.getFileById(ss.getId()).moveTo(DriveApp.getFolderById(ROOT_FOLDER_ID));
    ss.getSheets()[0].appendRow(['일시', '결과', '사건', '폴더', '내용']);
    props.setProperty('LOG_SHEET_ID', ss.getId());
  }
  const sh = ss.getSheets()[0];
  const now = Utilities.formatDate(new Date(), 'Asia/Shanghai', 'yyyy-MM-dd HH:mm');
  rows.forEach(r => sh.appendRow([now].concat(r)));
}


/* ── 3) 드라이브 정리 작업함 (tools/drive-ops.json) ──
 * 형식: {"ops":[
 *   {"id":"고유번호", "op":"mkdir",  "parent":"폴더ID", "name":"새 폴더 이름"},
 *   {"id":"고유번호", "op":"move",   "target":"파일/폴더ID", "to":"폴더ID", "name":"(선택) 새 이름"},
 *   {"id":"고유번호", "op":"rename", "target":"파일/폴더ID", "name":"새 이름"},
 *   {"id":"고유번호", "op":"trash",  "target":"파일/폴더ID"},
 *   {"id":"고유번호", "op":"tag",    "target":"파일ID", "tag":"최신본|보냄|받음|없음", "note":"(선택) 날짜·보낸 쪽·한 줄 내용"} ]}
 * 공개 저장소이므로 작업함에는 파일 이름을 적지 않는다(ID와 꼬리표만).
 * 한 번 실행한 id는 다시 실행하지 않는다. 결과는 '_LegalTrack 동기화 기록' 시트에 남는다.
 * 안전장치: 본인 소유 항목만 다루고, 지우기는 휴지통 보내기만 한다.
 */
const OPS_URL = 'https://raw.githubusercontent.com/kjsh1028/Legaltrack/main/tools/drive-ops.json';

function runDriveOps() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const res = UrlFetchApp.fetch(OPS_URL + '?t=' + Date.now(), { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) { log_([['오류', '', 'drive-ops.json', 'HTTP ' + res.getResponseCode()]]); return; }
    const ops = (JSON.parse(res.getContentText('UTF-8')).ops) || [];
    const props = PropertiesService.getScriptProperties();
    const done = JSON.parse(props.getProperty('DONE_OPS') || '[]');
    const me = Session.getEffectiveUser().getEmail();
    const rows = [];
    ops.forEach(o => {
      if (!o || !o.id || done.indexOf(o.id) >= 0) return;
      try {
        rows.push(doOp_(o, me));
      } catch (e) {
        rows.push(['오류', o.id + ' ' + o.op, e.message]);
      }
      done.push(o.id);
    });
    if (rows.length) {
      props.setProperty('DONE_OPS', JSON.stringify(done.slice(-500)));
      rows.forEach(r => Logger.log(r.join(' | ')));
      // 기록 시트 열: 결과 | 사건 | 폴더 | 내용  (작업함은 사건 칸을 비운다)
      log_(rows.map(r => [r[0], '', r[1], r[2]]));
    } else {
      Logger.log('새 작업 없음');
    }
  } finally {
    lock.releaseLock();
  }
}

function item_(id) {
  try { return DriveApp.getFolderById(id); } catch (e) { return DriveApp.getFileById(id); }
}

function doOp_(o, me) {
  if (o.op === 'tag') {
    const r = tagFile_(o.target, o.tag, o.note);
    return r.error ? ['건너뜀', o.id + ' 꼬리표', r.error] : ['꼬리표', o.id + ' ' + o.target, '#' + o.tag + (o.note ? ' · ' + o.note : '')];
  }
  if (o.op === 'mkdir') {
    const parent = DriveApp.getFolderById(o.parent);
    const it = parent.getFoldersByName(o.name);
    if (it.hasNext()) return ['건너뜀', o.id + ' ' + o.name, '이미 있음 (' + it.next().getId() + ')'];
    const f = parent.createFolder(o.name);
    return ['폴더 만듦', o.id + ' ' + o.name, parent.getName() + ' 안 (' + f.getId() + ')'];
  }
  const t = item_(o.target);
  const owner = t.getOwner();
  if (owner && owner.getEmail() !== me) return ['건너뜀', o.id + ' ' + t.getName(), '본인 소유가 아님'];
  const before = t.getName();
  if (o.op === 'move') {
    const dest = DriveApp.getFolderById(o.to);
    t.moveTo(dest);
    if (o.name && o.name !== before) t.setName(o.name);
    return ['이동', o.id + ' ' + before, '→ ' + dest.getName() + (o.name && o.name !== before ? ' / 이름: ' + o.name : '')];
  }
  if (o.op === 'rename') {
    t.setName(o.name);
    return ['이름 변경', o.id + ' ' + before, '→ ' + o.name];
  }
  if (o.op === 'trash') {
    t.setTrashed(true);
    return ['휴지통', o.id + ' ' + before, '30일 안에 되살릴 수 있음'];
  }
  return ['건너뜀', o.id, '알 수 없는 작업: ' + o.op];
}
