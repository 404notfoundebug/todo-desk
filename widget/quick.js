// SPDX-License-Identifier: GPL-3.0-only
// Offline quick entry. Only the first line is parsed. A field keeps the
// spans it consumed so editing a chip never leaves a hidden override.
const digits = '零一二三四五六七八九';
const number = '[0-9零〇一二两三四五六七八九十]{1,3}';
const datePattern = '(?:\\d{4}[-/]\\d{1,2}[-/]\\d{1,2}|(?:\\d{4}年)?\\d{1,2}月\\d{1,2}[日号]|' +
    '大后天|后天|今天|明天|(?:下下|下|本|这)?(?:周|星期|礼拜)[一二三四五六日天1-7])';
const period = '(?:凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|今早|今晚|明早|明晚)';
const pad = v => String(v).padStart(2,'0');

function narrow(s) {
    // Keep indexes aligned with the original UTF-16 string, including emoji.
    return s.replace(/[０-９Ａ-Ｚａ-ｚ：！＃＋／－]/g, c => String.fromCharCode(c.charCodeAt(0)-0xfee0));
}

function integer(s) {
    if (/^\d+$/.test(s)) return +s;
    s = s.replace(/两/g,'二').replace(/〇/g,'零');
    if (/^[一二三四五六七八九]?十[一二三四五六七八九]?$/.test(s)) {
        const [a,b] = s.split('十');
        return (a ? digits.indexOf(a) : 1)*10 + (b ? digits.indexOf(b) : 0);
    }
    if (/^零?[零一二三四五六七八九]$/.test(s)) return digits.indexOf(s.slice(-1));
    return NaN;
}

function day(T,s,now) {
    const relative = ['今天','明天','后天','大后天'].indexOf(s);
    if (relative >= 0) return T.dayKey(relative,now);
    const week = /^(下下|下|本|这)?(?:周|星期|礼拜)([一二三四五六日天1-7])$/.exec(s);
    if (week) {
        const target = Number(week[2]) || ('一二三四五六'.indexOf(week[2])+1 || 7);
        let delta = target - (now.getDay() || 7);
        if (week[1] === '下下') delta += 14;
        else if (week[1] === '下' || (!week[1] && delta < 0)) delta += 7;
        return T.dayKey(delta,now);
    }
    const explicit = T.dueKey(s,now);
    if (explicit) return explicit;
    const m = /^(?:(\d{4})年)?(\d{1,2})月(\d{1,2})[日号]$/.exec(s);
    if (!m) return '';
    const md = '-' + pad(+m[2]) + '-' + pad(+m[3]);
    const year = m[1] || now.getFullYear() + (md < T.localDateKey(now).slice(4) ? 1 : 0);
    return T.dueKey(year + md,now);
}

function clock(part,h,m) {
    if (part) {
        if (h > 12 || (h === 0 && part !== '凌晨')) return '';
        if (/下午|傍晚|晚上|今晚|明晚/.test(part) && h < 12) h += 12;
        if (part === '中午' && h < 11) h += 12;
        if ((part === '凌晨' || part === '上午') && h === 12) h = 0;
    }
    if (!Number.isInteger(h) || h > 23 || !Number.isInteger(m) || m > 59) return '';
    return pad(h) + ':' + pad(m);
}

function leadTime(raw) {
    const s = narrow(raw).trim().replace(/\s/g,'').replace(/^提前/,'').replace(/(?:提醒|通知)$/,'');
    if (s === '准时' || s === '按时') return 0;
    if (s === '一刻钟') return 15;
    const m = /^(半|\d{1,6}|[零〇一二两三四五六七八九十]{1,3})(分钟|分|小时|天|m)?$/i.exec(s);
    if (!m || (m[1] === '半' && m[2] !== '小时')) return null;
    const n = m[1] === '半' ? 30 : integer(m[1]) * (m[2] === '小时' ? 60 : m[2] === '天' ? 1440 : 1);
    return Number.isInteger(n) && n <= 525600 ? n : null;
}

function tagsOf(value) {
    const names = new Set();
    const result = [];
    for (const s of narrow(value).split(/[\s、，,]+/u)) {
        if (!s) continue;
        const name = s.replace(/^[#+]/,'');
        if (!/^[\p{L}\p{M}\p{N}_-]+$/u.test(name)) return null;
        if (!names.has(name)) result.push((s.startsWith('+') ? '+' : '#') + name);
        names.add(name);
    }
    return result;
}

function parse(T,source,now = new Date(),project = '') {
    const [line,...rest] = source.replace(/\r\n?/g,'\n').split('\n');
    const note = T.unindentNoteLines(rest.join('\n'));
    const errors = {}, spans = [];
    const tags = [];
    const result = {line,note,spans,errors,title:'',tags,priority:'',plan:null,due:'',reminder:null};
    if (source.length > 8192 || /\0/.test(source)) {
        errors.title = T.tr('Shorten the text and remove control characters.', '请缩短内容并移除控制字符。');
        return result;
    }
    let text = narrow(line);
    // Quoted text and URLs are literal. Mask them without modifying the title.
    text = text.replace(/“[^”]*”|"[^"]*"|https?:\/\/\S+/gi,s => '_'.repeat(s.length));
    const take = (key,regex,accept) => {
        text = text.replace(regex,(...args) => {
            const match = args[0], start = args[args.length-2];
            if (accept(...args.slice(0,-1)) === false) return match;
            spans.push({key,start,end:start+match.length});
            return ' '.repeat(match.length);
        });
    };
    // Allow 任务#项目, but keep C++, C#, version numbers and paths literal.
    take('tags',/(?:(?:^|(?<=[\s,，、]))[#+]|(?<=\p{Script=Han})#)[\p{L}\p{M}\p{N}_-]+/gu,tag => {
        if (!tags.some(t=>t.slice(1)===tag.slice(1))) tags.push(tag);
    });
    if (!tags.length && project) tags.push('#' + project);
    take('priority',/(?:^|(?<=[\s,，、]))(?:!([a-z])|\(([a-z])\))(?=$|[\s,，。])/gi,(_,a,b) => {
        const value = (a || b).toUpperCase();
        if (result.priority && result.priority !== value)
            errors.priority = T.tr('Choose one priority.', '请只设置一个优先级。');
        result.priority = value;
    });
    take('reminder',/提前\s*(?:一刻钟|(?:半|\d{1,6}|[零〇一二两三四五六七八九十]{1,3})\s*(?:分钟|分|小时|天))\s*(?:提醒|通知)|(?:准时|按时)(?:提醒|通知)|(?:^|(?<=\s))remind:\d{1,6}m(?=$|\s)/gi,word => {
        const value = leadTime(word.replace(/^remind:/i,''));
        if (value === null || result.reminder !== null)
            errors.reminder = T.tr('Check the reminder interval.', '请设置一个有效的提醒间隔。');
        result.reminder = value;
    });
    take('due',new RegExp('(?:截止(?:到|日期)?\\s*:?\\s*|(?:^|(?<=\\s))due:)('+datePattern+'|today|tomorrow)','gi'),(_,s) => {
        const key = day(T,s,now);
        if (!key || result.due) errors.due = T.tr('Check the deadline.', '请检查截止日期，保留一个有效日期。');
        result.due = key;
    });
    let date = '', time = '';
    function setDay(key) {
        if (!key || date) errors.plan = T.tr('Check the start date.', '请检查开始日期，保留一个有效日期。');
        date = key;
    }
    function setClock(value) {
        if (!value || time) errors.plan = T.tr('Check the start time.', '请检查开始时刻，保留一个有效时刻。');
        time = value;
    }
    take('plan',/(?:^|(?<=\s))plan:(\d{4}-\d\d-\d\d)(?:T(\d\d:\d\d))?(?=\s|$)/gi,(_,s,t) => {
        setDay(day(T,s,now));
        if (t) setClock(T.normalizePlanTime(t));
    });
    take('plan',/(?<![a-zA-Z0-9_./])(\d{4}-\d\d-\d\d)T(\d\d:\d\d)(?![a-zA-Z0-9_:])/g,(_,s,t) => {
        setDay(day(T,s,now));
        setClock(T.normalizePlanTime(t));
    });
    take('plan',new RegExp('(?<![a-zA-Z0-9_./])('+datePattern+')(?![a-zA-Z_/-])','g'),s=>setDay(day(T,s,now)));
    const hours = '(?:('+period+')\\s*)?('+number+')';
    // A lone "一" in "3点一起出发" belongs to the title.
    const minutes = '(?:半|一刻|三刻|'+number+'分|\\d{1,2}|'+number+'(?=$|[\\s,，。]))';
    take('plan',new RegExp('(?<![a-zA-Z0-9_:./])'+hours+'(?:[:](\\d{1,2})(?![\\d:])|(?:点|时)('+minutes+')?(?:钟)?(?![\\d.分]))','g'),
        (word,part,h,mm,cn,start) => {
            if (!part && word.includes('时') && !cn && !word.endsWith('时钟')) return false;
            if (!part && !mm && !cn && word.endsWith('点')) {
                // Avoid turning 一点点、第一点、3点位、两点之间 into a time.
                if (text[start-1] === '第' || /^(?:点|位|云|坐标|误差|数|之间|标定|校准|定位|法|数据|距离)/.test(text.slice(start+word.length)))
                    return false;
                if (!/^\d+$/.test(h) && !date && start && !/[\s,，、]/.test(text[start-1]))
                    return false;
                if (h === '一' && !date && /[\u3400-\u9fff]/.test(text[start+word.length] || ''))
                    return false;
            }
            if (part === '明早' || part === '明晚') setDay(T.dayKey(1,now));
            else if (part === '今早' || part === '今晚') setDay(T.dayKey(0,now));
            const minute = mm ? Number(mm) : !cn ? 0 : cn === '半' ? 30 :
                cn === '一刻' ? 15 : cn === '三刻' ? 45 : integer(cn.replace(/分$/,''));
            setClock(clock(part,integer(h),minute));
        });
    result.timeOnly = !!time && !date;
    if (result.timeOnly) date = T.localDateKey(now);
    result.plan = date ? {date,time:time || ''} : null;
    let title = line;
    spans.sort((a,b)=>b.start-a.start);
    // Include the adjacent comma in the removable span. Chip edits
    // must not leave punctuation stranded in the task name.
    let right = line.length;
    for (const s of spans) {
        if (s.end < right && /[,，、]/.test(line[s.end])) s.end++;
        else if (s.start && /[,，、]/.test(line[s.start-1])) s.start--;
        right = s.start;
        title = title.slice(0,s.start) + ' ' + title.slice(s.end);
    }
    result.title = title.replace(/\s+/g,' ').trim();
    return result;
}

function validate(T,d,now = new Date()) {
    const error = Object.values(d.errors)[0];
    if (error) return error;
    if (!d.title) return T.tr('Add a task title.', '请输入任务标题。');
    if (d.plan && d.due && d.due < d.plan.date)
        return T.tr('Due date precedes the start.', '截止日期不能早于计划开始日期。');
    if (d.reminder !== null) {
        const at = T.reminderAt(d.plan,d.reminder);
        if (!at) return T.tr('Set a start time for this reminder.', '提醒需要具体时刻，请点计划标签补上时间。');
        if (at <= now) return T.tr('This reminder is in the past.', '提醒时间已过，请修改时间或清除提醒。');
    }
    return '';
}

// Reparse before writing. A plain title must never turn into a completed
// task, an invisible control field, or extra tasks when the file reloads.
function serialize(T,d,now = new Date()) {
    const issue = validate(T,d,now);
    if (issue) throw new Error(issue);
    const title = d.title.replace(/([{}])/g,'\\$1')
        .replace(/(^|\s)([#+])(?=[\p{L}\p{N}\p{M}_-])/gu,'$1\\$2');
    const header = [d.priority ? '('+d.priority+')' : '',title,...d.tags,
        d.plan ? T.planToken(d.plan) : '', d.due ? 'due:'+d.due : '',
        d.reminder === null ? '' : T.reminderToken(d.reminder)].filter(Boolean).join(' ');
    const raw = header + (d.note ? '\n' + d.note.split('\n').map(s => s ? '    '+s : '').join('\n') : '');
    const back = T.parseEditorTask(raw);
    if (back.isCompleted || back.text !== d.title || (back.priority || '') !== d.priority ||
        (back.dueDate || '') !== d.due || back.reminder !== d.reminder ||
        JSON.stringify(back.plan) !== JSON.stringify(d.plan) ||
        JSON.stringify(back.projects) !== JSON.stringify(d.tags.map(t=>t.slice(1))) || back.notes !== d.note)
        throw new Error(T.tr('Check reserved fields in the title.', '标题与清单格式冲突，请检查开头的 x 或重复的日期和标签。'));
    return raw;
}

// Changing a label changes its actual words in the entry. The next
// keystroke and the Enter handler therefore always see the same values.
function replaceField(T,d,key,input,now = new Date()) {
    let line = d.line;
    const value = input.trim();
    if (/[\r\n]/.test(value)) throw new Error(T.tr('Enter one line.', '标签只接受一行文字。'));
    let token = '';
    if (value) {
        if (key === 'priority') {
            const rank = narrow(value).replace(/^!/,'').toUpperCase();
            if (!/^[A-Z]$/.test(rank)) throw new Error(T.tr('Use A to Z.', '请输入 A 到 Z 中的一个字母。'));
            token = '!' + rank;
        } else if (key === 'tags') {
            const tags = tagsOf(value);
            if (!tags?.length) throw new Error(T.tr('Check project names.', '项目名可用文字、数字、下划线或短横线。'));
            token = tags.join(' ');
        } else if (key === 'reminder') {
            const minutes = leadTime(value);
            if (minutes === null) throw new Error(T.tr('Enter minutes, e.g. 10.', '请输入提前的分钟数，例如 10。'));
            token = minutes ? '提前' + minutes + '分钟提醒' : '准时提醒';
        } else {
            const p = parse(T,value,now);
            if (p.title || !p.plan || Object.keys(p.errors).length || p.tags.length || p.priority ||
                p.reminder !== null || p.due || (key === 'due' && p.plan.time))
                throw new Error(key === 'due' ? T.tr('Use YYYY-MM-DD.', '请填写截止日期，例如明天。') :
                    T.tr('Use YYYY-MM-DD HH:MM.', '例如明天 15:00，或只填日期。'));
            const date = p.timeOnly && d.plan ? d.plan.date : p.plan.date;
            token = (key === 'due' ? '截止' : '') + date + (p.plan.time ? ' '+p.plan.time : '');
        }
    }
    for (const span of d.spans) {
        if (span.key === key) line = line.slice(0,span.start) + ' ' + line.slice(span.end);
    }
    line = line.trim().replace(/[ \t]+/g,' ');
    return (key === 'plan' ? [token,line] : [line,token]).filter(Boolean).join(' ') + (d.note ? '\n'+d.note : '');
}
