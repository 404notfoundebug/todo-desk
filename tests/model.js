// SPDX-License-Identifier: GPL-3.0-only
const M = imports.model, T = imports.todo;
let n = 0;
function ok(condition, msg) {
    if (!condition) throw new Error(msg);
    n++;
}
function same(a,b,msg) {
    ok(JSON.stringify(a) === JSON.stringify(b), msg + ' ' + JSON.stringify(a) + ' / ' + JSON.stringify(b));
}
function fail(fn, msg) {
    let hit = false;
    try { fn(); } catch (_) { hit = true; }
    ok(hit, msg);
}
const sample = [
    '(A) 调整角度 #工作 +算法 plan:2028-02-29T14:30 due:2028-03-05',
    '    检查结果', '    - [x] 数据记录', '    - [ ] 复查',
    '    - [资料] /tmp/内 参/报告.pdf', '    - [资料] https://example.org/a%20b', '',
    '补全清单 #工作 plan:2028-02-29',
    'x 已验收 #工作 plan:2028-02-29T11:00',
    '记录测试步骤', '追踪 #算法 (B) plan:2028-03-06T01:01', '次周 #生活 plan:2028-03-07',
    '过期计划 #生活 plan:2028-02-28 due:2028-02-29', '开会 plan:2028-02-29T09:00 due:2028-02-28', ''
].join('\n');
const doc = M.parse(sample), tasks = doc.tasks, now = new Date(2028,1,29,10,0,0);
const idx = (key, f = {}) => M.visible(tasks,{...M.defaults(key),...f},now).map(t=>t.originalIndex);
same(idx('@today'), [7,0,1], 'times before dates');
same(idx('@week'), [7,0,1,4], 'leap year and 7 day range');
same(idx('@past'), [6,7], 'past not whole day');
same(idx('@done'), [2], 'done');
same(idx('@unscheduled'), [3], 'unplanned');
same(idx('@all', {when:'@overdue'}), [7], 'deadline missed');
same(idx('@all', {when:'@due'}), [6], 'deadline today');
same(idx('@all', {when:'2028-02-29',project:'#工作',status:'both',priority:'A', query:'调整 检查 +算法'}),[0],'multi filters');
same(idx('#工作', {status:'done'}),[2],'project completed');
same(idx('@all',{query:'报告.pdf'}),[0],'links');
same(idx('@all',{query:'复查'}),[0],'steps');
same(idx('@star'),[0],'star');
same(idx('@inbox'),[3,7],'inbox');
same(idx('@all',{sort:'priority'}).slice(0,2),[0,4],'priority');
same(idx('@all',{sort:'due'}).slice(0,3),[7,6,0],'due');
same(idx('@all'), [0,1,3,4,5,6,7], 'file order unchanged');
same(tasks[0].checked,1,'count done steps');
same(tasks[0].links.length,2,'links');
same(tasks[0].note,'检查结果','note');
same(M.reschedule({date:'2028-12-31',time:'23:48'},'later'),{date:'2029-01-01',time:'00:18'},'midnight');
same(M.reschedule({date:'2028-02-29',time:''},'monday',now),{date:'2028-03-06',time:''},'next monday');
for (let i = 0; i < 7; i++) {
    const base = new Date(2028,1,28+i,23,59);
    same(M.reschedule(null,'monday',base),{date:'2028-03-06',time:''},'next monday from ' + i);
}
same(M.reschedule(null,'tomorrow',now),{date:'2028-03-01',time:''},'tomorrow');
same(M.planFrom('2028-02-29','９：２５'), {date:'2028-02-29',time:'09:25'}, 'local time');
same(M.planFrom('',''),null,'clear');
fail(()=>M.reschedule(tasks[1].plan,'later'),'date-only no accidental time');
fail(()=>M.planFrom('2026-02-29',''),'bad date');
fail(()=>M.planFrom('','14:35'),'no date');
fail(()=>M.planFrom('2028-02-29','25:08'),'bad time');
for (const [s,out] of [['Today','2028-02-29'],['tomorrow','2028-03-01'],['29/02/2028','2028-02-29'],['02/29/2028','2028-02-29'],['2028/2/9','2028-02-09'],['2028-02-31','']])
    same(M.dueKey(s,now),out,'due');
for (const s of ['__all__','__inbox__','__completed__','开发','学习_1','--my-option'])
    ok(/^[@#]/.test(M.viewForProject(s)),'launch id');
for (const s of ['javascript:alert(1)','file:///tmp/test','data:text/plain,b','smb://example/file','http://','http://a b','/tmp/file\nbad','https://user@host','foo']) fail(()=>M.linkType(s),'reject ' + s);
for (const s of ['~/文档/表格.pdf','/tmp/alpha β','/tmp/$(touch foo)']) same(M.linkType(s),'file','local');
for (const s of ['https://example.com/h?j=1','http://127.0.0.1:8080/文档']) same(M.linkType(s),'web','web');
const old = [
    ...tasks.map(t=>t.source), '先测试 {原始备注} #开发', 'x 备注 {第一段\n  第二段\n} +开发',
    '保留转义 \\{原样\\} #项目', '保留 /#字面 +开发', '说明\\n两行文字',
    '活儿 (C) #Q due:tomorrow', 'x (Z) 编号\n\t旧备注\n\n\t第二段',
    '标记 #工作 +学习 due:2026/1/2\n    备注含 \\n 和 {未配对', '任务\n    - [X] 四\n    后续备注',
];
for (const raw of old) {
    const t = M.parse(raw).tasks[0], d = M.fields(t);
    same(M.serialize(t,d),raw,'lossless');
    d.plan = {date:'2028-02-29',time:'00:00'};
    const updated = M.parse(M.serialize(t,d)).tasks[0];
    same(updated.plan,d.plan,'plan edit');
    same(updated.dueDate,t.dueDate,'deadline unchanged');
    same(updated.notes,t.notes,'notes unchanged');
    same(updated.isCompleted,t.isCompleted,'completion preserved');
    d.title = '编辑后的中文标题';
    const result = M.parse(M.serialize(t,d)).tasks[0];
    same(result.text,d.title,'title');
    same(result.notes,t.notes,'edit title kept notes');
    same(result.tags,t.tags,'original tags kept');
    d.steps.push({done:false,text:'核对'});
    d.links.push('/tmp/文件.pdf');
    const next = M.parse(M.serialize(t,d)).tasks[0];
    same(next.steps,d.steps,'steps');
    same(next.links,d.links,'links');
    same(next.note,t.note,'plain note');
}
let first = tasks[0], values = M.fields(first);
values.steps[1].done=true;
const replaced = M.replace(doc,first,M.serialize(first,values));
same(replaced.text,sample.replace('- [ ] 复查','- [x] 复查'),'only one step changed');
let d2 = M.parse(M.toggle(doc,first).text);
same(M.toggle(d2,d2.tasks[0]).text,sample,'restore exact');
same(M.parse(M.replace(doc,null,'测试 #项目\n    文本').text).tasks.length,tasks.length+1,'append');
same(M.parse(M.replace(doc,tasks[1],null).text).tasks.length,tasks.length-1,'remove one');
same(M.parse(M.move(doc,0,4,true).text).tasks[4].notes,first.notes,'drag down');
same(M.parse(M.move(doc,4,0,false).text).tasks[0].rawLine,tasks[4].rawLine,'drag up');
fail(()=>M.replace(doc,M.parse(sample).tasks[0],'别的任务'),'stale identity');
fail(()=>M.replace(M.parse('任务 {未闭合'),null,'下一项'),'unclosed brace');
fail(()=>M.serialize(null,{...M.fields(null),title:'x 引起歧义'}),'invalid completion');
for (let i=0;i<26;i++) {
    const priority=String.fromCharCode(65+i);
    const val={...M.fields(null),title:'复核 #文本 {参数}',priority,tags:'+原始 #项目',due:'2028-03-01',plan:{date:'2028-02-29',time:''}};
    const task=M.parse(M.serialize(null,val)).tasks[0];
    same(task.priority,priority,'priority A to Z');
    same(task.tags,['+原始','#项目'],'project marker');
    same(task.text,val.title,'literal title');
}
print('PASS ' + n + ' model checks');
