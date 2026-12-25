// SPDX-License-Identifier: GPL-3.0-only
const {Adw, GLib} = imports.gi;
const U = imports.ui;
const {row,column,add,pad,label,pic,button,toggle} = U;
const modes = [
    ['system','跟随系统','computer-symbolic',Adw.ColorScheme.DEFAULT],
    ['light','浅色','desk-sun-symbolic',Adw.ColorScheme.FORCE_LIGHT],
    ['dark','深色','desk-moon-symbolic',Adw.ColorScheme.FORCE_DARK],
];

function preferencePath() {
    return GLib.build_filenamev([GLib.get_user_config_dir(),'todo-desk','appearance']);
}

function readMode() {
    try {
        const name = new TextDecoder().decode(GLib.file_get_contents(preferencePath())[1]).trim();
        if (modes.some(([id]) => id === name)) return name;
    } catch (_) { /* First launch uses the desktop preference. */ }
    return 'system';
}

function saveMode(mode) {
    const path = preferencePath();
    GLib.mkdir_with_parents(GLib.path_get_dirname(path),0o700);
    GLib.file_set_contents(path,mode+'\n');
}

var Appearance = class Appearance {
    constructor(host) {
        this.host = host;
        this.manager = Adw.StyleManager.get_default();
        this.icon = pic('desk-moon-symbolic',17);
        this.menu = U.popup(this.icon,'外观','flat appearance');
        this.menu.popover.set_position(imports.gi.Gtk.PositionType.BOTTOM);
        const box = pad(column(3),5);
        box.append(pad(label('外观','small quiet'),10,4));
        this.options = new Map();
        for (const [id,name,image] of modes) {
            const b = button('', () => {
                this.menu.popdown();
                this.setMode(id);
            },'flat appearance-option');
            const selected = pic('desk-done-symbolic',15,'brand');
            b.set_child(add(row(11),pic(image,16),label(name,'',true),selected));
            this.options.set(id,{b,selected});
            box.append(b);
        }
        this.menu.popover.set_child(box);
        this.changed = this.manager.connect('notify::dark',() => this.refresh());
        this.setMode(host.sample ? 'system' : readMode(),false);
    }

    setMode(mode,persist = true) {
        this.mode = mode;
        const selected = modes.find(([key]) => key === mode);
        this.manager.color_scheme = selected[3];
        U.named(this.menu,'外观 · ' + selected[1]);
        for (const [key,item] of this.options) {
            item.selected.opacity = key === mode ? 1 : 0;
            toggle(item.b,'chosen',key === mode);
        }
        this.refresh();
        if (persist && !this.host.sample) {
            try { saveMode(mode); }
            catch (_) { this.host.notice('外观已切换，但无法保存到本地配置。'); }
        }
    }

    refresh() {
        const dark = this.manager.dark;
        toggle(this.host.win,'night',dark);
        this.icon.icon_name = dark ? 'desk-moon-symbolic' : 'desk-sun-symbolic';
    }

    stop() {
        this.manager.disconnect(this.changed);
    }
};
