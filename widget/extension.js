// SPDX-License-Identifier: GPL-3.0-only
// Based on Hamza-Djellal/todo-widget 00184c1, version 6.
// Modified 2026-12-16 for GNOME Shell 42, local plans and the desktop app.
const {St, GObject, GLib, Gio, Clutter, Pango, Meta, Shell} = imports.gi;
const Main = imports.ui.main;
const ExtensionUtils = imports.misc.extensionUtils;
const Me = ExtensionUtils.getCurrentExtension();
const {tr, splitTodoBlocks, splitTaskNote, appendTaskToken, serializePlannedTask, editPlannedTask, formatPlan,
    formatDueDateBadge, getProjectIcon, parseTodoTasks, inProject, tasksForView} = Me.imports.todo;
const {TaskEditor} = Me.imports.editor;
const {DesktopLayer} = Me.imports.desktop;

const {TaskFile} = Me.imports.storage;

function reportError(msg, err) {
    logError(err, msg);
}

const TodoWidget = GObject.registerClass({
    GTypeName: 'TodoWidget42Local',
}, class TodoWidget extends St.BoxLayout {
    _init(settings, onTemporaryElevate) {
        super._init({
            style_class: 'todo-widget-container',
            vertical: true,
            reactive: true,
            can_focus: true,
        });
        this._intervalId = null;
        this._fileMonitor = null;
        this._filePath = '';
        this._refreshId = 0;
        this._fileError = '';
        this._adding = false;
        this._planTimer = 0;
        this._planRows = [];
        this._editEditor = null;
        this._focusEditId = 0;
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
        this._editingTaskIndex = null;
        this._pendingRefresh = false;
        this._recentlyAddedTask = null;
        this._lastTaskClickTime = 0;
        this._lastTaskClickIndex = null;
        this._expandedNotes = new Set();
        this._taskDragState = null;
        this._tooltipLabel = null;
        this._tooltipTimeoutId = null;
        this._shortcutGrab = null;
        this._stageCapturedId = 0;
        this._isElevatedForShortcut = false;
        this._settings = settings;
        this._onTemporaryElevate = onTemporaryElevate;
        this._buildUI();
        this._connectSettings();
        this._positionIdle = 0;
        this.connect('notify::allocation', () => this._queuePosition());
        this.connect('notify::mapped', () => this._queuePosition());
        Main.layoutManager.connectObject('startup-complete', () => this._queuePosition(), this);
        Main.layoutManager.connectObject('monitors-changed', () => this._queuePosition(), this);
        global.display.connectObject('workareas-changed', () => this._queuePosition(), this);
        this._updateFilePath();
        this._startUpdates();
    }

    _buildUI() {
        this.connect('button-press-event', (actor, event) => this._onButtonPress(event));
        this.connect('motion-event', (actor, event) => this._onMotion(event));
        this.connect('button-release-event', (actor, event) => this._onButtonRelease(event));
        this._headerBox = new St.BoxLayout({
            style_class: 'todo-header',
            vertical: false,
            x_expand: true,
        });
        this._titleLabel = new St.Label({
            text: tr('TODO LIST', '待办清单'),
            style_class: 'todo-title',
            y_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
        });
        this._headerBox.add_child(this._titleLabel);
        // Keep history reachable even with the project sidebar switched off.
        this._historyIcon = new St.Icon({icon_name: 'emblem-ok-symbolic', icon_size: 14});
        this._historyButton = new St.Button({
            style_class: 'todo-header-button', can_focus: true, child: this._historyIcon,
        });
        this._historyButton.connect('clicked', () =>
            this._selectProject(this._selectedProject === '__completed__' ? '__all__' : '__completed__'));
        this._scheduleTooltip(this._historyButton, () => this._selectedProject === '__completed__'
            ? tr('All pending tasks', '全部待办') : tr('Completed', '已完成'));
        this._headerBox.add_child(this._historyButton);
        this._addIcon = new St.Icon({
            icon_name: 'list-add-symbolic',
            icon_size: 14,
        });
        const addButton = new St.Button({
            style_class: 'todo-header-button',
            reactive: true,
            can_focus: true,
            child: this._addIcon,
        });
        addButton.connect('clicked', () => {
            this._toggleAddBox();
        });
        this._scheduleTooltip(addButton, () => tr('Add Task', '添加任务'));
        this._headerBox.add_child(addButton);
        this._openIcon = new St.Icon({
            icon_name: 'document-open-symbolic',
            icon_size: 14,
        });
        const openButton = new St.Button({
            style_class: 'todo-header-button',
            reactive: true,
            can_focus: true,
            child: this._openIcon,
        });
        openButton.connect('clicked', () => {
            if (this._shortcutGrab) {
                this._toggleAddBox(false);
            }
            this._openTodoFile();
        });
        this._scheduleTooltip(openButton, () => tr('Open Todo File', '用文本编辑器打开清单'));
        this._headerBox.add_child(openButton);
        this._appIcon = new St.Icon({icon_name: 'window-new-symbolic', icon_size: 14});
        const appButton = new St.Button({
            style_class: 'todo-header-button todo-app-button',
            child: this._appIcon, can_focus: true, reactive: true,
            accessible_name: tr('Open Todo Desk', '打开独立待办窗口'),
        });
        appButton.connect('clicked', () => this._openApp());
        this._scheduleTooltip(appButton, () => tr('Open this list in Todo Desk', '在独立窗口中打开当前清单'));
        this._headerBox.add_child(appButton);
        this._clearIcon = new St.Icon({
            icon_name: 'edit-clear-symbolic',
            icon_size: 14,
        });
        const clearButton = new St.Button({
            style_class: 'todo-header-button',
            reactive: true,
            can_focus: true,
            child: this._clearIcon,
        });
        clearButton.connect('clicked', () => this._askToClear());
        this._scheduleTooltip(clearButton, () => tr('Clear completed tasks…', '清除已完成任务…'));
        this._headerBox.add_child(clearButton);
        const lockButton = new St.Button({
            style_class: 'todo-header-button',
            reactive: true,
            can_focus: true,
        });
        const isLocked = this._settings.get_boolean('lock-position');
        this._lockButtonIcon = new St.Icon({
            icon_name: isLocked ? 'changes-prevent-symbolic' : 'changes-allow-symbolic',
            icon_size: 14,
        });
        lockButton.set_child(this._lockButtonIcon);
        lockButton.connect('clicked', () => {
            const nextState = !this._settings.get_boolean('lock-position');
            this._settings.set_boolean('lock-position', nextState);
        });
        this._scheduleTooltip(lockButton, () => this._settings.get_boolean('lock-position') ? tr('Unlock Widget Position', '解锁位置') : tr('Lock Widget Position', '锁定位置'));
        this._headerBox.add_child(lockButton);
        this._settingsIcon = new St.Icon({icon_name: 'preferences-system-symbolic', icon_size: 14});
        const settingsButton = new St.Button({
            style_class: 'todo-header-button', can_focus: true, child: this._settingsIcon,
        });
        settingsButton.connect('clicked', () => {
            if (this._shortcutGrab)
                this._toggleAddBox(false);
            this._hideTooltip();
            ExtensionUtils.openPrefs();
        });
        this._scheduleTooltip(settingsButton, () => tr('Preferences and licenses', '偏好设置与开源许可'));
        this._headerBox.add_child(settingsButton);
        this.add_child(this._headerBox);
        this._confirmClear = new St.BoxLayout({
            style_class: 'todo-confirm', x_expand: true, visible: false,
        });
        this._clearQuestion = new St.Label({x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._clearQuestion.clutter_text.line_wrap = true;
        this._clearQuestion.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        this._clearQuestion.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        this._confirmClear.add_child(this._clearQuestion);
        const cancel = new St.Button({label: tr('Cancel', '取消'),
            style_class: 'todo-control todo-clear-cancel', can_focus: true, y_align: Clutter.ActorAlign.CENTER});
        cancel.connect('clicked', () => this._confirmClear.hide());
        this._confirmClear.add_child(cancel);
        const confirm = new St.Button({label: tr('Delete', '删除'),
            style_class: 'todo-control todo-clear-confirm', can_focus: true, y_align: Clutter.ActorAlign.CENTER});
        confirm.connect('clicked', () => {
            this._confirmClear.hide();
            this._clearCompletedTasks();
        });
        this._confirmClear.add_child(confirm);
        this.add_child(this._confirmClear);
        this._bodyBox = new St.BoxLayout({
            style_class: 'todo-body',
            vertical: false,
            x_expand: true,
            y_expand: true,
        });
        this._sidebarBox = new St.BoxLayout({
            style_class: 'todo-sidebar',
            vertical: true,
        });
        this._sidebarTitle = new St.Label({
            text: tr('PROJECTS', '项目'),
            style_class: 'todo-sidebar-title',
        });
        this._sidebarBox.add_child(this._sidebarTitle);
        this._projectsScrollView = new St.ScrollView({
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            x_expand: true,
            y_expand: true,
        });
        this._projectsScrollView.set_style('max-height: 300px;');
        this._projectsBox = new St.BoxLayout({
            style_class: 'todo-projects-list',
            vertical: true,
            x_expand: true,
        });
        this._projectsScrollView.add_actor(this._projectsBox);
        this._sidebarBox.add_child(this._projectsScrollView);
        this._bodyBox.add_child(this._sidebarBox);
        this._separator = new St.Widget({
            style_class: 'todo-sidebar-separator',
            y_expand: true,
        });
        this._bodyBox.add_child(this._separator);
        this._mainContentBox = new St.BoxLayout({
            style_class: 'todo-main-content',
            vertical: true,
            x_expand: true,
            y_expand: true,
        });
        this._tasksScrollView = new St.ScrollView({
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            x_expand: true,
            y_expand: true,
        });
        this._tasksScrollView.set_style('max-height: 300px;');
        this._tasksBox = new St.BoxLayout({
            style_class: 'todo-tasks-list',
            vertical: true,
            x_expand: true,
        });
        this._tasksScrollView.add_actor(this._tasksBox);
        this._tasksBox.connect('notify::allocation', () => this._queuePosition());
        this._mainContentBox.add_child(this._tasksScrollView);
        this._bodyBox.add_child(this._mainContentBox);
        this.add_child(this._bodyBox);
        // The editor spans the card, so it stays visible on short screens and
        // does not scroll away when editing a task near the end of a long list.
        this._addEditor = new TaskEditor(null,
            (raw, plan) => this._submitNewTask(raw, plan),
            () => {
                this._addEditor.entry.set_text('');
                this._addEditor.setPlan(null);
                this._toggleAddBox(false);
            }, () => this._queuePosition());
        this._addBox = this._addEditor.actor;
        this._addEntry = this._addEditor.entry;
        this._addBox.hide();
        this.add_child(this._addBox);
        this._status = new St.Label({
            style_class: 'todo-status', visible: false, x_expand: true,
        });
        this._status.clutter_text.line_wrap = true;
        this._status.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        this._status.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        this.add_child(this._status);
        this._updateContainerStyle();
    }

    _connectSettings() {
        this._settings.connectObject('changed::position-x', () => this._updatePosition(), 'changed::position-y', () => this._updatePosition(), this);
        const styleKeys = [
            'theme',
            'background-color',
            'border-color',
            'text-color',
            'header-color',
            'border-radius',
            'padding-horizontal',
            'padding-vertical',
            'label-font-size',
            'widget-max-width',
            'wrap-tasks',
            'show-badges',
        ];
        styleKeys.forEach((key) => {
            this._settings.connectObject(`changed::${key}`, () => {
                this._updateContainerStyle();
                this._refreshView();
            }, this);
        });
        this._settings.connectObject('changed::todo-file-path', () => {
            this._updateFilePath();
        }, 'changed::update-interval', () => {
            this._startUpdates();
        }, 'changed::lock-position', () => {
            this._updateLockIcon();
        }, 'changed::projects-mode', () => {
            this._refreshView();
        }, 'changed::custom-project-icons', () => {
            this._renderProjects();
        }, this);
    }

    _updateContainerStyle() {
        const theme = this._settings.get_string('theme');
        const themes = ['dark', 'light', 'dracula', 'nord', 'gruvbox', 'system', 'custom'];
        themes.forEach((t) => this.remove_style_class_name(t));
        this.add_style_class_name(theme);
        this.set_style('');
        const borderRadius = this._settings.get_int('border-radius');
        const padH = this._settings.get_int('padding-horizontal');
        const padV = this._settings.get_int('padding-vertical');
        const maxWidth = this._settings.get_int('widget-max-width') || 420;
        const minWidth = Math.min(270, maxWidth);
        let inlineStyle = `
        border-radius: ${borderRadius}px;
        padding: ${padV}px ${padH}px;
        min-width: ${minWidth}px;
        max-width: ${maxWidth}px;
      `;
        if (theme !== 'system') {
            const bgColor = this._settings.get_string('background-color');
            const borderColor = this._settings.get_string('border-color');
            inlineStyle += `
          background-color: ${bgColor};
          border: 1px solid ${borderColor};
        `;
            if (this._separator) {
                this._separator.set_style(`background-color: ${borderColor};`);
            }
        }
        else {
            if (this._separator) {
                this._separator.set_style('');
            }
        }
        this.set_style(inlineStyle);
        this._updateHeaderStyle();
    }

    _updateHeaderStyle() {
        const theme = this._settings.get_string('theme');
        const headerColor = this._settings.get_string('header-color');
        const isCustomOrPreset = theme !== 'system';
        const colorStyle = (isCustomOrPreset && headerColor) ? `color: ${headerColor};` : '';
        if (this._titleLabel) {
            this._titleLabel.set_style(colorStyle);
        }

        if (this._sidebarTitle) {
            this._sidebarTitle.set_style(colorStyle);
            this._sidebarTitle.opacity = 180;
        }

        this._settingsIcon.set_style(colorStyle);
        this._appIcon.set_style(colorStyle);
        this._historyIcon.set_style(colorStyle);
        if (this._addIcon) {
            this._addIcon.set_style(colorStyle);
        }

        if (this._openIcon) {
            this._openIcon.set_style(colorStyle);
        }

        if (this._clearIcon) {
            this._clearIcon.set_style(colorStyle);
        }

        if (this._lockButtonIcon) {
            this._lockButtonIcon.set_style(colorStyle);
        }
    }

    _updateLockIcon() {
        if (!this._lockButtonIcon)
            return;
        const isLocked = this._settings.get_boolean('lock-position');
        this._lockButtonIcon.icon_name = isLocked ? 'changes-prevent-symbolic' : 'changes-allow-symbolic';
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
        const room = lm.primaryIndex >= 0
            ? lm.getWorkAreaForMonitor(lm.primaryIndex).height - this.height + this._bodyBox.height
            : 300 * scale;
        const limit = Math.max(60, Math.min(300, Math.floor(room / scale) - 2));
        const min = Math.min(limit, Math.ceil(height / scale));
        if (min !== this._listHeight || this._listLimit !== limit) {
            this._listHeight = min;
            this._listLimit = limit;
            this._tasksScrollView.set_style(`min-height: ${min}px; max-height: ${limit}px;`);
            this._fitSidebar();
        }
        if (this._revealNew) {
            const adjustment = this._tasksScrollView.vscroll.adjustment;
            const [, , upper, , , page] = adjustment.get_values();
            adjustment.value = Math.max(0, upper - page);
            this._revealNew = false;
        }
    }

    _fitSidebar() {
        const compact = !this._sidebarTitle.visible;
        const width = compact ? 'width: 30px; ' : '';
        const max = this._listLimit || 300;
        const height = compact ? max : Math.max(30, max - 28);
        this._projectsScrollView.set_style(width + 'max-height: ' + height + 'px;');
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
        this._endTaskDrag(false);
        this._flushPendingToggles(true);
        this._endEdit();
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
        return (this._editingTaskIndex !== null && !this._editEditor?.asCopy) || this._taskDragState !== null ||
            this._activeToggleAnimations > 0;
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
        const projectsMode = this._settings.get_string('projects-mode') || 'icon';
        const stripProjectTags = projectsMode !== 'off';
        const stripBadges = this._settings.get_boolean('show-badges');
        this._parsedTasks = parseTodoTasks(blocks, stripProjectTags, stripBadges);
        this._renderProjects();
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
        if (this._destroyed)
            return;
        const now = new Date();
        for (const {task, button, label} of this._planRows) {
            const plan = formatPlan(task.plan, task.isCompleted, now);
            label.text = plan.label;
            button.style_class = 'todo-plan-button todo-plan-' + plan.state;
        }
        if (this._addBox.visible)
            this._addEditor.refreshDay();
        this._editEditor?.refreshDay();
        // Independent of file polling. Updating labels in place keeps focus,
        // unsaved input, drag state and scroll position intact.
        if (this._planRows.length || this._addBox.visible || this._editEditor) {
            const delay = (60 - now.getSeconds()) * 1000 - now.getMilliseconds() + 80;
            this._planTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
                this._planTimer = 0;
                this._refreshPlans();
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _addPlanButton(content, task, fontSize) {
        const button = new St.Button({
            style_class: 'todo-plan-button', can_focus: true, x_align: Clutter.ActorAlign.START,
        });
        const line = new St.BoxLayout({style_class: 'todo-plan-content'});
        line.add_child(new St.Icon({
            icon_name: 'x-office-calendar-symbolic', icon_size: 12, y_align: Clutter.ActorAlign.CENTER,
        }));
        const label = new St.Label({
            style: 'font-size: ' + Math.max(11, fontSize - 2) + 'px;', y_align: Clutter.ActorAlign.CENTER,
        });
        line.add_child(label);
        button.set_child(line);
        button.connect('clicked', () => this._beginEditTask(task.originalIndex, true));
        this._scheduleTooltip(button, () => tr('Edit plan · ', '编辑计划时间 · ') +
            task.plan.date + (task.plan.time ? ' ' + task.plan.time : ''));
        content.add_child(button);
        this._planRows.push({task, button, label});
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

    _renderProjects() {
        this._hideTooltip();
        this._projectsBox.destroy_all_children();
        const projectsMode = this._settings.get_string('projects-mode') || 'icon';
        const completed = this._selectedProject === '__completed__';
        this._titleLabel.text = completed ? tr('COMPLETED', '已完成') : tr('TODO LIST', '待办清单');
        this._historyButton.visible = projectsMode === 'off';
        this._historyIcon.icon_name = completed ? 'view-list-symbolic' : 'emblem-ok-symbolic';
        this._historyButton.accessible_name = completed ? tr('All pending tasks', '全部待办') : tr('Completed', '已完成');
        if (projectsMode === 'off') {
            if (this._sidebarBox)
                this._sidebarBox.visible = false;
            if (this._separator)
                this._separator.visible = false;
            if (!completed)
                this._selectedProject = '__all__';
            return;
        }

        if (this._sidebarBox)
            this._sidebarBox.visible = true;
        if (this._separator)
            this._separator.visible = true;
        const isIconMode = projectsMode === 'icon';
        if (isIconMode) {
            this._sidebarBox.add_style_class_name('icon-mode');
            this._bodyBox.add_style_class_name('icon-mode');
            if (this._sidebarTitle)
                this._sidebarTitle.visible = false;
            this._sidebarBox.set_style('width: 30px; min-width: 30px; max-width: 30px;');
        }
        else {
            this._sidebarBox.remove_style_class_name('icon-mode');
            this._bodyBox.remove_style_class_name('icon-mode');
            if (this._sidebarTitle)
                this._sidebarTitle.visible = true;
            this._sidebarBox.set_style('');
        }
        this._fitSidebar();
        const showIcons = projectsMode === 'icon' || projectsMode === 'both';
        const showText = projectsMode === 'text' || projectsMode === 'both';
        const theme = this._settings.get_string('theme');
        const textColor = this._settings.get_string('text-color');
        const isCustomOrPreset = theme !== 'system';
        const textStyle = (isCustomOrPreset && textColor) ? `color: ${textColor};` : '';
        const allActiveCount = this._parsedTasks.filter((t) => !t.isCompleted).length;
        const inboxActiveCount = this._parsedTasks.filter((t) => !t.isCompleted && t.projects.length === 0).length;
        const projectMap = new Map();
        this._parsedTasks.forEach((t) => {
            t.projects.forEach((p) => {
                if (!projectMap.has(p)) {
                    projectMap.set(p, 0);
                }

                if (!t.isCompleted) {
                    projectMap.set(p, (projectMap.get(p) || 0) + 1);
                }
            });
        });
        const sortedProjects = Array.from(projectMap.keys()).sort((a, b) => a.localeCompare(b));
        const customIconsJson = this._settings.get_string('custom-project-icons') || '{}';
        const items = [
            { id: '__all__', name: tr('All pending', '全部待办'), icon: getProjectIcon('__all__', customIconsJson), count: allActiveCount },
            { id: '__inbox__', name: tr('Inbox', '未分类'), icon: getProjectIcon('__inbox__', customIconsJson), count: inboxActiveCount },
            { id: '__completed__', name: tr('Completed', '已完成'), icon: getProjectIcon('__completed__', customIconsJson), count: this._parsedTasks.length - allActiveCount },
        ];
        sortedProjects.forEach((p) => {
            items.push({ id: p, name: p, icon: getProjectIcon(p, customIconsJson), count: projectMap.get(p) || 0 });
        });
        if (!items.some((item) => item.id === this._selectedProject)) {
            this._selectedProject = '__all__';
        }
        items.forEach((item) => {
            const isSelected = item.id === this._selectedProject;
            const btn = new St.Button({
                style_class: isSelected ? 'todo-project-button active' : 'todo-project-button',
                reactive: true,
                can_focus: true,
                x_expand: !isIconMode,
                x_align: isIconMode ? Clutter.ActorAlign.CENTER : Clutter.ActorAlign.FILL,
                y_align: Clutter.ActorAlign.CENTER,
            });
            if (isIconMode) {
                const icon = new St.Icon({
                    icon_name: item.icon,
                    icon_size: 14,
                    style: textStyle,
                    x_align: Clutter.ActorAlign.CENTER,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                btn.set_child(icon);
            }
            else {
                const row = new St.BoxLayout({
                    style_class: 'todo-project-row',
                    vertical: false,
                    x_expand: true,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                if (showIcons) {
                    const icon = new St.Icon({
                        icon_name: item.icon,
                        icon_size: 14,
                        style: textStyle,
                        y_align: Clutter.ActorAlign.CENTER,
                    });
                    row.add_child(icon);
                }

                if (showText) {
                    const label = new St.Label({
                        text: item.name,
                        style_class: 'todo-project-label',
                        x_expand: true,
                        y_align: Clutter.ActorAlign.CENTER,
                        style: textStyle,
                    });
                    row.add_child(label);
                    const countLabel = new St.Label({
                        text: `${item.count}`,
                        style_class: 'todo-project-count',
                        y_align: Clutter.ActorAlign.CENTER,
                        style: textStyle,
                    });
                    row.add_child(countLabel);
                }
                btn.set_child(row);
            }
            btn.connect('clicked', () => this._selectProject(item.id));
            this._scheduleTooltip(btn, () => `${item.name} (${item.count})`);
            this._projectsBox.add_child(btn);
        });
    }

    _selectProject(id) {
        this._flushPendingToggles();
        this._endEdit();
        this._selectedProject = id;
        this._renderLimit = 100;
        this._showLatest = this._revealNew = false;
        this._tasksScrollView.get_vscroll_bar().get_adjustment().value = 0;
        this._renderProjects();
        this._renderTasks();
        if (this._pendingRefresh)
            this._updateTodoList();
    }

    _beginEditTask(originalIndex, atPlan = false) {
        this._flushPendingToggles();
        if (this._editingTaskIndex === originalIndex) {
            this._editEditor.open(atPlan);
            return;
        }
        if (this._addBox.visible)
            this._toggleAddBox(false);
        this._endEdit();
        const task = this._parsedTasks.find(t => t.originalIndex === originalIndex);
        if (!task)
            return;
        this._editingTaskIndex = originalIndex;
        const editor = this._editEditor = new TaskEditor(task, async (raw, plan) => {
            if (editor.saving)
                return;
            const serialized = editor.asCopy ? serializePlannedTask(raw, plan) : editPlannedTask(task, raw, plan);
            if (!serialized || (!editor.asCopy && serialized === task.rawLine)) {
                this._cancelEditTask();
                return;
            }
            editor.saving = true;
            const revision = editor.revision;
            const ok = editor.asCopy ? await this._addTask(serialized) :
                await this._editTask(originalIndex, serialized);
            editor.saving = false;
            if (this._destroyed || this._editEditor !== editor)
                return;
            if (ok && editor.revision === revision) {
                this._endEdit();
                this._refreshView();
                if (this._pendingRefresh)
                    this._updateTodoList();
            } else {
                // A changed document has no stable task IDs. Keep a separate
                // draft instead of retrying against a recycled file position.
                editor.asCopy = true;
                this._editingTaskIndex = -1;
                editor.submitButton.label = tr('Save copy', '另存新任务');
                this._showStatus(tr('Draft retained. Review the latest list before saving a copy.',
                    '清单有更新，草稿已保留。请核对后另存为新任务，或取消。'));
                this._pendingRefresh = true;
                await this._updateTodoList();
            }
        }, () => this._cancelEditTask(), () => this._queuePosition());
        this.insert_child_below(this._editEditor.actor, this._status);
        this._renderTasks();
        // Wait for the click that opened the editor to finish. Otherwise the
        // initiating button can return focus to the desktop on release.
        this._focusEditId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._focusEditId = 0;
            this._editEditor?.open(atPlan);
            return GLib.SOURCE_REMOVE;
        });
    }

    _endEdit() {
        if (this._focusEditId) {
            GLib.source_remove(this._focusEditId);
            this._focusEditId = 0;
        }
        this._editingTaskIndex = null;
        if (this._editEditor) {
            this._editEditor.releaseFocus();
            this._editEditor.actor.destroy();
            this._editEditor = null;
        }
    }

    _cancelEditTask() {
        this._endEdit();
        this._renderTasks();
        if (this._pendingRefresh)
            this._updateTodoList();
    }

    async _submitNewTask(raw, plan) {
        const serialized = serializePlannedTask(raw, plan);
        if (!serialized || this._adding)
            return;
        this._adding = true;
        const revision = this._addEditor.revision;
        const saved = await this._addTask(serialized);
        this._adding = false;
        if (!saved || this._destroyed || revision !== this._addEditor.revision)
            return;
        this._addEntry.set_text('');
        this._addEditor.setPlan(null);
        if (this._shortcutGrab)
            this._toggleAddBox(false);
        else if (this._addBox.visible)
            this._addEditor.focusTitle();
    }

    _renderTasks() {
        if (this._destroyed)
            return;
        this._hideTooltip();
        this._confirmClear.hide();
        this._planRows = [];
        this._tasksBox.destroy_all_children();
        const theme = this._settings.get_string('theme');
        const fontSize = this._settings.get_int('label-font-size');
        const textColor = this._settings.get_string('text-color');
        const wrapTasks = this._settings.get_boolean('wrap-tasks');
        const showBadges = this._settings.get_boolean('show-badges');
        const isCustomOrPreset = theme !== 'system';
        const colorStyle = (isCustomOrPreset && textColor) ? `color: ${textColor};` : '';
        const filteredTasks = tasksForView(this._parsedTasks, this._selectedProject);
        const last = filteredTasks[filteredTasks.length - 1];
        if (this._recentlyAddedTask && last?.rawLine === this._recentlyAddedTask) {
            this._showLatest = filteredTasks.length > this._renderLimit;
            this._revealNew = true;
        }
        const start = this._showLatest ? Math.max(0, filteredTasks.length - this._renderLimit) : 0;
        const renderedRows = [];
        let taskCount = 0;
        filteredTasks.slice(start, start + this._renderLimit).forEach((task, filteredIndex) => {
            const row = new St.BoxLayout({
                style_class: 'todo-task-row',
                vertical: false,
                x_expand: true,
                reactive: true,
            });
            const isEditingThis = this._editingTaskIndex === task.originalIndex;
            if (isEditingThis)
                row.add_style_class_name('editing');
            const dragHandle = new St.Bin({
                style_class: 'todo-drag-handle',
                reactive: true,
                can_focus: false,
                y_align: Clutter.ActorAlign.START,
                child: new St.Icon({
                    icon_name: 'list-drag-handle-symbolic',
                    icon_size: 12,
                    style: colorStyle,
                }),
            });
            dragHandle.connect('button-press-event', (_actor, event) => {
                if (event.get_button() !== 1 || isEditingThis || this._activeToggleAnimations > 0) {
                    return Clutter.EVENT_PROPAGATE;
                }
                const [cx, cy] = event.get_coords();
                this._startTaskDrag(task, filteredIndex, row, renderedRows, cx, cy);
                return Clutter.EVENT_STOP;
            });
            this._scheduleTooltip(dragHandle, () => tr('Drag to reorder', '拖动排序'));
            dragHandle.opacity = 116;
            dragHandle.track_hover = true;
            dragHandle.connect('notify::hover', () => { dragHandle.opacity = dragHandle.hover ? 255 : 116; });
            row.add_child(dragHandle);
            let toggling = false;
            const checkbox = new St.Button({
                style_class: 'todo-checkbox',
                reactive: true,
                can_focus: true,
                y_align: Clutter.ActorAlign.START,
                child: new St.Icon({
                    icon_name: task.isCompleted ? 'checkbox-checked-symbolic' : 'checkbox-symbolic',
                    icon_size: fontSize + 2,
                    style: colorStyle,
                }),
            });
            checkbox.connect('clicked', () => {
                if (toggling)
                    return;
                toggling = true;
                this._endEdit();
                this._confirmClear.hide();
                if (this._shouldAnimate()) {
                    let rowAlive = true;
                    row.connect('destroy', () => {
                        rowAlive = false;
                    });
                    this._activeToggleAnimations++;
                    this._pendingToggleIndices.add(task.originalIndex);
                    row.ease({
                        opacity: 0,
                        translation_x: task.isCompleted ? -10 : 10,
                        duration: 140,
                        mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                        onComplete: () => {
                            if (!rowAlive || this._destroyed)
                                return;
                            this._activeToggleAnimations = Math.max(0, this._activeToggleAnimations - 1);
                            if (this._activeToggleAnimations === 0)
                                this._flushPendingToggles();
                        },
                    });
                }
                else {
                    this._toggleTasksCompleted([task.originalIndex]);
                }
            });
            row.add_child(checkbox);
            const contentBox = new St.BoxLayout({
                style_class: 'todo-task-content',
                vertical: true,
                x_expand: true,
                reactive: true,
            });
            contentBox.connect('button-press-event', (_actor, event) => {
                if (event.get_button() !== 1) {
                    return Clutter.EVENT_PROPAGATE;
                }
                const now = GLib.get_monotonic_time();
                const isDoubleClick = this._lastTaskClickIndex === task.originalIndex &&
                    now - this._lastTaskClickTime <= 450000;
                this._lastTaskClickTime = now;
                this._lastTaskClickIndex = task.originalIndex;
                if (isDoubleClick) {
                    this._lastTaskClickTime = 0;
                    this._lastTaskClickIndex = null;
                    this._beginEditTask(task.originalIndex);
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            });
            const mainLine = new St.BoxLayout({
                style_class: 'todo-task-main-line',
                vertical: false,
                x_expand: true,
            });
            if (showBadges && task.priority) {
                const pLower = task.priority.toLowerCase();
                const priorityClass = pLower === 'a' || pLower === 'b' || pLower === 'c'
                    ? `todo-priority-${pLower}`
                    : 'todo-priority-other';
                const priorityBadge = new St.Label({
                    text: task.priority,
                    style_class: `todo-badge ${priorityClass}`,
                    y_align: Clutter.ActorAlign.START,
                });
                mainLine.add_child(priorityBadge);
            }
            const label = new St.Label({
                text: task.text,
                style_class: task.isCompleted ? 'todo-task-text-completed' : 'todo-task-text',
                style: colorStyle
                    ? `font-size: ${fontSize}px; ${colorStyle}`
                    : `font-size: ${fontSize}px;`,
                y_align: Clutter.ActorAlign.CENTER,
                x_expand: true,
            });
            if (wrapTasks) {
                label.clutter_text.line_wrap = true;
                label.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
                label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
            }
            else {
                label.clutter_text.line_wrap = false;
                label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            }
            checkbox.accessible_name = task.text;
            if (task.isCompleted) {
                label.clutter_text.set_markup('<s>' + GLib.markup_escape_text(task.text, -1) + '</s>');
                label.opacity = 145;
            }
            mainLine.add_child(label);
            if (showBadges && task.dueDate) {
                const dueInfo = formatDueDateBadge(task.dueDate, task.isCompleted);
                const dueBadge = new St.Label({
                    text: dueInfo.label,
                    style_class: `todo-badge ${dueInfo.styleClass}`,
                    y_align: Clutter.ActorAlign.START,
                });
                mainLine.add_child(dueBadge);
            }
            contentBox.add_child(mainLine);
            if (task.plan)
                this._addPlanButton(contentBox, task, fontSize);
            if (task.notes.length > 0) {
                const noteSize = Math.max(10, fontSize - 2);
                const noteLines = task.notes.split('\n');
                const isLongNote = noteLines.length > 2 || task.notes.length > 110;
                const isExpanded = !isLongNote || this._expandedNotes.has(task.originalIndex);
                if (isLongNote) {
                    const firstNonEmpty = (noteLines.find((l) => l.trim().length > 0) || '').trim();
                    const shortPreview = firstNonEmpty.length > 36 ? `${firstNonEmpty.slice(0, 36)}…` : firstNonEmpty;
                    const summaryMeta = noteLines.length > 1
                        ? noteLines.length + tr(' lines', ' 行')
                        : task.notes.length + tr(' chars', ' 字');
                    const toggleText = isExpanded
                        ? `▼ ${tr('Hide note', '收起备注')} (${summaryMeta})`
                        : `▶ ${tr('Note', '备注')} (${summaryMeta})${shortPreview ? `: ${shortPreview}` : ''}`;
                    const noteToggleBtn = new St.Button({
                        label: toggleText,
                        style_class: 'todo-note-toggle',
                        x_align: Clutter.ActorAlign.START,
                    });
                    noteToggleBtn.set_style(colorStyle
                        ? `font-size: ${Math.max(10, noteSize - 1)}px; ${colorStyle}`
                        : `font-size: ${Math.max(10, noteSize - 1)}px;`);
                    noteToggleBtn.connect('clicked', () => {
                        if (this._expandedNotes.has(task.originalIndex)) {
                            this._expandedNotes.delete(task.originalIndex);
                        }
                        else {
                            this._expandedNotes.add(task.originalIndex);
                        }
                        this._renderTasks();
                    });
                    contentBox.add_child(noteToggleBtn);
                }

                if (isExpanded) {
                    const noteBox = new St.BoxLayout({
                        style_class: 'todo-task-note-box',
                        vertical: true,
                        x_expand: true,
                    });
                    const noteLabel = new St.Label({
                        text: task.notes,
                        style_class: task.isCompleted ? 'todo-task-note-completed' : 'todo-task-note',
                        style: colorStyle
                            ? `font-size: ${noteSize}px; ${colorStyle}`
                            : `font-size: ${noteSize}px;`,
                        x_expand: true,
                    });
                    if (wrapTasks) {
                        noteLabel.clutter_text.line_wrap = true;
                        noteLabel.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
                        noteLabel.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
                    }
                    else {
                        noteLabel.clutter_text.line_wrap = false;
                        noteLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
                    }
                    noteLabel.opacity = task.isCompleted ? 115 : 190;
                    noteBox.add_child(noteLabel);
                    contentBox.add_child(noteBox);
                }
            }
            row.add_child(contentBox);
            const editBtn = new St.Button({
                style_class: 'todo-edit-button',
                reactive: true,
                can_focus: true,
                y_align: Clutter.ActorAlign.START,
                child: new St.Icon({
                    icon_name: 'document-edit-symbolic',
                    icon_size: 13,
                    style: colorStyle,
                }),
            });
            editBtn.connect('clicked', () => {
                this._beginEditTask(task.originalIndex);
            });
            this._scheduleTooltip(editBtn, () => tr('Edit Task (or double-click)', '编辑任务，也可双击文字'));
            editBtn.opacity = 145;
            editBtn.connect('notify::hover', () => { editBtn.opacity = editBtn.hover ? 255 : 145; });
            row.add_child(editBtn);
            if (this._recentlyAddedTask && task === last &&
                task.rawLine === this._recentlyAddedTask &&
                this._shouldAnimate()) {
                row.opacity = 0;
                row.ease({
                    opacity: 255,
                    duration: 200,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                });
            }
            renderedRows.push({ actor: row, task });
            this._tasksBox.add_child(row);
            taskCount++;
        });
        this._recentlyAddedTask = null;
        this._refreshPlans();
        this._queuePosition();
        if (filteredTasks.length > taskCount) {
            const remaining = filteredTasks.length - taskCount;
            const more = new St.Button({
                label: this._showLatest
                    ? tr(`Show earlier (${remaining} more)`, `显示更早的任务（剩余 ${remaining} 条）`)
                    : tr(`Show more (${remaining} remaining)`, `显示更多（剩余 ${remaining} 条）`),
                style_class: 'todo-note-toggle', style: colorStyle, can_focus: true,
            });
            more.connect('clicked', () => {
                this._renderLimit += 100;
                this._renderTasks();
            });
            if (this._showLatest)
                this._tasksBox.insert_child_at_index(more, 0);
            else
                this._tasksBox.add_child(more);
        }
        if (taskCount === 0) {
            const emptyText = this._selectedProject === '__all__'
                ? tr('No tasks left!', '暂无待办，点上方 ＋ 添加')
                : this._selectedProject === '__completed__'
                    ? tr('No completed tasks yet', '暂无已完成任务')
                    : tr('No tasks in this project', '该项目暂无待办');
            const emptyLabel = new St.Label({
                text: emptyText,
                style_class: 'todo-task-text-completed',
                style: colorStyle
                    ? `font-size: ${fontSize}px; ${colorStyle} margin: 8px 0;`
                    : `font-size: ${fontSize}px; margin: 8px 0;`,
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            this._tasksBox.add_child(emptyLabel);
        }
    }

    _startTaskDrag(task, fromFilteredIndex, rowActor, rows, startX, startY) {
        this._endTaskDrag(false);
        this._hideTooltip();
        this._endEdit();
        this._confirmClear.hide();
        rowActor.add_style_class_name('dragging');
        const dropIndicator = new St.Widget({
            style_class: 'todo-drop-indicator',
            x_expand: true,
            visible: false,
        });
        const ghostText = task.text.length > 42 ? `${task.text.slice(0, 41)}…` : task.text;
        const dragGhost = new St.Label({
            text: ghostText,
            style_class: 'todo-drag-ghost',
            reactive: false,
        });
        Main.layoutManager.uiGroup.add_child(dragGhost);
        dragGhost.set_position(Math.round(startX + 14), Math.round(startY - 12));
        const eventActor = new Clutter.Actor({ width: 0, height: 0, reactive: true });
        Main.layoutManager.uiGroup.add_child(eventActor);
        const grab = Main.pushModal(eventActor);
        if (!grab || grab.get_seat_state() !== Clutter.GrabState.ALL) {
            if (grab)
                Main.popModal(grab);
            dropIndicator.destroy();
            eventActor.destroy();
            dragGhost.destroy();
            rowActor.remove_style_class_name('dragging');
            return;
        }
        this._taskDragState = {
            fromOriginalIndex: task.originalIndex,
            fromFilteredIndex,
            rowActor,
            dragGhost,
            dropIndicator,
            eventActor,
            grab,
            targetSlot: fromFilteredIndex,
            rows,
        };
        this._updateTaskDragIndicator(fromFilteredIndex);
        eventActor.connect('event', (_actor, event) => {
            const type = event.type();
            if (type === Clutter.EventType.MOTION) {
                const [cursorX, cursorY] = event.get_coords();
                dragGhost.set_position(Math.round(cursorX + 14), Math.round(cursorY - 12));
                const newSlot = this._computeDropSlot(cursorY);
                if (this._taskDragState && newSlot !== this._taskDragState.targetSlot) {
                    this._taskDragState.targetSlot = newSlot;
                    this._updateTaskDragIndicator(newSlot);
                }
                return Clutter.EVENT_STOP;
            }

            if (type === Clutter.EventType.BUTTON_RELEASE) {
                this._endTaskDrag(true);
                return Clutter.EVENT_STOP;
            }

            if (type === Clutter.EventType.KEY_PRESS && event.get_key_symbol() === Clutter.KEY_Escape) {
                this._endTaskDrag(false);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
    }

    _computeDropSlot(cursorY) {
        if (!this._taskDragState)
            return 0;
        const { rows } = this._taskDragState;
        for (let i = 0; i < rows.length; i++) {
            const [, ry] = rows[i].actor.get_transformed_position();
            const [, rh] = rows[i].actor.get_transformed_size();
            if (cursorY < ry + rh / 2) {
                return i;
            }
        }
        return rows.length;
    }

    _updateTaskDragIndicator(slot) {
        if (!this._taskDragState)
            return;
        const { dropIndicator, rows, fromFilteredIndex } = this._taskDragState;
        if (dropIndicator.get_parent() === this._tasksBox) {
            this._tasksBox.remove_child(dropIndicator);
        }

        if (slot === fromFilteredIndex || slot === fromFilteredIndex + 1) {
            dropIndicator.hide();
            return;
        }
        dropIndicator.show();
        if (slot < rows.length) {
            this._tasksBox.insert_child_below(dropIndicator, rows[slot].actor);
        }
        else {
            this._tasksBox.add_child(dropIndicator);
        }
    }

    _endTaskDrag(commit) {
        const state = this._taskDragState;
        if (!state)
            return;
        this._taskDragState = null;
        if (state.grab) {
            Main.popModal(state.grab);
        }
        state.eventActor.destroy();
        state.dragGhost.destroy();
        const { fromOriginalIndex, fromFilteredIndex, targetSlot, rows, rowActor, dropIndicator } = state;
        const moved = commit && targetSlot !== fromFilteredIndex && targetSlot !== fromFilteredIndex + 1;
        if (moved) {
            if (rowActor.get_parent() === this._tasksBox) {
                this._tasksBox.remove_child(rowActor);
            }

            if (targetSlot < rows.length) {
                this._tasksBox.insert_child_below(rowActor, rows[targetSlot].actor);
            }
            else {
                this._tasksBox.add_child(rowActor);
            }
        }

        if (dropIndicator.get_parent()) {
            dropIndicator.get_parent().remove_child(dropIndicator);
        }
        dropIndicator.destroy();
        rowActor.remove_style_class_name('dragging');
        if (moved) {
            if (targetSlot < rows.length) {
                this._reorderTask(fromOriginalIndex, rows[targetSlot].task.originalIndex, false);
            }
            else if (rows.length > 0) {
                this._reorderTask(fromOriginalIndex, rows[rows.length - 1].task.originalIndex, true);
            }

            return;
        }

        if (this._pendingRefresh) {
            this._updateTodoList();
        }
    }

    _toggleAddBox(forceState) {
        const wantOpen = forceState !== undefined ? forceState : !this._addBox.visible;
        if (wantOpen) {
            this._flushPendingToggles();
        }

        if (wantOpen && this._editingTaskIndex !== null) {
            this._endEdit();
            this._renderTasks();
        }

        if (wantOpen === this._addBox.visible) {
            if (wantOpen) {
                this._addEntry.clutter_text.grab_key_focus();
            }

            return;
        }
        this._addBox.remove_all_transitions();
        if (wantOpen) {
            this._confirmClear.hide();
            this._addBox.visible = true;
            this._refreshPlans();
            if (this._shouldAnimate()) {
                this._addBox.opacity = 0;
                this._addBox.translation_y = -6;
                this._addBox.ease({
                    opacity: 255,
                    translation_y: 0,
                    duration: 180,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                });
            }
            else {
                this._addBox.opacity = 255;
                this._addBox.translation_y = 0;
            }
            this._addEntry.clutter_text.grab_key_focus();
        }
        else {
            this._addEditor.closePanel();
            this._addEditor.releaseFocus();
            this._releaseShortcutSession();
            if (this._shouldAnimate()) {
                this._addBox.ease({
                    opacity: 0,
                    translation_y: -6,
                    duration: 140,
                    mode: Clutter.AnimationMode.EASE_IN_QUAD,
                    onComplete: () => {
                        this._addBox.visible = false;
                        this._addBox.opacity = 255;
                        this._addBox.translation_y = 0;
                    },
                });
            }
            else {
                this._addBox.visible = false;
            }
        }
    }

    openAddBoxFromShortcut() {
        if (this._addBox.visible && this._shortcutGrab) {
            this._toggleAddBox(false);
            return;
        }

        if (!this._settings.get_boolean('always-on-top') && !this._isElevatedForShortcut) {
            this._isElevatedForShortcut = true;
            this._onTemporaryElevate?.(true);
        }
        this._acquireShortcutGrab();
        this._toggleAddBox(true);
        this._addEntry.clutter_text.grab_key_focus();
    }

    _acquireShortcutGrab() {
        if (this._shortcutGrab)
            return;
        const grab = Main.pushModal(this);
        if (!grab || grab.get_seat_state() !== Clutter.GrabState.ALL) {
            if (grab)
                Main.popModal(grab);
            this._releaseShortcutSession();
            return;
        }
        this._shortcutGrab = grab;
        // Since 42 Clutter dispatches grabbed events to the grab owner.
        this._stageCapturedId = this.connect('captured-event', (_actor, event) => {
            if (event.type() === Clutter.EventType.KEY_PRESS &&
                event.get_key_symbol() === Clutter.KEY_Escape && !this._taskDragState) {
                this._addEditor.escape();
                return Clutter.EVENT_STOP;
            }
            if (event.type() !== Clutter.EventType.BUTTON_PRESS) {
                return Clutter.EVENT_PROPAGATE;
            }
            const [ex, ey] = event.get_coords();
            const [wx, wy] = this.get_transformed_position();
            const [ww, wh] = this.get_transformed_size();
            const inside = ex >= wx && ex <= wx + ww && ey >= wy && ey <= wy + wh;
            if (!inside) {
                this._toggleAddBox(false);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
    }

    _releaseShortcutSession() {
        if (this._stageCapturedId) {
            this.disconnect(this._stageCapturedId);
            this._stageCapturedId = 0;
        }

        if (this._shortcutGrab) {
            Main.popModal(this._shortcutGrab);
            this._shortcutGrab = null;
        }

        if (this._isElevatedForShortcut) {
            this._isElevatedForShortcut = false;
            this._onTemporaryElevate?.(false);
        }
    }

    _openApp() {
        this._hideTooltip();
        if (this._shortcutGrab)
            this._toggleAddBox(false);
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

    _openTodoFile() {
        if (!this._store)
            return;
        const failed = () => this._showStatus(tr('Could not open the text editor.',
            '无法打开文本编辑器，请检查默认应用。'));
        try {
            const editor = Gio.AppInfo.get_default_for_type('text/plain', false);
            if (!editor) {
                failed();
                return;
            }
            const context = global.create_app_launch_context(0, -1);
            editor.launch_uris_async([this._store.file.get_uri()], context, null, (app, result) => {
                try {
                    app.launch_uris_finish(result);
                } catch (err) {
                    failed();
                }
            });
        } catch (err) {
            failed();
        }
    }

    _remapExpandedAfterDelete(deletedIndex) {
        const updated = new Set();
        for (const idx of this._expandedNotes) {
            if (idx < deletedIndex)
                updated.add(idx);
            else if (idx > deletedIndex)
                updated.add(idx - 1);
        }
        this._expandedNotes = updated;
    }

    _remapExpandedAfterReorder(fromIdx, insertIdx) {
        const updated = new Set();
        for (const idx of this._expandedNotes) {
            if (idx === fromIdx) {
                updated.add(insertIdx);
            }
            else if (fromIdx < insertIdx) {
                if (idx > fromIdx && idx <= insertIdx)
                    updated.add(idx - 1);
                else
                    updated.add(idx);
            }
            else {
                if (idx >= insertIdx && idx < fromIdx)
                    updated.add(idx + 1);
                else
                    updated.add(idx);
            }
        }
        this._expandedNotes = updated;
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
            let taskToAdd = text.trim();
            if (this._selectedProject === '__completed__') {
                this._selectedProject = '__all__';
                this._renderLimit = 100;
            } else if (this._selectedProject !== '__all__' && this._selectedProject !== '__inbox__') {
                if (!/(?:^|\s)[#+][\p{L}\p{M}\p{N}_-]+/u.test(splitTaskNote(taskToAdd).outsideText))
                    taskToAdd = appendTaskToken(taskToAdd, '#' + this._selectedProject);
            }
            this._recentlyAddedTask = taskToAdd;
            return await this._mutateTodoLines(true, (lines) => {
                const cleanLines = [...lines];
                while (cleanLines.length > 0 && cleanLines[cleanLines.length - 1].trim() === '') {
                    cleanLines.pop();
                }
                cleanLines.push(...taskToAdd.split('\n'));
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
    async _editTask(index, newText) {
        try {
            const updated = await this._mutateTodoLines(false, (lines) => {
                const blocks = splitTodoBlocks(lines);
                const block = blocks[index];
                if (!block)
                    return null;
                const wasCompleted = block.rawText.trim().startsWith('x ');
                const cleaned = newText.trim();
                const finalBlockText = wasCompleted && !cleaned.startsWith('x ') ? `x ${cleaned}` : cleaned;
                const replacementLines = finalBlockText.length > 0 ? finalBlockText.split('\n') : [];
                lines.splice(block.startLine, block.endLine - block.startLine + 1, ...replacementLines);
                if (replacementLines.length === 0) {
                    this._remapExpandedAfterDelete(index);
                }
                return lines;
            });
            if (!updated) {
                await this._updateTodoList();
            }
            return updated;
        }

        catch (err) {
            reportError('[TodoWidget] Error editing task:', err);
            this._renderTasks();
            return false;
        }
    }
    async _reorderTask(fromTaskIndex, targetTaskIndex, placeAfter) {
        try {
            await this._mutateTodoLines(false, (lines) => {
                const blocks = splitTodoBlocks(lines);
                if (fromTaskIndex < 0 ||
                    fromTaskIndex >= blocks.length ||
                    targetTaskIndex < 0 ||
                    targetTaskIndex >= blocks.length ||
                    fromTaskIndex === targetTaskIndex) {
                    return null;
                }
                const fromBlock = blocks[fromTaskIndex];
                const targetBlock = blocks[targetTaskIndex];
                const fromCount = fromBlock.endLine - fromBlock.startLine + 1;
                const movedLines = lines.splice(fromBlock.startLine, fromCount);
                let insertLine = placeAfter ? targetBlock.endLine + 1 : targetBlock.startLine;
                if (fromBlock.startLine < targetBlock.startLine) {
                    insertLine -= fromCount;
                }
                lines.splice(insertLine, 0, ...movedLines);
                let newTaskIdx = targetTaskIndex;
                if (fromTaskIndex < targetTaskIndex)
                    newTaskIdx -= 1;
                if (placeAfter)
                    newTaskIdx += 1;
                this._remapExpandedAfterReorder(fromTaskIndex, newTaskIdx);
                return lines;
            });
        }

        catch (err) {
            reportError('[TodoWidget] Error reordering task:', err);
        }
    }
    _completedInScope() {
        const project = this._selectedProject === '__completed__' ? '__all__' : this._selectedProject;
        return this._parsedTasks.filter(task => task.isCompleted && inProject(task, project));
    }

    _askToClear() {
        this._hideTooltip();
        if (this._confirmClear.visible) {
            this._confirmClear.hide();
            return;
        }
        if (this._editEditor)
            this._cancelEditTask();
        this._flushPendingToggles();
        const count = this._completedInScope().length;
        const all = this._selectedProject === '__all__' || this._selectedProject === '__completed__';
        this._clearQuestion.text = count
            ? (all ? tr(`Delete all ${count} completed tasks?`, `永久删除全部 ${count} 条已完成任务？`)
                : tr(`Delete ${count} completed tasks here?`, `永久删除此分类中 ${count} 条已完成任务？`))
            : tr('No completed tasks here', '此分类暂无已完成任务');
        this._confirmClear.get_last_child().visible = count > 0;
        this._confirmClear.show();
    }

    async _clearCompletedTasks() {
        const tasks = this._completedInScope();
        if (!tasks.length)
            return false;
        return this._mutateTodoLines(false, lines => {
            const blocks = splitTodoBlocks(lines);
            for (const task of tasks.reverse()) {
                const block = blocks[task.originalIndex];
                if (!block || block.rawText !== task.rawLine)
                    return null;
                lines.splice(block.startLine, block.endLine - block.startLine + 1);
            }
            this._expandedNotes.clear();
            return lines;
        });
    }

    _isInteractive(actor) {
        if (!actor)
            return false;
        try {
            const gtypeName = GObject.type_name(actor.constructor);
            if (gtypeName &&
                (gtypeName.includes('Button') ||
                    gtypeName.includes('Entry') ||
                    gtypeName.includes('Text') ||
                    gtypeName.includes('ScrollBar') ||
                    gtypeName.includes('ScrollView'))) {
                return true;
            }
        }

        catch (e) {
        }
        const className = actor.constructor.name;
        if (className &&
            (className.includes('Button') ||
                className.includes('Entry') ||
                className.includes('Text') ||
                className.includes('ScrollBar') ||
                className.includes('ScrollView'))) {
            return true;
        }

        if (typeof actor.get_style_class_name === 'function') {
            const styleClass = actor.get_style_class_name();
            if (styleClass &&
                (styleClass.includes('button') ||
                    styleClass.includes('checkbox') ||
                    styleClass.includes('entry') ||
                    styleClass.includes('drag-handle') ||
                    styleClass.includes('note-toggle') ||
                    styleClass.includes('project'))) {
                return true;
            }
        }
        return false;
    }

    _onButtonPress(event) {
        if (event.get_button() !== 1) {
            return Clutter.EVENT_PROPAGATE;
        }
        const [x, y] = event.get_coords();
        let actor = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
        if (actor && (this._editEditor?.actor.contains(actor) || this._addBox.contains(actor)))
            return Clutter.EVENT_PROPAGATE;
        if (this._settings.get_boolean('lock-position')) {
            return Clutter.EVENT_PROPAGATE;
        }

        while (actor && actor !== this) {
            if (this._isInteractive(actor)) {
                return Clutter.EVENT_PROPAGATE;
            }

            actor = actor.get_parent();
        }
        this._dragging = true;
        const [widgetX, widgetY] = this.get_position();
        this._dragX = x - widgetX;
        this._dragY = y - widgetY;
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
        this._addEditor.releaseFocus();
        this._endEdit();
        if (this._positionIdle) {
            GLib.source_remove(this._positionIdle);
            this._positionIdle = 0;
        }
        this._flushPendingToggles(true);
        this._endTaskDrag(false);
        this._releaseShortcutSession();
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
        this.destroy_all_children();
        this._hideTooltip();
        super.destroy();
    }
});

class TodoWidgetExtension {
    enable() {
        this._settings = ExtensionUtils.getSettings();
        this._temporary = false;
        try {
            this._widget = new TodoWidget(this._settings, active => {
                this._temporary = active;
                this._placeWidget();
            });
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
        this._layer?.place(this._temporary || this._settings.get_boolean('always-on-top'));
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
        this._widget?._releaseShortcutSession();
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
