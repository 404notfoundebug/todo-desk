#!/usr/bin/gjs
// SPDX-License-Identifier: GPL-3.0-only
imports.gi.versions.Gtk = '4.0';
imports.gi.versions.Gdk = '4.0';
imports.gi.versions.Adw = '1';
const {Gio, GLib, Gdk, Gtk, Adw} = imports.gi;
const System = imports.system;
const here = GLib.path_get_dirname(GLib.canonicalize_filename(System.programPath,null));
const root = GLib.path_get_dirname(here);
imports.searchPath.unshift(here,GLib.build_filenamev([root,'widget']));
const sample = ARGV.includes('--sample');
const id = 'io.local.TodoDesk' + (sample ? '.Demo' : '');
GLib.set_prgname(id);
GLib.set_application_name(sample ? '待办清单 · 样例' : '待办清单');
const application = new Adw.Application({
    application_id:id,flags:Gio.ApplicationFlags.HANDLES_COMMAND_LINE,
});
let desktop;
application.connect('startup', () => {
    Gtk.Window.set_default_icon_name('io.local.TodoDesk');
    const css = new Gtk.CssProvider();
    css.load_from_path(GLib.build_filenamev([here,'desk.css']));
    Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(),css,Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
});
application.connect('command-line',(_,cmd) => {
    const args = cmd.get_arguments();
    const viewArg = args.find(s=>s.startsWith('--project='));
    const view = viewArg ? imports.model.viewForProject(viewArg.slice(10)) : null;
    if (!desktop || desktop.dead) {
        const file = sample ? imports.sample.makeSample(GLib.dir_make_tmp('todo-desk-sample-XXXXXX')) : null;
        desktop = new imports.window.Desktop(application,root,file,view);
    } else {
        desktop.reload();
        if (view) desktop.chooseView(view);
    }
    desktop.win.present();
    return 0;
});
System.exit(application.run([System.programInvocationName,...ARGV]));
