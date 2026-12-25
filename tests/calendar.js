// SPDX-License-Identifier: GPL-3.0-only
// Pure calendar math and app / GNOME widget round trips. All data in memory.
const M = imports.model;
const T = imports.todo;
let count = 0;
function same(a,b,name) {
    if (JSON.stringify(a) !== JSON.stringify(b))
        throw new Error(name + ' ' + JSON.stringify(a) + ' / ' + JSON.stringify(b));
    count++;
}
function rejects(fn,name) {
    let rejected = false;
    try { fn(); } catch (_) { rejected = true; }
    same(rejected,true,name);
}
const now = new Date(2028,1,29,13,30);
const at = key => T.dateFromKey(key);
const data = [
    '(A) 甲 #工作 plan:2028-02-28T23:58 due:2028-03-02',
    '    - [x] 拆分步骤',
    '跨年 plan:2027-12-30 due:2028-01-02',
    '仅截止 #工作 due:tomorrow',
    '一天 plan:2028-02-29 due:today',
    'x 已完成 #工作 plan:2028-02-29 due:2028-03-01',
    '未安排',
    '单日计划 #工作 plan:2028-03-01',
    '倒序旧记录 plan:2028-03-06 due:2028-03-03',
    '(C) 只有截止 due:29/02/2028',
    '旧格式 plan:2028-03-03 due:bad-token',
].join('\n');
const tasks = M.parse(data).tasks;
const ids = items => items.map(t=>t.originalIndex);
const byDay = (day,view = '@all',fields = {}) =>
    ids(M.visible(tasks,{...M.defaults(view),...fields,day},now));
same(byDay('2028-02-28'),[0],'inclusive start');
same(byDay('2028-02-29'),[0,3,8],'leap day, same-day and due-only counted once');
same(byDay('2028-03-01'),[0,2,6],'month crossing and one-sided dates');
same(byDay('2028-03-02'),[0],'inclusive due');
same(byDay('2028-03-03'),[7,9],'old records keep explicit dates');
same(byDay('2028-03-04'),[],'no made-up dates for reversed interval');
same(byDay('2028-03-06'),[7],'original start visible');
same(byDay('2028-01-01'),[1],'new year');
same(byDay('2028-03-01','#工作',{priority:'A',query:'步骤'}),[0],'project, priority and search');
same(byDay('2028-03-01','@done'),[4],'completed scope');
same(byDay('2028-03-01','@star'),[0],'important scope');
same(byDay('2028-03-01','@today',{sort:'manual'}),[0,2,6],'new day replaces date shortcut');
same(byDay(''),[0,1,2,3,5,6,7,8,9],'all retains unscheduled tasks');
same(M.weekKeys('2027-01-03'),['2026-12-28','2026-12-29','2026-12-30','2026-12-31',
    '2027-01-01','2027-01-02','2027-01-03'],'Monday through Sunday at year boundary');
same(M.monthKeys('2021-02-03').length,28,'4 rows');
same(M.monthKeys('2028-02-29').length,35,'5 rows');
same(M.monthKeys('2026-03-01').length,42,'6 rows');
same(M.moveMonth('2028-01-31',1),'2028-02-01','month-end navigation');
same(M.moveMonth('2028-01-12',-1),'2027-12-01','previous year');
same(M.moveMonth('9999-12-24',1),'9999-12-24','upper bound');
same(M.moveMonth('1000-01-01',-1),'1000-01-01','lower bound');
for (const day of ['2028-02-29','2028-03-12','2028-11-05','2028-04-02','2028-09-24']) {
    const keys = M.monthKeys(day);
    same(new Set(keys).size,keys.length,'distinct days across clock transitions');
    same(at(keys[0]).getDay(),1,'Monday start');
    same(at(keys[keys.length-1]).getDay(),0,'Sunday end');
    for (const options of [{},{view:'@today'},{view:'#工作'},{status:'both',sort:'plan'},
        {status:'done'},{query:'甲',priority:'A',sort:'due'},{when:'@due'},{project:'#工作'}]) {
        const f = {...M.defaults('@all'),...options,day};
        const all = M.calendarItems(tasks,f,now);
        const buckets = M.dayBuckets(all,keys,now);
        for (const key of keys)
            same(ids(buckets.get(key)),ids(M.visible(tasks,{...f,day:key},now)), 'counts, hover and list agree '+key);
    }
}
const long = {plan:{date:'1000-01-01'},dueDate:'9999-12-31'};
const many = Array(150).fill(long);
same(M.dayBuckets(many,['2028-02-29'],now).get('2028-02-29').length,150,'counts independent of pagination');
same(T.shortRange('2027-12-31','2028-01-01',now),'2027/12/31 – 2028/01/01','both years');
same(T.formatSchedule(tasks[0],now),{label:'02/28 – 03/02  ·  23:58',state:'today'},'active span');
same(T.formatSchedule(tasks[0],at('2028-03-03')).state,'past','overdue');
same(T.formatSchedule(tasks[0],at('2028-02-27')).state,'future','future');
same(T.formatSchedule(tasks[4],now).state,'completed','complete');

const save = T.serializeWidgetTask;
const first = raw => M.parse(raw).tasks[0];
const plan = {date:'2028-02-29',time:'14:30'};
const due = '2028-03-03';
for (const priority of ['','A','B','C','Z',...'DEFGHIJKLMNOPQRSTUVWXY']) {
    const raw = save(null,'编写手册 #项目\n备注\n- [ ] 复查',plan,due,priority);
    const t = first(raw);
    same([t.priority||'',t.plan,t.dueDate,t.projects,t.note,t.steps.length],
        [priority,plan,due,['项目'],'备注',1],'read widget task in app '+priority);
    same(save(t,t.editorText,t.plan,t.dueDate,priority),raw,'no-op');
    const changed = first(save(t,t.editorText,null,'',''));
    same([changed.priority,changed.plan,changed.dueDate,changed.notes],[null,null,null,t.notes],'clear controls only');
}
const legacy = [
    'x (B) 文件 +开发 plan:2028-02-29 due:2028-03-01\n\t(B) due:2028-03-01\n\t- [资料] /tmp/文件',
    '文件 {内容 (C) due:2028-03-01\n    第二段\n} (C) #保留 due:2028-03-01',
    '(A) 任务 {due:today 内容} #项目 due:today',
    '标题 (C) +旧 due:tomorrow\\n(C) 旧备注',
    'x 已完成 #开发 (A) plan:2028-02-29T09:00',
    '含 \\#字面符号 plan:research (Z) #项目',
];
for (const raw of legacy) {
    const t = first(raw);
    same(save(t,t.editorText,t.plan,t.dueDate||'',t.priority||''),raw,'legacy no-op');
    const edited = first(save(t,t.editorText,plan,due,'Y'));
    same([edited.priority,edited.plan,edited.dueDate,edited.text,edited.notes,edited.tags,edited.isCompleted],
        ['Y',plan,due,t.text,t.notes,t.tags,t.isCompleted],'legacy metadata edit');
    const copy = first(save(t,t.editorText,plan,due,'Y',true));
    same([copy.isCompleted,copy.notes,copy.priority,copy.dueDate],[false,t.notes,'Y',due],'conflict copy');
}
const done = first('x (A) 旧标题 due:2028-03-02\n    内容');
same(save(done,'新标题\n内容',plan,due,'B'),'x (B) 新标题 plan:2028-02-29T14:30 due:2028-03-03\n    内容','edit completed');
same(save(null,'(A) 文字 due:2028-03-02',null,'',''),'(A) 文字 due:2028-03-02','pasted title');
const pasted = first(save(null,'(A) 文字 due:2028-03-02 plan:2028-02-28',plan,due,'Z'));
same([pasted.text,pasted.priority,pasted.dueDate,pasted.plan],['文字','Z',due,plan],'explicit controls override paste');
const plain = T.parseTodoTasks(T.splitTodoBlocks(['(B) 任务 #项目 plan:2028-02-29 due:2028-03-01']),false,false)[0];
same([plain.editorText,plain.text],['任务 #项目','(B) 任务 #项目'],'no duplicate deadline with badges off');
same(save(null,'任务',null,due,'A'),'(A) 任务 due:2028-03-03','due only');
rejects(()=>save(null,'任务',plan,'2028-02-28','A'),'reject inverted range');
rejects(()=>save(null,'任务',plan,'2028-02-30',''),'reject invalid due');
rejects(()=>save(null,'任务',plan,due,'AB'),'reject invalid priority');
same(save(tasks[7],tasks[7].editorText,tasks[7].plan,tasks[7].dueDate,'A').startsWith('(A) '),true,'non-date edit of old inverted task');
print('PASS ' + count + ' calendar and shared editor checks');
