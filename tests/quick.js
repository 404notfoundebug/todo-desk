// SPDX-License-Identifier: GPL-3.0-only
// All dates are local civil time. tests/run also exercises both DST hemispheres.
const T = imports.todo, Q = imports.quick, R = imports.reminders, M = imports.model;
let n = 0;
function ok(value,msg) {
    if (!value) throw new Error(msg);
    n++;
}
function eq(a,b,msg) {
    ok(JSON.stringify(a) === JSON.stringify(b),msg+' '+JSON.stringify(a)+' / '+JSON.stringify(b));
}
function rejects(fn,msg) {
    let hit = false;
    try { fn(); } catch (_) { hit = true; }
    ok(hit,msg);
}
const now = new Date(2026,11,26,10,21,30);
const parse = (s,project) => Q.parse(T,s,now,project);
const save = d => Q.serialize(T,d,now);
const change = (d,k,v) => parse(Q.replaceField(T,d,k,v,now));
const example = '明天下午3点 测试二维码定位 #研发 !A 提前10分钟提醒';
const raw = '(A) 测试二维码定位 #研发 plan:2026-12-27T15:00 remind:10m';
const original = parse(example);
eq(original.title,'测试二维码定位','title');
eq(original.plan,{date:'2026-12-27',time:'15:00'},'tomorrow');
eq(original.tags,['#研发'],'project');
eq(original.priority,'A','priority');
eq(original.reminder,10,'lead minutes');
eq(T.reminderLabel(original.plan,10),'14:50','display');
eq(save(original),raw,'example on disk');
eq(save(parse(raw)),raw,'paste todo.txt');
eq(save(parse('明天下午三点，测试二维码定位＃研发！ａ 提前十分钟提醒')),raw,'punctuation');
eq(save(parse('明天下午３点，测试二维码定位 #研发 !a 提前10分钟提醒')),raw,'full width hour');
eq(parse('明天下午3点一起去开会').title,'一起去开会','title starts with 一');
for (const [s,date,time] of [
    ['今天','2026-12-26',''],['明天14:30','2026-12-27','14:30'],
    ['明晚十点','2026-12-27','22:00'],['明早 09:30','2026-12-27','09:30'],
    ['下周三 上午九点半','2026-12-30','09:30'],['下星期五中午十二点','2027-01-01','12:00'],
    ['后天 00:05','2026-12-28','00:05'],['周一下午两点一刻','2026-12-28','14:15'],
    ['下下周日早上七点三刻','2027-01-10','07:45'],['本周一','2026-12-21',''],
    ['2027年1月1号下午3点20分','2027-01-01','15:20'],['1月1日','2027-01-01',''],
    ['2028/2/29','2028-02-29',''],['2028-02-29T09:05','2028-02-29','09:05'],
    ['下午3点30分','2026-12-26','15:30'],['１７：４５','2026-12-26','17:45'],
]) {
    const d = parse(s+' 确认');
    eq(d.plan,{date,time},s);
    eq(d.title,'确认',s);
    eq(T.parseEditorTask(save(d)).plan,d.plan,'reload '+s);
}
for (const s of ['优化一点速度','解决问题的第一点','记录一点点想法','核对两点之间的距离',
    '修正3点位坐标','2点云数据','检查3.5点版本','收集4011点位','C++ C#测试',
    'https://example.org/明天15:30?a=1#研发','“明天下午3点 #研发 !A” 是示例',
    '看一下 {样例}','版本 v1.3.1','配置 /tmp/#研发/test.txt']) {
    const d = parse(s);
    eq([d.title,d.plan,d.tags,d.priority],[s,null,[],''],'literal '+s);
    eq(T.parseEditorTask(save(d)).text,s,'unescaped title '+s);
}
eq(parse('测试','研发').tags,['#研发'],'default project');
eq(parse('测试 #其他','研发').tags,['#其他'],'override default');
eq(parse('测试 #A +项目 #项目 #A').tags,['#A','+项目'],'deduplication');
eq(parse('周二 测试 截止下周五').due,'2027-01-01','deadline');
for (const [s,m] of [['准时提醒',0],['提前半小时提醒',30],['提前2小时通知',120],
    ['提前一刻钟提醒',15],['提前一天提醒',1440],['提前 5 分钟 提醒',5]]) {
    const d = parse('后天 09:00 开会 '+s);
    eq(d.reminder,m,s);
    eq(T.parseEditorTask(save(d)).reminder,m,'reload '+s);
}
for (const text of ['', ' !A #工作 明天','任务 提前10分钟提醒','明天 开会 准时提醒',
    '今天 10:30 会议 提前10分钟提醒','任务 明天25:89','任务 2027-02-29',
    '任务 2026-13-40','任务 23:61','任务 !B !A','任务 明天 后天','任务 明天 截止今天',
    '早会 明天8点 提前5分钟提醒 准时提醒','任务 明天 15:00 18:00','x 已完成',
    '任务 准时提醒 明天 下午13点','超长'.repeat(4100),'文字\0非法'])
    rejects(()=>save(parse(text)),'must not save '+text.slice(0,50));
const edited = change(original,'plan','后天 16:10');
eq(edited.plan,{date:'2026-12-28',time:'16:10'},'chip date');
eq(change(edited,'plan','18:40').plan,{date:'2026-12-28',time:'18:40'},'time alone keeps date');
eq(T.reminderLabel(edited.plan,edited.reminder),'16:00','reschedule');
let d = change(edited,'tags','试验 +学习');
d = change(d,'priority','c');
d = change(d,'due','2026-12-29');
d = change(d,'reminder','半小时');
eq(save(d),'(C) 测试二维码定位 #试验 +学习 plan:2026-12-28T16:10 due:2026-12-29 remind:30m','editable fields');
for (const key of ['tags','priority','reminder','plan','due']) d = change(d,key,'');
eq(save(d),'测试二维码定位','clear all');
for (const [k,v] of [['priority','12'],['due','明天 14:00'],['plan','2027-02-30'],
    ['reminder','-1'],['tags','?'],['reminder','999999']])
    rejects(()=>change(original,k,v),'invalid chip '+k);
const note = '明天14:30 #仅备注\n    - [ ] 复查\n    remind:5m';
const withNote = raw+'\n    '+note;
eq(save(parse(example+'\n    '+note)),withNote,'multiline note remains literal');
const t = M.parse(withNote).tasks[0];
eq(t.reminder,10,'app sees reminder');
eq(t.text,'测试二维码定位','task title free of metadata');
eq(M.serialize(t,M.fields(t)),withNote,'lossless app');
const later = {date:'2026-12-28',time:'00:05'};
eq(T.reminderLabel(later,10),'2026-12-27 23:55','midnight');
eq(T.reminderAt({date:'2026-12-28',time:''},10),null,'date only');
eq(T.reminderAt(later,null),null,'no implicit reminders');
eq(T.reminderAt(later,0).getTime(),new Date(2026,11,28,0,5).getTime(),'at start');
eq(T.reminderAt(later,-1),null,'negative');
eq(M.serialize(t,{...M.fields(t),plan:later}),withNote.replace('27T15:00','28T00:05'),'reschedule preserves notes');
eq(M.serialize(t,{...M.fields(t),reminder:0}),withNote.replace('remind:10m','remind:0m'),'on time');
eq(M.serialize(t,{...M.fields(t),reminder:null}),withNote.replace(' remind:10m',''),'cancel');
const changed = M.serialize(t,{...M.fields(t),title:'新标题',priority:'Z',note:'补充'});
eq(T.parseEditorTask(changed).reminder,10,'app title change keeps alarm');
const noTime = {date:later.date,time:''};
eq(T.parseEditorTask(M.serialize(t,{...M.fields(t),plan:noTime})).reminder,null,'app clears time');
const edit = (title,plan,lead) => T.serializeWidgetTask(t,title,plan,'','B',false,lead);
eq(T.parseEditorTask(edit(t.editorText,later)).reminder,10,'widget move');
eq(T.parseEditorTask(edit('新标题',later)).reminder,10,'widget rename');
eq(T.parseEditorTask(edit(t.editorText,later,null)).reminder,null,'widget cancel');
eq(T.parseEditorTask(edit(t.editorText,noTime)).reminder,null,'widget clears time');
eq(T.parseEditorTask('普通文字 remind:10m').reminder,null,'legacy title');
eq(T.parseEditorTask('文字 plan:2026-12-27T15:00 remind:unknown').reminder,null,'unsupported');
const at = new Date(2026,11,27,14,50).getTime();
const tasks = M.parse(raw+'\nx '+raw+'\n'+raw+'\n无时间').tasks;
const query = (ms,seen={},list=tasks) => R.events(T,list,'sample',ms,seen);
eq(query(at-1).next,at,'next alarm');
eq(query(at-1).due,[],'never early');
const alarms = query(at).due;
eq(alarms.length,2,'skip completed and unscheduled');
ok(alarms[0].id!==alarms[1].id,'two identical tasks');
const seen = Object.fromEntries(alarms.map(e=>[e.id,e.expires]));
eq(query(at+100,seen).due,[],'deduplicate until expiry');
eq(query(at+10*60000).due.length,2,'allow late wake before end of start minute');
eq(query(at+11*60000).due,[],'skip stale alarms');
eq(query(at,{},[]).due,[],'removed tasks');
eq(query(at,{},[tasks[1]]).due,[],'completed only');
eq(query(at-1,{},[tasks[1]]).next,Infinity,'completed does not schedule');
for (const key of ['2026-03-08','2026-09-27']) {
    const local = T.dateFromKey(key);
    local.setHours(2,30,0,0);
    const trigger = T.reminderAt({date:key,time:'02:30'},60);
    if (local.getHours()!==2) eq(trigger,null,'nonexistent DST time');
    else eq(trigger.getTime(),local.getTime()-3600000,'local time offset');
}
print('PASS '+n+' quick entry and reminder checks');
