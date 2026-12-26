// SPDX-License-Identifier: GPL-3.0-only
// Pure values for the Shell selectors. Keep the saved representation in
// quick.replaceField so keyboard and pointer input share the same parser.
const pad = n => String(n).padStart(2,'0');

function month(T,key,delta = 0) {
    const date = T.dateFromKey(key);
    if (!date) return null;
    const first = new Date(date.getFullYear(),date.getMonth()+delta,1,12);
    const start = T.localDateKey(first);
    if (!T.dateFromKey(start)) return null;
    const offset = (first.getDay()+6)%7;
    // Six complete rows keep buttons stationary when paging between months.
    const days = Array.from({length:42},(_,i) => {
        const day = T.dayKey(i-offset,first);
        return T.dateFromKey(day) ? day : '';
    });
    return {start,days};
}

function projects(tasks,selected) {
    // Keep the prefix of existing +project tags, including newly typed ones.
    const names = new Map(selected.map(tag => [tag.slice(1),tag]));
    for (const task of tasks) {
        for (const name of task.projects) {
            if (!names.has(name)) names.set(name,'#'+name);
        }
    }
    return [...names.values()];
}

function clock(T,date,time,part,value) {
    const [h,m] = time.split(':').map(Number);
    const total = part === 'hour' ? 60*value+m : part === 'minute' ? 60*h+value : 60*h+m+value;
    const day = T.dayKey(Math.floor(total/1440),T.dateFromKey(date));
    if (!T.dateFromKey(day)) return {date,time};
    const local = (total+1440)%1440;
    return {date:day,time:pad(Math.floor(local/60))+':'+pad(local%60)};
}

function interval(total,delta) {
    return Math.max(0,Math.min(525600,total+delta));
}

function units(total) {
    return [Math.floor(total/1440),Math.floor(total/60)%24,total%60];
}
