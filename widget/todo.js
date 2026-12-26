// SPDX-License-Identifier: GPL-3.0-only
// Based on Hamza-Djellal/todo-widget 00184c1, version 6.
// Modified 2026-12-16 for GNOME Shell 42, local plans and Chinese locales.
// Modified 2026-12-25 for shared date ranges and widget priority editing.
// Modified 2026-12-26 for optional reminders relative to local start times.
// Pure todo.txt parsing and formatting, shared with the preferences window.
const {GLib} = imports.gi;
const chinese = GLib.get_language_names()[0].startsWith('zh');

function tr(en, zh) {
    return chinese ? zh : en;
}

function countBraceDelta(line) {
    let delta = 0;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '\\' && i + 1 < line.length) {
            i++;
            continue;
        }
        if (ch === '{') {
            delta++;
        }
        else if (ch === '}') {
            delta--;
        }
    }
    return delta;
}
const NOTE_INDENT = '    ';

function isIndentedNoteLine(rawLine) {
    return /^[\t ]+\S/.test(rawLine);
}

function splitTodoBlocks(rawLines) {
    const blocks = [];
    let startLine = -1;
    let blockLines = [];
    let lastContentEndLine = -1;
    let pendingBlankLines = [];
    let braceDepth = 0;
    const flushBlock = () => {
        if (startLine === -1 || blockLines.length === 0)
            return;
        blocks.push({
            taskIndex: blocks.length,
            startLine,
            endLine: lastContentEndLine,
            rawText: blockLines.join('\n').trim(),
        });
        startLine = -1;
        blockLines = [];
        lastContentEndLine = -1;
        pendingBlankLines = [];
        braceDepth = 0;
    };
    for (let i = 0; i < rawLines.length; i++) {
        const rawLine = rawLines[i].replace(/\r$/, '');
        const trimmed = rawLine.trim();
        if (startLine === -1) {
            if (trimmed.length === 0)
                continue;
            startLine = i;
            blockLines = [rawLine];
            lastContentEndLine = i;
            pendingBlankLines = [];
            braceDepth = Math.max(0, countBraceDelta(rawLine));
            continue;
        }
        if (braceDepth > 0) {
            blockLines.push(rawLine);
            if (trimmed.length > 0) {
                lastContentEndLine = i;
            }
            braceDepth = Math.max(0, braceDepth + countBraceDelta(rawLine));
            continue;
        }
        if (trimmed.length === 0) {
            pendingBlankLines.push(rawLine);
            continue;
        }
        if (isIndentedNoteLine(rawLine)) {
            if (pendingBlankLines.length > 0) {
                blockLines.push(...pendingBlankLines);
                pendingBlankLines = [];
            }
            blockLines.push(rawLine);
            lastContentEndLine = i;
            continue;
        }
        flushBlock();
        startLine = i;
        blockLines = [rawLine];
        lastContentEndLine = i;
        braceDepth = Math.max(0, countBraceDelta(rawLine));
    }
    flushBlock();
    return blocks;
}

function unindentNoteLines(rawNote) {
    const lines = rawNote.replace(/\r\n/g, '\n').split('\n');
    while (lines.length > 0 && lines[0].trim().length === 0) {
        lines.shift();
    }
    while (lines.length > 0 && lines[lines.length - 1].trim().length === 0) {
        lines.pop();
    }
    if (lines.length === 0)
        return '';
    let minIndent = Infinity;
    for (const line of lines) {
        if (line.trim().length === 0)
            continue;
        const match = line.match(/^[\t ]*/);
        const indentLen = match ? match[0].length : 0;
        if (indentLen < minIndent) {
            minIndent = indentLen;
        }
    }
    if (!Number.isFinite(minIndent) || minIndent <= 0) {
        return lines.map((l) => l.trimEnd()).join('\n');
    }
    return lines
        .map((l) => (l.trim().length === 0 ? '' : l.slice(minIndent).trimEnd()))
        .join('\n');
}

function extractBraceNote(rawTaskText) {
    let openIdx = -1;
    for (let i = 0; i < rawTaskText.length; i++) {
        const ch = rawTaskText[i];
        if (ch === '\\' && i + 1 < rawTaskText.length) {
            i++;
            continue;
        }
        if (ch === '{') {
            openIdx = i;
            break;
        }
    }
    if (openIdx === -1) {
        return {
            outsideText: rawTaskText,
            noteText: '',
            usedBraces: false,
        };
    }
    let depth = 0;
    let closeIdx = -1;
    for (let i = openIdx; i < rawTaskText.length; i++) {
        const ch = rawTaskText[i];
        if (ch === '\\' && i + 1 < rawTaskText.length) {
            i++;
            continue;
        }
        if (ch === '{') {
            depth++;
        }
        else if (ch === '}') {
            depth--;
            if (depth === 0) {
                closeIdx = i;
                break;
            }
        }
    }
    const before = rawTaskText.slice(0, openIdx).trim();
    const rawInside = closeIdx !== -1
        ? rawTaskText.slice(openIdx + 1, closeIdx)
        : rawTaskText.slice(openIdx + 1);
    const after = closeIdx !== -1 ? rawTaskText.slice(closeIdx + 1).trim() : '';
    const outsideParts = [];
    if (before.length > 0)
        outsideParts.push(before);
    if (after.length > 0)
        outsideParts.push(after);
    const noteText = rawInside.includes('\n') ? unindentNoteLines(rawInside) : rawInside.trim();
    return {
        outsideText: outsideParts.join(' '),
        noteText,
        usedBraces: true,
    };
}

function splitTaskNote(rawTaskText) {
    const lines = rawTaskText.replace(/\r\n/g, '\n').split('\n');
    const line0BraceDelta = countBraceDelta(lines[0]);
    if (lines.length > 1 && line0BraceDelta === 0) {
        return {
            outsideText: lines[0].trim(),
            noteText: unindentNoteLines(lines.slice(1).join('\n')),
            usedBraces: false,
        };
    }
    const braceExtracted = extractBraceNote(rawTaskText);
    if (braceExtracted.usedBraces) {
        return braceExtracted;
    }
    const expanded = rawTaskText.replace(/\\n/g, '\n');
    if (expanded.includes('\n')) {
        const expLines = expanded.split('\n');
        return {
            outsideText: expLines[0].trim(),
            noteText: unindentNoteLines(expLines.slice(1).join('\n')),
            usedBraces: false,
        };
    }
    return {
        outsideText: rawTaskText,
        noteText: '',
        usedBraces: false,
    };
}

function serializeTaskText(raw) {
    const normalized = raw.replace(/\r\n/g, '\n').trim();
    if (normalized.length === 0)
        return '';
    const expanded = normalized.replace(/\\n/g, '\n');
    const lines = expanded.split('\n');
    if (lines.length <= 1) {
        return expanded.trim();
    }
    const mainLine = lines[0].trim();
    const cleanNote = unindentNoteLines(lines.slice(1).join('\n'));
    if (cleanNote.length === 0) {
        return mainLine;
    }
    const indentedNotes = cleanNote
        .split('\n')
        .map((l) => (l.length > 0 ? `${NOTE_INDENT}${l}` : ''))
        .join('\n');
    return mainLine.length > 0 ? `${mainLine}\n${indentedNotes}` : cleanNote;
}

// A plan is a local calendar date, optionally with a wall-clock time.
// Avoid Date.parse("YYYY-MM-DD") since it treats date-only input as UTC.
function localDateKey(date = new Date()) {
    return [String(date.getFullYear()).padStart(4, '0'),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0')].join('-');
}

function dateFromKey(key) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
    if (!match || +match[1] < 1000)
        return null;
    const date = new Date(+match[1], +match[2] - 1, +match[3], 12);
    return localDateKey(date) === key ? date : null;
}

function dayKey(offset, from = new Date()) {
    return localDateKey(new Date(from.getFullYear(), from.getMonth(), from.getDate() + offset, 12));
}

// An empty time explicitly means "date only". null means invalid input.
function normalizePlanTime(input) {
    const text = input.trim().replace(/：/g, ':')
        .replace(/[０-９]/g, digit => String(digit.charCodeAt(0) - 0xff10));
    if (!text)
        return '';
    const m = /^(\d{1,2})(?::?(\d{2}))$/.exec(text);
    if (!m || +m[1] > 23 || +m[2] > 59)
        return null;
    return m[1].padStart(2, '0') + ':' + m[2];
}

function formatPlan(plan, completed = false, now = new Date()) {
    const today = localDateKey(now);
    const date = dateFromKey(plan.date);
    let label;
    if (plan.date === today)
        label = tr('Today', '今天');
    else if (plan.date === dayKey(1, now))
        label = tr('Tomorrow', '明天');
    else if (date.getFullYear() !== now.getFullYear())
        label = plan.date;
    else {
        const month = date.getMonth() + 1;
        const day = date.getDate();
        const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        label = tr(monthNames[month - 1] + ' ' + day, month + '月' + day + '日');
    }
    if (plan.time)
        label += '  ' + plan.time;
    const clock = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    let state = 'future';
    if (completed)
        state = 'completed';
    else if (plan.date < today || (plan.date === today && plan.time && plan.time < clock))
        state = 'past';
    else if (plan.date === today)
        state = 'today';
    return {label, state};
}

// Match only complete, valid metadata tokens outside notes. Leave malformed
// tokens and prose such as "plan:research" intact when editing another field.
function splitPlan(title) {
    const re = /(^|[ \t])plan:(\d{4}-\d{2}-\d{2})(?:T([0-2]\d:[0-5]\d))?(?=[ \t]|$)/gi;
    let match;
    while ((match = re.exec(title)) !== null) {
        const date = match[2];
        const time = match[3] || '';
        if (!dateFromKey(date) || normalizePlanTime(time) === null)
            continue;
        return {
            plan: {date, time},
            title: (title.slice(0, match.index) + title.slice(re.lastIndex)).trim(),
        };
    }
    return {plan: null, title};
}

// Insert metadata on the title line before a legacy brace note. Never append
// to a trailing note line, where it would become part of the note.
function appendTaskToken(text, token) {
    const nl = text.indexOf('\n');
    const first = nl < 0 ? text : text.slice(0, nl);
    let position = first.length;
    for (let i = 0; i < first.length; i++) {
        if (first[i] === '\\') {
            if (first[i + 1] === 'n') {
                position = i;
                break;
            }
            i++;
        } else if (first[i] === '{') {
            position = i;
            break;
        }
    }
    const before = text.slice(0, position).trimEnd();
    const after = text.slice(position);
    return (before ? before + ' ' : '') + token + (after.startsWith('{') ? ' ' : '') + after;
}

function planToken(plan) {
    return 'plan:' + plan.date + (plan.time ? 'T' + plan.time : '');
}

// Store an offset, not a second date. A reschedule, including across midnight
// or a daylight-saving change, keeps the same lead time in elapsed minutes.
function reminderAt(plan, minutes) {
    if (typeof plan?.time !== 'string' || !plan.time || !Number.isInteger(minutes) ||
        minutes < 0 || minutes > 525600)
        return null;
    const start = dateFromKey(plan.date);
    if (!start || normalizePlanTime(plan.time) !== plan.time)
        return null;
    const [h,m] = plan.time.split(':').map(Number);
    start.setHours(h,m,0,0);
    if (localDateKey(start) !== plan.date || start.getHours() !== h || start.getMinutes() !== m)
        return null;
    return new Date(start.getTime() - minutes * 60000);
}

function reminderLabel(plan, minutes) {
    const at = reminderAt(plan,minutes);
    if (!at) return '';
    const date = localDateKey(at);
    const clock = [at.getHours(),at.getMinutes()].map(v => String(v).padStart(2,'0')).join(':');
    return (date === plan.date ? '' : date + ' ') + clock;
}

function reminderToken(minutes) {
    return 'remind:' + minutes + 'm';
}

function changeReminder(raw, from, to) {
    if (from === to) return raw;
    const token = to === null ? '' : reminderToken(to);
    return from === null ? appendTaskToken(raw,token) : replaceBadge(raw,reminderToken(from),token);
}

function serializePlannedTask(raw, plan) {
    let text = serializeTaskText(raw);
    if (!text || !plan)
        return text;
    // If the title was pasted from todo.txt, explicit controls take priority.
    const first = text.split('\n', 1)[0];
    const parsed = splitPlan(first);
    if (!first.includes('{') && parsed.plan)
        text = parsed.title + text.slice(first.length);
    return appendTaskToken(text, planToken(plan));
}

// Preserve the exact todo.txt representation for a plan-only edit. In
// particular, do not reindent a note or convert old {brace} syntax.
function editPlannedTask(task, raw, plan) {
    if (raw !== task.editableText)
        return serializePlannedTask(raw, plan);
    const text = task.rawLine;
    if (!task.plan)
        return plan ? appendTaskToken(text, planToken(plan)) : text;
    const previous = planToken(task.plan);
    if (plan && previous === planToken(plan))
        return text;
    let depth = 0;
    for (let i = 0; i < text.length; i++) {
        if (text[i] === '\\') {
            i++;
        } else if (text[i] === '{') {
            depth++;
        } else if (text[i] === '}') {
            depth = Math.max(0, depth - 1);
        } else if (!depth && text[i] === '\n') {
            break;
        } else if (!depth && (i === 0 || /[ \t]/.test(text[i - 1])) &&
            text.slice(i, i + previous.length).toLowerCase() === previous.toLowerCase() &&
            (i + previous.length === text.length || /\s/.test(text[i + previous.length]) ||
                text.startsWith('\\n', i + previous.length))) {
            const after = text.slice(i + previous.length);
            if (plan)
                return text.slice(0, i) + planToken(plan) + after;
            return i === 0 ? after.trimStart() : text.slice(0, i - 1) + after;
        }
    }
    return serializePlannedTask(raw, plan);
}

// Replace a parsed badge in the title without reserializing a brace note,
// escaped newline or indented body. Do not change a similar token in notes.
function replaceBadge(raw, token, replacement, last = false) {
    const positions = [];
    let depth = 0;
    for (let i = 0; i < raw.length; i++) {
        if (raw[i] === '\\') {
            if (!depth && raw[i+1] === 'n') break;
            i++;
        } else if (raw[i] === '{') depth++;
        else if (raw[i] === '}') depth = Math.max(0,depth-1);
        else if (!depth && raw[i] === '\n') break;
        else if (!depth && (i === 0 || /\s/.test(raw[i-1])) &&
            raw.slice(i,i+token.length).toLowerCase() === token.toLowerCase() &&
            (i+token.length === raw.length || /\s/.test(raw[i+token.length]) ||
                raw.startsWith('\\n',i+token.length))) positions.push(i);
    }
    if (positions.length === 0)
        throw new Error(tr('Check the title fields in the app.', '请在应用中检查标题中的优先级和日期。'));
    const pos = last ? positions[positions.length-1] : positions[0];
    const tail = raw.slice(pos+token.length);
    if (!replacement && pos === 0) return tail.trimStart();
    return raw.slice(0,pos - (replacement ? 0 : 1)) + replacement + tail;
}

function parseEditorTask(text) {
    const tasks = parseTodoTasks(splitTodoBlocks(text.split('\n')));
    if (tasks.length !== 1)
        throw new Error(tr('Enter one task at a time.', '请一次填写一条任务。'));
    return tasks[0];
}

// Explicit controls override a pasted todo.txt title. When only controls
// change, edit the original tokens in place, including the completion mark.
function serializeWidgetTask(task, text, plan, due, priority, asCopy = false, reminder = undefined) {
    if (!/^[A-Z]?$/.test(priority) || (due && due !== task?.dueDate && !dueKey(due)))
        throw new Error(tr('Check the dates and priority.', '请检查日期和优先级。'));
    const unchanged = text === task?.editorText;
    let raw = unchanged ? task.rawLine : serializeTaskText(text);
    if (!raw) return '';
    const original = unchanged ? task : parseEditorTask(raw);
    if (!unchanged) {
        if (!priority && !task?.priority) priority = original.priority || '';
        if (!due && !task?.dueDate) due = original.dueDate || '';
        if (!plan && !task?.plan) plan = original.plan;
    }
    const changedDate = (plan?.date || '') !== (task?.plan?.date || '') || due !== (task?.dueDate || '');
    if (changedDate && plan && dueKey(due) && plan.date > dueKey(due))
        throw new Error(tr('Due date precedes the start.', '截止日期不能早于开始日期。'));
    raw = editPlannedTask(original,original.editableText,plan);
    if (due !== (original.dueDate || '')) {
        const token = due ? 'due:'+due : '';
        raw = original.dueDate ? replaceBadge(raw,'due:'+original.dueDate,token) :
            appendTaskToken(raw,token);
    }
    if (priority !== (original.priority || '')) {
        const token = priority ? '('+priority+')' : '';
        if (original.priority)
            raw = replaceBadge(raw,'('+original.priority+')',token,original.trailingPriority);
        else
            raw = raw.startsWith('x ') ? 'x ' + token + ' ' + raw.slice(2) : token + ' ' + raw;
    }
    if (asCopy) raw = raw.replace(/^x\s+/,'');
    else if (task?.isCompleted && !raw.startsWith('x ')) raw = 'x ' + raw;
    if (reminder === undefined) reminder = task ? task.reminder : original.reminder;
    if (!plan?.time) reminder = null;
    if (reminder !== null && !reminderAt(plan,reminder))
        throw new Error(tr('Check the reminder time.', '请检查提醒时间。'));
    raw = changeReminder(raw, original.reminder, reminder);
    const saved = parseEditorTask(raw);
    if (saved.reminder !== reminder || (saved.priority || '') !== priority || (saved.dueDate || '') !== due ||
        (saved.plan ? planToken(saved.plan) : '') !== (plan ? planToken(plan) : '') ||
        saved.notes !== original.notes || saved.isCompleted !== (!asCopy && !!(task?.isCompleted || original.isCompleted)))
        throw new Error(tr('Conflicting fields in the title.', '标题中的控制字段有冲突，请检查优先级或日期。'));
    return raw;
}

function inProject(task, project) {
    return project === '__all__' || (project === '__inbox__'
        ? task.projects.length === 0 : task.projects.includes(project));
}

function tasksForView(tasks, project) {
    if (project === '__completed__')
        return tasks.filter(task => task.isCompleted);
    return tasks.filter(task => !task.isCompleted && inProject(task, project));
}

function dueKey(token, now = new Date()) {
    if (!token) return '';
    if (/^today$/i.test(token)) return localDateKey(now);
    if (/^tomorrow$/i.test(token)) return dayKey(1, now);
    const iso = /^(\d{4})[-/](\d\d?)[-/](\d\d?)$/.exec(token);
    const old = /^(\d\d?)[-/](\d\d?)[-/](\d{4})$/.exec(token);
    if (!iso && !old) return '';
    let [y, m, d] = iso ? [+iso[1], +iso[2], +iso[3]] : [+old[3], +old[2], +old[1]];
    if (old && m > 12 && d <= 12) [m, d] = [d, m];
    const key = [y, String(m).padStart(2,'0'), String(d).padStart(2,'0')].join('-');
    return dateFromKey(key) ? key : '';
}

// Keep the civil date separate from the start clock. A lone endpoint is
// one day, never an open-ended range. Do not silently swap legacy dates.
function scheduleSpan(task, now = new Date()) {
    const a = task.plan?.date || '';
    const b = dueKey(task.dueDate, now);
    return {start:a || b, end:b || a, reversed:!!(a && b && a > b)};
}

function onDate(span, key) {
    if (!key || !span.start) return false;
    return span.reversed ? key === span.start || key === span.end :
        span.start <= key && key <= span.end;
}

function shortRange(start, end, now = new Date()) {
    const sameYear = start.slice(0,4) === end.slice(0,4);
    const key = date => (sameYear && +date.slice(0,4) === now.getFullYear()
        ? date.slice(5) : date).replace(/-/g,'/');
    return key(start) + ' – ' + key(end);
}

function formatSchedule(task, now = new Date()) {
    const due = dueKey(task.dueDate,now);
    if (!due || !task.plan) {
        if (task.plan) return formatPlan(task.plan, task.isCompleted, now);
        const today = localDateKey(now);
        const state = task.isCompleted ? 'completed' : !due ? 'future' :
            due === today ? 'today' : due < today ? 'past' : 'future';
        return {label:tr('Due ', '截止 ') + (due ? formatPlan({date:due},true,now).label : task.dueDate), state};
    }
    const day = localDateKey(now);
    const start = task.plan.date;
    const range = shortRange(start,due,now);
    const clock = task.plan.time ? '  ·  ' + task.plan.time : '';
    const state = task.isCompleted ? 'completed' : (due < day || due < start) ? 'past' :
        start <= day ? 'today' : 'future';
    return {label:(start > due ? '⚠ ' : '') + range + clock, state};
}

function formatDueDateBadge(dueToken, isCompleted) {
    const lower = dueToken.toLowerCase();
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let target = null;
    if (lower === 'today') {
        target = today;
    }
    else if (lower === 'tomorrow') {
        target = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
    }
    else {
        const isoMatch = dueToken.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
        const dmyMatch = dueToken.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
        if (isoMatch) {
            const y = parseInt(isoMatch[1], 10);
            const m = parseInt(isoMatch[2], 10);
            const d = parseInt(isoMatch[3], 10);
            const cand = new Date(y, m - 1, d);
            if (cand.getFullYear() === y && cand.getMonth() === m - 1 && cand.getDate() === d) {
                target = cand;
            }
        }
        else if (dmyMatch) {
            let p1 = parseInt(dmyMatch[1], 10);
            let p2 = parseInt(dmyMatch[2], 10);
            const y = parseInt(dmyMatch[3], 10);
            if (p2 > 12 && p1 <= 12) {
                [p1, p2] = [p2, p1];
            }
            const cand = new Date(y, p2 - 1, p1);
            if (cand.getFullYear() === y && cand.getMonth() === p2 - 1 && cand.getDate() === p1) {
                target = cand;
            }
        }
    }
    if (!target) {
        return { label: tr('Due', '到期') + ' · ' + dueToken, styleClass: 'todo-due-upcoming' };
    }
    const year = target.getFullYear();
    const month = target.getMonth() + 1;
    const day = target.getDate();
    const diffDays = Math.round((target.getTime() - today.getTime()) / 86400000);
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const shortDate = year === today.getFullYear()
        ? tr(`${monthNames[month - 1]} ${day}`, `${month}月${day}日`)
        : `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (!isCompleted && diffDays < 0) {
        return { label: tr('Overdue', '已逾期') + ' · ' + shortDate, styleClass: 'todo-due-overdue' };
    }
    if (!isCompleted && diffDays === 0) {
        return { label: tr('Today', '今天'), styleClass: 'todo-due-today' };
    }
    if (!isCompleted && diffDays === 1) {
        return { label: tr('Tomorrow', '明天'), styleClass: 'todo-due-soon' };
    }
    if (!isCompleted && diffDays <= 7) {
        return { label: diffDays + tr('d · ', ' 天后 · ') + shortDate, styleClass: 'todo-due-soon' };
    }
    return { label: shortDate, styleClass: 'todo-due-upcoming' };
}

function getProjectIcon(projectName, customIconsJson) {
    if (customIconsJson) {
        try {
            const customMap = JSON.parse(customIconsJson);
            if (typeof customMap[projectName] === 'string' && customMap[projectName]) {
                return customMap[projectName];
            }
            if (projectName === '__all__' && (customMap['All Tasks'] || customMap['__all__'])) {
                return customMap['All Tasks'] || customMap['__all__'];
            }
            if (projectName === '__inbox__' && (customMap['Inbox'] || customMap['__inbox__'])) {
                return customMap['Inbox'] || customMap['__inbox__'];
            }
        }
        catch (e) {
        }
    }
    const lower = projectName.toLowerCase();
    if (lower === '__all__' || lower === 'all tasks')
        return 'view-list-symbolic';
    if (lower === '__inbox__' || lower === 'inbox')
        return 'folder-download-symbolic';
    if (lower === '__completed__')
        return 'emblem-ok-symbolic';
    if (lower.includes('工作') || lower.includes('work') || lower.includes('job') || lower.includes('office') || lower.includes('biz')) {
        return 'applications-engineering-symbolic';
    }
    if (lower.includes('生活') || lower.includes('家庭') || lower.includes('home') || lower.includes('house') || lower.includes('family')) {
        return 'user-home-symbolic';
    }
    if (lower.includes('开发') || lower.includes('代码') || lower.includes('code') || lower.includes('dev') || lower.includes('git') || lower.includes('bug') || lower.includes('tech') || lower.includes('script')) {
        return 'preferences-system-symbolic';
    }
    if (lower.includes('personal') || lower.includes('life') || lower.includes('self') || lower.includes('me')) {
        return 'user-bookmarks-symbolic';
    }
    if (lower.includes('music') || lower.includes('song') || lower.includes('audio') || lower.includes('sound')) {
        return 'folder-music-symbolic';
    }
    if (lower.includes('photo') || lower.includes('pic') || lower.includes('image') || lower.includes('art')) {
        return 'folder-pictures-symbolic';
    }
    if (lower.includes('video') || lower.includes('movie') || lower.includes('film')) {
        return 'folder-videos-symbolic';
    }
    if (lower.includes('shop') || lower.includes('buy') || lower.includes('grocer') || lower.includes('store') || lower.includes('market')) {
        return 'package-x-generic-symbolic';
    }
    if (lower.includes('学习') || lower.includes('study') || lower.includes('school') || lower.includes('learn') || lower.includes('book') || lower.includes('read') || lower.includes('doc')) {
        return 'folder-documents-symbolic';
    }
    if (lower.includes('call') || lower.includes('talk') || lower.includes('chat') || lower.includes('meet') || lower.includes('msg')) {
        return 'chat-message-new-symbolic';
    }
    if (lower.includes('fav') || lower.includes('star') || lower.includes('top') || lower.includes('priority') || lower.includes('goal')) {
        return 'starred-symbolic';
    }
    if (lower.includes('money') || lower.includes('finance') || lower.includes('tax') || lower.includes('pay') || lower.includes('bank') || lower.includes('calc')) {
        return 'x-office-spreadsheet-symbolic';
    }
    if (lower.includes('trip') || lower.includes('travel') || lower.includes('vacation') || lower.includes('tour') || lower.includes('place')) {
        return 'find-location-symbolic';
    }
    if (lower.includes('health') || lower.includes('fit') || lower.includes('gym') || lower.includes('sport') || lower.includes('sun')) {
        return 'weather-clear-symbolic';
    }
    if (lower.includes('time') || lower.includes('plan') || lower.includes('sched') || lower.includes('cal') || lower.includes('date')) {
        return 'x-office-calendar-symbolic';
    }
    if (lower.includes('alarm') || lower.includes('remind') || lower.includes('bell')) {
        return 'alarm-symbolic';
    }
    if (lower.includes('edit') || lower.includes('write') || lower.includes('note') || lower.includes('draft') || lower.includes('todo')) {
        return 'document-edit-symbolic';
    }
    if (lower.includes('draw') || lower.includes('paint') || lower.includes('sketch')) {
        return 'x-office-drawing-symbolic';
    }
    if (lower.includes('pres') || lower.includes('slide') || lower.includes('pitch')) {
        return 'x-office-presentation-symbolic';
    }
    if (lower.includes('contact') || lower.includes('people') || lower.includes('team')) {
        return 'x-office-address-book-symbolic';
    }
    if (lower.includes('web') || lower.includes('net') || lower.includes('online') || lower.includes('site')) {
        return 'web-browser-symbolic';
    }
    const iconPool = [
        'folder-documents-symbolic',
        'folder-download-symbolic',
        'folder-music-symbolic',
        'folder-pictures-symbolic',
        'folder-videos-symbolic',
        'folder-symbolic',
        'user-home-symbolic',
        'starred-symbolic',
        'bookmark-new-symbolic',
        'task-due-symbolic',
        'document-edit-symbolic',
        'x-office-calendar-symbolic',
        'x-office-spreadsheet-symbolic',
        'x-office-drawing-symbolic',
        'x-office-presentation-symbolic',
        'x-office-address-book-symbolic',
        'preferences-system-symbolic',
        'applications-engineering-symbolic',
        'web-browser-symbolic',
        'chat-message-new-symbolic',
        'camera-photo-symbolic',
        'weather-clear-symbolic',
        'alarm-symbolic',
        'find-location-symbolic',
        'user-bookmarks-symbolic',
        'package-x-generic-symbolic',
    ];
    let hash = 0;
    for (let i = 0; i < projectName.length; i++) {
        hash = (hash << 5) - hash + projectName.charCodeAt(i);
        hash |= 0;
    }
    const index = Math.abs(hash) % iconPool.length;
    return iconPool[index];
}

function parseTodoTasks(blocks, stripProjectTags = true, stripBadges = true) {
    const tasks = [];
    blocks.forEach((block) => {
        const trimmed = block.rawText.trim();
        if (trimmed.length === 0)
            return;
        const isCompleted = trimmed.startsWith('x ');
        const rawTaskText = isCompleted ? trimmed.slice(2).trimStart() : trimmed;
        const extracted = splitTaskNote(rawTaskText);
        const {plan, title} = splitPlan(extracted.outsideText);
        // Only a task with a timed plan can own a reminder. Ordinary prose,
        // malformed tokens and text inside notes remain untouched.
        const alarm = plan?.time && /(?:^|\s)remind:(0|[1-9]\d{0,5})m(?=\s|$)/i.exec(title);
        const reminder = alarm && Number(alarm[1]) <= 525600 ? Number(alarm[1]) : null;
        const sourceForMeta = reminder === null ? title :
            (title.slice(0,alarm.index) + title.slice(alarm.index + alarm[0].length)).trim();
        const trailingPriorityRegex = /(?:^|\s)\(([A-Z])\)(?=(?:\s+(?:due:[^\s]+|[#+][\p{L}\p{M}\p{N}_-]+))*\s*$)/u;
        const startPriorityRegex = /^\(([A-Z])\)(?=\s|$)/;
        const trailingMatch = trailingPriorityRegex.exec(sourceForMeta);
        const startMatch = !trailingMatch ? startPriorityRegex.exec(sourceForMeta) : null;
        const activePriorityMatch = trailingMatch || startMatch;
        const priority = activePriorityMatch ? activePriorityMatch[1] : null;
        const dueMatch = sourceForMeta.match(/(?:^|\s)due:([^\s]+)(?=\s|$)/i);
        const dueDate = dueMatch ? dueMatch[1] : null;
        const projects = [];
        const projectRegex = /(?:^|\s)(?<![\\/])[#+]([\p{L}\p{M}\p{N}_-]+)/gu;
        let match;
        while ((match = projectRegex.exec(sourceForMeta)) !== null) {
            const proj = match[1];
            if (proj && !projects.includes(proj)) {
                projects.push(proj);
            }
        }
        let editorTitle = sourceForMeta;
        if (activePriorityMatch) {
            const pos = activePriorityMatch.index + activePriorityMatch[0].indexOf('(');
            editorTitle = editorTitle.slice(0,pos) + editorTitle.slice(pos+3);
        }
        editorTitle = editorTitle.replace(/(^|\s)due:[^\s]+(?=\s|$)/i, '$1').trim();
        let displaySource = stripBadges ? editorTitle : sourceForMeta;
        if (!stripBadges && plan && dueKey(dueDate))
            displaySource = sourceForMeta.replace(/(^|\s)due:[^\s]+(?=\s|$)/i,'$1');
        if (stripProjectTags) {
            displaySource = displaySource.replace(/(^|\s)(?<![\\/])[#+]([\p{L}\p{M}\p{N}_-]+)/gu, '$1');
        }
        displaySource = displaySource
            .replace(/(^|\s)[\\/]([#+])([\p{L}\p{M}\p{N}_-]+)/gu, '$1$2$3')
            .replace(/\\([{}])/g, '$1');
        let mainText = displaySource
            .split('\n')
            .map((part) => part.replace(/[^\S\n]+/g, ' ').trim())
            .filter((part) => part.length > 0)
            .join(' ');
        const notesText = extracted.usedBraces
            ? extracted.noteText.replace(/\\([{}])/g, '$1')
            : extracted.noteText;
        const editableMain = sourceForMeta
            .split('\n')
            .map((part) => part.trim())
            .filter((part) => part.length > 0)
            .join(' ');
        if (mainText.length === 0 && notesText.length === 0) {
            mainText = editableMain || rawTaskText;
        }
        const editableText = notesText.length > 0
            ? editableMain.length > 0
                ? `${editableMain}\n${notesText}`
                : notesText
            : editableMain || rawTaskText;
        tasks.push({
            originalIndex: block.taskIndex,
            rawLine: trimmed,
            editableText,
            editorText: editorTitle ? editorTitle + (notesText ? '\n' + notesText : '') : editableText,
            trailingPriority: !!trailingMatch,
            isCompleted,
            text: mainText,
            notes: notesText,
            projects,
            priority,
            dueDate,
            plan,
            reminder,
        });
    });
    return tasks;
}
