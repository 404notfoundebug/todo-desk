// SPDX-License-Identifier: GPL-3.0-only
// Based on Hamza-Djellal/todo-widget 00184c1, version 6.
// Modified 2026-12-16 for GNOME Shell 42, local plans and the desktop app.
// Modified 2026-12-25 for calendar ranges and direct priority selection.
// Modified 2026-12-26 for quick entry, reminders and the list-only desktop preview.
const {St, GObject, GLib, Gio, Clutter, Pango, Meta, Shell} = imports.gi;
const Main = imports.ui.main;
const MessageTray = imports.ui.messageTray;
const ExtensionUtils = imports.misc.extensionUtils;
const Me = ExtensionUtils.getCurrentExtension();
const {tr,splitTodoBlocks,formatSchedule,dueKey,parseTodoTasks,tasksForView} = Me.imports.todo;
const BoxPointer = imports.ui.boxpointer;
const PopupMenu = imports.ui.popupMenu;
const Glass = Me.imports.glass;
const {DesktopLayer} = Me.imports.desktop;

const {TaskFile} = Me.imports.storage;
const {QuickEntry} = Me.imports.spotlight;
const {ReminderClock} = Me.imports.reminders;

function wrap(label,multiline) {
    const text = label.clutter_text;
    text.line_wrap = multiline;
    text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
    text.ellipsize = multiline ? Pango.EllipsizeMode.NONE : Pango.EllipsizeMode.END;
}

function reportError(msg, err) {
    logError(err, msg);
}

const TodoWidget = GObject.registerClass({
    GTypeName: 'TodoWidget42Local',
}, class TodoWidget extends St.Widget {
    _init(settings) {
        super._init({
            style_class: 'todo-widget-container',
            accessible_name: tr('Todo preview','待办预览'),
            layout_manager: new Clutter.BinLayout(),
            reactive: true,
            track_hover: true,
            can_focus: true,
        });
        this._intervalId = null;
        this._fileMonitor = null;
        this._filePath = '';
        this._refreshId = 0;
        this._fileError = '';
        this._planTimer = 0;
        this._planRows = [];
        this._renderLimit = 100;
        this._showLatest = false;
        this._revealNew = false;
        this._destroyed = false;
        this._dragging = false;
        this._dragX = 0;
        this._dragY = 0;
        this._selectedProject = '__all__';
        this._parsedTasks = [];
        this._renderedText = null;
        this._activeToggleAnimations = 0;
        this._pendingToggleIndices = new Set();
        this._pendingRefresh = false;
        this._recentlyAddedTask = null;
        this._expandedNotes = new Set();
        this._tooltipLabel = null;
        this._tooltipTimeoutId = null;
        this._settings = settings;
        this._quick = null;
        this._notifications = null;
        this._reminders = new ReminderClock(Me.imports.todo,TaskFile,tasks=>this._notifyReminders(tasks));
        this._positionIdle = 0;
        this._buildUI();
        this._connectSettings();
        this.connect('notify::allocation', () => this._queuePosition());
        this.connect('notify::mapped', () => this._queuePosition());
        Main.layoutManager.connectObject('startup-complete', () => this._queuePosition(), this);
        this._updateFilePath();
        this._startUpdates();
    }

    _buildUI() {
        this.connect('button-press-event', (_actor,event)=>this._onButtonPress(event));
        this.connect('motion-event', (_actor,event)=>this._onMotion(event));
        this.connect('button-release-event', (_actor,event)=>this._onButtonRelease(event));

        this._glass = Glass.addBackdrop(this,17);
        // Expand only the preview's own interaction damage, not every
        // frame on the user's monitor. Otherwise a small repaint can feed
        // the old highlight back into Shell 42's blur at the edge of a row.
        this.connect('captured-event',(_actor,event)=>{
            switch (event.type()) {
            case Clutter.EventType.ENTER:
            case Clutter.EventType.LEAVE:
            case Clutter.EventType.BUTTON_PRESS:
            case Clutter.EventType.BUTTON_RELEASE:
                this._redrawGlass();
            }
            return Clutter.EVENT_PROPAGATE;
        });
        this._panel = new St.BoxLayout({style_class:'todo-preview',vertical:true,
            x_expand:true,y_expand:true});
        this.add_child(this._panel);
        this._buildHeading();
        this._tasksScrollView = new St.ScrollView({
            style_class:'todo-scroll',hscrollbar_policy:St.PolicyType.NEVER,
            vscrollbar_policy:St.PolicyType.AUTOMATIC,overlay_scrollbars:true,
            x_expand:true,y_expand:true,
        });
        this._tasksBox = new St.BoxLayout({
            style_class:'todo-tasks-list',vertical:true,x_expand:true,
        });
        this._tasksScrollView.add_actor(this._tasksBox);
        this._scrollSignal = this._tasksScrollView.vscroll.adjustment.connect('notify::value',
            ()=>this._redrawGlass());
        this._tasksScrollView.vscroll.opacity = 0;
        this.connect('notify::hover',()=>{
            this._tasksScrollView.vscroll.opacity = this.hover ? 160 : 0;
        });
        this._tasksBox.connect('notify::allocation',()=>this._queuePosition());
        this._panel.add_child(this._tasksScrollView);
        this._status = new St.Label({style_class:'todo-status',visible:false,x_expand:true});
        wrap(this._status,true);
        this._panel.add_child(this._status);
        this._system = Glass.watchAppearance(this,mode=>{
            if (this._destroyed) return;
            const theme = this._settings.get_string('theme');
            if (theme==='glass' || theme==='system') this._updateContainerStyle(mode);
        });
        this._updateContainerStyle();
    }

    _buildHeading() {
        // Keep the heading outside the scroll view so the launcher stays put.
        const heading = new St.BoxLayout({style_class:'todo-preview-heading',x_expand:true});
        this._titleLabel = new St.Label({style_class:'todo-preview-title',x_expand:true,
            y_align:Clutter.ActorAlign.CENTER});
        wrap(this._titleLabel,false);
        heading.add_child(this._titleLabel);
        const open = new St.Button({
            style_class:'todo-app-button',can_focus:true,track_hover:true,
            label:tr('Open app  ↗','打开 App  ↗'),
            accessible_name:tr('Open Todo Desk','打开待办清单'),
            y_align:Clutter.ActorAlign.CENTER,
        });
        this._trackPress(open);
        open.connect('clicked',()=>{
            this._hideTooltip();
            // Present an existing window without changing its selection,
            // search, or unsaved draft. Cold starts use the current list.
            const app = Shell.AppSystem.get_default().lookup_app('io.local.TodoDesk.desktop');
            if (app?.get_windows().length) app.activate();
            else this._openApp();
        });
        heading.add_child(open);
        this._panel.add_child(heading);
    }

    _trackPress(button,row=null) {
        // A button's pointer grab can swallow the leave event on X11.
        // Release both the highlight and the hover-only scrollbar.
        button.connect('notify::pressed',()=>{
            if (!button.pressed && button.mapped) {
                button.sync_hover();
                row?.sync_hover();
                this.sync_hover();
            }
            this._redrawGlass();
        });
    }

    _redrawGlass() {
        if (!this._destroyed && this._glass.mapped)
            this.queue_redraw();
    }

    // Secondary actions stay in the context menu.
    _openMenu(x,y) {
        this._hideTooltip();
        if (!this._menu) {
            // GNOME's own desktop menu anchors to this already allocated
            // cursor actor, even on the first right-click after startup.
            const menu = this._menu = new PopupMenu.PopupMenu(Main.layoutManager.dummyCursor,0,St.Side.TOP);
            Main.uiGroup.add_child(menu.actor);
            menu.actor.hide();
            this._menuManager = new PopupMenu.PopupMenuManager(this);
            this._menuManager.addMenu(menu);
            menu.addAction(tr('Open Todo Desk','打开待办清单'),()=>this._openApp(),'window-new-symbolic');
            this._history = menu.addAction('',()=>this._switchList());
            menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            this._lock = menu.addAction('',()=>this._settings.set_boolean('lock-position',
                !this._settings.get_boolean('lock-position')));
            menu.addAction(tr('Preferences','偏好设置'),()=>ExtensionUtils.openPrefs(),'preferences-system-symbolic');
        }
        Main.layoutManager.setDummyCursorGeometry(x,y,0,0);
        this._history.label.text = this._selectedProject==='__completed__'
            ? tr('Show pending','查看全部待办') : tr('Show completed','查看已完成');
        this._lock.label.text = this._settings.get_boolean('lock-position')
            ? tr('Unlock position','解锁位置') : tr('Lock position','锁定位置');
        this._menu.open(this._shouldAnimate() ? BoxPointer.PopupAnimation.FULL : BoxPointer.PopupAnimation.NONE);
    }

    _switchList() {
        this._flushPendingToggles();
        this._selectedProject = this._selectedProject==='__completed__' ? '__all__' : '__completed__';
        this._renderLimit = 100;
        this._showLatest = this._revealNew = false;
        this._tasksScrollView.vscroll.adjustment.value = 0;
        this._renderTasks();
    }

    _connectSettings() {
        this._settings.connectObject(
            'changed::position-x',()=>this._updatePosition(),
            'changed::position-y',()=>this._updatePosition(),
            'changed::todo-file-path',()=>this._updateFilePath(),
            'changed::update-interval',()=>this._startUpdates(),this);
        for (const key of ['theme','background-color','border-color','text-color','border-radius',
            'padding-horizontal','padding-vertical','label-font-size','widget-max-width','wrap-tasks','show-badges']) {
            this._settings.connectObject('changed::'+key,()=>{
                this._updateContainerStyle();
                this._refreshView();
            },this);
        }
        const resize = ()=>{
            this._updateContainerStyle();
            this._queuePosition();
        };
        Main.layoutManager.connectObject('monitors-changed',resize,this);
        global.display.connectObject('workareas-changed',resize,this);
        St.ThemeContext.get_for_stage(global.stage).connectObject('notify::scale-factor',resize,this);
    }

    _updateContainerStyle(mode=Glass.appearance(this._system)) {
        const settings = this._settings;
        const theme = settings.get_string('theme');
        const frosted = theme==='glass';
        const custom = !frosted && theme!=='system';
        let night = mode==='dark';
        if (theme==='system') {
            night = this._system.get_string('color-scheme')==='prefer-dark';
        } else if (custom) {
            // Match secondary text to the user's foreground even with a
            // transparent or light custom background.
            const [ok,fg] = Clutter.Color.from_string(settings.get_string('text-color'));
            night = ok ? (fg.red*0.2126+fg.green*0.7152+fg.blue*0.0722)>128 : theme!=='light';
        }
        const lm = Main.layoutManager;
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const work = lm.primaryIndex>=0 ? lm.getWorkAreaForMonitor(lm.primaryIndex) : lm.primaryMonitor;
        const available = work ? Math.floor(work.width/scale) : 1000;
        const width = Math.min(available,Math.max(280,settings.get_int('widget-max-width') || 420));
        const h = Math.max(0,Math.min(settings.get_int('padding-horizontal'),(width-218)/2));
        const v = Math.max(0,Math.min(100,settings.get_int('padding-vertical')));
        const r = Math.max(0,Math.min(50,settings.get_int('border-radius')));
        this._panel.style_class = 'todo-preview '+(night ? 'dark' : 'light')+
            (frosted ? ' todo-frosted' : custom ? ' todo-custom' : ' todo-system');
        this._glass.visible = frosted;
        this._glass.radius = r;
        this.set_style('border-radius: '+r+'px;');
        let style = 'width: '+(width-2*h-(custom ? 2 : 0))+'px; padding: '+v+'px '+h+'px; border-radius: '+r+'px;';
        if (custom) style += ' background-color: '+settings.get_string('background-color')+
            '; border: 1px solid '+settings.get_string('border-color')+
            '; color: '+settings.get_string('text-color')+';';
        this._panel.set_style(style);
        const titleSize = Math.min(22,Math.max(15,settings.get_int('label-font-size')+2));
        this._titleLabel.set_style('font-size: '+titleSize+'px;');
        this._tasksScrollView.set_style('max-height: 340px;');
        this._listHeight = null;
        this._queuePosition();
    }

    _bounds() {
        const lm = Main.layoutManager;
        if (lm.primaryIndex < 0 || !lm.primaryMonitor)
            return null;
        const area = lm.getWorkAreaForMonitor(lm.primaryIndex);
        return {x: area.x, y: area.y,
            width: Math.max(0, area.width - this.width),
            height: Math.max(0, area.height - this.height)};
    }

    // Moving during Clutter's allocation pass invalidates the parent group.
    _queuePosition() {
        if (this._positionIdle || this._dragging || this._destroyed)
            return;
        this._positionIdle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._positionIdle = 0;
            this._fitTaskList();
            this._updatePosition();
            this._redrawGlass();
            return GLib.SOURCE_REMOVE;
        });
    }

    _fitTaskList() {
        if (this._destroyed || !this.mapped || !this._tasksBox.has_allocation())
            return;
        // St.ScrollView 42 estimates the unwrapped height when measuring a
        // width-constrained list. Use the actual width to fit wrapped labels.
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const [, height] = this._tasksBox.get_preferred_height(this._tasksBox.width);
        const lm = Main.layoutManager;
        const room = lm.primaryIndex>=0
            ? lm.getWorkAreaForMonitor(lm.primaryIndex).height-this.height+this._tasksScrollView.height
            : 340*scale;
        let limit = Math.max(38,Math.min(340,Math.floor(room/scale)-2));
        // At rest, stop after a whole task when possible. Tall single
        // entries can still scroll and do not force the card off screen.
        if (height>limit*scale) {
            let bottom = 0;
            for (const row of this._tasksBox.get_children()) {
                if (!row.has_allocation() || row.y+row.height>limit*scale) break;
                bottom = row.y+row.height;
            }
            if (bottom>=limit*scale*0.7) limit = Math.ceil(bottom/scale);
        }
        const min = Math.min(limit,Math.ceil(height/scale));
        if (min!==this._listHeight || this._listLimit!==limit) {
            this._listHeight = min;
            this._listLimit = limit;
            this._tasksScrollView.set_style('min-height: '+min+'px; max-height: '+limit+'px;');
        }
        if (this._revealNew) {
            const adjustment = this._tasksScrollView.vscroll.adjustment;
            const [, , upper, , , page] = adjustment.get_values();
            adjustment.value = Math.max(0, upper - page);
            this._revealNew = false;
        }
    }

    _updatePosition() {
        if (this._dragging || this._destroyed || !this.get_stage())
            return;
        const area = this._bounds();
        if (!area)
            return;
        const pct = key => Math.max(0, Math.min(100, this._settings.get_double(key))) / 100;
        const x = area.x + Math.round(area.width * pct('position-x'));
        const y = area.y + Math.round(area.height * pct('position-y'));
        if (this.x !== x || this.y !== y)
            this.set_position(x, y);
    }

    _startUpdates() {
        this._clearTimer();
        const interval = this._settings.get_int('update-interval');
        if (interval <= 0)
            return;
        this._intervalId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.max(500, interval), () => {
            this._updateTodoList();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _clearTimer() {
        if (this._intervalId !== null) {
            GLib.source_remove(this._intervalId);
            this._intervalId = null;
        }
    }

    _cancelMonitor() {
        if (this._refreshId) {
            GLib.source_remove(this._refreshId);
            this._refreshId = 0;
        }
        if (this._fileMonitor) {
            this._fileMonitor.disconnectObject(this);
            this._fileMonitor.cancel();
            this._fileMonitor = null;
        }
    }

    async _updateFilePath() {
        this._cancelMonitor();
        this._flushPendingToggles(true);
        this._expandedNotes.clear();
        this._selectedProject = '__all__';
        this._renderLimit = 100;
        this._showLatest = this._revealNew = false;
        let path = this._settings.get_string('todo-file-path');
        if (path.startsWith('~/'))
            path = GLib.get_home_dir() + path.slice(1);
        this._filePath = path;
        this._store = null;
        this._renderedText = null;
        this._fileError = '';
        this._showStatus('');
        this._applyTodoText('');
        if (!GLib.path_is_absolute(path) || path.endsWith('/')) {
            this._showStatus(tr('Choose a local file in Preferences.', '请在设置里选择本地清单文件。'));
            return;
        }
        const store = this._store = new TaskFile(path);
        await this._updateTodoList(true);
        if (this._destroyed || this._store !== store)
            return;
        try {
            this._fileMonitor = store.file.monitor_file(Gio.FileMonitorFlags.NONE, null);
            this._fileMonitor.connectObject('changed', () => {
                if (this._refreshId)
                    GLib.source_remove(this._refreshId);
                this._refreshId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 90, () => {
                    this._refreshId = 0;
                    if (this._isBusy()) this._reminders.refresh();
                    this._updateTodoList();
                    return GLib.SOURCE_REMOVE;
                });
            }, this);
            // Close the gap between the initial read and monitor registration.
            this._updateTodoList();
        } catch (error) {
            reportError('[TodoWidget42] Failed to watch file', error);
        }
    }

    _showStatus(message) {
        if (this._destroyed)
            return;
        this._status.text = message;
        this._status.visible = Boolean(message);
    }

    _isBusy() {
        return this._activeToggleAnimations>0;
    }

    _refreshView() {
        if (this._destroyed)
            return;
        if (this._isBusy()) {
            this._pendingRefresh = true;
            return;
        }
        this._pendingRefresh = false;
        this._applyTodoText(this._store?.text || '');
    }

    _applyTodoText(text) {
        if (this._destroyed)
            return;
        this._renderedText = text;
        this._renderedDay = new Date().toDateString();
        const blocks = splitTodoBlocks(text.split('\n'));
        this._parsedTasks = parseTodoTasks(blocks,true,this._settings.get_boolean('show-badges'));
        this._reminders.watch(this._filePath,this._parsedTasks);
        this._renderTasks();
    }
    async _updateTodoList(create = false) {
        const store = this._store;
        if (this._destroyed || !store)
            return;
        if (this._isBusy() || store.pending) {
            this._pendingRefresh = true;
            return;
        }
        try {
            const changed = await store.read(create);
            if (this._destroyed || this._store !== store || store.pending)
                return;
            if (this._fileError && store.text !== null) {
                this._fileError = '';
                this._showStatus('');
            }
            if (changed || this._pendingRefresh || store.text !== this._renderedText ||
                this._renderedDay !== new Date().toDateString())
                this._refreshView();
        } catch (error) {
            if (this._destroyed || this._store !== store || store.pending)
                return;
            const message = error.message || String(error);
            if (this._fileError !== message)
                reportError('[TodoWidget42] Unable to load tasks', error);
            this._fileError = message;
            this._showStatus(tr('Check the path and file (UTF-8, up to 2 MiB).',
                '请检查文件路径、权限和格式（UTF-8，最大 2 MiB）。'));
            if (this._pendingRefresh && !this._isBusy()) {
                this._pendingRefresh = false;
                this._renderTasks();
            }
        }
    }

    _shouldAnimate() {
        return Boolean(this._settings && this._settings.get_boolean('enable-animations'));
    }

    _refreshPlans() {
        if (this._planTimer) {
            GLib.source_remove(this._planTimer);
            this._planTimer = 0;
        }
        if (this._destroyed || !this._planRows.length) return;
        const now = new Date();
        for (const {task,line,label} of this._planRows) {
            const plan = formatSchedule(task,now);
            label.text = plan.label;
            line.style_class = 'todo-plan-content todo-plan-'+plan.state;
        }
        this._redrawGlass();
        const delay = (60-now.getSeconds())*1000-now.getMilliseconds()+80;
        this._planTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT,delay,()=>{
            this._planTimer = 0;
            this._refreshPlans();
            return GLib.SOURCE_REMOVE;
        });
    }

    _addSchedule(content,task,fontSize) {
        const line = new St.BoxLayout({x_align:Clutter.ActorAlign.START,
            style_class:'todo-plan-content',track_hover:true,reactive:true});
        const center = Clutter.ActorAlign.CENTER;
        line.add_child(new St.Icon({icon_name:'x-office-calendar-symbolic',icon_size:13,y_align:center}));
        const label = new St.Label({y_align:center,style:'font-size: '+Math.max(11,fontSize-2)+'px;'});
        wrap(label,true);
        line.add_child(label);
        if (task.reminder!==null && !task.isCompleted)
            line.add_child(new St.Icon({icon_name:'alarm-symbolic',icon_size:13,y_align:center}));
        const details = [];
        if (task.plan) details.push(tr('Start ', '开始 ')+task.plan.date+(task.plan.time ? ' '+task.plan.time : ''));
        if (task.dueDate) details.push(tr('Due ', '截止 ')+(dueKey(task.dueDate)||task.dueDate));
        if (task.reminder!==null && !task.isCompleted)
            details.push(tr('Alert ','提醒 ')+Me.imports.todo.reminderLabel(task.plan,task.reminder));
        this._scheduleTooltip(line,()=>details.join('  ·  '));
        content.add_child(line);
        this._planRows.push({task,line,label});
    }

    _addNotes(content,task,fontSize,wrapText) {
        const note = task.notes;
        const lines = note.split('\n');
        const fold = lines.length>2 || note.length>110;
        const open = !fold || this._expandedNotes.has(task.originalIndex);
        const size = 'font-size: '+Math.max(11,fontSize-2)+'px;';
        if (fold) {
            const first = (lines.find(l=>l.trim())||'').trim();
            const summary = lines.length>1 ? lines.length+tr(' lines',' 行') : note.length+tr(' chars',' 字');
            const title = open ? tr('Hide note','收起备注') : tr('Notes','备注')+' · '+summary;
            const button = new St.Button({style_class:'todo-note-toggle',can_focus:true,
                accessible_name:title,x_expand:true,x_align:Clutter.ActorAlign.START});
            const line = new St.BoxLayout({style_class:'todo-note-heading'});
            line.add_child(new St.Icon({icon_name:open ? 'pan-up-symbolic' : 'pan-down-symbolic',
                icon_size:12,y_align:Clutter.ActorAlign.CENTER}));
            const label = new St.Label({text:open ? title : title+'   '+first,style:size,x_expand:true});
            wrap(label,false);
            line.add_child(label);
            button.set_child(line);
            button.connect('clicked',()=>{
                if (this._isBusy()) return;
                if (open) this._expandedNotes.delete(task.originalIndex);
                else this._expandedNotes.add(task.originalIndex);
                this._renderTasks();
            });
            content.add_child(button);
        }
        if (open) {
            const text = new St.Label({style_class:'todo-task-note',text:note,style:size,x_expand:true});
            wrap(text,wrapText || fold);
            content.add_child(text);
        }
    }

    _makeCheckbox(task,row,fontSize) {
        const done = task.isCompleted;
        const size = Math.min(24,Math.max(15,fontSize+2));
        const check = new St.Icon({icon_name:'object-select-symbolic',icon_size:size-2,
            style_class:'todo-checkmark'});
        const box = new St.Bin({style_class:'todo-check-box',child:check});
        const checkbox = new St.Button({
            style_class:'todo-checkbox'+(done ? ' checked' : ''),can_focus:true,reactive:true,
            accessible_name:task.text,child:box,y_align:Clutter.ActorAlign.START,
            style:'margin-top: '+Math.max(0,Math.round((fontSize*1.38-size)/2)-1)+'px;',
        });
        this._trackPress(checkbox,row);
        checkbox.connect('clicked',()=>{
            if (this._pendingToggleIndices.has(task.originalIndex)) return;
            if (!this._shouldAnimate()) {
                this._toggleTasksCompleted([task.originalIndex]);
                return;
            }
            this._activeToggleAnimations++;
            this._pendingToggleIndices.add(task.originalIndex);
            if (done) checkbox.remove_style_class_name('checked');
            else checkbox.add_style_class_name('checked');
            let live = true;
            row.connect('destroy',()=>{ live=false; });
            row.connect('notify::opacity',()=>this._redrawGlass());
            row.ease({opacity:0,translation_x:done ? -9 : 9,duration:175,
                mode:Clutter.AnimationMode.EASE_IN_QUAD,onComplete:()=>{
                    if (!live || this._destroyed) return;
                    this._activeToggleAnimations = Math.max(0,this._activeToggleAnimations-1);
                    if (!this._activeToggleAnimations) this._flushPendingToggles();
                }});
        });
        return checkbox;
    }

    _renderTasks() {
        if (this._destroyed) return;
        this._hideTooltip();
        this._titleLabel.text = this._selectedProject==='__completed__'
            ? tr('Completed','已完成事项') : tr('To-do list','待办事项');
        this._planRows = [];
        this._tasksBox.destroy_all_children();
        const fontSize = this._settings.get_int('label-font-size');
        const wrapText = this._settings.get_boolean('wrap-tasks');
        const showBadges = this._settings.get_boolean('show-badges');
        const tasks = tasksForView(this._parsedTasks,this._selectedProject);
        const latest = tasks[tasks.length-1];
        if (this._recentlyAddedTask && latest?.rawLine===this._recentlyAddedTask) {
            this._showLatest = tasks.length>this._renderLimit;
            this._revealNew = true;
        }
        const start = this._showLatest ? Math.max(0,tasks.length-this._renderLimit) : 0;
        for (const task of tasks.slice(start,start+this._renderLimit)) {
            const row = new St.BoxLayout({style_class:'todo-task-row'+(task.isCompleted ? ' done' : ''),
                reactive:true,track_hover:true,x_expand:true});
            row.add_child(this._makeCheckbox(task,row,fontSize));
            const content = new St.BoxLayout({style_class:'todo-task-content',vertical:true,x_expand:true});
            const main = new St.BoxLayout({style_class:'todo-task-main-line',x_expand:true});
            if (showBadges && task.priority) {
                const grade = task.priority==='A' ? 'a' : task.priority==='B' ? 'b' : 'other';
                const rank = new St.Label({text:task.priority,style_class:'todo-badge todo-priority-'+grade,
                    style:'font-size: '+Math.min(16,Math.max(11,fontSize-3))+'px;',
                    y_align:Clutter.ActorAlign.START});
                main.add_child(rank);
            }
            const label = new St.Label({text:task.text,style_class:'todo-task-text',
                style:'font-size: '+fontSize+'px;',x_expand:true,y_align:Clutter.ActorAlign.CENTER});
            wrap(label,wrapText);
            if (task.isCompleted)
                label.clutter_text.set_markup('<s>'+GLib.markup_escape_text(task.text,-1)+'</s>');
            if (!wrapText) {
                label.reactive = label.track_hover = true;
                this._scheduleTooltip(label,()=>task.text);
            }
            main.add_child(label);
            content.add_child(main);
            if (task.plan || (showBadges && task.dueDate)) this._addSchedule(content,task,fontSize);
            if (task.notes) this._addNotes(content,task,fontSize,wrapText);
            row.add_child(content);
            this._tasksBox.add_child(row);
            if (task===latest && task.rawLine===this._recentlyAddedTask && this._shouldAnimate()) {
                row.opacity = 0;
                row.ease({opacity:255,duration:170,mode:Clutter.AnimationMode.EASE_OUT_QUAD});
            }
        }
        if (tasks.length>this._renderLimit) {
            const remaining = tasks.length-this._renderLimit;
            const more = new St.Button({
                label:this._showLatest
                    ? tr('Show earlier ('+remaining+')','显示更早的任务（'+remaining+'）')
                    : tr('Show more ('+remaining+')','显示更多（'+remaining+'）'),
                style_class:'todo-more-tasks',can_focus:true,
            });
            more.connect('clicked',()=>{
                if (this._isBusy()) return;
                this._renderLimit+=100;
                this._renderTasks();
            });
            this._tasksBox.insert_child_at_index(more,this._showLatest ? 0 : -1);
        }
        if (!tasks.length && !this._fileError) {
            const label = new St.Label({style_class:'todo-empty',x_align:Clutter.ActorAlign.CENTER,
                text:this._selectedProject==='__completed__'
                    ? tr('No completed tasks','暂无已完成任务') : tr('No pending tasks','暂无待办')});
            this._tasksBox.add_child(label);
        }
        this._recentlyAddedTask = null;
        this._refreshPlans();
        this._redrawGlass();
        this._queuePosition();
    }

    _scheduleTooltip(actor, getText) {
        actor.accessible_name = getText();
        let destroyed = false;
        actor.connect('destroy', () => {
            destroyed = true;
        });
        actor.connect('notify::hover', () => {
            if (destroyed || this._destroyed)
                return;
            if (actor.hover) {
                if (this._tooltipTimeoutId !== null) {
                    GLib.source_remove(this._tooltipTimeoutId);
                    this._tooltipTimeoutId = null;
                }
                this._tooltipTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 240, () => {
                    this._tooltipTimeoutId = null;
                    if (!destroyed && !this._destroyed && this.get_stage() && actor.hover && actor.get_stage()) {
                        this._showTooltip(actor, getText());
                    }
                    return GLib.SOURCE_REMOVE;
                });
            }
            else {
                this._hideTooltip();
            }
        });
    }

    _showTooltip(actor, text) {
        if (!text || this._destroyed || !this.get_stage() || !actor.get_stage())
            return;
        if (!this._tooltipLabel) {
            this._tooltipLabel = new St.Label({
                style_class: 'todo-tooltip',
                reactive: false,
            });
            Main.layoutManager.uiGroup.add_child(this._tooltipLabel);
        }

        if (!this._tooltipLabel.get_stage())
            return;
        this._tooltipLabel.remove_all_transitions();
        this._tooltipLabel.set_style('max-width: 360px;');
        wrap(this._tooltipLabel,true);
        this._tooltipLabel.set_text(text);
        this._tooltipLabel.show();
        const [, labelW] = this._tooltipLabel.get_preferred_width(-1);
        const [, labelH] = this._tooltipLabel.get_preferred_height(labelW);
        const [ax, ay] = actor.get_transformed_position();
        const [aw, ah] = actor.get_transformed_size();
        const monitor = Main.layoutManager.findMonitorForActor(this) || Main.layoutManager.primaryMonitor;
        let x = Math.round(ax + (aw - labelW) / 2);
        let y = Math.round(ay - labelH - 6);
        if (monitor) {
            if (y < monitor.y + 4) {
                y = Math.round(ay + ah + 6);
            }
            const minX = monitor.x + 6;
            const maxX = Math.max(minX, monitor.x + monitor.width - labelW - 6);
            x = Math.min(Math.max(x, minX), maxX);
        }
        this._tooltipLabel.set_position(x, y);
        if (this._shouldAnimate()) {
            this._tooltipLabel.opacity = 0;
            this._tooltipLabel.ease({
                opacity: 255,
                duration: 140,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        }
        else {
            this._tooltipLabel.opacity = 255;
        }
    }

    _hideTooltip() {
        if (this._tooltipTimeoutId !== null) {
            GLib.source_remove(this._tooltipTimeoutId);
            this._tooltipTimeoutId = null;
        }

        if (this._tooltipLabel) {
            this._tooltipLabel.remove_all_transitions();
            this._tooltipLabel.hide();
        }
    }

    openAddBoxFromShortcut() {
        if (this._destroyed || Main.sessionMode.isLocked) return;
        if (this._quick) {
            if (!this._quick._closing) return;
            this._quick.destroy();
        }
        this._hideTooltip();
        try {
            this._quick = new QuickEntry(this,() => { this._quick = null; });
            if (!this._quick.open()) Main.notify('Todo Desk',tr('Try again after closing other dialogs.',
                '请关闭其他对话框后再试。'));
        } catch (error) {
            this._quick?.destroy();
            logError(error,'[TodoWidget42] Quick entry');
            Main.notify('Todo Desk',tr('Quick entry unavailable. Open Todo Desk instead.',
                '快速添加暂时无法打开，请使用独立应用。'));
        }
    }

    _notifyReminders(tasks) {
        if (this._destroyed || Main.sessionMode.isLocked || Main.sessionMode.isGreeter) return false;
        if (!this._notifications) {
            this._notifications = new MessageTray.Source(tr('Todo Desk','待办清单'),'alarm-symbolic');
            this._notifications.connect('destroy',() => { this._notifications = null; });
            Main.messageTray.add(this._notifications);
        }
        const title = tr('Task reminder','待办提醒') + '  ·  ' + (tasks.length === 1
            ? formatSchedule({...tasks[0],dueDate:null}).label : tasks.length + tr(' tasks',' 项'));
        const body = tasks.slice(0,4).map(t => t.text.slice(0,140)).join('  ·  ') +
            (tasks.length > 4 ? '…' : '');
        const n = new MessageTray.Notification(this._notifications,title,body);
        n.connect('activated',() => { if (!this._destroyed) this._openApp(); });
        this._notifications.showNotification(n);
        return true;
    }

    _openApp() {
        const main = GLib.build_filenamev([GLib.get_user_data_dir(), 'todo-desk', 'app', 'main.js']);
        const fail = () => {
            if (!this._destroyed)
                this._showStatus(tr('Could not open Todo Desk. Check the installation.',
                    '无法打开独立窗口，请检查待办清单 App 是否已安装。'));
        };
        if (!GLib.file_test(main, GLib.FileTest.IS_REGULAR)) {
            fail();
            return;
        }
        try {
            // Pass the project as one argv value. No shell parsing, file path
            // supplied by a task, or transfer of unsaved editor data.
            const p = Gio.Subprocess.new(['/usr/bin/gjs', main, '--project=' + this._selectedProject],
                Gio.SubprocessFlags.NONE);
            p.wait_check_async(null, (proc, result) => {
                try { proc.wait_check_finish(result); } catch (_) { fail(); }
            });
        } catch (_) {
            fail();
        }
    }

    async _mutateTodoLines(allowCreate, mutator, skipRender = false) {
        const store = this._store;
        if (!store)
            return false;
        try {
            if (store.text === null && allowCreate && !store.pending)
                await this._updateTodoList(true);
            if (store !== this._store || (this._destroyed && !skipRender))
                return false;
            if (store.text === null || this._fileError || this._renderedText !== store.text)
                throw new Error('The visible task list is stale');
            const lines = store.text === '' ? [] : store.text.split('\n');
            const next = mutator(lines);
            if (!next)
                return false;
            let content = next.join('\n');
            if (content && !content.endsWith('\n'))
                content += '\n';
            const saved = store.save(content);
            if (!skipRender)
                this._applyTodoText(content);
            const ok = await saved;
            if (ok && !this._destroyed && store === this._store)
                this._showStatus('');
            return ok;
        } catch (err) {
            log('[TodoWidget42] Changes were not saved: ' + err.message);
            if (!this._destroyed && store === this._store) {
                this._pendingRefresh = true;
                this._expandedNotes.clear();
                this._showStatus(tr('Could not save. Check the current file and retry.',
                    '未保存。请核对文件是否已在别处修改，再重试。'));
            }
            return false;
        } finally {
            if (!this._destroyed && store === this._store && !store.pending &&
                (this._pendingRefresh || store.text === null))
                this._updateTodoList();
        }
    }

    _flushPendingToggles(skipRender = false) {
        this._activeToggleAnimations = 0;
        if (this._pendingToggleIndices.size === 0)
            return;
        const indices = Array.from(this._pendingToggleIndices);
        this._pendingToggleIndices.clear();
        this._toggleTasksCompleted(indices, skipRender);
    }
    async _addTask(text) {
        try {
            this._flushPendingToggles();
            const taskToAdd = text.trim();
            if (this._selectedProject === '__completed__') {
                this._selectedProject = '__all__';
                this._renderLimit = 100;
            }
            this._recentlyAddedTask = taskToAdd;
            return await this._mutateTodoLines(true, (lines) => {
                const cleanLines = [...lines];
                while (cleanLines.length > 0 && cleanLines[cleanLines.length - 1].trim() === '') {
                    cleanLines.pop();
                }
                const count = this._parsedTasks.length;
                cleanLines.push(...taskToAdd.split('\n'));
                const blocks = splitTodoBlocks(cleanLines);
                if (blocks.length !== count + 1 || blocks[count].rawText !== taskToAdd)
                    throw new Error('New task would change another task');
                return cleanLines;
            });
        }

        catch (err) {
            reportError('[TodoWidget] Error adding task:', err);
        }
    }
    async _toggleTasksCompleted(indices, skipRender = false) {
        try {
            const uniqueDesc = Array.from(new Set(indices)).sort((a, b) => b - a);
            if (uniqueDesc.length === 0)
                return;
            await this._mutateTodoLines(false, (lines) => {
                const blocks = splitTodoBlocks(lines);
                let changed = false;
                for (const index of uniqueDesc) {
                    const block = blocks[index];
                    if (!block)
                        continue;
                    changed = true;
                    const firstLine = lines[block.startLine];
                    const leadingWs = firstLine.match(/^[\t ]*/)?.[0] ?? '';
                    const firstTrimmed = firstLine.trimStart();
                    lines[block.startLine] = firstTrimmed.startsWith('x ')
                        ? leadingWs + firstTrimmed.slice(2)
                        : leadingWs + 'x ' + firstTrimmed;
                }
                return changed ? lines : null;
            }, skipRender);
        }

        catch (err) {
            reportError('[TodoWidget] Error toggling task completed:', err);
        }
    }

    _onButtonPress(event) {
        const [x,y] = event.get_coords();
        if (event.get_button()===3) {
            this._openMenu(x,y);
            return Clutter.EVENT_STOP;
        }
        if (event.get_button()!==1 || this._settings.get_boolean('lock-position'))
            return Clutter.EVENT_PROPAGATE;
        // Dragging text or blank space moves the preview. Leave buttons
        // and scroll bars in control of their own pointer gestures.
        for (let a=event.get_source(); a && a!==this; a=a.get_parent()) {
            if (a instanceof St.Button || a instanceof St.ScrollBar)
                return Clutter.EVENT_PROPAGATE;
        }
        this._hideTooltip();
        this._dragging = true;
        this._dragX = x-this.x;
        this._dragY = y-this.y;
        return Clutter.EVENT_STOP;
    }

    _onMotion(event) {
        if (!this._dragging) {
            return Clutter.EVENT_PROPAGATE;
        }
        const [x, y] = event.get_coords();
        const area = this._bounds();
        if (!area)
            return Clutter.EVENT_STOP;
        const newX = Math.min(area.x + area.width, Math.max(area.x, x - this._dragX));
        const newY = Math.min(area.y + area.height, Math.max(area.y, y - this._dragY));
        this.set_position(Math.round(newX), Math.round(newY));
        return Clutter.EVENT_STOP;
    }

    _onButtonRelease(event) {
        if (!this._dragging) {
            return Clutter.EVENT_PROPAGATE;
        }
        this._dragging = false;
        const monitor = this._bounds();
        if (monitor) {
            const [x, y] = this.get_position();
            const pctX = ((x - monitor.x) / Math.max(1, monitor.width)) * 100;
            const pctY = ((y - monitor.y) / Math.max(1, monitor.height)) * 100;
            this._settings.set_double('position-x', pctX);
            this._settings.set_double('position-y', pctY);
        }
        return Clutter.EVENT_STOP;
    }

    destroy() {
        this._destroyed = true;
        this._menu?.destroy();
        this._menu = this._menuManager = null;
        if (this._positionIdle) {
            GLib.source_remove(this._positionIdle);
            this._positionIdle = 0;
        }
        this._flushPendingToggles(true);
        this._quick?.destroy();
        this._reminders.stop();
        this._notifications?.destroy();
        this._hideTooltip();
        if (this._tooltipLabel) {
            this._tooltipLabel.remove_all_transitions();
            const p = this._tooltipLabel.get_parent();
            if (p)
                p.remove_child(this._tooltipLabel);
            this._tooltipLabel.destroy();
            this._tooltipLabel = null;
        }
        this._clearTimer();
        this._refreshPlans();
        this._planRows = [];
        this._cancelMonitor();
        this._settings.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        global.display.disconnectObject(this);
        this._tasksScrollView.vscroll.adjustment.disconnect(this._scrollSignal);
        this.destroy_all_children();
        this._hideTooltip();
        super.destroy();
    }
});

class TodoWidgetExtension {
    enable() {
        this._settings = ExtensionUtils.getSettings();
        try {
            this._widget = new TodoWidget(this._settings);
            this._layer = new DesktopLayer(this._widget);
            this._placeWidget();
            this._topId = this._settings.connect('changed::always-on-top', () => this._placeWidget());
            Main.wm.addKeybinding('shortcut-add-task', this._settings,
                Meta.KeyBindingFlags.IGNORE_AUTOREPEAT, Shell.ActionMode.NORMAL,
                () => this._widget?.openAddBoxFromShortcut());
            this._bound = true;
        } catch (error) {
            this.disable();
            throw error;
        }
    }

    _placeWidget() {
        this._layer?.place(this._settings.get_boolean('always-on-top'));
    }

    disable() {
        if (this._bound) {
            Main.wm.removeKeybinding('shortcut-add-task');
            this._bound = false;
        }
        if (this._topId) {
            this._settings.disconnect(this._topId);
            this._topId = 0;
        }
        this._layer?.destroy();
        this._layer = null;
        this._widget?.destroy();
        this._widget = null;
        this._settings = null;
    }
}

function init() {
    return new TodoWidgetExtension();
}
