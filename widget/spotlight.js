// SPDX-License-Identifier: GPL-3.0-only
// Screen-centred quick entry for GNOME Shell 42. No helper window or screenshot.
const {Atk,Clutter,GLib,Pango,Shell,St} = imports.gi;
const Main = imports.ui.main;
const Layout = imports.ui.layout;
const Util = imports.misc.util;
const Me = imports.misc.extensionUtils.getCurrentExtension();
const T = Me.imports.todo;
const Q = Me.imports.quick;
const {Picker} = Me.imports.quickPicker;
const {tr} = T;
const CENTER = Clutter.ActorAlign.CENTER;

const Glass = Me.imports.glass;

function box(parent,cls,vertical = false) {
    const row = new St.BoxLayout({style_class:cls,vertical,x_expand:true});
    if (parent instanceof St.Bin) parent.set_child(row);
    else parent.add_child(row);
    return row;
}

function label(parent,text,style_class,expand = false) {
    const l = new St.Label({text,style_class,x_expand:expand,y_align:CENTER});
    l.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    parent.add_child(l);
    return l;
}

function icon(parent,name,size) {
    const i = new St.Icon({icon_name:name,icon_size:size,y_align:CENTER});
    parent.add_child(i);
    return i;
}

function button(parent,cls,text,action) {
    const b = new St.Button({style_class:cls,can_focus:true,y_align:CENTER,accessible_name:text});
    if (text) b.label = text;
    b.connect('clicked',action);
    parent.add_child(b);
    return b;
}

function entry(parent,cls,name,hint,onEnter) {
    const e = new St.Entry({style_class:cls,hint_text:hint,accessible_name:name,
        y_align:CENTER,x_expand:true,can_focus:true,reactive:true});
    const text = e.clutter_text;
    text.activatable = true;
    text.single_line_mode = true;
    text.connect('activate',onEnter);
    e.connect('button-press-event',() => {
        text.grab_key_focus();
        return Clutter.EVENT_PROPAGATE;
    });
    parent.add_child(e);
    return e;
}

function shortcutMatches(event,bindings) {
    const M = Clutter.ModifierType;
    const mods = event.get_state();
    const names = [[/<(?:Ctrl|Control|Primary)>/i,M.CONTROL_MASK],[/<Alt>/i,M.MOD1_MASK],
        [/<Shift>/i,M.SHIFT_MASK],[/<Super>/i,M.SUPER_MASK|M.MOD4_MASK]];
    return bindings.some(accel => {
        const key = accel.replace(/.*>/,'');
        const sym = Clutter['KEY_' + key];
        return sym != null && event.get_key_symbol() === sym &&
            names.every(([pattern,mask])=>pattern.test(accel) === !!(mods & mask));
    });
}

var QuickEntry = class QuickEntry {
    constructor(widget,closed) {
        this._widget = widget;
        this._closed = closed;
        this._bindings = widget._settings.get_strv('shortcut-add-task');
        this._project = ['__all__','__inbox__','__completed__'].includes(widget._selectedProject)
            ? '' : widget._selectedProject;
        this._store = widget._store;
        this._note = '';
        this._openField = '';
        this._saving = false;
        this._closing = false;
        this._chips = {};
        this._root = new St.Widget({style_class:'td-spot-screen',visible:false,reactive:true,
            accessible_role:Atk.Role.DIALOG,accessible_name:tr('Quick add','快速添加')});
        this._root.add_constraint(new Clutter.BindConstraint({source:global.stage,coordinate:Clutter.BindCoordinate.ALL}));
        const index = global.display.get_current_monitor();
        const monitor = Main.layoutManager.monitors[index] || Main.layoutManager.primaryMonitor;
        const area = new St.Widget({layout_manager:new Clutter.BinLayout()});
        area.add_constraint(new Layout.MonitorConstraint({index:monitor.index}));
        this._root.add_child(area);
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const width = Math.min(714,Math.floor(monitor.width/scale)-36);
        this._compact = width < 590;
        this._stacked = width < 525;
        this._pickerHeight = Math.max(110,Math.min(300,Math.floor(monitor.height/scale) -
            (this._compact ? 276 : 226)));
        this._card = new St.Widget({layout_manager:new Clutter.BinLayout(),x_align:CENTER,
            y_align:CENTER,reactive:true,style_class:'td-spot-card',style:'width: '+width+'px;'});
        area.add_child(this._card);
        // Expand downwards so mouse targets stay in place. Only move up
        // by the minimum needed to fit a short monitor.
        this._card.connect('notify::allocation',() => {
            if (!this._openField) this._baseY = this._card.y;
            const offset = (this._baseY ?? this._card.y) - this._card.y;
            const space = monitor.height - this._card.height - this._card.y - 18*scale;
            this._card.translation_y = Math.max(0,Math.min(offset,space));
        });

        Glass.addBackdrop(this._card,17,{modal:true});
        const panel = box(this._card,'td-spot-panel '+Glass.appearance(),true);
        this._build(panel);
        this._restoreId = 0;
        global.stage.connectObject('notify::key-focus',()=>this._focusChanged(),this._root);
        this._root.connect('captured-event',(_actor,event) => this._handle(event));
        this._root.connect('key-press-event',(_actor,event) =>
            global.focus_manager.navigate_from_event(event) ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE);
        Main.layoutManager.modalDialogGroup.add_child(this._root);
        global.focus_manager.add_group(this._card);
        Main.layoutManager.connectObject('monitors-changed',()=>this.destroy(),this._root);
        Main.sessionMode.connectObject('updated',() => {
            if (Main.sessionMode.isLocked || Main.sessionMode.isGreeter) this.destroy();
        },this._root);
    }

    _build(panel) {
        const main = box(panel,'td-spot-main');
        const mark = new St.Bin({style_class:'td-spot-logo',y_align:CENTER,
            child:new St.Icon({icon_name:'object-select-symbolic',icon_size:20})});
        main.add_child(mark);
        this._entry = entry(main,'td-spot-input',tr('New task','快速添加任务'),
            this._compact ? tr('New task…','输入待办…') :
                tr('New task, e.g. Review #work !A','明天下午3点 评审方案 #工作 !A 提前10分钟提醒'),
            () => this._save());
        // ClutterText scrolls while editable. When a picker owns input,
        // let long text elide instead of forcing the Add button off screen.
        this._entry.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._entry.clutter_text.connect('key-focus-in',() => {
            if (!this._saving && !this._closing && this._openField) this._apply();
        });
        this._entry.clutter_text.connect('text-changed',() => {
            if (this._openField) this._endEdit(false);
            // Keep pasted lines out of the single-line entry; Clutter
            // would draw them as a black square and hide the task title.
            const raw = this._entry.get_text();
            if (/[\r\n]/.test(raw)) {
                const [first,...lines] = raw.replace(/\r\n?/g,'\n').split('\n');
                this._note = [this._note,T.unindentNoteLines(lines.join('\n'))].filter(Boolean).join('\n');
                this._entry.set_text(first);
            }
            this._render();
        });
        this._entry.clutter_text.connect('key-press-event',(_,event) => {
            if ((event.get_key_symbol() === Clutter.KEY_Return || event.get_key_symbol() === Clutter.KEY_KP_Enter) &&
                event.get_state() & Clutter.ModifierType.SHIFT_MASK) {
                this._edit('note');
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        this._submit = button(main,'td-spot-submit','',() => this._save());
        const action = box(this._submit,'td-spot-action');
        this._addText = label(action,tr('Add','添加'),'td-spot-action-text');
        label(action,'↵','td-spot-return');
        this._submit.accessible_name = tr('Add task · Enter','添加任务，回车');
        panel.add_child(new St.Widget({style_class:'td-spot-rule',x_expand:true}));
        let chips = box(panel,'td-spot-chips');
        this._names = {
            plan:tr('Start','计划时间'),due:tr('Due','截止日期'),tags:tr('Project','项目'),
            priority:tr('Priority','优先级'),reminder:tr('Reminder','提醒'),note:tr('Notes','备注'),
        };
        for (const [key,symbol] of [['plan','x-office-calendar-symbolic'],['due','preferences-system-time-symbolic'],
            ['tags','folder-symbolic'],['priority','starred-symbolic'],['reminder','alarm-symbolic']]) {
            if (this._compact && key === 'tags') chips = box(panel,'td-spot-chips');
            const btn = button(chips,'td-spot-chip td-spot-'+key,'',() => this._edit(key));
            const child = box(btn,'td-spot-chip-row');
            icon(child,symbol,15);
            this._chips[key] = {btn,text:label(child,this._names[key],'td-spot-chip-text')};
            if (!this._compact) icon(child,'pan-down-symbolic',10);
        }
        this._fields = box(panel,'td-spot-fields',true);
        this._fixed = box(this._fields,'td-pick-fixed',true);
        this._scroll = new St.ScrollView({style_class:'td-pick-scroll',x_expand:true,
            hscrollbar_policy:St.PolicyType.NEVER,vscrollbar_policy:St.PolicyType.AUTOMATIC,
            overlay_scrollbars:false});
        this._options = new St.BoxLayout({vertical:true,x_expand:true});
        this._scroll.add_actor(this._options);
        this._fields.add_child(this._scroll);
        this._notes = box(this._fields,'td-spot-controls');
        label(this._notes,this._names.note,'td-spot-caption');
        this._field = entry(this._notes,'td-spot-value',this._names.note,'',() => this._apply());
        const editor = this._field.clutter_text;
        editor.single_line_mode = false;
        editor.line_wrap = true;
        editor.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        editor.activatable = true;
        button(this._notes,'td-spot-option td-spot-clear',tr('Clear','清除'),() => {
            this._field.set_text('');
            this._apply();
        });
        button(this._notes,'td-spot-submit td-spot-apply',tr('Done','完成'),() => this._apply());
        this._field.clutter_text.connect('key-press-event',(text,event) => {
            if (this._openField === 'note' && (event.get_state() & Clutter.ModifierType.SHIFT_MASK) &&
                [Clutter.KEY_Return,Clutter.KEY_KP_Enter].includes(event.get_key_symbol())) {
                if (text.get_selection_bound() !== text.get_cursor_position()) text.delete_selection();
                text.insert_text('\n',text.get_cursor_position());
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        this._fields.hide();
        const foot = box(panel,'td-spot-foot');
        this._status = label(foot,'','td-spot-status',true);
        this._noteButton = button(foot,'td-spot-note','',() => this._edit('note'));
        this._noteButton.set_child(new St.Icon({icon_name:'document-edit-symbolic',icon_size:15}));
        this._noteButton.accessible_name = tr('Notes · Shift + Enter','备注，Shift + 回车');
        this._cancel = button(foot,'td-spot-esc',tr('Esc  Cancel','Esc  取消'),() => this._escape());
        this._render();
    }

    _hint(value,warning = false) {
        this._status.text = value;
        this._status.style_class = 'td-spot-status' + (warning ? ' invalid' : '');
    }

    _render() {
        const now = new Date();
        const draft = this._draft = Q.parse(T,this._entry.get_text() + '\n' + this._note,now,this._project);
        const {title,tags,plan,priority,due,reminder,note} = draft;
        const at = T.reminderLabel(plan,reminder);
        const crossing = at.length>5;
        const project = tags.join(' ');
        const short = Array.from(project).length>11;
        const first = Array.from(tags[0] || '');
        const description = {
            plan:plan ? T.formatPlan(plan,false,now).label : '',
            due:due ? tr('Due ','截止 ') + T.formatPlan({date:due},false,now).label : '',
            tags:short ? first.slice(0,8).join('') + (first.length>8 ? '…' : '') +
                (tags.length>1 ? ' +'+(tags.length-1) : '') : project,
            priority:priority ? tr('Priority ','优先级 ') + priority : '',
            reminder:crossing ? at.slice(5).replace('-','/') : at ? at + tr(' alert',' 提醒') : reminder != null ?
                (reminder === 0 ? tr('On time','准时提醒') : reminder + tr(' min early',' 分钟前')) : '',
        };
        for (const [key,{btn,text}] of Object.entries(this._chips)) {
            const value = description[key];
            text.text = value || this._names[key];
            const full = key==='tags' ? project : key==='reminder' && at ? at : value;
            btn.accessible_name = [this._names[key],full].filter(Boolean).join(' ');
            if (key==='reminder') text.clutter_text.ellipsize = Pango.EllipsizeMode.START;
            const cls = 'td-spot-chip td-spot-'+key + (value ? ' set' : '') +
                (this._openField === key ? ' editing' : '');
            if (cls !== btn.style_class) btn.style_class = cls;
        }
        this._noteButton.style_class = 'td-spot-note' + (note ? ' set' : '');
        this._cancel.label = this._openField ? tr('Esc  Back','Esc  返回') : tr('Esc  Cancel','Esc  取消');
        if (this._openField) return;
        const error = Q.validate(T,draft,now);
        const needsTitle = !title && Object.keys(draft.errors).length === 0;
        this._submit.opacity = error ? 156 : 255;
        if (!needsTitle && error) this._hint(error,true);
        else if (title) this._hint(tr('Task   ','任务   ') + title + (note ? tr('   ·   Note   ','   ·   备注   ') + note.replace(/\n/g,' ') : ''));
        else this._hint(tr('Choose a field  ·  Shift + Enter for notes',
            '点击标签选择   ·   Shift + 回车写备注'));
    }

    _edit(key) {
        if (this._saving || this._closing) return;
        const previous = this._openField;
        // A direct switch must not momentarily activate the title's input
        // method and then detach it again in the same pointer event.
        if (previous) {
            const toggle = previous===key;
            if (!this._apply(toggle) || toggle) return;
        }
        this._openField = key;
        this._pending = undefined;
        this._options.destroy_all_children();
        this._fixed.destroy_all_children();
        this._fixed.visible = key==='tags';
        this._scroll.set_style('max-height: '+(this._pickerHeight-(key==='tags' ? 38 : 0))+'px;');
        this._scroll.visible = key!=='note';
        this._notes.visible = key==='note';
        if (key==='note') {
            this._field.set_text(this._note);
            this._hint(tr('Shift + Enter for a new line, Enter to apply','Shift + 回车换行，回车确认备注'));
            this._fields.show();
            this._render();
            this._focus(this._field);
            return;
        }
        const picker = new Picker(this._options,key,this._draft,{
            projects:this._widget._parsedTasks,compact:this._stacked,header:this._fixed,
            hint:value=>this._hint(value),
            choose:(value,finish) => {
                if (this._openField !== key || this._saving || this._closing) return;
                if (value !== undefined) this._pending = value;
                const needsTime = key==='reminder' && value!=='' && !this._draft.plan?.time;
                if (!finish || !this._apply(!needsTime)) return;
                if (needsTime && this._draft.reminder !== null) {
                    this._edit('plan');
                    this._hint(tr('Choose the start time for your reminder','请选择开始时刻，以便计算提醒时间'));
                }
            },
        });
        this._fields.show();
        this._scroll.vscroll.adjustment.value = 0;
        this._render();
        this._hint(picker.help);
        picker.focus?.grab_key_focus();
    }

    _focus(e,select = true) {
        e.clutter_text.grab_key_focus();
        if (select) e.clutter_text.set_selection(0,-1);
        else e.clutter_text.set_selection(-1,-1);
    }

    _focusChanged() {
        if (!this._grab || this._closing || this._saving) return;
        const focus = global.stage.key_focus;
        if (focus && focus !== this._root) {
            if (this._root.has_style_class_name('keyboard') && this._scroll.contains(focus) &&
                focus.has_allocation()) Util.ensureActorVisibleInScrollView(this._scroll,focus);
            return;
        }
        // On pointer release Shell can clear the focus again after a
        // focused choice has hidden its panel. Let the grab settle first.
        if (this._restoreId) return;
        this._restoreId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE,() => {
            this._restoreId = 0;
            const current = global.stage.key_focus;
            if (!this._closing && !this._saving && this._grab && global.stage.get_grab_actor() === this._root &&
                (!current || current === this._root)) {
                if (!this._openField) this._entry.clutter_text.grab_key_focus();
                else if (this._openField === 'note') this._field.clutter_text.grab_key_focus();
                else this._chips[this._openField].btn.grab_key_focus();
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _apply(restoreFocus = true) {
        const key = this._openField;
        if (!key || this._saving) return false;
        try {
            let next = this._draft.line;
            if (key === 'note') this._note = this._field.get_text().trim();
            else if (this._pending !== undefined) {
                next = Q.replaceField(T,this._draft,key,this._pending).split('\n',1)[0];
                if (key === 'tags') this._project = '';
            }
            this._endEdit(restoreFocus);
            if (this._entry.get_text() !== next) {
                // Reflowing a long title off focus would otherwise send an
                // invalid cursor location to the Shell 42 input method.
                if (!restoreFocus) this._entry.clutter_text.editable = false;
                this._entry.set_text(next);
                this._entry.clutter_text.set_selection(-1,-1);
            }
            return true;
        } catch (error) {
            this._hint(error.message,true);
            return false;
        }
    }

    _endEdit(focus = true) {
        const previous = this._openField;
        this._openField = '';
        this._pending = undefined;
        if (focus) {
            this._entry.clutter_text.editable = true;
            this._focus(this._entry,false);
        } else if (global.stage.key_focus && this._fields.contains(global.stage.key_focus)) {
            // Keep focus on a persistent actor while rebuilding the options.
            (this._chips[previous]?.btn || this._noteButton).grab_key_focus();
        }
        this._fields.hide();
        this._render();
    }

    _escape() {
        if (this._saving) return;
        if (this._openField) this._endEdit();
        else this.close();
    }

    _handle(event) {
        if (this._closing || this._saving)
            return event.type() === Clutter.EventType.KEY_PRESS || event.type() === Clutter.EventType.BUTTON_PRESS ?
                Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
        if (event.type() === Clutter.EventType.KEY_PRESS) {
            if ([Clutter.KEY_Tab,Clutter.KEY_ISO_Left_Tab,Clutter.KEY_Left,Clutter.KEY_Right,
                Clutter.KEY_Up,Clutter.KEY_Down].includes(event.get_key_symbol()))
                this._root.add_style_class_name('keyboard');
            if (event.get_key_symbol() === Clutter.KEY_Escape) {
                this._escape();
                return Clutter.EVENT_STOP;
            }
            if (event.get_state() && shortcutMatches(event,this._bindings)) {
                this.close();
                return Clutter.EVENT_STOP;
            }
        }
        if (event.type() === Clutter.EventType.BUTTON_PRESS ||
            event.type() === Clutter.EventType.TOUCH_BEGIN) {
            this._root.remove_style_class_name('keyboard');
            if (this._openField && this._entry.contains(event.get_source())) this._apply();
            const [x,y] = event.get_coords();
            const [a,b] = this._card.get_transformed_position();
            const [w,h] = this._card.get_transformed_size();
            if (x < a || y < b || x >= a+w || y >= b+h) {
                this.close();
                return Clutter.EVENT_STOP;
            }
        }
        return Clutter.EVENT_PROPAGATE;
    }

    async _save() {
        if (this._saving || this._closing) return;
        if (this._openField && !this._apply(false)) return;
        try {
            if (this._widget._store !== this._store || !this._store)
                throw new Error(tr('List changed. Reopen quick add.','清单路径已更改，请复制内容后重新打开。'));
            const raw = Q.serialize(T,this._draft);
            this._saving = true;
            this._entry.clutter_text.editable = false;
            this._addText.text = tr('Saving','保存中');
            const saved = await this._widget._addTask(raw);
            if (!this._root) return;
            if (!saved) throw new Error(tr('Not saved. Review the list and retry.','未保存，内容已保留。请检查清单后重试。'));
            this.close();
        } catch (error) {
            if (!this._root) return;
            this._saving = false;
            this._entry.clutter_text.editable = true;
            this._addText.text = tr('Add','添加');
            this._hint(error.message,true);
            this._focus(this._entry,false);
        }
    }

    open() {
        this._grab = Main.pushModal(this._root,{actionMode:Shell.ActionMode.SYSTEM_MODAL});
        if (!this._grab || this._grab.get_seat_state() !== Clutter.GrabState.ALL) {
            this.destroy();
            return false;
        }
        this._root.show();
        this._focus(this._entry,false);
        if (this._widget._shouldAnimate()) {
            this._card.translation_y = -12;
            this._card.opacity = 0;
            this._card.ease({opacity:255,translation_y:0,duration:175,mode:Clutter.AnimationMode.EASE_OUT_CUBIC});
        }
        return true;
    }

    close() {
        if (!this._root || this._closing) return;
        this._closing = true;
        this._release();
        if (this._widget._shouldAnimate()) {
            this._card.ease({opacity:0,translation_y:-9,duration:116,mode:Clutter.AnimationMode.EASE_IN_QUAD,
                onComplete:() => this.destroy()});
        } else this.destroy();
    }

    _release() {
        if (this._restoreId) {
            GLib.source_remove(this._restoreId);
            this._restoreId = 0;
        }
        if (this._grab) Main.popModal(this._grab);
        this._grab = null;
    }

    destroy() {
        if (!this._root) return;
        this._closing = true;
        this._release();
        this._card.remove_all_transitions();
        global.focus_manager.remove_group(this._card);
        this._root.destroy();
        this._root = null;
        this._closed();
    }
};
