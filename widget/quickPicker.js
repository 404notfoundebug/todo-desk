// SPDX-License-Identifier: GPL-3.0-only
// Selection controls for the GNOME 42 shortcut. Only the note editor and
// the main task title use text entries.
const {Clutter,St,Pango} = imports.gi;
const Me = imports.misc.extensionUtils.getCurrentExtension();
const T = Me.imports.todo;
const C = Me.imports.choices;
const {tr} = T;
const CENTER = Clutter.ActorAlign.CENTER;
const pad = n => String(n).padStart(2,'0');

function group(parent,cls,vertical = false,equal = false) {
    const row = new St.BoxLayout({style_class:cls,vertical,x_expand:true});
    if (equal) row.layout_manager.homogeneous = true;
    if (parent instanceof St.Bin) parent.set_child(row);
    else parent.add_child(row);
    return row;
}

function text(parent,value,cls,expand = false) {
    const l = new St.Label({text:value,style_class:cls,y_align:CENTER,x_expand:expand});
    l.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    parent.add_child(l);
    return l;
}

function option(parent,value,cls,action,expand = false) {
    const b = new St.Button({style_class:'td-pick-button '+cls,can_focus:true,
        x_expand:expand,y_align:CENTER,accessible_name:value});
    if (value) b.label = value;
    b.connect('clicked',action);
    parent.add_child(b);
    return b;
}

function symbol(parent,name,caption,cls,action) {
    const b = option(parent,'','td-pick-icon '+cls,action);
    b.set_child(new St.Icon({icon_name:name,icon_size:15}));
    b.accessible_name = caption;
    return b;
}

function mark(b,active) {
    if (active) b.add_style_class_name('selected');
    else b.remove_style_class_name('selected');
}

function enable(b,on) {
    b.reactive = b.can_focus = on;
    b.opacity = on ? 255 : 85;
}

function matrix(parent,n,columns,make) {
    let line;
    for (let i=0;i<Math.ceil(n/columns)*columns;i++) {
        if (i%columns===0) line = group(parent,'td-pick-row',false,true);
        if (i<n) make(line,i);
        else line.add_child(new St.Widget({x_expand:true}));
    }
}

// The enclosing prompt owns the draft. Single choices finish immediately.
// Date/time and multi-project changes are staged until Done, a tab switch
// or Add. Esc drops only the open selector's unconfirmed changes.
var Picker = class Picker {
    constructor(parent,key,draft,{projects,compact,header,choose,hint}) {
        this._draft = draft;
        this._choose = choose;
        this._hint = hint;
        this._compact = compact;
        this._body = group(parent,'td-pick-body',true);
        if (key === 'plan' || key === 'due') this._calendar(key==='plan');
        else if (key === 'tags') this._projects(projects,header);
        else if (key === 'priority') this._priority();
        else this._reminder();
    }

    _clear(parent) {
        return option(parent,tr('Clear','清除'),'td-pick-link td-spot-clear',()=>this._choose('',true));
    }

    _done(parent) {
        return option(parent,tr('Done','完成'),'td-pick-done td-spot-apply',()=>this._choose(undefined,true));
    }

    _heading(title,parent=this._body) {
        const top = group(parent,'td-pick-heading');
        text(top,title,'td-pick-title',true);
        this._clear(top);
        return top;
    }

    _calendar(start) {
        const d = this._draft;
        const today = T.localDateKey();
        this._day = (start ? d.plan?.date : d.due) || '';
        this._time = start ? d.plan?.time || '' : '';
        let grid = C.month(T,this._day || (start ? today : d.plan?.date || today));
        const columns = group(this._body,'td-pick-columns',this._compact,!this._compact);
        const left = group(columns,'td-pick-month',true);
        const nav = group(left,'td-pick-heading');
        const previous = symbol(nav,'go-previous-symbolic',tr('Previous month','上个月'),
            'td-pick-prev',()=>move(-1));
        const heading = text(nav,'','td-pick-title',true);
        heading.x_align = CENTER;
        const next = symbol(nav,'go-next-symbolic',tr('Next month','下个月'),
            'td-pick-next',()=>move(1));
        const week = group(left,'td-pick-row',false,true);
        for (const name of tr('Mo Tu We Th Fr Sa Su','一 二 三 四 五 六 日').split(' ')) {
            const day = text(week,name,'td-pick-week',true);
            day.x_align = CENTER;
        }
        const days = [];
        const quick = [];
        const paint = () => {
            const month = grid.start.slice(0,7);
            heading.text = tr(month,month.slice(0,4)+' 年 '+Number(month.slice(-2))+' 月');
            enable(previous,month!=='1000-01');
            enable(next,month!=='9999-12');
            for (const [i,b] of days.entries()) {
                const key = grid.days[i];
                b.label = key ? String(Number(key.slice(-2))) : '';
                b.accessible_name = key;
                enable(b,!!key);
                b.style_class = 'td-pick-button td-pick-day' + (key && !key.startsWith(month) ? ' outside' : '') +
                    (key===today ? ' today' : '') + (key && key===this._day ? ' selected' : '');
            }
            for (const [i,b] of quick.entries()) mark(b,this._day===T.dayKey(i));
        };
        const move = delta => {
            const updated = C.month(T,grid.start,delta);
            if (updated) {
                grid = updated;
                paint();
            }
        };
        const select = key => {
            this._day = key;
            if (!start) {
                this._choose(key,true);
                return;
            }
            if (!key.startsWith(grid.start.slice(0,7))) grid = C.month(T,key);
            paint();
            this._choosePlan();
        };
        matrix(left,42,7,(row,i) => {
            const b = option(row,'','td-pick-day',()=>select(grid.days[i]),true);
            days.push(b);
            b.connect('key-press-event',(_button,event) => {
                const step = {[Clutter.KEY_Left]:-1,[Clutter.KEY_Right]:1,
                    [Clutter.KEY_Up]:-7,[Clutter.KEY_Down]:7}[event.get_key_symbol()];
                if (!step) return Clutter.EVENT_PROPAGATE;
                const target = T.dayKey(step,T.dateFromKey(grid.days[i]));
                if (!T.dateFromKey(target)) return Clutter.EVENT_STOP;
                if (!target.startsWith(grid.start.slice(0,7))) {
                    grid = C.month(T,target);
                    paint();
                }
                days[grid.days.indexOf(target)].grab_key_focus();
                return Clutter.EVENT_STOP;
            });
        });
        const right = group(columns,'td-pick-side',true);
        const head = group(right,'td-pick-heading');
        text(head,start ? tr('Start','计划时间') : tr('Due date','截止日期'),'td-pick-title',true);
        this._clear(head);
        const shortcuts = group(right,'td-pick-row',false,true);
        for (const [i,name] of [tr('Today','今天'),tr('Tomorrow','明天'),tr('In two days','后天')].entries())
            quick.push(option(shortcuts,name,'td-pick-shortcut',()=>select(T.dayKey(i)),true));
        if (start) {
            this._timeControls(right,() => {
                if (!this._day) this._day = today;
                select(this._day);
            });
        } else {
            const list = group(right,'td-pick-list',true);
            const weekday = new Date().getDay() || 7;
            for (const [name,key] of [[tr('This Sunday','本周日'),T.dayKey(7-weekday)],
                [tr('Next Monday','下周一'),T.dayKey(8-weekday)],[tr('In one week','一周后'),T.dayKey(7)]]) {
                const b = option(list,'','td-pick-later',()=>select(key));
                const line = group(b,'td-pick-later-line');
                text(line,name,'td-pick-later-name',true);
                text(line,key.slice(5).replace('-','/'),'td-pick-secondary');
                b.accessible_name = name+' '+key;
                mark(b,key===this._day);
            }
        }
        paint();
        this.focus = days.find(b=>b.accessible_name===(this._day || today)) ||
            days.find(b=>b.accessible_name===grid.start);
        this.help = start ? tr('Pick a day and, optionally, a time','选择日期，可按需选择小时和分钟') :
            tr('Pick the last day of this task','选择任务的最后一天');
    }

    _choosePlan() {
        const value = [this._day,this._time].filter(Boolean).join(' ');
        this._choose(value,false);
        const reminder = T.reminderLabel({date:this._day,time:this._time},this._draft.reminder);
        this._hint(tr('Start   ','开始   ')+value+(reminder ? tr('   ·   Alert   ','   ·   提醒   ')+reminder : ''));
    }

    _timeControls(side,change) {
        const head = group(side,'td-pick-time');
        const hour = option(head,'','td-pick-part td-pick-hours',()=>show(true),true);
        text(head,':','td-pick-title');
        const minute = option(head,'','td-pick-part td-pick-minutes',()=>show(false),true);
        const dateOnly = option(head,tr('Date only','仅日期'),'td-pick-date-only',()=> {
            this._time = '';
            show(true);
            change();
        });
        const hours = group(side,'td-pick-list',true);
        const minutes = group(side,'td-pick-list',true);
        const hs = [], ms = [];
        const show = chooseHour => {
            const [h,m] = this._time ? this._time.split(':') : ['--','--'];
            hour.label = hour.accessible_name = h+tr(' h',' 时');
            minute.label = minute.accessible_name = m+tr(' min',' 分');
            mark(hour,chooseHour && !!this._time);
            mark(minute,!chooseHour);
            mark(dateOnly,!this._time && chooseHour);
            hours.visible = chooseHour;
            minutes.visible = !chooseHour;
            hs.forEach((b,i)=>mark(b,h===pad(i)));
            ms.forEach((b,i)=>mark(b,m===pad(5*i)));
        };
        const pick = (part,n) => {
            const time = this._time || pad(new Date().getHours())+':00';
            const next = C.clock(T,this._day || T.localDateKey(),time,part,n);
            this._day = next.date;
            this._time = next.time;
            change();
            show(false);
            if (part==='hour') ms[Math.floor(Number(this._time.slice(3))/5)].grab_key_focus();
        };
        matrix(hours,24,8,(row,i) => {
            const b = option(row,pad(i),'td-pick-hour',()=>pick('hour',i),true);
            b.accessible_name = pad(i)+tr(' hours',' 时');
            hs.push(b);
        });
        matrix(minutes,12,6,(row,i) => {
            const b = option(row,pad(i*5),'td-pick-minute',()=>pick('minute',i*5),true);
            b.accessible_name = pad(5*i)+tr(' minutes',' 分');
            ms.push(b);
        });
        const fine = group(minutes,'td-pick-row',false,true);
        option(fine,tr('−1 minute','− 1 分钟'),'td-pick-less',()=>pick('step',-1),true);
        option(fine,tr('+1 minute','+ 1 分钟'),'td-pick-more',()=>pick('step',1),true);
        const foot = group(side,'td-pick-bottom');
        foot.add_child(new St.Widget({x_expand:true}));
        this._done(foot);
        show(true);
    }

    _projects(tasks,header) {
        const chosen = new Set(this._draft.tags);
        const tags = C.projects(tasks,this._draft.tags);
        const top = this._heading(tr('Projects  ·  Multiple selection','项目   ·   可多选'),header);
        const done = this._done(top);
        this.help = tr('Add a new project in the title with #name','新项目可在顶部用 #项目名 创建');
        if (!tags.length) {
            text(this._body,tr('No projects yet','还没有项目'),'td-pick-secondary');
            this.focus = done;
            return;
        }
        const columns = this._compact ? 2 : 3;
        const list = group(this._body,'td-pick-list',true);
        let row, count = 0;
        const more = option(this._body,tr('Load more','显示更多项目'),'td-pick-load',()=>load());
        const load = () => {
            const end = Math.min(tags.length,count+columns*12);
            while (count<end) {
                if (count%columns===0) row = group(list,'td-pick-row',false,true);
                const tag = tags[count++];
                const b = option(row,'','td-pick-project',()=> {
                    if (chosen.has(tag)) chosen.delete(tag);
                    else chosen.add(tag);
                    paint();
                    this._choose([...chosen].join(' '),false);
                    this._hint(chosen.size ? tr('Selected   ','已选   ')+[...chosen].join('  ') : tr('Unassigned','未分类'));
                },true);
                const line = group(b,'td-pick-project-line');
                text(line,tag,'td-pick-project-name',true);
                const tick = new St.Icon({icon_name:'object-select-symbolic',icon_size:15,y_align:CENTER});
                line.add_child(tick);
                const paint = () => {
                    const selected = chosen.has(tag);
                    tick.opacity = selected ? 255 : 0;
                    b.accessible_name = tag+(selected ? tr(' selected',' 已选') : '');
                    mark(b,selected);
                };
                paint();
                if (!this.focus) this.focus = b;
            }
            if (count%columns) {
                for (let j=count%columns;j<columns;j++) row.add_child(new St.Widget({x_expand:true}));
            }
            more.visible = count<tags.length;
        };
        load();
    }

    _priority() {
        this._heading(tr('Priority','优先级'));
        this.help = tr('A marks this task as important','A 对应重要任务，选择后立即生效');
        matrix(this._body,26,this._compact ? 7 : 9,(row,i) => {
            const rank = String.fromCharCode(65+i);
            const b = option(row,rank,'td-pick-rank',()=>this._choose(rank,true),true);
            b.accessible_name = tr('Priority ','优先级 ')+rank;
            mark(b,this._draft.priority===rank);
            if (!this.focus || this._draft.priority===rank) this.focus = b;
        });
    }

    _reminder() {
        const d = this._draft;
        const options = [0,5,10,15,30,60,120,180,360,720,1440,2880];
        let lead = d.reminder ?? 10;
        const buttons = [], values = [];
        this._heading(tr('Reminder','提醒'));
        this.help = d.plan?.time ? tr('Choose how early to be notified','选择提前量，或用下方加减按钮调整') :
            tr('Next, choose a start time','选择提醒后，请继续选择开始时刻');
        matrix(this._body,options.length,this._compact ? 3 : 6,(row,i) => {
            const n = options[i];
            const name = n===0 ? tr('On time','准时') : n>=1440 ? n/1440+tr(' d',' 天') :
                n>=60 ? n/60+tr(' h',' 小时') : n+tr(' min',' 分钟');
            const b = option(row,name,'td-pick-lead',()=>this._choose(String(n),true),true);
            mark(b,n===d.reminder);
            buttons.push(b);
            if (!this.focus || n===d.reminder) this.focus = b;
        });
        const custom = group(this._body,'td-pick-custom');
        text(custom,tr('Before','提前'),'td-pick-title');
        const parts = group(custom,'td-pick-parts',false,true);
        const adjust = delta => {
            lead = C.interval(lead,delta);
            C.units(lead).forEach((v,i)=>{ values[i].text = String(v); });
            buttons.forEach((b,i)=>mark(b,options[i]===lead));
            this._choose(String(lead),false);
            const at = T.reminderLabel(d.plan,lead);
            this._hint(at ? tr('Alert   ','提醒   ')+at : this.help);
        };
        const names = [tr('d','天'),tr('h','小时'),tr('min','分')];
        C.units(lead).forEach((v,i) => {
            const step = [1440,60,1][i];
            const pair = group(parts,'td-pick-stepper');
            symbol(pair,'list-remove-symbolic',tr('Decrease ','减少')+names[i],
                'td-pick-minus',()=>adjust(-step));
            const l = text(pair,String(v),'td-pick-number',true);
            l.x_align = CENTER;
            values.push(l);
            text(pair,names[i],'td-pick-secondary');
            symbol(pair,'list-add-symbolic',tr('Increase ','增加')+names[i],
                'td-pick-plus',()=>adjust(step));
        });
        option(custom,tr('Set','确定'),'td-pick-done td-spot-apply',()=>this._choose(String(lead),true));
    }
};
