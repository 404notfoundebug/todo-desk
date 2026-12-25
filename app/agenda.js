// SPDX-License-Identifier: GPL-3.0-only
// Local-calendar widgets shared by the list and the two-ended date editor.
const {Gtk, GLib} = imports.gi;
const M = imports.model, T = imports.todo, U = imports.ui;
const Motion = imports.motion;
const Glass = imports.glass;
const {add, row, column, label, clipped, icon, pic, button, style, toggle, pad, spacer} = U;
const DAYS = ['周一','周二','周三','周四','周五','周六','周日'];

function monthTitle(key) {
    return key.slice(0,4) + '年 ' + Number(key.slice(5,7)) + '月';
}

function dateTitle(key) {
    return Number(key.slice(5,7)) + '月' + Number(key.slice(8)) + '日  ' + M.weekDay(key);
}

function centered(text, names) {
    const l = label(text,names);
    l.xalign = 0.5;
    return l;
}

function describe(w, hint) {
    w.update_property([Gtk.AccessibleProperty.LABEL],[hint]);
}

// Reuse the same buttons when paging months. Hidden trailing rows never
// belong to the active page, and there is no task-per-day database.
class MonthGrid {
    constructor(choose, hover = null) {
        this.cells = [];
        this.grid = style(new Gtk.Grid({column_homogeneous:true, column_spacing:3, row_spacing:3,
            hexpand:true}), hover ? 'month-grid' : 'range-grid');
        for (const [i,name] of DAYS.entries())
            this.grid.attach(centered(name,i >= 5 ? 'day-name weekend' : 'day-name'),i,0,1,1);
        for (let i = 0; i < 42; i++) {
            const cell = {key:'', day:centered('', 'day-number')};
            const b = cell.button = style(new Gtk.Button({hexpand:true}), 'flat day-cell');
            if (hover) {
                cell.count = centered('', 'day-count');
                const inner = cell.inner = add(row(6),cell.day,cell.count);
                inner.halign = Gtk.Align.CENTER;
                b.set_child(inner);
                const motion = new Gtk.EventControllerMotion();
                motion.connect('enter', () => hover.enter(cell));
                motion.connect('leave', () => hover.leave(cell));
                b.add_controller(motion);
            } else b.set_child(cell.day);
            b.connect('clicked', () => { if (cell.key) choose(cell.key); });
            this.cells.push(cell);
            this.grid.attach(b,i%7,1+Math.floor(i/7),1,1);
        }
    }

    fill(cursor, keys, start, end, buckets = null, today = T.localDateKey()) {
        for (const [i,cell] of this.cells.entries()) {
            const b = cell.button;
            const key = cell.key = keys[i] || '';
            b.visible = !!key;
            if (!key) continue;
            b.sensitive = !!T.dateFromKey(key);
            cell.day.label = String(Number(key.slice(-2)));
            toggle(b,'outside',key.slice(0,7) !== cursor.slice(0,7));
            toggle(b,'current-day',key === today);
            toggle(b,'picked',key === start || key === end);
            toggle(b,'in-range',!!(start && end && start < key && key < end));
            let hint = key + ' ' + M.weekDay(key);
            if (buckets) {
                cell.items = buckets.get(key);
                cell.count.label = String(cell.items.length);
                toggle(b,'has-items',cell.items.length > 0);
                hint += '，' + cell.items.length + ' 项';
            }
            describe(b,hint);
        }
    }
}

var DateBar = class DateBar {
    constructor(host) {
        this.host = host;
        this.cursor = '';
        this.week = [];
        this.box = pad(column(0,'agenda'),18,15,0);
        this.all = button('全部', () => this.choose(''),'flat segment');
        describe(this.all,'全部，返回原清单');
        this.left = icon('go-previous-symbolic','上一周',() => this.page(-1),'flat week-nav');
        this.right = icon('go-next-symbolic','下一周',() => this.page(1),'flat week-nav');
        const weekdays = row(2);
        weekdays.homogeneous = weekdays.hexpand = true;
        for (const name of DAYS) {
            const item = {weekday:centered(name,'weekday'),day:centered('','week-number')};
            const b = item.button = style(new Gtk.Button({hexpand:true}),'flat weekday-button');
            b.set_child(add(column(1),item.weekday,item.day));
            b.connect('clicked',() => this.choose(item.key));
            this.week.push(item);
            weekdays.append(b);
        }
        this.month = label('','month-title');
        this.today = button('今天', () => this.choose(T.localDateKey()),'flat jump-today');
        const monthBar = add(row(7),spacer(),this.month,this.today,spacer());
        this.switcher = new Gtk.Stack({hexpand:true,vexpand:false,vhomogeneous:true,hhomogeneous:true});
        this.headingPage = new Motion.Page(this.switcher,Motion.FLOAT_MS);
        this.weekPage = new Motion.Page(weekdays,Motion.STRIP_MS);
        this.monthPage = new Motion.Page(monthBar,Motion.STRIP_MS);
        this.monthPage.valign = Gtk.Align.CENTER;
        this.switcher.add_named(this.weekPage,'week');
        this.switcher.add_named(this.monthPage,'month');
        this.calendar = button('', () => this.setExpanded(!this.expanded),'flat segment calendar-toggle');
        this.calendarIcon = pic('desk-calendar-symbolic',15);
        this.chevron = pic('pan-down-symbolic',13);
        this.calendar.set_child(add(row(4),this.calendarIcon,label('日历'),this.chevron));
        this.top = style(new Motion.Selection(Gtk.Orientation.HORIZONTAL,3),'week-bar');
        add(this.top,this.all,this.left,this.headingPage,this.right,this.calendar);
        this.reveal = style(new Gtk.Revealer({transition_type:Gtk.RevealerTransitionType.SLIDE_DOWN,
            transition_duration:Motion.FLOAT_MS,valign:Gtk.Align.START,can_target:false}),'calendar-float');
        this.reveal.connect('unmap',() => this.hidePreview());
        this.box.append(this.top);
        this.reset();
    }

    wrapList(body) {
        this.body = body;
        // An outside press dismisses the calendar without checking a task,
        // moving focus into a covered row or passing a scroll to the list.
        this.shield = style(new Gtk.Box({visible:false,hexpand:true,vexpand:true}),'calendar-shield');
        const layer = this.layer = new Glass.Layer(body,this.shield,this.reveal);
        const outside = new Gtk.GestureClick({button:0,propagation_phase:Gtk.PropagationPhase.CAPTURE});
        outside.connect('pressed',(gesture,_count,x,y) => {
            if (!this.expanded) return;
            const target = this.host.win.pick(x,y,Gtk.PickFlags.DEFAULT);
            const inside = w => target && (target === w || target.is_ancestor(w));
            if (inside(this.box) || inside(this.reveal)) return;
            if (inside(layer)) gesture.set_state(Gtk.EventSequenceState.CLAIMED);
            this.setExpanded(false);
        });
        this.host.win.add_controller(outside);
        return layer;
    }

    reset() {
        this.setExpanded(false);
        this.cursor = '';
    }

    setExpanded(value) {
        this.hidePreview();
        // Month paging is temporary until a day is picked.
        if (value && !this.expanded) this.previousWeek = this.cursor;
        if (!value && this.expanded) this.cursor = this.previousWeek;
        this.expanded = value;
        if (this.shield) {
            this.shield.visible = value;
            this.body.can_focus = !value;
        }
        this.reveal.can_target = value;
        toggle(this.reveal,'shown',value);
        toggle(this.box,'open',value);
        if (value && !this.monthGrid) {
            this.monthGrid = new MonthGrid(key => this.choose(key),this);
            this.gridPage = new Motion.Page(pad(this.monthGrid.grid,10,12,17),Motion.STRIP_MS);
            this.scroll = U.scroller(this.gridPage,'month-scroll');
            this.scroll.vexpand = false;
            this.scroll.propagate_natural_height = true;
            this.scroll.vadjustment.connect('value-changed',() => this.hidePreview());
            this.reveal.set_child(this.scroll);
            this.resize(this.width || 550, this.height || 760);
        }
        const current = this.switcher.visible_child_name, next = value ? 'month' : 'week';
        if (current !== next) {
            if (this.top.path) this.top.stop();
            this.headingPage.turn('y',value ? -1 : 1,current,next);
            this.switcher.visible_child_name = next;
        }
        this.chevron.icon_name = value ? 'pan-up-symbolic' : 'pan-down-symbolic';
        toggle(this.calendar,'expanded',value);
        // GTK 4.6 reads the optional expanded state as a G_TYPE_INT.
        this.calendar.update_state([Gtk.AccessibleState.EXPANDED],[value ? 1 : 0]);
        describe(this.calendar,value ? '收起月历' : '展开月历');
        U.named(this.left,value ? '上个月' : '上一周');
        U.named(this.right,value ? '下个月' : '下一周');
        if (!value && this.host.win.get_focus()?.is_ancestor(this.reveal))
            this.calendar.grab_focus();
        this.update();
        this.reveal.reveal_child = value;
        if (value) this.scroll.vadjustment.value = 0;
    }

    resize(width,height) {
        this.width = width;
        this.height = height;
        const small = width < 495;
        toggle(this.box,'compact',small);
        this.calendarIcon.visible = !small;
        this.chevron.visible = width >= 415;
        this.box.margin_start = this.box.margin_end = small ? 9 : 12;
        this.reveal.margin_start = this.reveal.margin_end = this.box.margin_start;
        toggle(this.reveal,'compact',small);
        if (this.scroll) {
            const stacked = small && height >= 510;
            toggle(this.reveal,'short',height < 510);
            this.scroll.max_content_height = Math.max(120,Math.min(355,height - 145));
            for (const c of this.monthGrid.cells) {
                c.inner.orientation = stacked ? Gtk.Orientation.VERTICAL : Gtk.Orientation.HORIZONTAL;
                c.inner.spacing = stacked ? 0 : small ? 3 : 6;
            }
        }
        this.hidePreview();
    }

    page(step) {
        const key = this.cursor || T.localDateKey();
        const next = this.expanded ? M.moveMonth(key,step) : T.dayKey(7*step,T.dateFromKey(key));
        if (!T.dateFromKey(next)) return;
        if (this.expanded) {
            const move = this.monthPage.turn('x',step,key.slice(0,7),next.slice(0,7));
            this.gridPage.play(move);
        } else {
            if (this.top.path) this.top.stop();
            this.weekPage.turn('x',step,key,next);
        }
        this.cursor = next;
        this.update();
        if (this.expanded) this.scroll.vadjustment.value = 0;
    }

    choose(key) {
        this.hidePreview();
        if (this.expanded) this.setExpanded(false);
        if (this.host.f.day === key) {
            // Clicking the active tab returns to its week without resetting
            // scroll, focus or selection in the task list.
            const week = key || T.localDateKey();
            if (this.cursor && !this.week.some(d => d.key === week))
                this.weekPage.turn('x',week > this.cursor ? 1 : -1,this.cursor,week);
            this.cursor = key;
            this.update();
            return;
        }
        this.cursor = key;
        this.host.setFilters({...this.host.f,day:key});
    }

    update(now = new Date()) {
        this.hidePreview();
        const h = this.host, f = h.f;
        const today = T.localDateKey(now);
        const cursor = this.cursor || f.day || today;
        toggle(this.all,'picked',!f.day);
        const week = M.weekKeys(cursor);
        const otherWeek = today < week[0] || today > week[6];
        for (const [i,item] of this.week.entries()) {
            const key = item.key = week[i];
            const showMonth = (i === 0 && otherWeek) || key.endsWith('-01');
            item.day.label = (showMonth ? Number(key.slice(5,7)) + '/' : '') + Number(key.slice(-2));
            toggle(item.day,'month-boundary',showMonth);
            item.button.sensitive = !!T.dateFromKey(key);
            toggle(item.button,'current-day',key === today);
            toggle(item.button,'picked',key === f.day);
            U.named(item.button,key + '  ' + DAYS[i]);
            item.button.has_tooltip = key !== f.day;
        }
        if (!this.expanded) return;
        this.month.label = monthTitle(cursor);
        const keys = M.monthKeys(cursor);
        const items = M.calendarItems(h.doc.tasks,f,now);
        this.buckets = M.dayBuckets(items,keys,now);
        this.monthGrid.fill(cursor,keys,f.day,'',this.buckets,today);
    }

    enter(cell) {
        this.hidePreview();
        this.hover = cell;
        this.delay = U.later(() => {
            this.delay = 0;
            if (this.expanded && cell.button.get_mapped() && !this.host.dead)
                this.showPreview(cell);
        },235);
    }

    leave(cell) {
        if (this.hover === cell) this.hidePreview();
    }

    hidePreview() {
        if (this.delay) GLib.source_remove(this.delay);
        if (this.preview) this.host.overlay.remove_overlay(this.preview);
        this.delay = 0;
        this.hover = this.preview = null;
    }

    showPreview(cell) {
        const overlay = this.host.overlay;
        const [ok,x,y] = cell.button.translate_coordinates(overlay,0,0);
        if (!ok) return;
        const {key,items} = cell;
        const card = column(9,'day-preview');
        card.can_target = false;
        card.halign = card.valign = Gtk.Align.START;
        card.width_request = 268;
        add(card, add(row(9),label(dateTitle(key),'section',true),label(items.length + ' 项','brand small')),U.line());
        if (!items.length) card.append(label('当天没有符合条件的任务','quiet small'));
        for (const t of items.slice(0,4)) {
            const at = t.plan?.date === key ? t.plan.time || '全天' :
                M.dueKey(t.dueDate) === key ? '截止' : '跨天';
            const time = label(at,'small quiet');
            time.width_request = 45;
            const point = label(t.priority === 'A' ? '◆' : '▪', 'preview-dot ' +
                (t.isCompleted ? 'soft' : t.priority === 'A' ? 'brand' : 'quiet'));
            card.append(add(row(7),point,time,clipped(t.text || '未命名任务',t.isCompleted ? 'quiet' : '')));
        }
        if (items.length > 4) card.append(label('还有 ' + (items.length-4) + ' 项，点击日期查看','quiet small'));
        this.preview = card;
        overlay.add_overlay(card);
        const w = card.measure(Gtk.Orientation.HORIZONTAL,-1)[1];
        const h = card.measure(Gtk.Orientation.VERTICAL,w)[1];
        const below = y + cell.button.get_allocated_height() + 6;
        const top = below+h+8 < overlay.get_height() ? below : y-h-8;
        card.margin_top = Math.round(Math.max(6,top));
        card.margin_start = Math.round(Math.max(8,Math.min(overlay.get_width()-w-8,
            x + (cell.button.get_width()-w)/2)));
        Motion.floatIn(card,false,top === below ? 8 : -8);
    }
};

// Only the confirmation button writes the two endpoints to the editor.
// Month changes, hovering and closing the popover leave the draft alone.
var RangePicker = class RangePicker {
    constructor(editor) {
        this.editor = editor;
        this.menu = U.popup('desk-calendar-symbolic','一起选择开始和截止日期','range-trigger');
        this.body = pad(column(8,'range-popover'),6);
        this.menu.popover.set_child(this.body);
        this.menu.popover.connect('show',() => {
            if (!this.grid) this.build();
            const [ok,x] = this.menu.translate_coordinates(editor.container,0,0);
            if (ok) this.menu.popover.set_offset(Math.round((editor.container.get_width() -
                this.menu.get_allocated_width())/2 - x),0);
            this.start = editor.date.entry.text.trim();
            this.end = editor.due.entry.text.trim();
            this.cursor = (T.dateFromKey(this.start) && this.start) || M.dueKey(this.end) || T.localDateKey();
            this.focus('start');
        });
    }

    build() {
        const {body,editor} = this;
        body.width_request = 290;
        this.startButton = button('', () => this.focus('start'),'flat endpoint');
        this.endButton = button('', () => this.focus('end'),'flat endpoint');
        const ends = add(row(3,'endpoints'),this.startButton,this.endButton);
        ends.homogeneous = true;
        this.month = label('','month-title',true);
        this.monthPage = new Motion.Page(this.month,Motion.STRIP_MS);
        this.monthPage.valign = Gtk.Align.CENTER;
        this.left = icon('go-previous-symbolic','上个月', () => this.page(-1),'flat tiny');
        this.right = icon('go-next-symbolic','下个月', () => this.page(1),'flat tiny');
        const nav = add(row(5),this.monthPage,button('今天',() => this.select(T.localDateKey()),'flat jump-today'),
            this.left,this.right);
        this.grid = new MonthGrid(key => this.select(key));
        this.clear = button('',() => {
            this[this.active] = '';
            this.refresh();
        },'flat small-button');
        this.hint = label('','small quiet');
        this.apply = button('确定',() => {
            this.menu.popdown();
            editor.setRange(this.start,this.end);
        },'suggested-action primary');
        this.clearBoth = button('全部清空', () => {
            this.start = this.end = '';
            this.focus('start');
        },'flat small-button');
        const buttons = add(row(4),this.clear,this.clearBoth,spacer(),this.apply);
        this.gridPage = new Motion.Page(this.grid.grid,Motion.STRIP_MS);
        add(body,ends,nav,this.gridPage,this.hint,U.line(),buttons);
    }

    focus(which) {
        this.active = which;
        const key = which === 'start' ? this.start : M.dueKey(this.end);
        if (T.dateFromKey(key)) this.moveTo(key);
        this.refresh();
    }

    moveTo(key) {
        const from = this.cursor.slice(0,7), to = key.slice(0,7);
        if (from !== to) {
            const move = this.gridPage.turn('x',to > from ? 1 : -1,from,to);
            this.monthPage.play(move);
        }
        this.cursor = key;
    }

    page(step) {
        const next = M.moveMonth(this.cursor,step);
        if (!T.dateFromKey(next)) return;
        this.moveTo(next);
        this.refresh();
    }

    select(key) {
        this.moveTo(key);
        if (this.active === 'start') {
            this.start = key;
            this.active = 'end';
        } else this.end = key;
        this.refresh();
    }

    refresh() {
        const start = T.dateFromKey(this.start) ? this.start : '';
        const end = M.dueKey(this.end);
        const first = this.active === 'start';
        const reversed = !!(start && end && start > end);
        const invalid = !!(this.start && !start) || !!(this.end && !end && this.end !== this.editor.initial.due);
        this.month.label = monthTitle(this.cursor);
        const differentYears = start && end && start.slice(0,4) !== end.slice(0,4);
        const compact = key => key ? key.slice(differentYears ? 2 : 5).replace(/-/g,'/') : '未设';
        this.startButton.label = '开始  ' + compact(start);
        this.endButton.label = '截止  ' + compact(end);
        toggle(this.startButton,'picked',first);
        toggle(this.endButton,'picked',!first);
        this.clear.label = first ? '清除开始' : '清除截止';
        this.clear.sensitive = !!this[this.active];
        this.apply.sensitive = !(reversed || invalid);
        this.hint.label = reversed ? '截止日期不能早于开始日期' : invalid ? '请重新选择无效的日期' :
            first ? '选择开始日期，然后选择截止日期' : '选择截止日期，也可以只设开始日期';
        toggle(this.hint,'danger',reversed || invalid);
        this.grid.fill(this.cursor,M.monthKeys(this.cursor),start,end);
    }
};
