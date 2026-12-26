// SPDX-License-Identifier: GPL-3.0-only
// The GNOME shortcut and the text parser must produce identical task fields.
const T=imports.todo, C=imports.choices, Q=imports.quick;
let n=0;
function eq(a,b,why) {
    if (JSON.stringify(a)!==JSON.stringify(b)) throw new Error(why+' '+JSON.stringify(a)+' / '+JSON.stringify(b));
    n++;
}
const now=new Date(2026,11,26,9,0);
const parse=text=>Q.parse(T,text,now);
const edit=(d,key,value)=>parse(Q.replaceField(T,d,key,value,now));

for (const year of [2024,2026,2027,2028,2100]) {
    for (let m=0;m<12;m++) {
        const key=T.localDateKey(new Date(year,m,14,12));
        const grid=C.month(T,key);
        eq(grid.days.length,42,'fixed height');
        eq(new Set(grid.days).size,42,'no DST duplicates');
        eq(T.dateFromKey(grid.days[0]).getDay(),1,'first Monday');
        eq(T.dateFromKey(grid.days[41]).getDay(),0,'last Sunday');
        eq(grid.days.filter(d=>d.startsWith(key.slice(0,7))).length,new Date(year,m+1,0,12).getDate(),'every day');
        eq(C.month(T,key,-1).start,T.localDateKey(new Date(year,m-1,1,12)),'last month');
        eq(C.month(T,key,1).start,T.localDateKey(new Date(year,m+1,1,12)),'next month');
    }
}
eq(C.month(T,'1000-01-01',-1),null,'year minimum');
eq(C.month(T,'9999-12-31',1),null,'year maximum');
eq(C.month(T,'2025-02-29'),null,'invalid key');
eq(C.clock(T,'2027-01-01','00:00','step',-1),{date:'2026-12-31',time:'23:59'},'midnight backwards');
eq(C.clock(T,'2026-12-31','23:59','step',1),{date:'2027-01-01',time:'00:00'},'midnight forwards');
eq(C.clock(T,'9999-12-31','23:59','step',1),{date:'9999-12-31',time:'23:59'},'limit');
const sample=parse('明天下午3点 测试二维码定位 #研发 !A 提前10分钟提醒\n    记录原样保留');
for (let h=0;h<24;h++) {
    const selected=C.clock(T,sample.plan.date,sample.plan.time,'hour',h);
    for (let m=0;m<60;m+=5) {
        const {date,time}=C.clock(T,selected.date,selected.time,'minute',m);
        eq(time,String(h).padStart(2,'0')+':'+String(m).padStart(2,'0'),'select time');
        const changed=edit(sample,'plan',date+' '+time);
        eq(changed.plan,{date,time},'picked time survives parser');
        eq(changed.note,sample.note,'note preserved');
    }
}
for (const lead of [0,5,10,15,30,60,120,180,360,720,1440,2880,4321,525600]) {
    const [days,hours,minutes]=C.units(lead);
    eq(days*1440+hours*60+minutes,lead,'reconstruct custom lead');
    eq(edit(sample,'reminder',String(lead)).reminder,lead,'reminder selection');
}
eq(C.interval(8,-60),0,'minimum');
eq(C.interval(525600,1),525600,'maximum');
eq(C.interval(80,-60),20,'step');
const long='研发'.repeat(60);
eq(C.projects([{projects:['研发','测试','研发',long]},{projects:['学习','工作']}],['+研发','#学习']),
    ['+研发','#学习','#测试','#'+long,'#工作'],'deduplicate selected and existing projects, including long names');
eq(C.projects([],[]),[],'no projects yet');
for (const p of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ')
    eq(edit(sample,'priority',p).priority,p,'pick priority '+p);
let d=parse('测试二维码定位');
for (const [key,value] of [['plan','2026-12-27 15:00'],['tags','#研发'],['priority','A'],['reminder','10']])
    d=edit(d,key,value);
eq(Q.serialize(T,d,now),Q.serialize(T,{...sample,note:''},now),'typed and clicked fields match');
print('PASS '+n+' quick selector checks');
