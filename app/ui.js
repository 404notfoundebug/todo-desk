// SPDX-License-Identifier: GPL-3.0-only
const {Gtk, GLib, Pango} = imports.gi;
const T = imports.todo;
const center = Gtk.Align.CENTER;

function style(widget, names = '') {
    for (const name of names.split(' ').filter(Boolean)) widget.add_css_class(name);
    return widget;
}
function toggle(widget, name, active) {
    if (active) widget.add_css_class(name);
    else widget.remove_css_class(name);
}
function box(vertical, spacing = 0, names = '') {
    return style(new Gtk.Box({orientation: vertical ? Gtk.Orientation.VERTICAL : Gtk.Orientation.HORIZONTAL, spacing}), names);
}
function row(spacing, names) { return box(false, spacing, names); }
function column(spacing, names) { return box(true, spacing, names); }
function spacer() { return new Gtk.Box({hexpand: true}); }
function add(parent, ...widgets) {
    for (const w of widgets) if (w) parent.append(w);
    return parent;
}
function clear(parent) {
    let child;
    while ((child = parent.get_first_child())) parent.remove(child);
}
function pad(widget, sides, top = sides, bottom = top) {
    widget.margin_start = widget.margin_end = sides;
    widget.margin_top = top;
    widget.margin_bottom = bottom;
    return widget;
}
function label(text, names = '', expand = false) {
    const w = new Gtk.Label({label: text, xalign: 0, hexpand: expand, valign: center});
    return style(w, names);
}
function clipped(text, names = '', expand = true, length = 1) {
    const w = label(text, names, expand);
    w.ellipsize = Pango.EllipsizeMode.END;
    w.max_width_chars = length;
    if (text) w.tooltip_text = text;
    return w;
}
function wrapped(text, names = '') {
    const w = label(text, names, true);
    w.wrap = true;
    w.wrap_mode = Pango.WrapMode.WORD_CHAR;
    w.max_width_chars = 36;
    return w;
}
function pic(name, size = 16, names = '') {
    return style(new Gtk.Image({icon_name: name, pixel_size: size, valign: center}), names);
}
function named(w, name) {
    if (name) {
        w.tooltip_text = name;
        w.update_property([Gtk.AccessibleProperty.LABEL], [name]);
    }
    return w;
}
function button(text, callback, names = '', hint = '') {
    const b = named(style(new Gtk.Button({label: text, valign: center}), names), hint);
    b.connect('clicked', callback);
    return b;
}
function icon(name, hint, callback, names = 'flat') {
    const b = named(style(new Gtk.Button({icon_name: name, valign: center}), names), hint);
    b.connect('clicked', callback);
    return b;
}
function action(name, title, callback, names = '') {
    const b = style(new Gtk.Button({valign: center}), names);
    b.set_child(add(row(6), pic(name), label(title)));
    b.connect('clicked', callback);
    return b;
}
function popup(child, hint, names = 'flat') {
    const pop = new Gtk.Popover({autohide: true, has_arrow: false});
    const b = named(style(new Gtk.MenuButton({popover: pop, valign: center}), names), hint);
    b.set_child(typeof child === 'string' ? pic(child) : child);
    // A stationary pointer after a click must not obscure the open menu.
    pop.connect('show', () => { b.has_tooltip = false; });
    pop.connect('closed', () => { b.has_tooltip = !!b.tooltip_text; });
    return b;
}
function input(placeholder, value = '', size = 2, expand = true) {
    return new Gtk.Entry({text: value, placeholder_text: placeholder, hexpand: expand,
        width_chars: size, max_width_chars: size, valign: center, activates_default: false});
}
function scroller(child, names = '') {
    const w = style(new Gtk.ScrolledWindow({
        vexpand: true, hscrollbar_policy: Gtk.PolicyType.NEVER,
        vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
    }), names);
    w.set_child(child);
    return w;
}
function line(vertical = false) {
    return new Gtk.Separator({orientation: vertical ? Gtk.Orientation.VERTICAL : Gtk.Orientation.HORIZONTAL});
}
function combo(items, value, name) {
    const c = named(new Gtk.ComboBoxText({hexpand:true}), name);
    for (const [key, text] of items) c.append(key, text);
    c.set_active_id(value);
    return c;
}
function later(callback, ms = 0) {
    const run = () => { callback(); return GLib.SOURCE_REMOVE; };
    if (ms) return GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, run);
    return GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, run);
}
function priorityOptions(none = '无优先级') {
    const list = [['', none], ['A', '重要 (A)']];
    for (let i = 66; i <= 90; i++) list.push([String.fromCharCode(i), '优先级 ' + String.fromCharCode(i)]);
    return list;
}

// Calendar changes are staged until the user selects a day. Navigating
// between months never silently commits the current highlighted date.
function dateField(name, value, changed, chosen = null, placeholder = '年-月-日') {
    const group = row(0, 'linked');
    const entry = named(input(placeholder, value, 9), name + '，如 2026-12-18');
    group.hexpand = true;
    entry.connect('changed', changed);
    const menu = popup('desk-calendar-symbolic', '选择' + name, '');
    const content = pad(column(7), 5);
    const calendar = new Gtk.Calendar();
    const apply = val => {
        menu.popdown();
        if (chosen) chosen(val);
        else entry.text = val;
    };
    const bar = add(row(5),
        button('清空', () => apply(''), 'flat'),
        spacer(),button('今天', () => apply(T.dayKey(0)), 'flat'),
        button('选定', () => apply(calendar.get_date().format('%Y-%m-%d')), 'suggested-action'));
    add(content, calendar, bar);
    menu.popover.set_child(content);
    menu.popover.connect('show', () => {
        const d = T.dateFromKey(entry.text) || new Date();
        calendar.select_day(GLib.DateTime.new_local(d.getFullYear(), d.getMonth() + 1, d.getDate(),12,0,0));
    });
    add(group, entry, menu);
    return {group, entry, menu, calendar};
}

function ask(win, title, detail, options, callback) {
    const dlg = new Gtk.MessageDialog({transient_for: win, modal: true, destroy_with_parent: true,
        text: title, secondary_text: detail, buttons: Gtk.ButtonsType.NONE});
    const cancel = dlg.add_button('取消', Gtk.ResponseType.CANCEL);
    for (const [id, caption, names] of options) style(dlg.add_button(caption,id), names);
    dlg.set_default_response(Gtk.ResponseType.CANCEL);
    dlg.connect('response', (_, id) => {
        dlg.set_transient_for(null);
        dlg.destroy();
        callback(id);
    });
    dlg.present();
    cancel.grab_focus();
    return dlg;
}
function dialog(parent, title, w = 560, h = 420) {
    const win = new Gtk.Window({transient_for:parent,modal:true,destroy_with_parent:true,
        title,default_width:w,default_height:h});
    win.set_titlebar(new Gtk.HeaderBar());
    // GTK 4.6 may finalize the parent before its JS-held transient.
    win.connect('close-request', () => { win.set_transient_for(null); return false; });
    const body = pad(column(12),18);
    win.set_child(body);
    return {win,body};
}
function preview(text) {
    const view = style(new Gtk.TextView({editable:false, cursor_visible:false,
        wrap_mode:Gtk.WrapMode.WORD_CHAR, left_margin:12, right_margin:12,
        top_margin:10,bottom_margin:10,pixels_below_lines:3}), 'preview');
    view.buffer.text = text;
    const scroll = scroller(view, 'preview');
    scroll.min_content_height = 105;
    return {view,scroll};
}
