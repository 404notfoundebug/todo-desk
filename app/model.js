// SPDX-License-Identifier: GPL-3.0-only
// File positions always refer to the exact snapshot which produced the view.
// No persistent task IDs or second database are needed.
const {GLib} = imports.gi;
const T = imports.todo;
function eq(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
}
const pad = n => String(n).padStart(2, '0');
const TAG = /^[\p{L}\p{N}\p{M}_-]+$/u;

function check(ok, message) {
    if (!ok) throw new Error(message);
}

function dateLabel(key, now = new Date()) {
    if (key === T.localDateKey(now)) return '今天';
    if (key === T.dayKey(1, now)) return '明天';
    if (key === T.dayKey(-1, now)) return '昨天';
    const date = T.dateFromKey(key);
    if (!date || date.getFullYear() !== now.getFullYear()) return key;
    return (date.getMonth() + 1) + '月' + date.getDate() + '日';
}

function weekDay(key) {
    const date = T.dateFromKey(key);
    return date ? '周' + '日一二三四五六'[date.getDay()] : '';
}

function dueKey(token, now = new Date()) {
    return T.dueKey(token, now);
}

// All grid arithmetic uses local noon. A week can straddle a month, a year,
// or a daylight-saving boundary without becoming a 23/25-hour date offset.
function weekKeys(day) {
    const date = T.dateFromKey(day);
    const skip = (date.getDay() + 6) % 7;
    return Array.from({length:7}, (_,i) => T.dayKey(i - skip, date));
}

function monthKeys(day) {
    const date = T.dateFromKey(day);
    const first = new Date(date.getFullYear(),date.getMonth(),1,12);
    const n = new Date(date.getFullYear(),date.getMonth()+1,0,12).getDate();
    const skip = (first.getDay()+6)%7;
    return Array.from({length:Math.ceil((skip+n)/7)*7}, (_,i) => T.dayKey(i-skip, first));
}

function moveMonth(day,delta) {
    const date = T.dateFromKey(day);
    const first = new Date(date.getFullYear(),date.getMonth()+delta,1,12);
    const key = T.localDateKey(first);
    return T.dateFromKey(key) ? key : day;
}

function dateScope(f) {
    // A selected calendar date replaces the left sidebar's time shortcut.
    // Project, priority, status, search and explicit filters still apply.
    return ['@today','@week','@unscheduled','@past'].includes(f.view) ? '@all' : f.view;
}

function calendarItems(tasks,f,now = new Date()) {
    return visible(tasks,{...f,view:dateScope(f),day:''},now);
}

// Index only the displayed keys, even for events spanning several years.
// Counts cover the entire list, independently of the 100-row render limit.
function dayBuckets(tasks, keys, now = new Date()) {
    const byDay = new Map(keys.map(k => [k,[]]));
    if (!keys.length) return byDay;
    const first = keys[0], last = keys[keys.length - 1];
    for (const task of tasks) {
        const span = T.scheduleSpan(task,now);
        if (!span.start) continue;
        if (span.start === span.end || span.reversed) {
            byDay.get(span.start)?.push(task);
            if (span.reversed) byDay.get(span.end)?.push(task);
            continue;
        }
        if (span.end < first || span.start > last) continue;
        for (const key of keys) {
            if (key > span.end) break;
            if (key >= span.start) byDay.get(key).push(task);
        }
    }
    return byDay;
}

function planFrom(date, time) {
    date = date.trim();
    time = T.normalizePlanTime(time);
    check(time !== null, '请填写有效的时刻，例如 14:30，或留空。');
    if (!date && !time) return null;
    check(date, '请先选择计划日期。');
    check(T.dateFromKey(date), '请填写有效的计划日期，例如 2026-12-18。');
    return {date, time};
}

function reschedule(plan, action, now = new Date()) {
    if (action === 'clear') return null;
    if (action === 'later') {
        check(plan && plan.time, '请先填写计划时刻，再推迟 30 分钟。');
        const at = T.dateFromKey(plan.date);
        const [h, m] = plan.time.split(':').map(Number);
        at.setHours(h, m, 0, 0);
        at.setMinutes(at.getMinutes() + 30);
        return planFrom(T.localDateKey(at), pad(at.getHours()) + ':' + pad(at.getMinutes()));
    }
    const key = action === 'monday' ? T.dayKey(8 - (now.getDay() || 7), now)
        : action === 'tomorrow' ? T.dayKey(1, now) : action === 'today' ? T.localDateKey(now) : action;
    return planFrom(key, plan?.time || '');
}

function parseTags(value) {
    const result = [];
    for (const token of value.trim().split(/[\s,，、]+/u)) {
        if (!token) continue;
        const name = token.replace(/^[#+]/, '');
        check(TAG.test(name), '项目名可以包含文字、数字、下划线或短横线。多个项目用空格分隔。');
        if (!result.some(tag => tag.slice(1) === name))
            result.push((token.startsWith('+') ? '+' : '#') + name);
    }
    return result;
}

function linkType(target) {
    check(typeof target === 'string' && target.trim() === target && target.length > 0 &&
        !/[\0-\x1f\x7f]/.test(target), '请填写文件路径、文件夹路径或网页地址。');
    if (target.startsWith('~/') || GLib.path_is_absolute(target)) return 'file';
    if (/^https?:\/\//i.test(target) && !/[\s\\]/u.test(target)) {
        try {
            const uri = GLib.Uri.parse(target, GLib.UriFlags.NONE);
            if (uri.get_host() && !uri.get_userinfo()) return 'web';
        } catch (_) { /* invalid URL */ }
    }
    throw new Error('只支持本地绝对路径、~/ 开头的路径或有效的 http(s) 网页地址。');
}

function splitNotes(notes) {
    const result = {text: [], steps: [], links: [], order: []};
    for (const line of notes ? notes.split('\n') : []) {
        const step = /^- \[([ xX])\] (.+)$/.exec(line);
        const link = /^- \[资料\] (.+)$/.exec(line);
        if (step && step[2].trim()) {
            result.order.push('steps');
            result.steps.push({done: step[1] !== ' ', text: step[2]});
        } else if (link && link[1].trim()) {
            result.order.push('links');
            result.links.push(link[1]);
        } else {
            result.order.push('text');
            result.text.push(line);
        }
    }
    return result;
}

function enrich(t, block, lines) {
    const meta = T.splitTaskNote(t.rawLine.replace(/^x\s+/, '')).outsideText;
    const tags = [];
    for (const match of meta.matchAll(/(?:^|\s)([#+][\p{L}\p{M}\p{N}_-]+)/gu)) {
        if (!tags.some(tag => tag.slice(1) === match[1].slice(1))) tags.push(match[1]);
    }
    const parts = splitNotes(t.notes);
    return Object.assign(t, {
        block, source: lines.slice(block.startLine, block.endLine + 1).join('\n'),
        tags, parts, steps: parts.steps, links: parts.links, note: parts.text.join('\n'),
        checked: parts.steps.filter(s => s.done).length,
        haystack: [t.text, t.notes, ...tags].join(' ').toLocaleLowerCase(),
    });
}

function parse(text) {
    const lines = text.split('\n');
    const blocks = T.splitTodoBlocks(lines);
    const tasks = T.parseTodoTasks(blocks).map((task, i) => enrich(task, blocks[i], lines));
    return {text, lines, tasks};
}

function fields(task) {
    return {
        title: task?.text || '', tags: task?.tags.slice() || [],
        priority: task?.priority || '', due: task?.dueDate || '',
        plan: task?.plan ? {...task.plan} : null, reminder: task?.reminder ?? null, note: task?.note || '',
        steps: task?.steps.map(s => ({...s})) || [], links: task?.links.slice() || [],
    };
}

function normalize(input, task = null) {
    const d = {...input};
    d.title = d.title.trim().replace(/[ \t]+/g, ' ');
    check(d.title && !/[\r\n\0]/.test(d.title), '请填写单行任务标题。');
    d.tags = parseTags(Array.isArray(d.tags) ? d.tags.join(' ') : d.tags);
    d.due = d.due.trim();
    if (d.due && d.due !== task?.dueDate) {
        const key = dueKey(d.due);
        check(key, '请填写有效的截止日期，或清空截止日期。');
        d.due = key;
    }
    check(/^[A-Z]?$/.test(d.priority), '优先级范围是 A 至 Z。');
    if (d.plan) d.plan = planFrom(d.plan.date, d.plan.time);
    if (d.reminder === undefined) d.reminder = task?.reminder ?? null;
    if (!d.plan?.time) d.reminder = null;
    check(d.reminder === null || T.reminderAt(d.plan,d.reminder), '请检查提醒时间。');
    d.note = d.note.replace(/\r\n?/g, '\n');
    d.steps = d.steps.map(s => {
        check(s.text.trim() && !/[\r\n\0]/.test(s.text), '步骤内容不能为空，暂时不用的步骤可以移除。');
        return {done: !!s.done, text: s.text.trim()};
    });
    d.links = d.links.map((s, i) => {
        const target = s.trim();
        if (target !== task?.links[i]) linkType(target);
        return target;
    });
    return d;
}

// Preserve all untouched ordinary note lines, even if steps were interspersed,
// used tab indentation, or carried literal escaped newlines and braces.
function noteLines(task, d) {
    const old = task?.parts;
    const changedText = d.note !== (task?.note || '');
    const body = d.note ? d.note.split('\n') : [];
    const groups = {
        text: body,
        steps: d.steps.map(s => '- [' + (s.done ? 'x' : ' ') + '] ' + s.text),
        links: d.links.map(s => '- [资料] ' + s),
    };
    const raw = task?.source.split('\n').slice(1) || [];
    const rawOK = raw.length && raw.length === old?.order.length &&
        T.countBraceDelta(task.source.split('\n')[0]) === 0;
    const indent = rawOK
        ? raw.reduce((a, s) => s.trim() && (!a || s.match(/^[\t ]*/)[0].length < a.length)
            ? s.match(/^[\t ]*/)[0] : a, '') || '    ' : '    ';
    const result = [];
    const add = line => result.push(line ? indent + line : '');
    const positions = {text: 0, steps: 0, links: 0};
    if (old) {
        for (let i = 0; i < old.order.length; i++) {
            const group = old.order[i];
            const slot = positions[group]++;
            if (slot >= groups[group].length) continue;
            if (rawOK && ((group === 'text' && !changedText) ||
                (group === 'steps' && eq(old.steps[slot], d.steps[slot])) ||
                (group === 'links' && old.links[slot] === d.links[slot])))
                result.push(raw[i]);
            else add(groups[group][slot]);
        }
    }
    for (const key of ['text', 'steps', 'links'])
        groups[key].slice(positions[key]).forEach(add);
    return result;
}

function serialize(task, value) {
    const d = normalize(value, task);
    const orig = fields(task);
    const sameHeader = task && ['title','tags','priority','due'].every(key => eq(d[key], orig[key]));
    const sameBody = task && ['steps','links','note'].every(key => eq(d[key], orig[key]));
    let raw;
    if (sameHeader && sameBody) {
        if (eq(d.plan, task.plan) && d.reminder === orig.reminder) return task.source;
        const text = T.changeReminder(T.editPlannedTask(task, task.editableText, d.plan),
            orig.reminder, d.reminder);
        raw = task.source.slice(0, task.source.indexOf(task.rawLine)) + text +
            task.source.slice(task.source.indexOf(task.rawLine) + task.rawLine.length);
    } else {
        const plain = task && !T.splitTaskNote(task.rawLine).usedBraces &&
            !task.source.split('\n')[0].includes('\\n');
        let header;
        if (sameHeader && plain) {
            header = T.changeReminder(T.editPlannedTask(task, task.editableText, d.plan),
                orig.reminder, d.reminder).split('\n')[0];
        } else {
            const title = d.title.replace(/([{}])/g, '\\$1')
                .replace(/(^|\s)([#+])(?=[\p{L}\p{M}\p{N}_-])/gu, '$1\\$2');
            header = [task?.isCompleted ? 'x' : '', d.priority ? '(' + d.priority + ')' : '',
                title, ...d.tags, d.plan ? T.planToken(d.plan) : '', d.due ? 'due:' + d.due : '',
                d.reminder === null ? '' : T.reminderToken(d.reminder)]
                .filter(Boolean).join(' ');
        }
        const tail = sameBody && plain ? task.source.split('\n').slice(1) : noteLines(task, d);
        raw = [header, ...tail].join('\n');
    }
    const checkDoc = parse(raw);
    const test = checkDoc.tasks[0];
    check(checkDoc.tasks.length === 1 && test.isCompleted === !!task?.isCompleted &&
        test.text === d.title && (test.priority || '') === d.priority &&
        (test.dueDate || '') === d.due && eq(test.plan, d.plan) && test.reminder === d.reminder &&
        eq(test.projects, d.tags.map(tag => tag.slice(1))),
    '标题与清单的控制字段冲突。请检查开头的 x、优先级、plan、due 或大括号。');
    check(eq(test.steps, d.steps) && eq(test.links, d.links) &&
        test.note.trim() === d.note.trim(),
    '备注格式与清单语法冲突。请用步骤或资料栏添加专用清单行，原任务未改动。');
    return raw;
}

function replace(doc, task, raw) {
    let text, index, count = doc.tasks.length;
    if (!task) {
        check(raw, '新建内容不能为空。');
        const sep = doc.text && !doc.text.endsWith('\n') ? '\n' : '';
        text = doc.text + sep + raw + '\n';
        index = count++;
    } else {
        index = task.originalIndex;
        check(doc.tasks[index] === task, '任务已变动，请重新核对。');
        const {startLine, endLine} = task.block;
        const lines = doc.lines.slice();
        lines.splice(startLine, endLine - startLine + 1, ...(raw ? raw.split('\n') : []));
        text = lines.join('\n');
        if (!raw) count--;
    }
    const blocks = T.splitTodoBlocks(text.split('\n'));
    check(blocks.length === count && (!raw || blocks[index]?.rawText === raw.trim()),
        '修改会影响相邻任务。请先检查清单中的缩进或未闭合的大括号。');
    return {text, index: raw ? index : null};
}

function toggle(doc, task) {
    const text = task.isCompleted ? task.source.replace(/^([ \t]*)x /, '$1') :
        task.source.replace(/^([ \t]*)/, '$1x ');
    return replace(doc, task, text);
}

function move(doc, from, to, after) {
    const {tasks, lines} = doc;
    check(tasks[from] && tasks[to], '任务已变动，请重新核对。');
    if (from === to) return {text: doc.text, index: from};
    const ordered = tasks.slice();
    const [task] = ordered.splice(from, 1);
    const index = to - (from < to ? 1 : 0) + (after ? 1 : 0);
    ordered.splice(index, 0, task);
    const result = [];
    let start = 0;
    for (let i = 0; i < tasks.length; i++) {
        const b = tasks[i].block;
        result.push(...lines.slice(start, b.startLine), ordered[i].source);
        start = b.endLine + 1;
    }
    const text = result.concat(lines.slice(start)).join('\n');
    const blocks = T.splitTodoBlocks(text.split('\n'));
    check(blocks.length === tasks.length && blocks.every((b, i) => b.rawText === ordered[i].rawLine),
        '清单中有特殊缩进，本次没有移动任务。');
    return {text, index};
}

function past(task, now) {
    return !!task.plan && T.formatPlan(task.plan, false, now).state === 'past';
}

function viewForProject(id) {
    if (id === '__completed__') return '@done';
    if (id === '__inbox__') return '@inbox';
    if (id === '__all__') return '@all';
    return TAG.test(id) ? '#' + id : '@all';
}

function inView(t, view, now) {
    const date = t.plan?.date;
    switch (view) {
    case '@all': case '@done': return true;
    case '@inbox': return !t.projects.length;
    case '@star': return t.priority === 'A';
    case '@today': return date === T.localDateKey(now);
    case '@week': return !!date && date >= T.localDateKey(now) && date <= T.dayKey(6, now);
    case '@unscheduled': return !date;
    case '@past': return past(t, now);
    case '@due': return !!t.dueDate && dueKey(t.dueDate, now) === T.localDateKey(now);
    case '@overdue': return !!dueKey(t.dueDate, now) && dueKey(t.dueDate, now) < T.localDateKey(now);
    default: return view.startsWith('#') && t.projects.includes(view.slice(1));
    }
}

function defaults(view) {
    return {view, status: view === '@done' ? 'done' : 'open', project: '', when: '', day: '',
        priority: '', query: '', sort: ['@today', '@week', '@past'].includes(view) ? 'plan' : 'manual'};
}

function visible(tasks, f, now = new Date()) {
    const view = f.day ? dateScope(f) : f.view;
    const words = f.query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    const result = tasks.filter(t => {
        if ((f.status === 'open' && t.isCompleted) || (f.status === 'done' && !t.isCompleted)) return false;
        if (!inView(t, view, now) || (f.project && !inView(t, f.project, now))) return false;
        if (f.day && !T.onDate(T.scheduleSpan(t,now),f.day)) return false;
        if (f.when && !(f.when.startsWith('@') ? inView(t, f.when, now) : t.plan?.date === f.when)) return false;
        if (f.priority && (t.priority || '-') !== f.priority) return false;
        return words.every(w => t.haystack.includes(w));
    });
    const key = t => f.sort === 'plan' ? (t.plan ? t.plan.date + ' ' + (t.plan.time || '99:99') : '~')
        : f.sort === 'due' ? dueKey(t.dueDate, now) || '~'
            : f.sort === 'priority' ? t.priority || '~' : '';
    if (f.sort !== 'manual') {
        result.sort((a, b) => {
            if (f.sort === 'title') return a.text.localeCompare(b.text, 'zh-CN');
            const ak = key(a), bk = key(b);
            return ak < bk ? -1 : ak > bk ? 1 : a.originalIndex - b.originalIndex;
        });
    }
    return result;
}

function group(task, filter, now = new Date()) {
    if (filter.sort !== 'plan') return '';
    if (filter.day) return '';
    if (!task.plan) return '待安排';
    if (filter.view === '@today') return task.plan.time ? '按时刻安排' : '只设日期';
    const date = task.plan.date;
    return dateLabel(date, now) + '  ·  ' + weekDay(date);
}
