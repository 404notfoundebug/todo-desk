// SPDX-License-Identifier: GPL-3.0-only
// Updated 2026-12-25 for Todo Desk 1.3.1 and widget 4.
// GTK 4 only. Loaded by the app and extension preferences, never by Shell.
const {Gtk, GLib, Gdk, Pango} = imports.gi;
const project = 'https://github.com/404notfoundebug/todo-desk';
const notices = 'THIRD_PARTY_NOTICES.md';

function readDocument(dir, name, tr) {
    // The checkout keeps a single notice at its root. Installed copies and
    // standalone extension archives carry both documents beside this module.
    const path = GLib.build_filenamev([dir, name]);
    const source = name === notices && !GLib.file_test(path, GLib.FileTest.EXISTS)
        ? GLib.build_filenamev([GLib.path_get_dirname(dir), name]) : path;
    try {
        return new TextDecoder().decode(GLib.file_get_contents(source)[1]);
    } catch (_) {
        return tr('Unable to read the local file. Please reinstall Todo Desk.',
            '无法读取本地文件，请重新安装待办清单。') + '\n\n' + name + '\n' +
            project + '/blob/main/' + name;
    }
}

function scroll(child) {
    const scroller = new Gtk.ScrolledWindow({hscrollbar_policy: Gtk.PolicyType.NEVER,
        vscrollbar_policy: Gtk.PolicyType.AUTOMATIC, vexpand: true});
    scroller.set_child(child);
    return scroller;
}

function document(text, title) {
    const view = new Gtk.TextView({editable: false, cursor_visible: false,
        wrap_mode: Gtk.WrapMode.WORD_CHAR, left_margin: 22, right_margin: 22,
        top_margin: 18, bottom_margin: 18, pixels_below_lines: 3});
    view.update_property([Gtk.AccessibleProperty.LABEL], [title]);
    view.buffer.text = text;
    return scroll(view);
}

function overview(tr, iconFile) {
    const body = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 10,
        margin_start: 24, margin_end: 24, margin_top: 20, margin_bottom: 18,
        valign: Gtk.Align.CENTER});
    const icon = iconFile ? Gtk.Image.new_from_file(iconFile)
        : new Gtk.Image({icon_name: 'view-list-symbolic'});
    icon.pixel_size = 54;
    body.append(icon);
    const line = (text, style = '', centered = false) => {
        const w = new Gtk.Label({label: text, wrap: true, wrap_mode: Pango.WrapMode.WORD_CHAR,
            selectable: !centered, xalign: centered ? 0.5 : 0, max_width_chars: 58,
            justify: centered ? Gtk.Justification.CENTER : Gtk.Justification.LEFT});
        if (style) w.add_css_class(style);
        body.append(w);
    };
    line(tr('Todo Desk', 'Todo Desk · 待办清单'), 'title-1', true);
    line(iconFile ? tr('App 1.3.1  ·  GNOME 42', '应用 1.3.1  ·  GNOME 42') :
        tr('Widget 4  ·  GNOME 42', '小窗第 4 版  ·  GNOME 42'), 'dim-label', true);
    const link = new Gtk.LinkButton({uri: project, label: 'github.com/404notfoundebug/todo-desk',
        halign: Gtk.Align.CENTER});
    body.append(link);
    body.append(new Gtk.Separator({orientation: Gtk.Orientation.HORIZONTAL}));
    line('Copyright © 2026 Todo Desk contributors', 'heading');
    line(tr('Independently maintained by 404notfoundebug. Adapted from Todo Widget by Hamza-Djellal and contributors on 15–16 December 2026. No upstream affiliation.',
        '由 404notfoundebug 独立维护。2026 年 12 月 15 至 16 日基于 Hamza-Djellal 及贡献者的 Todo Widget 改编，与上游项目无隶属关系。'));
    line('Vitals Widget  ·  Copyright (C) 2024 ctrln3rd (Austine)');
    line('GNU General Public License v3.0', 'heading');
    line(tr('You may modify and redistribute this software under GPL version 3. It comes without warranty to the extent permitted by law. Select GPLv3 for the full terms, or Credits for the original notices.',
        '你可以按 GPL 第 3 版的条款修改和再分发本软件。在适用法律允许的范围内，本软件不提供任何担保。选择「GPLv3」查看全文，选择「上游声明」查看原始许可信息。'));
    return scroll(body);
}

function show(parent, dir, tr, iconFile = null) {
    const win = new Gtk.Window({transient_for: parent, modal: true, destroy_with_parent: true,
        title: tr('About and licenses', '关于与开源许可'), default_width: 620, default_height: 570});
    const bar = new Gtk.HeaderBar();
    const stack = new Gtk.Stack({vexpand: true, hexpand: true});
    if (iconFile) {
        stack.transition_type = Gtk.StackTransitionType.SLIDE_LEFT_RIGHT;
        stack.transition_duration = imports.motion.STRIP_MS;
    }
    const credits = tr('Credits', '上游声明');
    stack.add_titled(overview(tr, iconFile), 'overview', tr('About', '概览'));
    stack.add_titled(document(readDocument(dir, notices, tr), credits), 'credits', credits);
    stack.add_titled(document(readDocument(dir, 'LICENSE', tr), 'GPLv3'), 'license', 'GPLv3');
    bar.set_title_widget(new Gtk.StackSwitcher({stack}));
    win.set_titlebar(bar);
    win.set_child(stack);
    const keys = new Gtk.EventControllerKey();
    keys.connect('key-pressed', (_, key) => {
        if (key !== Gdk.KEY_Escape) return false;
        win.close();
        return true;
    });
    win.add_controller(keys);
    win.connect('close-request', () => { win.set_transient_for(null); return false; });
    win.present();
    return win;
}
