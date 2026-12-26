// SPDX-License-Identifier: GPL-3.0-only
const {Gtk, Gdk, GObject, GLib, Pango} = imports.gi;
const T = imports.todo;
const M = imports.model;
const A = imports.agenda;
const Motion = imports.motion;
const U = imports.ui;
const {row,column,add,pad,style,label,button,icon,clipped,pic,spacer,toggle} = U;

const VIEWS = [
    ['@all','全部待办','desk-list-symbolic'],
    ['@today','今天','desk-sun-symbolic'],
    ['@week','未来 7 天','desk-calendar-symbolic'],
    ['@unscheduled','待安排','desk-inbox-symbolic'],
    ['@past','已过计划','desk-clock-symbolic'],
    ['@star','重要','desk-star-symbolic'],
    ['@done','已完成','desk-done-symbolic'],
];
const SORTS = [['manual','手动顺序'],['plan','计划时间'],['due','截止日期'],['priority','优先级'],['title','标题']];

function sectionTitle(name) {
    const lines = pic('desk-stripes-symbolic',16,'section-stripes');
    return add(row(7),label(name,'side-heading'),lines);
}

function rowName(text, classes) {
    const name = clipped(text,classes);
    name.tooltip_text = null;
    name.has_tooltip = true;
    name.connect('query-tooltip', (_w,x,y,keyboard,tooltip) => {
        if (!name.get_layout().is_ellipsized()) return false;
        tooltip.set_text(name.label);
        return true;
    });
    return name;
}
function title(f) {
    if (f.view.startsWith('#')) return f.view.slice(1);
    if (f.view === '@inbox') return '未分类';
    if (['@all','@done'].includes(f.view)) {
        if (f.status === 'both') return '全部任务';
        return f.status === 'done' ? '已完成' : '全部待办';
    }
    return VIEWS.find(v => v[0] === f.view)?.[1] || '清单';
}

function customFilter(f) {
    const start = M.defaults(f.view);
    return !!(f.when || f.project || f.priority || f.status !== start.status);
}

var ListPane = class ListPane {
    constructor(host) {
        this.host = host;
        this.itemRows = new Map();
        this.showLimit = 100;
        this.sidebar = column(0,'side');
        this.sidebar.width_request = 186;
        this.links = pad(new Motion.Selection(Gtk.Orientation.VERTICAL,3),11,18);
        this.filename = clipped('本地文件','small quiet');
        this.fileIcon = pic('desk-done-symbolic',16,'brand');
        this.backups = icon('document-open-recent-symbolic','备份与恢复',() => host.history(),'flat small-button');
        const info = pad(add(row(8),this.fileIcon,add(column(2),label(host.sample?'样例清单':'本地清单','file-title'),this.filename),this.backups),16,11);
        add(this.sidebar,U.scroller(this.links),U.line(),info);
        this.center = column(0,'center');
        this.center.hexpand = true;
        this.center.width_request = 308;
        this.title = label('全部待办','view-title');
        this.title.ellipsize = Pango.EllipsizeMode.END;
        this.count = label('','count');
        this.subtitle = clipped('', 'quiet subtitle');
        this.filter = U.popup('desk-filter-symbolic','组合筛选','flat filter-button');
        this.filter.set_child(add(row(4),pic('desk-filter-symbolic'),label('筛选')));
        this.filter.popover.connect('show', () => this.filterMenu());
        this.sort = U.popup('desk-sort-symbolic','排序方式','flat filter-button');
        this.sort.popover.connect('show', () => this.sortMenu());
        this.agenda = new A.DateBar(host);
        const heading = pad(column(3),22,13,9);
        const nameBox = add(row(8),this.title,this.count,spacer());
        nameBox.hexpand = true;
        this.headingRow = add(row(4),nameBox,this.filter,this.sort);
        add(heading,this.headingRow,this.subtitle);
        this.selectedFilters = clipped('','small brand');
        this.filterLine = pad(add(row(5),this.selectedFilters,
            button('清除筛选', () => host.setFilters(M.defaults(host.f.view),true), 'flat small-button')),22,1,6);
        this.tasks = pad(new Motion.Selection(Gtk.Orientation.VERTICAL,2,true),12,2,20);
        this.scroll = U.scroller(this.tasks);
        const content = add(column(0,'list-content'),heading,this.filterLine,this.scroll);
        this.page = new Motion.Page(content);
        add(this.center,this.agenda.box,this.agenda.wrapList(this.page));
        this.dragToken = GLib.uuid_string_random();
    }

    turnView(id) {
        const f = this.host.f;
        const from = f.day ? M.dateScope(f) : f.view;
        // The map follows the visible sidebar, including sorted projects.
        const order = [...this.navButtons.keys()];
        if (id === from && f.day) return this.turnDay('');
        if (id !== from && order.includes(id) && order.includes(from))
            return this.page.turn('y',order.indexOf(id)-order.indexOf(from),from,id,
                this.links,this.navButtons.get(from),this.navButtons.get(id));
        return null;
    }

    turnDay(day) {
        const from = this.host.f.day;
        // The empty key (All) precedes every ISO date, across weeks and years.
        if (day === from) return null;
        const a = this.agenda;
        const tab = key => key ? a.week.find(w => w.key === key)?.button : a.all;
        const strip = a.headingPage.slide ? null : a.top;
        return this.page.turn('x',day > from ? 1 : -1,from,day,strip,tab(from),tab(day));
    }

    nav(view, caption, iconName, count) {
        const b = style(new Gtk.Button(), 'flat nav');
        const f = this.host.f;
        const active = (f.day ? M.dateScope(f) : f.view) === view;
        toggle(b,'current',active);
        const text = add(row(11),pic(iconName,18),rowName(caption,'nav-name'),label(String(count),'nav-count'));
        b.set_child(text);
        b.update_property([Gtk.AccessibleProperty.LABEL],[caption + '  ·  ' + count]);
        b.connect('clicked', () => this.host.chooseView(view));
        this.navButtons.set(view,b);
        this.links.append(b);
    }

    renderNav(now) {
        const h = this.host;
        const tasks = h.doc.tasks;
        this.navButtons = new Map();
        U.clear(this.links);
        this.links.append(pad(sectionTitle('清单'),10,0,6));
        const counts = new Map();
        for (const t of tasks)
            for (const name of t.projects)
                counts.set(name, (counts.get(name) || 0) + (t.isCompleted ? 0 : 1));
        h.projects = [...counts.keys()].sort((a,b) => a.localeCompare(b,'zh-CN'));
        for (const [id, text, image] of VIEWS) {
            const n = tasks.filter(t => id === '@done' ? t.isCompleted : !t.isCompleted && M.inView(t,id,now)).length;
            this.nav(id,text,image,n);
        }
        this.links.append(pad(U.line(),9,12,9));
        this.links.append(pad(sectionTitle('项目'),10,1,6));
        this.nav('@inbox','未分类','desk-folder-symbolic',tasks.filter(t=>!t.isCompleted && !t.projects.length).length);
        for (const project of h.projects)
            this.nav('#'+project,project,'desk-folder-symbolic',counts.get(project));
        const path = h.file?.path;
        this.filename.label = path ? GLib.path_get_basename(path) : '未连接';
        this.filename.tooltip_text = path || '';
        this.fileIcon.icon_name = h.issue ? 'dialog-warning-symbolic' : 'desk-done-symbolic';
        toggle(this.fileIcon,'danger',!!h.issue);
    }

    stopFilling() {
        if (this.fill) GLib.source_remove(this.fill);
        this.fill = 0;
    }

    render(reset = false, nav = true) {
        this.stopFilling();
        if (this.tasks.path) this.tasks.stop();
        const h = this.host;
        const f = h.f;
        const now = new Date();
        if (nav) this.renderNav(now);
        else for (const [id,b] of this.navButtons)
            toggle(b,'current',id === (f.day ? M.dateScope(f) : f.view));
        this.agenda.update(now);
        if (reset) {
            this.showLimit = 100;
            this.scroll.vadjustment.value = 0;
        }
        const items = M.visible(h.doc.tasks,f,now);
        this.visible = items;
        const selected = items.indexOf(h.editor?.task);
        if (selected >= this.showLimit) this.showLimit = Math.ceil((selected+1)/100)*100;
        this.title.label = f.day ? A.dateTitle(f.day) : title(f);
        this.title.tooltip_text = this.title.label.length > 7 ? this.title.label : null;
        this.count.label = String(items.length);
        const sortName = SORTS.find(v => v[0] === f.sort)[1];
        const today = T.localDateKey(now);
        const date = (now.getMonth()+1) + '月' + now.getDate() + '日  ' + M.weekDay(today);
        const sub = f.day ? f.day.slice(0,4) + '年    ·    ' + title({...f,view:M.dateScope(f)}) :
            f.view === '@week' ? date + ' 至 ' + M.dateLabel(T.dayKey(6,now),now) :
            f.view === '@unscheduled' ? '尚未设置计划日期' : f.view === '@past' ? '已到计划时刻，仍待处理' :
            f.view === '@done' ? '取消勾选即可恢复任务' : date;
        this.subtitle.label = sub + '    ·    ' + sortName;
        this.sort.tooltip_text = '排序方式 · ' + sortName;
        this.filterLine.visible = customFilter(f);
        toggle(this.filter,'applied',this.filterLine.visible);
        const fields = [];
        if (f.status !== M.defaults(f.view).status) fields.push({open:'待办',done:'已完成',both:'所有状态'}[f.status]);
        if (f.project) fields.push(f.project === '@inbox' ? '未分类' : f.project);
        if (f.when) fields.push(this.dateNames().find(item=>item[0]===f.when)?.[1] || f.when);
        if (f.priority) fields.push(f.priority === '-' ? '无优先级' : '优先级 ' + f.priority);
        this.selectedFilters.label = this.selectedFilters.tooltip_text = fields.join(' · ');
        U.clear(this.tasks);
        this.itemRows = new Map();
        if (!items.length) {
            const filtered = f.query || customFilter(f);
            const done = f.view === '@done';
            const placeholder = pad(column(12),18,48,0);
            placeholder.halign = Gtk.Align.CENTER;
            const desc = filtered ? '没有匹配的任务' : done ? '暂无已完成任务' : f.day ? '当天没有安排' :
                f.view === '@today' ? '今天还没有安排' : f.view === '@past' ? '计划已跟上' : '这里还没有待办';
            const b = filtered ? button('清空搜索和筛选', () => h.chooseView(f.view), 'flat brand')
                : done || (!f.day && f.view === '@past') ? button('查看全部待办', () => h.chooseView('@all'), 'flat brand')
                    : button(f.day ? '新建当日任务' : '新建任务', () => h.create(), 'flat brand');
            const l = label(desc,'quiet');
            l.halign = Gtk.Align.CENTER;
            add(placeholder,pic('desk-done-symbolic',32,'soft'),l,b);
            this.tasks.append(placeholder);
            return;
        }
        let last = '', index = 0;
        const limit = Math.min(items.length,this.showLimit);
        const appendRow = () => {
            const t = items[index++];
            const group = M.group(t,f,now);
            if (group && last !== group) {
                this.tasks.append(pad(label(group,'group-heading'),10,last ? 15 : 6,4));
                last = group;
            }
            this.taskRow(t,now);
        };
        const more = () => {
            if (items.length <= limit) return;
            this.tasks.append(button('再显示 ' + Math.min(100,items.length-this.showLimit) + ' 条',() => {
                this.showLimit += 100;
                this.render(false,false);
            },'flat brand'));
        };
        // Do not hold up the first frame to construct a hundred offscreen
        // rows. Other refreshes keep the full list for scroll restoration.
        const viewport = Math.ceil(this.scroll.get_height()/47) + 2;
        const initial = reset && this.page.slide ? Math.min(limit,viewport) : limit;
        while (index < initial) appendRow();
        if (index === limit) return more();
        this.fill = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE,() => {
            const deadline = GLib.get_monotonic_time() + 3500;
            do { appendRow(); } while (index < limit && GLib.get_monotonic_time() < deadline);
            if (index < limit) return GLib.SOURCE_CONTINUE;
            this.fill = 0;
            more();
            return GLib.SOURCE_REMOVE;
        });
    }

    focusTask(task) {
        for (const [t,r] of this.itemRows)
            toggle(r.box,'selected',t === task);
    }

    reveal(task) {
        U.later(() => {
            const item = this.itemRows.get(task)?.box;
            if (!item || !item.get_mapped()) return;
            const y = item.get_allocation().y;
            const a = this.scroll.vadjustment;
            a.clamp_page(y, y + item.get_height() + 10);
        },50);
    }

    taskRow(task, now) {
        const host = this.host;
        const line = row(4,'task-row');
        toggle(line,'selected',host.editor?.task === task);
        const check = U.named(style(new Gtk.CheckButton({active:task.isCompleted, valign:Gtk.Align.CENTER}),
            'task-check'),task.isCompleted ? '恢复待办' : '标为已完成');
        check.connect('toggled', () => {
            if (check.active === task.isCompleted) return;
            check.active = task.isCompleted;
            host.toggleTask(task);
        });
        const select = style(new Gtk.Button({hexpand:true}),'flat task-open');
        const name = rowName(task.text || task.note.split('\n')[0] || '未命名任务','task-name');
        if (task.isCompleted) {
            style(name,'quiet');
            const attrs = new Pango.AttrList();
            attrs.insert(Pango.attr_strikethrough_new(true));
            name.attributes = attrs;
        }
        const body = add(column(6),name);
        const summary = [];
        const due = M.dueKey(task.dueDate,now);
        const range = task.plan && due;
        if (range) {
            const {label:interval,state} = T.formatSchedule(task,now);
            const caption = task.plan.date === due ?
                M.dateLabel(due,now) + (task.plan.time ? '  ' + task.plan.time : '') + '  ·  当天截止' : interval;
            const status = state === 'past' && due < T.localDateKey(now) ? '逾期 ' : '';
            summary.push([status + caption,state === 'past' ? 'danger' : state === 'today' ? 'brand' : 'quiet']);
        } else if (task.plan) {
            const old = !task.isCompleted && M.past(task,now);
            const when = (host.f.view === '@today' && task.plan.time ? '' : M.dateLabel(task.plan.date,now)+' ') +
                (task.plan.time || '');
            summary.push([(old ? '已过计划 ' : '') + when.trim(), old ? 'late-plan' :
                (task.plan.date === T.localDateKey(now) && !task.isCompleted ? 'brand' : 'quiet')]);
        }
        if (task.dueDate && !range) {
            const date = due;
            const overdue = !task.isCompleted && date && date < T.localDateKey(now);
            summary.push([(overdue ? '逾期 ' : '截止 ') + M.dateLabel(date || task.dueDate,now),
                overdue ? 'danger' : 'quiet']);
        }
        if (task.priority && task.priority !== 'A') summary.push(['(' + task.priority + ')','rank']);
        if (task.projects.length) summary.push([task.projects.map(p => '#' + p).join(' '),'project']);
        const meta = row(7,'task-meta');
        for (const [i,[text,tone]] of summary.entries()) {
            if (i) meta.append(label('·','soft small'));
            const chunk = label(text,'small ' + tone);
            chunk.tooltip_text = text;
            chunk.ellipsize = Pango.EllipsizeMode.END;
            if (i === summary.length - 1) {
                chunk.hexpand = true;
                chunk.max_width_chars = 1;
            } else chunk.max_width_chars = i === 0 && range ? 34 : 21;
            meta.append(chunk);
        }
        if (!summary.length) meta.append(spacer());
        meta.tooltip_text = summary.length ? summary.map(s=>s[0]).join('   ·   ') : null;
        if (task.reminder != null && !task.isCompleted) {
            const bell = pic('alarm-symbolic',14,'brand');
            bell.tooltip_text = T.reminderLabel(task.plan,task.reminder) + ' 提醒 · 需要启用桌面小窗';
            meta.append(bell);
        }
        if (task.steps.length) {
            const steps = add(row(3),pic('desk-steps-symbolic',13,'quiet'),
                label(task.checked + '/' + task.steps.length,'small quiet'));
            steps.tooltip_text = '已完成 ' + task.checked + ' / ' + task.steps.length + ' 步';
            meta.append(steps);
        }
        if (task.links.length) meta.append(pic('desk-link-symbolic',14,'quiet'));
        if (task.note.trim()) meta.append(pic('desk-note-symbolic',13,'quiet'));
        if (summary.length || task.steps.length || task.links.length || task.note.trim()) body.append(meta);
        select.set_child(body);
        select.connect('clicked', () => host.select(task));
        const star = task.priority === 'A';
        const starButton = icon(star?'desk-starred-symbolic':'desk-star-symbolic',
            star?'取消重要':task.priority?'调整优先级':'标为重要',
            () => host.starTask(task),'flat small-button ' + (star ? 'star' : 'soft'));
        add(line,check,select,starButton);
        if (host.f.sort === 'manual') this.drag(line,select,task);
        this.tasks.append(line);
        this.itemRows.set(task,{box:line,check,select,starButton});
    }

    drag(line,handle,task) {
        const h = this.host;
        const source = new Gtk.DragSource({actions:Gdk.DragAction.MOVE});
        source.connect('prepare', () => {
            if (h.busy || h.editor?.dirty) return null;
            this.dragging = task;
            const val = new GObject.Value();
            val.init(GObject.TYPE_STRING);
            val.set_string(this.dragToken);
            return Gdk.ContentProvider.new_for_value(val);
        });
        const clear = () => { line.remove_css_class('drop-top'); line.remove_css_class('drop-bottom'); };
        source.connect('drag-end', () => { this.dragging = null; });
        handle.add_controller(source);
        const target = Gtk.DropTarget.new(GObject.TYPE_STRING,Gdk.DragAction.MOVE);
        target.connect('motion', (_,x,y) => {
            if (!this.dragging || this.dragging === task) return 0;
            const before = y < line.get_height()/2;
            toggle(line,'drop-top',before);
            toggle(line,'drop-bottom',!before);
            return Gdk.DragAction.MOVE;
        });
        target.connect('leave',clear);
        target.connect('drop', (_,value,x,y) => {
            clear();
            if (value !== this.dragToken || !this.dragging) return false;
            h.reorder(this.dragging,task,y >= line.get_height()/2);
            return true;
        });
        line.add_controller(target);
    }

    sortMenu() {
        const h = this.host;
        const menu = pad(column(2),4);
        menu.append(pad(label('显示顺序','small quiet'),10,5));
        for (const [key,name] of SORTS) {
            const b = button('', () => {
                this.sort.popdown();
                h.setFilters({...h.f,sort:key});
            }, 'flat');
            b.set_child(add(row(18),label(name,'',true),h.f.sort === key ? pic('desk-done-symbolic',15,'brand') : null));
            menu.append(b);
        }
        if (h.f.sort === 'manual' && h.editor?.task) {
            menu.append(U.line());
            for (const [offset,caption] of [[-1,'所选任务上移'],[1,'所选任务下移']]) {
                const t = h.editor.task;
                const i = this.visible.indexOf(t);
                const other = this.visible[i+offset];
                const b = button(caption,() => {
                    this.sort.popdown();
                    h.reorder(t,other,offset>0);
                },'flat');
                b.sensitive = i !== -1 && !!other && !h.editor.dirty;
                menu.append(b);
            }
        }
        this.sort.popover.set_child(menu);
    }

    dateNames() {
        return [['','不限日期'],['@today','今天计划'],['@week','未来 7 天'],['@past','已过计划'],
            ['@unscheduled','待安排'],['@due','今天截止'],['@overdue','已过截止日'],['custom','指定计划日期']];
    }

    filterMenu() {
        const h = this.host, f = h.f;
        const body = pad(column(8),9);
        const pick = (name,options,val) => {
            const c = U.combo(options,val,name);
            const key = label(name,'field-name');
            key.width_request = 48;
            add(body,add(row(12),key,c));
            return c;
        };
        add(body,label('在当前清单内筛选','section-title'));
        const status = pick('状态',[['open','待办'],['done','已完成'],['both','全部状态']],f.status);
        const projects = [['','所有项目'],['@inbox','未分类'],...h.projects.map(p=>['#'+p,p.length>12?p.slice(0,12)+'…':p])];
        const project = pick('项目',projects,f.project);
        const custom = f.when && !f.when.startsWith('@');
        const when = pick('日期',this.dateNames(),custom?'custom':f.when);
        const date = U.dateField('筛选日期',custom?f.when:T.localDateKey(),()=>{});
        date.group.visible = !!custom;
        body.append(date.group);
        when.connect('changed', () => {date.group.visible = when.active_id === 'custom';});
        const priority = pick('优先级',[['','不限优先级'],['-','无优先级'],...U.priorityOptions().slice(1)],f.priority);
        const warning = label('日期格式应为年-月-日','small danger');
        warning.visible = false;
        add(body,warning,U.line(),add(row(6),
            button('重置', () => {
                this.filter.popdown();
                h.setFilters(M.defaults(f.view),true);
            }, 'flat'),spacer(),
            button('应用筛选', () => {
                const value = when.active_id === 'custom' ? date.entry.text.trim() : when.active_id;
                if (when.active_id === 'custom' && !T.dateFromKey(value)) {
                    warning.visible = true;
                    return;
                }
                this.filter.popdown();
                h.setFilters({...h.f,project:project.active_id || '',when:value,status:status.active_id,priority:priority.active_id});
            }, 'suggested-action primary')));
        this.filter.popover.set_child(body);
        this.filters = {status,project,when,priority,date};
    }
};
