// SPDX-License-Identifier: GPL-3.0-only
// Todo Widget for GNOME 42. Shared task editor, 2026-12-16.
// Modified 2026-12-25 for date ranges and priority selection.
const {St, Clutter, Pango} = imports.gi;
const Me = imports.misc.extensionUtils.getCurrentExtension();
const {tr, localDateKey, dayKey, dateFromKey, normalizePlanTime, dueKey, serializeWidgetTask} = Me.imports.todo;
const CENTER = Clutter.ActorAlign.CENTER;

function labelButton(parent, text, cls, onClick, expand = false) {
    const btn = new St.Button({
        style_class: 'todo-control ' + cls,
        label: text, accessible_name: text, can_focus: true,
        x_expand: expand, y_align: CENTER,
    });
    btn.connect('clicked', onClick);
    parent.add_child(btn);
    return btn;
}

function iconButton(parent, icon, name, cls, onClick) {
    const btn = new St.Button({
        style_class: 'todo-control ' + cls, can_focus: true, y_align: CENTER,
        accessible_name: name, child: new St.Icon({icon_name: icon, icon_size: 14}),
    });
    btn.connect('clicked', onClick);
    parent.add_child(btn);
    return btn;
}

function highlight(button, selected) {
    if (selected)
        button.add_style_class_name('selected');
    else
        button.remove_style_class_name('selected');
}

// Keep the controls inside the card. A Shell popup outside the actor would
// be outside the desktop input region and the quick-add keyboard grab.
var TaskEditor = class TaskEditor {
    constructor(task, onSubmit, onCancel, onLayout) {
        this._submit = onSubmit;
        this._cancel = onCancel;
        this._layout = onLayout;
        this.revision = 0;
        this._task = task;
        this._date = task?.plan?.date || '';
        this._due = task?.dueDate || '';
        this._priority = task?.priority || '';
        this._panel = '';
        this.actor = new St.BoxLayout({
            style_class: 'todo-editor', vertical: true, x_expand: true,
        });
        this.entry = new St.Entry({
            style_class: task ? 'todo-edit-entry' : 'todo-add-entry',
            text: task?.editorText || '',
            hint_text: tr('Add a task…  Shift+Enter for notes', '添加任务，Shift+回车写备注'),
            x_expand: true, can_focus: true, reactive: true,
        });
        const text = this.entry.clutter_text;
        text.single_line_mode = false;
        text.activatable = false;
        text.line_wrap = true;
        text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        text.connect('text-changed', () => {
            this.revision++;
            this._error?.hide();
        });
        this.entry.connect('button-press-event', () => {
            this.focusTitle();
            return Clutter.EVENT_PROPAGATE;
        });
        text.connect('key-press-event', (_, event) => {
            const symbol = event.get_key_symbol();
            if (symbol !== Clutter.KEY_Return && symbol !== Clutter.KEY_KP_Enter)
                return Clutter.EVENT_PROPAGATE;
            if (event.get_state() & Clutter.ModifierType.SHIFT_MASK) {
                if (text.get_selection_bound() !== text.get_cursor_position())
                    text.delete_selection();
                text.insert_text('\n', text.get_cursor_position());
            } else {
                this.save();
            }
            return Clutter.EVENT_STOP;
        });
        const handleEscape = (_, event) => {
            if (event.get_key_symbol() === Clutter.KEY_Escape) {
                this.escape();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        };
        text.connect('key-press-event', handleEscape);
        this.actor.connect('key-press-event', handleEscape);
        this.actor.add_child(this.entry);

        const fields = new St.BoxLayout({style_class: 'todo-fields', x_expand: true});
        this.actor.add_child(fields);
        this._dateButton = new St.Button({
            style_class: 'todo-control todo-plan-date', can_focus: true, x_expand: true,
        });
        const dateLine = new St.BoxLayout({style_class: 'todo-date-content', x_expand: true});
        dateLine.add_child(new St.Icon({icon_name: 'x-office-calendar-symbolic', icon_size: 14, y_align: CENTER}));
        this._dateLabel = new St.Label({x_expand: true, y_align: CENTER});
        dateLine.add_child(this._dateLabel);
        this._arrow = new St.Icon({icon_name: 'pan-down-symbolic', icon_size: 12, y_align: CENTER});
        dateLine.add_child(this._arrow);
        this._dateButton.set_child(dateLine);
        this._dateButton.connect('clicked', () => this._togglePanel('date'));
        fields.add_child(this._dateButton);
        fields.add_child(new St.Icon({icon_name:'go-next-symbolic', icon_size:12,y_align:CENTER}));
        this._dueButton = labelButton(fields,tr('Due date','截止日期'),'todo-plan-due',() => this._togglePanel('due'),true);
        this._clear = iconButton(fields, 'edit-clear-symbolic',
            tr('Clear dates and time','清除起止日期和时刻'), 'todo-plan-clear', () => {
                this._due = '';
                this.setPlan(null);
                this.focusTitle();
            });
        const options = new St.BoxLayout({style_class:'todo-fields',x_expand:true});
        this.actor.add_child(options);
        const timeBox = new St.BoxLayout({style_class: 'todo-time-box', y_align: CENTER});
        options.add_child(timeBox);
        this._timeButton = iconButton(timeBox, 'preferences-system-time-symbolic',
            tr('Pick time', '选择时刻'), 'todo-time-picker', () => this._togglePanel('time'));
        this._time = new St.Entry({
            style_class: 'todo-plan-time', hint_text: tr('HH:MM', '时:分'),
            accessible_name: tr('Optional time, e.g. 14:30', '可选时刻，例如 14:30'),
            reactive: true, can_focus: true, y_align: CENTER,
        });
        // As with the title, handle Enter ourselves. On GNOME 42 the
        // single-line text layout may consult the input method while this
        // secondary entry has no focus, even on its first allocation.
        this._time.clutter_text.single_line_mode = false;
        this._time.clutter_text.activatable = true;
        this._time.clutter_text.connect('key-press-event', handleEscape);
        this._time.set_text(task?.plan?.time || '');
        this._time.clutter_text.connect('text-changed', () => {
            this.revision++;
            this._error.hide();
            this._time.remove_style_class_name('invalid');
            if (!this._date && this._time.get_text().trim())
                this._date = localDateKey();
            this._sync();
        });
        this._time.clutter_text.connect('activate', () => this.save());
        this._time.connect('button-press-event', () => {
            this._time.clutter_text.grab_key_focus();
            return Clutter.EVENT_PROPAGATE;
        });
        timeBox.add_child(this._time);
        this._rankButton = labelButton(options,tr('Priority','优先级'),'todo-plan-priority',
            () => this._togglePanel('priority'),true);
        this._error = new St.Label({
            style_class: 'todo-time-error', visible: false, x_expand: true,
            text: '',
        });
        this._error.clutter_text.line_wrap = true;
        this.actor.add_child(this._error);
        this._picker = new St.BoxLayout({
            style_class: 'todo-picker', x_expand: true, vertical: true, visible: false,
        });
        this.actor.add_child(this._picker);

        const actions = new St.BoxLayout({style_class: 'todo-actions', x_expand: true});
        this.actor.add_child(actions);
        this._quick = [tr('Today', '今天'), tr('Tomorrow', '明天'), tr('In 2d', '后天')].map((name, i) =>
            labelButton(actions, name, 'todo-quick-day', () => this._selectDay(dayKey(i))));
        actions.add_child(new St.Widget({x_expand: true}));
        labelButton(actions, tr('Cancel', '取消'), 'todo-cancel', onCancel);
        this.submitButton = labelButton(actions, task ? tr('Save', '保存') : tr('Add', '添加'),
            'todo-submit', () => this.save());
        this._sync();
    }

    _sync() {
        const today = new Date();
        this._today = localDateKey(today);
        const end = dueKey(this._due,today);
        const active = this._panel === 'due' ? end : this._date;
        this._quick.forEach((btn,i) => highlight(btn,active === dayKey(i,today)));
        const compact = key => key.slice(key.slice(0,4) === this._today.slice(0,4) ? 5 : 2).replace(/-/g,'/');
        this._dateLabel.text = this._date ? tr('Start ','开始 ') + compact(this._date) : tr('Start date','开始日期');
        this._dueButton.label = end ? tr('Due ','截止 ') + compact(end) :
            this._due ? tr('Check due','检查截止日') : tr('Due date','截止日期');
        this._dateButton.accessible_name = tr('Start date ', '开始日期 ') + (this._date || tr('Unset', '未设置'));
        this._dueButton.accessible_name = tr('Due date ', '截止日期 ') + (this._due || tr('Unset','未设置'));
        const priority = this._priority === 'A' ? tr('A · Important','A · 重要') :
            this._priority || tr('None','无');
        this._rankButton.label = tr('Priority   ','优先级   ') + priority + '   ▾';
        this._rankButton.accessible_name = this._rankButton.label;
        this._clear.reactive = this._clear.can_focus = !!(this._date || this._due);
        this._clear.opacity = this._clear.reactive ? 255 : 80;
        this._arrow.icon_name = this._panel === 'date' ? 'pan-up-symbolic' : 'pan-down-symbolic';
        highlight(this._dateButton, this._panel === 'date');
        highlight(this._timeButton, this._panel === 'time');
        highlight(this._dueButton, this._panel === 'due');
        highlight(this._rankButton, this._panel === 'priority');
    }

    reset() {
        this.entry.set_text('');
        this._due = this._priority = '';
        this.setPlan(null);
    }

    refreshDay() {
        if (this._today !== localDateKey())
            this._sync();
    }

    setPlan(plan) {
        this.revision++;
        this._date = plan?.date || '';
        this._time.set_text(plan?.time || '');
        this._time.remove_style_class_name('invalid');
        this._error.hide();
        this.closePanel();
        this._sync();
    }

    _selectDay(key) {
        this.revision++;
        this._error.hide();
        if (this._panel === 'due') this._due = key;
        else {
            this._date = key;
            if (!key) this._time.set_text('');
        }
        this.closePanel();
        this._sync();
        this.focusTitle();
    }

    focusTitle() {
        if (this.entry.mapped && global.stage.get_key_focus() !== this.entry.clutter_text)
            this.entry.clutter_text.grab_key_focus();
    }

    focusTime() {
        this._time.clutter_text.grab_key_focus();
        this._time.clutter_text.set_selection(0, -1);
    }

    releaseFocus() {
        const focus = global.stage.get_key_focus();
        if (focus && this.actor.contains(focus))
            global.stage.set_key_focus(null);
    }

    open(atPlan = false) {
        this._sync();
        if (atPlan && this._date)
            this.focusTime();
        else
            this.focusTitle();
    }

    escape() {
        if (this._panel) {
            this.closePanel();
            this.focusTitle();
        } else {
            this._cancel();
        }
    }

    save() {
        const text = this.entry.get_text();
        if (!text.trim()) {
            this.focusTitle();
            return;
        }
        const time = normalizePlanTime(this._time.get_text());
        if (time === null) {
            this.closePanel();
            this._time.add_style_class_name('invalid');
            this._error.text = tr('Enter 00:00–23:59 or leave blank.', '时刻请填 00:00 至 23:59，也可以留空。');
            this._error.show();
            this.focusTime();
            return;
        }
        const plan = this._date ? {date: this._date, time} : null;
        try {
            const serialized = serializeWidgetTask(this._task,text,plan,this._due,this._priority,this.asCopy);
            this._submit(serialized);
        } catch (err) {
            this.closePanel();
            this._error.text = err.message;
            this._error.show();
            this._layout();
        }
    }

    closePanel() {
        if (!this._panel)
            return;
        this._panel = '';
        this._picker.hide();
        this._picker.destroy_all_children();
        this._sync();
        this._layout();
    }

    _togglePanel(panel) {
        if (panel === this._panel) {
            this.closePanel();
            this.focusTitle();
            return;
        }
        this._panel = panel;
        this._picker.show();
        if (panel === 'date' || panel === 'due') {
            const date = dateFromKey(panel === 'due' ? dueKey(this._due) : this._date) ||
                dateFromKey(this._date || dueKey(this._due)) || new Date();
            this._drawMonth(date.getFullYear(), date.getMonth());
        } else if (panel === 'priority') {
            this._drawPriority();
        } else {
            this._drawTime();
        }
        this._sync();
        this._layout();
    }

    _row() {
        const row = new St.BoxLayout({style_class: 'todo-picker-row', x_expand: true});
        this._picker.add_child(row);
        return row;
    }

    _drawMonth(year, month) {
        this._picker.destroy_all_children();
        const end = dueKey(this._due);
        const editingDue = this._panel === 'due';
        const first = new Date(year, month, 1, 12);
        year = first.getFullYear();
        month = first.getMonth();
        const nav = this._row();
        const prev = iconButton(nav, 'go-previous-symbolic', tr('Previous month', '上个月'),
            'todo-month-prev', () => this._drawMonth(year, month - 1));
        prev.reactive = prev.can_focus = !(year === 1000 && month === 0);
        nav.add_child(new St.Label({
            text: (editingDue ? tr('Due ','截止  ') : tr('Start ','开始  ')) +
                tr(localDateKey(first).slice(0, 7), year + '年' + (month + 1) + '月'),
            style_class: 'todo-month', x_expand: true, x_align: CENTER, y_align: CENTER,
        }));
        const next = iconButton(nav, 'go-next-symbolic', tr('Next month', '下个月'),
            'todo-month-next', () => this._drawMonth(year, month + 1));
        next.reactive = next.can_focus = !(year === 9999 && month === 11);
        labelButton(nav, tr('Clear','清空'), 'todo-no-time', () => this._selectDay(''));

        const header = this._row();
        for (const name of tr('Mo Tu We Th Fr Sa Su', '一 二 三 四 五 六 日').split(' ')) {
            const bin = new St.Bin({
                style_class: 'todo-day-cell todo-weekday', x_expand: true,
                child: new St.Label({text: name, x_align: CENTER}),
            });
            header.add_child(bin);
        }
        const skip = (first.getDay() + 6) % 7;
        const count = new Date(year, month + 1, 0, 12).getDate();
        const today = localDateKey();
        const cells = Math.ceil((skip + count) / 7) * 7;
        let row;
        for (let i = 0; i < cells; i++) {
            if (i % 7 === 0)
                row = this._row();
            const day = i - skip + 1;
            if (day < 1 || day > count) {
                row.add_child(new St.Widget({style_class: 'todo-day-cell', x_expand: true}));
                continue;
            }
            const date = localDateKey(new Date(year, month, day, 12));
            const btn = labelButton(row, String(day), 'todo-day-cell todo-day',
                () => this._selectDay(date), true);
            btn.accessible_name = date;
            if (date === today)
                btn.add_style_class_name('current');
            if (this._date && end && this._date < date && date < end)
                btn.add_style_class_name('in-range');
            highlight(btn, this._date === date || end === date);
        }
        this._layout();
    }

    _drawPriority() {
        this._picker.destroy_all_children();
        const select = value => {
            this.revision++;
            this._priority = value;
            this.closePanel();
            this.focusTitle();
        };
        const head = this._row();
        head.add_child(new St.Label({text:tr('Priority · A is important','优先级 · A 为重要'),
            style_class:'todo-picker-title',x_expand:true,y_align:CENTER}));
        const none = labelButton(head,tr('None','无优先级'),'todo-no-priority',() => select(''));
        highlight(none,!this._priority);
        let line;
        for (let i = 0; i < 28; i++) {
            if (i % 7 === 0) line = this._row();
            if (i >= 26) {
                line.add_child(new St.Widget({style_class:'todo-day-cell',x_expand:true}));
                continue;
            }
            const value = String.fromCharCode(65+i);
            const b = labelButton(line,value,'todo-day-cell todo-rank-option',() => select(value),true);
            b.accessible_name = tr('Priority ','优先级 ') + value;
            highlight(b,this._priority === value);
        }
    }

    _drawTime() {
        this._picker.destroy_all_children();
        const value = normalizePlanTime(this._time.get_text());
        const [hour, minute] = value ? value.split(':') : ['', ''];
        const heading = this._row();
        heading.add_child(new St.Label({text: tr('Hour', '小时'), style_class: 'todo-picker-title',
            x_expand: true, y_align: CENTER}));
        labelButton(heading, tr('Date only', '只选日期'), 'todo-no-time', () => {
            this._time.set_text('');
            this.closePanel();
            this.focusTitle();
        });
        let row;
        for (let i = 0; i < 24; i++) {
            if (i % 8 === 0)
                row = this._row();
            const h = String(i).padStart(2, '0');
            const btn = labelButton(row, h, 'todo-hour', () => {
                this.focusTime();
                this._time.set_text(h + ':' + (minute || '00'));
                this._drawTime();
            }, true);
            btn.accessible_name = h + tr(' hours', ' 时');
            highlight(btn, hour === h);
        }
        this._picker.add_child(new St.Label({text: tr('Minute', '分钟'), style_class: 'todo-picker-title'}));
        for (let i = 0; i < 60; i += 5) {
            if (i % 30 === 0)
                row = this._row();
            const m = String(i).padStart(2, '0');
            const btn = labelButton(row, m, 'todo-minute', () => {
                const h = hour || String(new Date().getHours()).padStart(2, '0');
                this.focusTime();
                this._time.set_text(h + ':' + m);
                this.closePanel();
                this.focusTitle();
            }, true);
            btn.accessible_name = m + tr(' minutes', ' 分');
            highlight(btn, minute === m);
        }
    }
};
