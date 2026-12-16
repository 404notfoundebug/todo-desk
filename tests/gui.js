// SPDX-License-Identifier: GPL-3.0-only
// Run with a disposable X11 display and temporary home as described in tests/run.
imports.gi.versions.Gtk='4.0';
imports.gi.versions.Gdk='4.0';
imports.gi.versions.Adw='1';
const {Gtk,Adw,GLib,Gio,Gdk}=imports.gi;
const root=GLib.get_current_dir();
const T=imports.todo,M=imports.model,D=imports.data,U=imports.ui;
const Desktop=imports.window.Desktop;
const tmp=GLib.dir_make_tmp('todo-desk-gui-XXXXXX');
const path=imports.sample.makeSample(tmp);
const read=()=>new TextDecoder().decode(GLib.file_get_contents(path)[1]);
const wait=ms=>new Promise(r=>U.later(r,ms));
const app=new Adw.Application({application_id:'io.local.TodoDesk.Tests',flags:Gio.ApplicationFlags.NON_UNIQUE});
let h, failed, n=0;
function ok(condition,caption) { if(!condition) throw new Error('FAIL '+caption); n++; }
async function until(test,description,ms=3000) {
    for(let t=0;t<ms;t+=25) {
        if(test()) return;
        await wait(25);
    }
    throw new Error(description+' '+[h.issue,h.editor?.error.label, h.toast?.title].join(' / '));
}
async function idle() {
    await wait(90);
    await until(()=>!h.busy && !h.loading, 'I/O timeout');
    await wait(75);
}
const click=w=>w.emit('clicked');
function buttonNamed(parent,value) {
    if(parent instanceof Gtk.Button && parent.label===value)return parent;
    for(let child=parent?.get_first_child();child;child=child.get_next_sibling()) {
        const b=buttonNamed(child,value);
        if(b)return b;
    }
    return null;
}
function dialogs() {
    return Gtk.Window.list_toplevels().filter(w=>w!==h.win && w.visible && w.modal);
}
function shot(name) {
    if(GLib.getenv('LAB') && GLib.getenv('ROOT') && GLib.get_home_dir()===GLib.getenv('ROOT')+'/home')
        GLib.spawn_sync(null,['/usr/bin/python3',GLib.getenv('LAB')+'/shot.py',name],null,GLib.SpawnFlags.DEFAULT,null);
}
async function run() {
    h=new Desktop(app,root,path);
    h.win.present();
    await until(()=>h.doc.tasks.length===15 && !!h.editor,'initial');
    await idle();
    const initial=read();
    ok(h.slot.visible && h.panel.sidebar.visible && h.panel.center.visible,'3 columns');
    ok(h.panel.visible.length===7,'today');
    ok(!h.editor.dirty && !h.editor.save.sensitive,'clean load');
    shot('today');
    h.more.popup();
    await wait(120);
    click(buttonNamed(h.more.popover.get_child(),'关于与开源许可'));
    await wait(180);
    const about=dialogs().find(w=>w.title==='关于与开源许可');
    ok(about?.get_transient_for()===h.win,'legal dialog opens from app menu');
    const stack=about.get_child();
    ok(stack.visible_child_name==='overview' && ['overview','credits','license']
        .every(name=>stack.get_child_by_name(name) instanceof Gtk.ScrolledWindow),'about tabs');
    shot('about');
    const textFile=name=>new TextDecoder().decode(GLib.file_get_contents(root+'/'+name)[1]);
    for (const [tab,file] of [['credits','THIRD_PARTY_NOTICES.md'],['license','LICENSE']]) {
        stack.visible_child_name=tab;
        await wait(90);
        const view=stack.visible_child.get_child();
        ok(view instanceof Gtk.TextView && !view.editable && view.buffer.text===textFile(file),
            'read-only local document '+file);
        shot(tab);
    }
    about.close();
    await idle();
    ok(!dialogs().length && !h.editor.dirty && read()===initial,'close legal dialog without changing tasks');
    click(h.panel.navButtons.get('@week'));await idle();
    ok(h.panel.visible.length===10,'week');
    shot('week');
    h.chooseView('@all');
    await idle();
    h.panel.filter.popup();
    await wait(160);
    const options=h.panel.filters;
    ok(options.status.active_id==='open','default status');
    options.project.active_id='#研发';
    options.when.active_id='@today';
    options.priority.active_id='A';
    await wait(180);shot('filter');
    click(buttonNamed(h.panel.filter.popover.get_child(),'应用筛选'));
    await idle();
    ok(h.panel.visible.length===1 && h.panel.visible[0].text==='核对导航测试结果','filter query');
    h.focusSearch();
    h.search.text='场景';
    await wait(300);
    ok(h.panel.visible.length===1,'find by note');
    h.search.text='不在这个标题里';
    await wait(320);
    ok(h.panel.visible.length===0,'no results');
    h.chooseView('@all');
    h.panel.sort.popup();await wait(180);shot('sort');
    h.panel.sort.popdown();
    h.setFilters({...h.f,sort:'due'});
    await idle();
    ok(h.panel.visible[0].text==='查看上次测试记录','sort by due');
    ok(initial===read(),'no write on open, search, filter or sort');
    h.chooseView('#研发');
    h.create();
    let e=h.editor;
    ok(e.project.text==='#研发','project retained');
    e.title.text='核对测试结果';
    e.date.menu.popup();await wait(150);shot('calendar');
    e.date.menu.popdown();
    e.date.entry.text=T.dayKey(1);
    e.time.text='25:00';
    click(e.save);
    ok(e.error.visible && read()===initial,'invalid time');
    e.time.text='1430';
    e.priority.active_id='A';
    e.due.entry.text=T.dayKey(4);
    e.note.buffer.text='测试备注\n第二行';
    e.addStep({done:false,text:'检查标定结果'},true);
    e.addStep({done:false,text:'整理报告'},true);
    e.stepRows[0].check.active=true;
    e.addLink('/tmp/资料 1.pdf',true);
    e.addLink('https://example.org/',true);
    await idle();
    click(e.save);await idle();
    ok(h.doc.tasks.length===16 && !h.editor.dirty,'save new');
    const t=h.editor.task;
    const base=read();
    ok(t.text==='核对测试结果' && t.priority==='A' && t.projects[0]==='研发','title tag priority');
    ok(t.plan.date===T.dayKey(1) && t.plan.time==='14:30' && t.dueDate===T.dayKey(4),'schedule');
    ok(t.note==='测试备注\n第二行' && t.checked===1 && t.steps.length===2 && t.links.length===2,'steps and links');
    click(h.editor.later);await idle();
    ok(h.editor.task.plan.time==='15:00' && h.editor.task.dueDate===T.dayKey(4),'shift');
    const undo=h.toast;
    ok(undo.action.label==='撤销','undo available');
    click(undo.action);await idle();
    ok(read()===base,'undo byte exact');
    h.editor.time.text='';
    click(h.editor.save);await idle();
    ok(h.editor.task.plan.time==='' && !h.editor.later.sensitive,'date only');
    click(h.editor.monday);await idle();
    ok(!h.editor.task.plan.time && T.dateFromKey(h.editor.task.plan.date).getDay()===1,'Monday, no time');
    click(h.editor.clearPlan);click(h.editor.save);await idle();
    ok(!h.editor.task.plan,'clear plan');
    h.editor.stepRows[1].check.active=true;
    await idle();
    ok(h.editor.task.checked===2 && h.editor.stepLabel.label==='2 / 2','persist step progress');
    h.editor.linkRows[0].entry.text='/tmp/新位置/报告.txt';
    click(h.editor.save);await idle();
    ok(read().includes('新位置') && !read().includes('资料 1.pdf'),'relinked');
    h.panel.itemRows.get(h.editor.task).check.active=true;await idle();
    ok(!h.panel.visible.some(v=>v.text==='核对测试结果'),'completed hidden');
    h.chooseView('@done');await idle();
    const done=h.panel.visible.find(v=>v.text==='核对测试结果');
    ok(done.isCompleted && done.steps.length===2,'retained in completed');
    h.panel.itemRows.get(done).check.active=false;await idle();
    h.chooseView('#研发');
    ok(h.panel.visible.some(v=>v.text==='核对测试结果' && v.checked===2),'restored');
    const moveTo=h.panel.visible[0],moveFrom=h.panel.visible[h.panel.visible.length-1];
    h.reorder(moveFrom,moveTo,false);await idle();
    ok(h.panel.visible[0].text==='核对测试结果','manual move');
    const before=read();
    h.editor.title.text='本地仍在编辑';
    GLib.file_set_contents(path,before.replace('核对测试结果','外部修订'));
    await until(()=>h.conflict,'monitor did not detect same-task edit');
    ok(h.editor.title.text==='本地仍在编辑' && h.banner.visible,'draft retained');
    click(h.solve);await wait(200);shot('conflict');
    const dialog=dialogs().find(w=>w.title==='核对外部修改');
    ok(dialog && buttonNamed(dialog,'草稿另存为新任务'),'review');
    click(buttonNamed(dialog,'草稿另存为新任务'));
    await idle();
    ok(!h.conflict && read().includes('外部修订') && read().includes('本地仍在编辑'),'copy preserves external edit');
    h.editor.title.text='继续编辑草稿';
    GLib.file_set_contents(path,'其他任务\n'+read());
    await until(()=>h.doc.tasks[0].text==='其他任务','unrelated external edit');
    ok(!h.conflict && h.editor.dirty,'rebase unique');
    click(h.editor.save);await idle();
    ok(read().startsWith('其他任务\n') && read().includes('继续编辑草稿'),'safe save after unrelated edit');
    const beforeDelete=read();
    click(h.editor.remove);await wait(100);
    const confirm=dialogs().find(w=>w instanceof Gtk.MessageDialog);
    ok(!!confirm && read()===beforeDelete,'delete confirmation');
    confirm.response(Gtk.ResponseType.CANCEL);await idle();
    ok(read()===beforeDelete,'cancel delete');
    click(h.editor.remove);await wait(100);
    dialogs().find(w=>w instanceof Gtk.MessageDialog).response(1);
    await idle();
    ok(!read().includes('继续编辑草稿') && h.file.backups().length===1,'delete and snapshot');
    h.history();await wait(220);shot('backup');
    ok(h.backupUI.restore.sensitive && h.backupUI.preview.view.buffer.text.includes('继续编辑草稿'),'diff preview');
    click(h.backupUI.restore);await wait(130);
    const confirmRestore=dialogs().find(w=>w instanceof Gtk.MessageDialog);
    ok(!!confirmRestore && !read().includes('继续编辑草稿'),'restore confirmation');
    confirmRestore.response(1);await idle();
    ok(read()===beforeDelete && h.file.backups().length===2,'restore with recovery point');
    h.history();await wait(160);
    click(h.backupUI.create);await wait(180);
    ok(h.file.backups().length===3 && !h.backupUI.restore.sensitive,'manual backup and identical preview');
    h.backupUI.win.close();
    h.chooseView('@all');
    h.win.set_default_size(810,610);await wait(300);
    shot('medium');
    ok(!h.slot.visible && h.panel.sidebar.visible && h.panel.center.visible,'compact');
    h.select(h.panel.visible[2]);await wait(200);
    ok(h.slot.visible && !h.panel.sidebar.visible && h.panel.center.visible,'compact detail');
    h.win.set_default_size(440,580);await wait(300);
    shot('narrow');
    ok(!h.slot.visible && !h.panel.sidebar.visible && h.panel.center.visible,'narrow');
    h.select(h.panel.visible[1]);await wait(220);
    shot('narrow-detail');
    ok(h.slot.visible && !h.panel.center.visible,'narrow editor');
    h.closeDetail();
    click(h.navButton);await wait(170);
    ok(h.panel.sidebar.visible && !h.panel.center.visible,'narrow navigation');
    h.win.set_default_size(1160,800);
    h.chooseView('@today');await wait(200);
    Adw.StyleManager.get_default().color_scheme=Adw.ColorScheme.FORCE_DARK;
    await wait(450);
    shot('dark');
    h.editor.title.text='关闭确认';
    h.win.close();await wait(140);
    ok(!!h.confirming && h.win.visible,'keep draft if closing');
    h.confirming.response(Gtk.ResponseType.CANCEL);
    ok(h.editor.dirty && h.editor.title.text==='关闭确认','close cancelled');
    h.win.close();await wait(120);
    h.confirming.response(1);
    await wait(100);
    ok(h.dead && !read().includes('关闭确认'),'close discarded after decision');
    print('PASS '+n+' GTK checks');
}
app.connect('startup',()=>{
    const css=new Gtk.CssProvider();
    css.load_from_path(root+'/app/desk.css');
    Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(),css,Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
});
app.connect('activate',()=>{
    app.hold();
    run().catch(e=>{logError(e);print(h?.issue,h?.editor?.error?.label,h?.toast?.title);shot('failed');failed=true;})
        .finally(()=>{app.release();app.quit();});
});
app.run([]);
if(failed) imports.system.exit(1);
