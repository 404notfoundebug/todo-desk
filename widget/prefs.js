// SPDX-License-Identifier: GPL-3.0-only
// Based on Hamza-Djellal/todo-widget v6, modified 2026-12-16.
// GNOME 42 supplies an Adw.PreferencesWindow with libadwaita 1.1.
const {Adw, Gdk, Gio, Gtk, GLib} = imports.gi;
const ExtensionUtils = imports.misc.extensionUtils;
const Me = ExtensionUtils.getCurrentExtension();
const {tr, getProjectIcon, splitTodoBlocks, parseTodoTasks} = Me.imports.todo;

function init() {}

function fillPreferencesWindow(window) {
    new TodoWidgetPreferences().fillPreferencesWindow(window);
}

const THEMES = {
    dark: { bg: 'rgba(0, 0, 0, 0.8)', border: 'rgba(255, 255, 255, 0.2)', text: 'rgba(255, 255, 255, 0.9)', header: 'rgba(255, 255, 255, 0.9)' },
    light: { bg: 'rgba(255, 255, 255, 0.8)', border: 'rgba(0, 0, 0, 0.2)', text: 'rgba(0, 0, 0, 0.9)', header: 'rgba(0, 0, 0, 0.9)' },
    dracula: { bg: 'rgba(40, 42, 54, 0.9)', border: 'rgba(98, 114, 164, 0.5)', text: 'rgba(248, 248, 242, 1)', header: 'rgba(189, 147, 249, 1)' },
    nord: { bg: 'rgba(46, 52, 64, 0.9)', border: 'rgba(76, 86, 106, 0.5)', text: 'rgba(236, 239, 244, 1)', header: 'rgba(136, 192, 208, 1)' },
    gruvbox: { bg: 'rgba(40, 40, 40, 0.9)', border: 'rgba(168, 153, 132, 0.5)', text: 'rgba(235, 219, 178, 1)', header: 'rgba(250, 189, 47, 1)' }
};
const AVAILABLE_ICONS = [
    { id: 'view-list-symbolic', label: tr('List (Default for All Tasks)', '列表') },
    { id: 'folder-download-symbolic', label: tr('Inbox Tray (Default for Inbox)', '收件箱') },
    { id: 'emblem-ok-symbolic', label: tr('Completed', '已完成') },
    { id: 'starred-symbolic', label: tr('Star / Priority', '星标') },
    { id: 'applications-engineering-symbolic', label: tr('Engineering / Tools', '工具') },
    { id: 'user-home-symbolic', label: tr('Home', '家庭') },
    { id: 'preferences-system-symbolic', label: tr('Tech / System / Code', '系统') },
    { id: 'user-bookmarks-symbolic', label: tr('Bookmark / Ribbon / Personal', '书签') },
    { id: 'folder-documents-symbolic', label: tr('Documents / Study', '文档') },
    { id: 'document-edit-symbolic', label: tr('Edit / Notes', '编辑') },
    { id: 'package-x-generic-symbolic', label: tr('Package / Shopping', '购物') },
    { id: 'folder-music-symbolic', label: tr('Music', '音乐') },
    { id: 'folder-pictures-symbolic', label: tr('Pictures / Photos', '照片') },
    { id: 'folder-videos-symbolic', label: tr('Videos', '视频') },
    { id: 'chat-message-new-symbolic', label: tr('Chat / Messages', '消息') },
    { id: 'x-office-spreadsheet-symbolic', label: tr('Calculator / Finance', '财务') },
    { id: 'x-office-calendar-symbolic', label: tr('Calendar / Time', '日历') },
    { id: 'alarm-symbolic', label: tr('Alarm / Bell', '闹钟') },
    { id: 'weather-clear-symbolic', label: tr('Sun / Weather / Health', '天气') },
    { id: 'find-location-symbolic', label: tr('Location Pin / Travel', '地点') },
    { id: 'x-office-drawing-symbolic', label: tr('Drawing / Design', '绘图') },
    { id: 'x-office-presentation-symbolic', label: tr('Presentation', '演示') },
    { id: 'x-office-address-book-symbolic', label: tr('Contacts', '联系人') },
    { id: 'web-browser-symbolic', label: tr('Web / Internet', '浏览器') },
    { id: 'task-due-symbolic', label: tr('Task Checkmark', '任务') },
    { id: 'folder-symbolic', label: tr('Generic Folder', '文件夹') },
    { id: 'bookmark-new-symbolic', label: tr('Bookmark', '新书签') },
    { id: 'camera-photo-symbolic', label: tr('Camera', '相机') },
];

class TodoWidgetPreferences {
    fillPreferencesWindow(window) {
        this._settings = ExtensionUtils.getSettings();
        window.set_default_size(620, 690);
        this._buildGeneralPage(window);
        this._buildAppearancePage(window);
        this._buildProjectsPage(window);
    }

    _buildGeneralPage(window) {
        const page = new Adw.PreferencesPage({
            title: tr('General', '常规'),
            icon_name: 'preferences-system-symbolic',
        });
        window.add(page);
        const widgetGroup = new Adw.PreferencesGroup({
            title: tr('Widget', '小组件'),
        });
        page.add(widgetGroup);
        widgetGroup.add(this._createSwitchRow('always-on-top', tr('Always on Top', '始终置顶'), tr('Keep the list visible above application windows', '将清单显示在应用窗口上方'), 'view-pin-symbolic'));
        widgetGroup.add(this._createSwitchRow('lock-position', tr('Lock Position', '锁定位置'), tr('Disable drag-and-drop repositioning on the desktop', '禁止拖动小组件，仍可调整任务顺序'), 'changes-prevent-symbolic'));
        widgetGroup.add(this._createShortcutRow(window, 'shortcut-add-task', tr('Quick Add Shortcut', '快速添加快捷键'), tr('Global shortcut to open and focus the add task input', '从其他窗口直接唤出输入框'), 'input-keyboard-symbolic'));
        widgetGroup.add(this._createSubpageRow(window, tr('Position and Size', '位置与大小'), tr('Width limit and exact screen coordinates', '调整宽度上限和屏幕位置'), 'preferences-desktop-display-symbolic', (subPage) => {
            const sizeGroup = new Adw.PreferencesGroup({ title: tr('Dimensions', '尺寸') });
            sizeGroup.add(this._createSpinRow('widget-max-width', tr('Maximum Width', '最大宽度'), tr('Max widget width in pixels before wrapping long lines', '超出此宽度的长文本可自动换行，单位为像素'), 280, 1000, 10, 'view-fullscreen-symbolic'));
            subPage.add(sizeGroup);
            const posGroup = new Adw.PreferencesGroup({
                title: tr('Screen Coordinates', '屏幕位置'),
                description: tr('Percentage of the available work area on the main monitor.', '按主显示器可用区域的百分比定位。'),
            });
            posGroup.add(this._createSpinRow('position-x', tr('X Position (%)', '水平位置（%）'), tr('Horizontal position', '从左到右'), 0, 100, 1));
            posGroup.add(this._createSpinRow('position-y', tr('Y Position (%)', '垂直位置（%）'), tr('Vertical position', '从上到下'), 0, 100, 1));
            subPage.add(posGroup);
        }));
        const tasksGroup = new Adw.PreferencesGroup({
            title: tr('Tasks and File', '任务与文件'),
        });
        page.add(tasksGroup);
        tasksGroup.add(this._createFilePathRow(window, 'todo-file-path', tr('Todo File Path', '待办文件'), 'document-open-symbolic'));
        const completedInfo = new Adw.ActionRow({
            title: tr('Completed tasks', '已完成任务'),
            subtitle: tr('Checked tasks appear in Completed. Uncheck to restore them to their projects.',
                '勾选后移至「已完成」，取消勾选即可恢复到原分类。'),
        });
        this._addLeadingIcon(completedInfo, 'emblem-ok-symbolic');
        tasksGroup.add(completedInfo);
        tasksGroup.add(this._createSpinRow('update-interval', tr('Sync Interval (ms)', '同步间隔（毫秒）'), tr('Fallback polling interval in milliseconds (0 to disable)', '文件变化时自动刷新，填 0 可关闭额外的定时检查'), 0, 3600000, 1000, 'view-refresh-symbolic'));
        const about = new Adw.ActionRow({
            title: tr('About & licenses', '关于与开源许可'),
            subtitle: tr('Todo Desk · Credits and GNU GPL v3', 'Todo Desk · 上游声明与 GPL 第 3 版'),
            activatable: true,
        });
        this._addLeadingIcon(about, 'help-about-symbolic');
        about.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic'}));
        about.connect('activated', () => Me.imports.legal.show(window, Me.path, tr));
        const group = new Adw.PreferencesGroup();
        group.add(about);
        page.add(group);
    }

    _buildAppearancePage(window) {
        const page = new Adw.PreferencesPage({
            title: tr('Appearance', '外观'),
            icon_name: 'applications-graphics-symbolic',
        });
        window.add(page);
        const themeGroup = new Adw.PreferencesGroup({
            title: tr('Theme', '主题'),
        });
        page.add(themeGroup);
        const themeKeys = ['system', 'dark', 'light', 'dracula', 'nord', 'gruvbox', 'custom'];
        const themeRow = new Adw.ComboRow({
            title: tr('Theme Preset', '预设主题'),
            subtitle: tr('Select a preset palette or customize colors', '选择配色方案，或自行调整颜色'),
            model: Gtk.StringList.new([tr('System', '跟随系统'), tr('Dark', '深色'), tr('Light', '浅色'), 'Dracula', 'Nord', 'Gruvbox', tr('Custom', '自定义')]),
        });
        this._addLeadingIcon(themeRow, 'preferences-color-symbolic');
        const currentIndex = themeKeys.indexOf(this._settings.get_string('theme'));
        if (currentIndex !== -1) {
            themeRow.selected = currentIndex;
        }
        themeRow.connect('notify::selected', () => {
            const selectedTheme = themeKeys[themeRow.selected];
            this._settings.set_string('theme', selectedTheme);
            if (selectedTheme !== 'custom' && selectedTheme !== 'system') {
                const themeColors = THEMES[selectedTheme];
                if (themeColors) {
                    this._settings.set_string('background-color', themeColors.bg);
                    this._settings.set_string('border-color', themeColors.border);
                    this._settings.set_string('text-color', themeColors.text);
                    this._settings.set_string('header-color', themeColors.header);
                }
            }
        });
        themeGroup.add(themeRow);
        themeGroup.add(this._createSubpageRow(window, tr('Custom Colors', '自定义颜色'), tr('Background, border, text, and header RGBA colors', '调整背景、边框、文字和标题的颜色与透明度'), 'color-select-symbolic', (subPage) => {
            const colorsGroup = new Adw.PreferencesGroup({
                title: tr('Custom Palette', '自定义配色'),
                description: tr('Editing any color automatically switches the theme preset to Custom.', '调整任一颜色后，主题将自动切换为「自定义」。'),
            });
            const syncThemeDropdown = () => {
                themeRow.selected = themeKeys.indexOf('custom');
            };
            colorsGroup.add(this._createColorRow('background-color', tr('Background Color (RGBA)', '背景'), syncThemeDropdown));
            colorsGroup.add(this._createColorRow('border-color', tr('Border Color (RGBA)', '边框'), syncThemeDropdown));
            colorsGroup.add(this._createColorRow('text-color', tr('Text Color (RGBA)', '文字'), syncThemeDropdown));
            colorsGroup.add(this._createColorRow('header-color', tr('Header Color (RGBA)', '标题'), syncThemeDropdown));
            subPage.add(colorsGroup);
        }));
        const styleGroup = new Adw.PreferencesGroup({
            title: tr('Layout and Style', '布局与样式'),
        });
        page.add(styleGroup);
        styleGroup.add(this._createSpinRow('label-font-size', tr('Font Size', '字号'), tr('Task text size in pixels', '任务文字的大小，单位为像素'), 8, 48, 1, 'font-x-generic-symbolic'));
        styleGroup.add(this._createSwitchRow('wrap-tasks', tr('Wrap Long Tasks', '长任务换行'), tr('Wrap long lines onto multiple rows instead of truncating', '自动换行显示较长的任务'), 'format-justify-left-symbolic'));
        styleGroup.add(this._createSwitchRow('show-badges', tr('Priority and Due Badges', '优先级和到期日'), tr('Turn (A)-(Z) priorities and due:... dates into colored pills', '高亮显示 (A) 至 (Z) 和 due:日期'), 'starred-symbolic'));
        styleGroup.add(this._createSwitchRow('enable-animations', tr('Smooth Animations', '动画效果'), tr('Animate task completion, tooltips, and add-task drawer', '为勾选任务、提示和输入框启用动画'), 'media-playback-start-symbolic'));
        styleGroup.add(this._createSubpageRow(window, tr('Padding and Corners', '边距与圆角'), tr('Border radius and horizontal/vertical spacing', '设置圆角半径、水平和垂直边距'), 'view-grid-symbolic', (subPage) => {
            const spacingGroup = new Adw.PreferencesGroup({ title: tr('Shape and Spacing', '形状与间距') });
            spacingGroup.add(this._createSpinRow('border-radius', tr('Border Radius', '圆角半径'), tr('Corner radius in pixels', '单位为像素'), 0, 50, 1));
            spacingGroup.add(this._createSpinRow('padding-horizontal', tr('Horizontal Padding', '水平边距'), tr('Left and right padding in pixels', '左右内边距，单位为像素'), 0, 100, 1));
            spacingGroup.add(this._createSpinRow('padding-vertical', tr('Vertical Padding', '垂直边距'), tr('Top and bottom padding in pixels', '上下内边距，单位为像素'), 0, 100, 1));
            subPage.add(spacingGroup);
        }));
    }

    _buildProjectsPage(window) {
        const page = new Adw.PreferencesPage({
            title: tr('Projects', '项目'),
            icon_name: 'folder-symbolic',
        });
        window.add(page);
        const sidebarGroup = new Adw.PreferencesGroup({
            title: tr('Sidebar', '侧栏'),
        });
        page.add(sidebarGroup);
        const projectModeKeys = ['icon', 'both', 'text', 'off'];
        const projectModeRow = new Adw.ComboRow({
            title: tr('Sidebar Mode', '侧栏模式'),
            subtitle: tr('Display style for grouping tasks by #project tags', '用 #工作 或 +学习 等标签对任务分组'),
            model: Gtk.StringList.new([
                tr('Icons Only (Compact)', '只显示图标'),
                tr('Icons and Text', '图标和文字'),
                tr('Text Only', '只显示文字'),
                tr('Disabled (Off)', '关闭侧栏'),
            ]),
        });
        this._addLeadingIcon(projectModeRow, 'view-list-symbolic');
        const modeIndex = projectModeKeys.indexOf(this._settings.get_string('projects-mode'));
        if (modeIndex !== -1) {
            projectModeRow.selected = modeIndex;
        }
        projectModeRow.connect('notify::selected', () => {
            this._settings.set_string('projects-mode', projectModeKeys[projectModeRow.selected]);
        });
        sidebarGroup.add(projectModeRow);
        const projectIconsGroup = new Adw.PreferencesGroup({
            title: tr('Project Icons', '项目图标'),
            description: tr('Customize icons for projects found in your todo file.', '为清单中的项目选择图标。新增项目后，重新打开设置即可查看。'),
        });
        page.add(projectIconsGroup);
        let filePath = this._settings.get_string('todo-file-path') || '~/todo.txt';
        if (filePath.startsWith('~')) {
            filePath = GLib.get_home_dir() + filePath.slice(1);
        }

        const projectsList = ['__all__', '__inbox__', '__completed__'];
        try {
            const file = Gio.File.new_for_path(filePath);
            const info = file.query_info('standard::type,standard::size', Gio.FileQueryInfoFlags.NONE, null);
            if (info.get_file_type() === Gio.FileType.REGULAR && info.get_size() <= 2 * 1024 * 1024) {
                const [, contents] = file.load_contents(null);
                const text = new TextDecoder('utf-8').decode(contents);
                const names = new Set();
                for (const task of parseTodoTasks(splitTodoBlocks(text.split('\n'))))
                    task.projects.forEach(name => names.add(name));
                projectsList.push(...Array.from(names).sort((a, b) => a.localeCompare(b)));
            }
        } catch (err) {
            // The widget may be disabled and its default file not created yet.
        }

        let customIcons = Object.create(null);
        const iconLabels = AVAILABLE_ICONS.map(i => i.label);
        const iconIds = AVAILABLE_ICONS.map(i => i.id);
        const mapping = new Gtk.Entry({
            text: this._settings.get_string('custom-project-icons') || '{}',
            hexpand: true, valign: Gtk.Align.CENTER,
        });
        const rows = new Map();
        let updating = false;
        const setMappings = () => {
            let parsed;
            try {
                parsed = JSON.parse(mapping.text);
                if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object' ||
                    !Object.values(parsed).every(v => typeof v === 'string' && !!v))
                    throw new Error('Invalid icon mapping');
                mapping.remove_css_class('error');
            } catch (e) {
                mapping.add_css_class('error');
                return;
            }
            customIcons = Object.assign(Object.create(null), parsed);
            this._settings.set_string('custom-project-icons', mapping.text);
            updating = true;
            for (const [name, row] of rows.entries()) {
                const id = getProjectIcon(name, mapping.text);
                row.selected = Math.max(0, iconIds.indexOf(id));
            }
            updating = false;
        };
        setMappings();
        projectsList.forEach(proj => {
            const icon = getProjectIcon(proj, mapping.text);
            const title = proj === '__all__' ? tr('All pending', '全部待办') :
                proj === '__inbox__' ? tr('Inbox', '未分类') :
                proj === '__completed__' ? tr('Completed', '已完成') : proj;
            const row = new Adw.ComboRow({
                title, model: Gtk.StringList.new(iconLabels),
                selected: Math.max(0, iconIds.indexOf(icon)),
            });
            const previewIcon = new Gtk.Image({icon_name: icon});
            row.add_prefix(previewIcon);
            rows.set(proj, row);
            row.connect('notify::selected', () => {
                const chosen = iconIds[row.selected];
                if (!chosen)
                    return;
                previewIcon.icon_name = chosen;
                if (!updating) {
                    customIcons[proj] = chosen;
                    mapping.text = JSON.stringify(customIcons);
                    setMappings();
                }
            });
            projectIconsGroup.add(row);
        });
        const advancedGroup = new Adw.PreferencesGroup({title: tr('Advanced', '高级')});
        page.add(advancedGroup);
        const expander = new Adw.ExpanderRow({
            title: tr('Custom icon mappings (JSON)', '自定义图标映射（JSON）'),
            subtitle: tr('Use a project name as the key and a symbolic icon name as its value.',
                '键为项目名，值为系统图标名称。'),
        });
        this._addLeadingIcon(expander, 'text-x-generic-symbolic');
        const entryRow = new Adw.ActionRow();
        entryRow.add_suffix(mapping);
        expander.add_row(entryRow);
        advancedGroup.add(expander);
        mapping.connect('changed', setMappings);
    }

    _addLeadingIcon(row, iconName) {
        if (!iconName)
            return;
        const icon = new Gtk.Image({ icon_name: iconName });
        if (typeof row.add_prefix === 'function') {
            row.add_prefix(icon);
        }
    }

    _createSubpageRow(window, title, subtitle, iconName, buildContent) {
        const row = new Adw.ActionRow({
            title,
            subtitle,
            activatable: true,
        });
        this._addLeadingIcon(row, iconName);
        row.add_suffix(new Gtk.Image({ icon_name: 'go-next-symbolic' }));
        row.connect('activated', () => {
            const subPage = new Adw.PreferencesPage();
            buildContent(subPage);
            const content = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
            const header = new Adw.HeaderBar({show_end_title_buttons: true});
            header.set_title_widget(new Adw.WindowTitle({title}));
            const back = new Gtk.Button({icon_name: 'go-previous-symbolic',
                tooltip_text: tr('Back', '返回')});
            back.connect('clicked', () => window.close_subpage());
            header.pack_start(back);
            subPage.vexpand = true;
            content.append(header);
            content.append(subPage);
            window.present_subpage(content);
        });
        return row;
    }

    _createSwitchRow(key, title, subtitle, iconName) {
        const row = new Adw.ActionRow({title, subtitle});
        this._addLeadingIcon(row, iconName);
        const control = new Gtk.Switch({valign: Gtk.Align.CENTER});
        this._settings.bind(key, control, 'active', Gio.SettingsBindFlags.DEFAULT);
        row.add_suffix(control);
        row.activatable_widget = control;
        return row;
    }

    _createShortcutRow(window, key, title, subtitle, iconName) {
        const row = new Adw.ActionRow({
            title,
            subtitle,
            activatable: true,
        });
        this._addLeadingIcon(row, iconName);
        const currentAccels = this._settings.get_strv(key);
        const shortcutLabel = new Gtk.ShortcutLabel({
            accelerator: currentAccels.length > 0 ? currentAccels[0] : '',
            disabled_text: tr('Disabled', '未启用'),
            valign: Gtk.Align.CENTER,
        });
        row.add_suffix(shortcutLabel);
        const clearButton = new Gtk.Button({
            icon_name: 'edit-clear-symbolic',
            tooltip_text: tr('Disable Shortcut', '停用快捷键'),
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
            visible: currentAccels.length > 0,
        });
        clearButton.connect('clicked', () => {
            this._settings.set_strv(key, []);
            shortcutLabel.accelerator = '';
            clearButton.visible = false;
        });
        row.add_suffix(clearButton);
        row.connect('activated', () => {
            const dialog = new Adw.Window({
                title: tr('Set Shortcut', '设置快捷键'),
                transient_for: window,
                modal: true,
                default_width: 360,
                default_height: 180,
                resizable: false,
            });
            const box = new Gtk.Box({
                orientation: Gtk.Orientation.VERTICAL,
                spacing: 12,
                margin_top: 24,
                margin_bottom: 24,
                margin_start: 24,
                margin_end: 24,
                valign: Gtk.Align.CENTER,
            });
            const promptLabel = new Gtk.Label({
                label: tr('Press a new shortcut combination…', '请按下新的组合键…'),
                css_classes: ['title-3'],
            });
            const hintLabel = new Gtk.Label({
                label: tr('Press Backspace to clear or Escape to cancel', '按退格键清除，按 Esc 取消'),
                css_classes: ['dim-label'],
            });
            box.append(promptLabel);
            box.append(hintLabel);
            dialog.set_content(box);
            const keyController = new Gtk.EventControllerKey();
            keyController.connect('key-pressed', (_ctrl, keyval, _keycode, state) => {
                const mask = state & Gtk.accelerator_get_default_mod_mask();
                if (keyval === Gdk.KEY_Escape && mask === 0) {
                    dialog.close();
                    return true;
                }

                if (keyval === Gdk.KEY_BackSpace && mask === 0) {
                    this._settings.set_strv(key, []);
                    shortcutLabel.accelerator = '';
                    clearButton.visible = false;
                    dialog.close();
                    return true;
                }

                if (!Gtk.accelerator_valid(keyval, mask) ||
                    (!(mask & (Gdk.ModifierType.CONTROL_MASK | Gdk.ModifierType.ALT_MASK |
                        Gdk.ModifierType.SUPER_MASK | Gdk.ModifierType.META_MASK)) &&
                     !(keyval >= Gdk.KEY_F1 && keyval <= Gdk.KEY_F35))) {
                    return true;
                }
                const accel = Gtk.accelerator_name(keyval, mask);
                if (accel) {
                    this._settings.set_strv(key, [accel]);
                    shortcutLabel.accelerator = accel;
                    clearButton.visible = true;
                    dialog.close();
                }
                return true;
            });
            dialog.add_controller(keyController);
            dialog.present();
        });
        return row;
    }

    _createColorRow(key, title, onChanged) {
        const row = new Adw.ActionRow({title});
        const value = new Gdk.RGBA();
        value.parse(this._settings.get_string(key));
        const control = new Gtk.ColorButton({
            rgba: value, use_alpha: true, valign: Gtk.Align.CENTER, title,
        });
        row.add_suffix(control);
        row.activatable_widget = control;
        control.connect('color-set', () => {
            this._settings.set_string(key, control.rgba.to_string());
            this._settings.set_string('theme', 'custom');
            onChanged();
        });
        return row;
    }

    _createSpinRow(key, title, subtitle, min, max, step, iconName) {
        const row = new Adw.ActionRow({title, subtitle});
        this._addLeadingIcon(row, iconName);
        const isDouble = this._settings.get_value(key).get_type_string() === 'd';
        const spin = Gtk.SpinButton.new_with_range(min, max, step);
        spin.valign = Gtk.Align.CENTER;
        spin.numeric = true;
        spin.digits = isDouble ? 1 : 0;
        spin.value = isDouble ? this._settings.get_double(key) : this._settings.get_int(key);
        spin.connect('value-changed', () => {
            if (isDouble)
                this._settings.set_double(key, spin.value);
            else
                this._settings.set_int(key, spin.get_value_as_int());
        });
        row.add_suffix(spin);
        row.activatable_widget = spin;
        return row;
    }

    _createFilePathRow(window, key, title, iconName) {
        const row = new Adw.ActionRow({title});
        this._addLeadingIcon(row, iconName);
        const entry = new Gtk.Entry({
            text: this._settings.get_string(key), width_chars: 20,
            hexpand: true, valign: Gtk.Align.CENTER,
        });
        const apply = () => {
            const value = entry.text.trim();
            if (!value || !(value.startsWith('/') || value.startsWith('~/')) ||
                value.endsWith('/') || value.includes('\n')) {
                entry.add_css_class('error');
                row.subtitle = tr('Use an absolute path or ~/todo.txt', '请填写绝对路径或 ~/todo.txt');
                return;
            }
            const path = value.startsWith('~/') ? GLib.get_home_dir() + value.slice(1) : value;
            if (GLib.file_test(path, GLib.FileTest.EXISTS) &&
                !GLib.file_test(path, GLib.FileTest.IS_REGULAR)) {
                entry.add_css_class('error');
                row.subtitle = tr('Select a text file', '请指定普通文本文件');
                return;
            }
            entry.remove_css_class('error');
            row.subtitle = '';
            this._settings.set_string(key, value);
        };
        row.add_suffix(entry);
        row.activatable_widget = entry;
        entry.connect('activate', apply);
        const focus = new Gtk.EventControllerFocus();
        focus.connect('leave', apply);
        entry.add_controller(focus);
        const fileButton = new Gtk.Button({
            icon_name: 'folder-open-symbolic',
            tooltip_text: tr('Choose Todo File', '选择待办文件'),
            valign: Gtk.Align.CENTER,
        });
        fileButton.connect('clicked', () => {
            const native = new Gtk.FileChooserNative({
                title: tr('Select Todo File', '选择待办文件'),
                transient_for: window,
                action: Gtk.FileChooserAction.OPEN,
                accept_label: tr('_Open', '打开(_O)'),
                cancel_label: tr('_Cancel', '取消(_C)'),
            });
            const filter = new Gtk.FileFilter();
            filter.set_name(tr('Text files (*.txt)', '文本文件 (*.txt)'));
            filter.add_pattern('*.txt');
            native.add_filter(filter);
            const allFilter = new Gtk.FileFilter();
            allFilter.set_name(tr('All files', '所有文件'));
            allFilter.add_pattern('*');
            native.add_filter(allFilter);
            native.connect('response', (dialog, response_id) => {
                if (response_id === Gtk.ResponseType.ACCEPT) {
                    const file = dialog.get_file();
                    if (file) {
                        let path = file.get_path();
                        if (path) {
                            const homeDir = GLib.get_home_dir();
                            if (path.startsWith(homeDir + '/')) {
                                path = '~' + path.slice(homeDir.length);
                            }
                            entry.text = path;
                            this._settings.set_string(key, path);
                        }
                    }
                }
                dialog.destroy();
            });
            native.show();
        });
        row.add_suffix(fileButton);
        return row;
    }
}
