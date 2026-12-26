// SPDX-License-Identifier: GPL-3.0-only
// Run with a disposable X11 display and temporary home as described in tests/run.
imports.gi.versions.Gtk='4.0';
imports.gi.versions.Gdk='4.0';
imports.gi.versions.Adw='1';
const {Gtk,Adw,GLib,Gio,Gdk}=imports.gi;
const root=GLib.get_current_dir();
imports.searchPath.push(root+'/tests');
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
    const ready=()=>!h.busy && !h.loading;
    await until(ready, 'I/O timeout');
    // A write deferred behind a file monitor read may begin on the
    // following main-loop turn, in particular with a software GL renderer.
    await wait(75);
    await until(ready, 'deferred I/O timeout');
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
const moving = (page,axis,sign) => page.slide?.axis===axis && page.slide.sign===sign;
const settled = page => until(()=>!page.slide && page.body.can_target,'a page did not settle');
const monthSettled = (a,open) => until(()=>a.reveal.child_revealed===open &&
    !a.headingPage.slide && a.switcher.visible_child_name===(open?'month':'week') &&
    (open?a.monthPage:a.weekPage).get_mapped(),'calendar header and grid did not settle');
async function motionChecks() {
    const settings=h.win.get_settings();
    const original=settings.gtk_enable_animations;
    settings.gtk_enable_animations=true;
    const p=h.panel, a=p.agenda, page=p.page, right=h.right;
    const height=a.top.get_height(), width=p.center.get_width();
    const current=a.week.find(w=>w.key===T.localDateKey());
    const before=read();
    click(current.button);
    ok(moving(page,'x',1) && a.top.path?.run===page.slide,'weekday enters from the right');
    ok(page.slide.image.get_intrinsic_width()===page.get_width() && !page.body.can_target,
        'outgoing full list is drawn but cannot receive clicks');
    await until(()=>page.slide?.progress>0,'no page movement');
    const progress=page.slide.progress;
    click(a.all);
    ok(moving(page,'x',-1) && Math.abs(page.slide.progress-(1-progress))<0.001,'reverse without jumping');
    await settled(page);
    ok(!a.top.path && !a.top.has_css_class('travelling') && !h.f.day,'selection settles with the page');
    click(a.week[0].button);
    click(a.week[6].button);
    click(a.week[3].button);
    ok(moving(page,'x',-1) && page.slide.to===a.week[3].key,'rapid clicks take the last direction');
    await settled(page);
    ok(h.f.day===a.week[3].key && a.week[3].button.has_css_class('picked') &&
        p.title.label===imports.agenda.dateTitle(h.f.day) && p.center.get_width()===width,
        'last date wins, with stable layout');
    click(a.week[3].button);
    ok(!page.slide,'repeated date click stays still');
    click(a.all);
    await settled(page);
    click(p.navButtons.get('@week'));
    ok(moving(page,'y',1) && p.links.path?.run===page.slide,'lower view enters from the bottom');
    await settled(page);
    click(p.navButtons.get('@all'));
    ok(moving(page,'y',-1),'higher view enters from the top');
    await wait(55);
    click(p.navButtons.get('#研发'));
    ok(moving(page,'y',1),'project follows its actual sidebar position');
    click(current.button);
    ok(moving(page,'x',1) && !p.links.path,'switching axes cancels old selection path');
    await settled(page);
    h.chooseView('@today');
    await settled(page);
    ok(!p.links.path && h.editor?.task===p.visible[0],'inspector is in sync after multiple turns');
    h.select(p.visible[2]);
    ok(moving(right.page,'y',1) && !page.slide && p.tasks.path?.run===right.page.slide,
        'next row moves the inspector and its task highlight');
    await settled(right.page);
    ok(!p.tasks.path && p.itemRows.get(p.visible[2]).box.has_css_class('selected'),'task highlight settles');
    h.select(p.visible[0]);
    ok(moving(right.page,'y',-1),'previous row reverses the inspector');
    await settled(right.page);
    h.closeDetail();
    ok(!right.reveal.reveal_child && right.page.frozen && !right.reveal.can_target,
        'drawer retains outgoing pixels without a second editor');
    await until(()=>!right.page.frozen && p.center.get_width()>width,'detail did not release space');
    click(a.week[1].button);
    await settled(page);
    ok(!h.slot.visible,'date browsing respects a closed inspector');
    click(a.all);
    await settled(page);
    h.select(p.visible[0]);
    ok(right.reveal.reveal_child && right.reveal.transition_type===Gtk.RevealerTransitionType.SLIDE_LEFT,
        'inspector opens from right');
    await until(()=>right.reveal.child_revealed && p.center.get_width()===width,'drawer opening');
    click(a.right);
    ok(moving(a.weekPage,'x',1) && !page.slide,'week paging leaves list in place');
    await settled(a.weekPage);
    click(a.left);
    await settled(a.weekPage);
    click(a.calendar);
    ok(moving(a.headingPage,'y',-1),'opening month slides title down');
    await monthSettled(a,true);
    click(a.right);
    ok(moving(a.monthPage,'x',1) && moving(a.gridPage,'x',1),'month title and grid turn together');
    await settled(a.gridPage);
    click(a.calendar);
    ok(moving(a.headingPage,'y',1),'closing month slides title up');
    await monthSettled(a,false);
    ok(a.top.get_height()===height && height<100,'week bar retains its height');
    settings.gtk_enable_animations=false;
    click(a.week[1].button);
    h.chooseView('@all');
    click(a.right);
    ok(!page.slide && !a.weekPage.slide && !p.links.path && !a.top.path && !right.page.slide,
        'reduced motion skips page transitions and moving pills');
    h.closeDetail();
    ok(!right.page.frozen && !right.reveal.child_revealed && !right.reveal.transition_duration,
        'reduced motion closes instantly');
    h.chooseView('@today');
    h.select(p.visible[0]);
    await idle();
    const many=tmp+'/长清单.txt';
    GLib.file_set_contents(many,Array.from({length:101},(_,i)=>'样例 '+i+'\n').join(''));
    h.loadFile(many);
    await until(()=>h.doc.tasks.length===101 && !h.loading,'large sample');
    await idle();
    settings.gtk_enable_animations=true;
    h.chooseView('@all');
    ok(p.fill && p.itemRows.size>0 && p.itemRows.size<100 && p.visible.length===101,
        'first frame prepares only the visible rows');
    h.chooseView('@done');
    await settled(page);
    ok(!p.fill && p.itemRows.size===0,'interruption cancels old offscreen rows');
    h.chooseView('@all');
    await settled(page);
    await until(()=>!p.fill,'background rows');
    ok(p.itemRows.size===100 && buttonNamed(p.tasks,'再显示 1 条'),'paging limit and load more preserved');
    settings.gtk_enable_animations=false;
    h.chooseView('@today');
    h.loadFile(path);
    await until(()=>h.doc.tasks.length===15 && !!h.editor && !h.loading,'restore original sample');
    await idle();
    settings.gtk_enable_animations=original;
    ok(h.slot.visible && h.editor.task===p.visible[0] && read()===before,'navigation never writes to disk');
}
async function run() {
    h=new Desktop(app,root,path);
    h.win.present();
    await until(()=>h.doc.tasks.length===15 && !!h.editor,'initial');
    await idle();
    const initial=read();
    ok(h.slot.visible && h.panel.sidebar.visible && h.panel.center.visible,'3 columns');
    ok(h.bar.decoration_layout===':minimize,maximize,close','native window controls on the right');
    ok(h.app.get_accels_for_action('win.fullscreen').includes('F11'),'fullscreen keyboard shortcut');
    const theme=Gtk.IconTheme.get_for_display(h.win.get_display());
    ok(['list','done','calendar','star','starred','note','sidebar'].every(name=>
        theme.has_icon('desk-'+name+'-symbolic')),'bundled symbolic icons');
    ok(h.panel.visible.length===7,'today');
    ok(!h.editor.dirty && !h.editor.save.sensitive,'clean load');
    await imports.glassTest.run(app,ok,until);
    await idle();
    await motionChecks();
    shot('today');
    const a=h.panel.agenda, today=T.localDateKey();
    const position=()=>JSON.stringify([h.panel.title.translate_coordinates(h.overlay,0,0),
        h.panel.tasks.translate_coordinates(h.overlay,0,0), h.panel.scroll.vadjustment.value,
        h.panel.scroll.vadjustment.page_size,h.panel.center.get_width(),h.win.get_default_size()]);
    const current=a.week.find(item=>item.key===today);
    ok(a.week.length===7 && T.dateFromKey(a.week[0].key).getDay()===1,'week starts Monday');
    click(current.button);
    ok(h.f.day===today && h.panel.visible.length===7 && !a.expanded,'selected weekday');
    click(a.right);
    ok(a.week.some(w=>w.key===T.dayKey(7)),'next week');
    click(a.left);
    await idle();
    const beforeMonth=position();
    click(a.calendar);await monthSettled(a,true);
    ok(a.expanded && a.reveal.child_revealed,'month revealed');
    ok(a.reveal.get_parent()===a.layer && !a.layer.get_measure_overlay(a.reveal) &&
        beforeMonth===position(),'month floats over a stationary list');
    ok(a.shield.get_mapped() && !a.body.can_focus && a.reveal.can_target,'covered tasks are shielded');
    ok(a.layer instanceof imports.glass.Layer && a.layer.get_child()===a.body &&
        a.layer.panel===a.reveal && a.reveal.get_child()===a.scroll,'glass directly covers the live list');
    const dayCell=key=>a.monthGrid.cells.find(c=>c.key===key);
    ok(dayCell(today).count.label==='7','month count');
    const active=dayCell(today);
    a.enter(active);await wait(300);
    ok(!!a.preview && !a.preview.can_target,'hover without grabbing clicks');
    shot('day-preview');
    a.leave(active);
    ok(!a.preview && !a.delay,'leave hides preview');
    a.enter(active);a.leave(active);await wait(290);
    ok(!a.preview,'quick mouse movement cancels preview');
    click(a.right);
    ok(a.month.label===imports.agenda.monthTitle(M.moveMonth(today,1)),'next month');
    click(a.calendar);
    ok(!a.expanded && a.week.some(w=>w.key===today && w.button.has_css_class('picked')),
        'dismissing after month paging restores the original week');
    click(a.calendar);
    click(a.right);
    click(a.left);
    click(a.today);
    await monthSettled(a,false);
    ok(!a.expanded && !a.shield.visible && a.body.can_focus && !a.reveal.can_target &&
        !a.reveal.child_revealed && h.f.day===today,'today returns to weekly list');
    const centerWidth=h.panel.center.get_width();
    a.choose(T.dayKey(90));await idle();
    ok(!h.editor && h.slot.visible && h.panel.center.get_width()===centerWidth,'empty day keeps the calendar in place');
    click(a.calendar);click(a.today);await idle();
    click(a.calendar);
    h.setFilters({...h.f,query:'核对'});
    ok(dayCell(today).count.label==='1' && h.panel.visible.length===1,'filters update the calendar');
    h.setFilters({...h.f,query:''});
    click(dayCell(T.dayKey(1)).button);
    ok(!a.expanded && !a.preview,'date click closes calendar and preview');
    ok(h.panel.visible.length===2 && h.panel.visible.includes(h.doc.tasks[0]),'multi-day task on middle date');
    a.choose(T.dayKey(2));
    ok(h.panel.visible.length===2 && h.panel.visible.includes(h.doc.tasks[0]),'inclusive endpoint');
    ok(!a.expanded && a.week.some(w=>w.key===h.f.day && w.button.has_css_class('picked')),'collapse keeps selection');
    h.create();
    ok(h.editor.date.entry.text===T.dayKey(2),'new task uses chosen date');
    h.closeDetail();
    click(a.all);await idle();
    ok(!h.f.day && h.f.view==='@today' && h.panel.visible.length===7,'all returns to original view');
    h.select(h.panel.visible[0]);await idle();
    h.appearance.menu.popup();await wait(100);
    ok(!h.appearance.menu.has_tooltip,'open appearance control does not cover the options');
    click(h.appearance.options.get('dark').b);await wait(310);
    ok(h.win.has_css_class('night') && h.appearance.manager.dark,'dark mode');
    click(h.appearance.options.get('light').b);await wait(310);
    ok(!h.win.has_css_class('night') && !h.appearance.manager.dark,'light mode');
    click(h.appearance.options.get('system').b);
    ok(h.appearance.manager.color_scheme===Adw.ColorScheme.DEFAULT && read()===initial,'system mode, no task edits');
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
    const range=e.range;
    e.date.menu.popup();await wait(150);
    ok(!e.date.menu.has_tooltip,'open calendar control does not cover the range');
    click(range.right);
    if (h.win.get_settings().gtk_enable_animations)
        ok(moving(range.monthPage,'x',1) && moving(range.gridPage,'x',1),'range picker months move together');
    await settled(range.gridPage);
    click(range.left);
    await settled(range.gridPage);
    ok(!e.date.entry.text && !e.due.entry.text,'browsing months does not edit the draft');
    const keyButton=key=>range.grid.cells.find(c=>c.key===key).button;
    click(keyButton(today));
    ok(range.active==='end' && !e.date.entry.text,'first endpoint staged');
    const last=T.dayKey(8);
    if (last.slice(0,7)!==today.slice(0,7)) click(range.right);
    click(keyButton(last));shot('calendar');
    ok(range.start===today && range.end===last && range.apply.sensitive,'both endpoints in one calendar');
    e.date.menu.popdown();await wait(140);
    ok(!e.date.entry.text && !e.due.entry.text,'close without applying');
    e.date.menu.popup();await wait(130);
    range.select(T.dayKey(1));
    range.select(today);
    ok(!range.apply.sensitive,'reject reversed range in picker');
    range.select(last);
    click(range.apply);
    ok(e.date.entry.text===T.dayKey(1) && e.due.entry.text===last,'apply a range to draft');
    e.due.entry.text=today;
    click(e.save);
    ok(e.error.visible && read()===initial,'manual reversed range blocked');
    e.due.entry.text=last;
    e.time.text='25:00';
    click(e.save);
    ok(e.error.visible && read()===initial,'invalid time');
    e.time.text='1430';
    e.priority.active_id='A';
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
    ok(t.plan.date===T.dayKey(1) && t.plan.time==='14:30' && t.dueDate===last,'schedule');
    ok(t.note==='测试备注\n第二行' && t.checked===1 && t.steps.length===2 && t.links.length===2,'steps and links');
    click(h.editor.later);await idle();
    ok(h.editor.task.plan.time==='15:00' && h.editor.task.dueDate===last,'shift');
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
    ok(!h.editor.task.plan && !h.editor.task.dueDate,'clear whole range');
    h.editor.stepRows[1].check.active=true;
    await idle();
    ok(h.editor.task.checked===2 && h.editor.stepLabel.label==='2 / 2','persist step progress');
    h.editor.linkRows[0].entry.text='/tmp/新位置/报告.txt';
    click(h.editor.save);await idle();
    await until(()=>!h.editor.dirty && !h.busy,'link save did not finish');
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
    h.panel.scroll.vadjustment.value=78;
    await idle();
    const scrolled=position();
    ok(h.panel.scroll.vadjustment.value>0,'narrow list is scrolled');
    click(a.calendar);await monthSettled(a,true);
    ok(a.reveal.child_revealed && a.monthGrid.grid.get_width()<=h.panel.center.get_width(),'narrow calendar');
    ok(scrolled===position() && h.bar.decoration_layout===':minimize,maximize,close','narrow list and controls stable');
    click(a.calendar);await monthSettled(a,false);
    ok(!a.shield.visible && scrolled===position(),'dismissal preserves the scroll offset');
    h.win.set_default_size(384,416);await wait(230);
    click(a.calendar);await monthSettled(a,true);
    ok(a.reveal.get_height()<=a.layer.get_height() && a.monthGrid.grid.get_width()<=a.reveal.get_width(),
        'compact month fits inside the task pane');
    h.win.set_default_size(440,580);await wait(230);
    click(a.all);await wait(330);
    h.select(h.panel.visible[1]);
    if (h.win.get_settings().gtk_enable_animations)
        ok(moving(h.sections,'x',1),'narrow detail slides in over the list');
    await settled(h.sections);
    shot('narrow-detail');
    ok(h.slot.visible && !h.panel.center.visible,'narrow editor');
    h.closeDetail();
    if (h.win.get_settings().gtk_enable_animations)
        ok(moving(h.sections,'x',-1),'narrow detail slides back to list');
    await settled(h.sections);
    click(h.navButton);await settled(h.sections);
    ok(h.panel.sidebar.visible && !h.panel.center.visible,'narrow navigation');
    h.win.set_default_size(1160,800);
    await until(()=>h.panel.center.get_mapped() && h.panel.sidebar.get_width()===186,'wide layout restored');
    h.chooseView('@today');
    await settled(h.panel.page);
    Adw.StyleManager.get_default().color_scheme=Adw.ColorScheme.FORCE_DARK;
    await wait(450);
    shot('dark');
    h.editor.title.text='关闭确认';
    const draft=h.editor;
    h.chooseView('@done');
    ok(h.confirming && h.f.view==='@today' && !h.panel.page.slide,'draft guard precedes sidebar motion');
    h.confirming.response(Gtk.ResponseType.CANCEL);
    click(a.week[0].button);
    await settled(h.panel.page);
    ok(h.editor===draft && draft.dirty,'day paging leaves unsaved editor intact');
    click(a.calendar);await monthSettled(a,true);
    click(a.calendar);await monthSettled(a,false);
    ok(h.editor===draft && h.editor.dirty && h.editor.title.text==='关闭确认','calendar preserves editor draft');
    h.win.close();await wait(140);
    ok(!!h.confirming && h.win.visible,'keep draft if closing');
    h.confirming.response(Gtk.ResponseType.CANCEL);
    ok(h.editor.dirty && h.editor.title.text==='关闭确认','close cancelled');
    h.win.close();await wait(120);
    h.confirming.response(1);
    await wait(100);
    ok(h.dead && !read().includes('关闭确认'),'close discarded after decision');
    // Simulate writing from the GNOME shortcut while the application is closed.
    const q=imports.quick;
    const saved=q.serialize(T,q.parse(T,'明天下午3点 测试二维码定位 #研发 !A 提前10分钟提醒'));
    GLib.file_set_contents(path,saved+'\n');
    h=new Desktop(app,root,path);
    h.win.present();
    await until(()=>h.doc.tasks.length===1 && !h.loading,'quick add load');
    h.chooseView('@all');
    await until(()=>h.editor?.task?.text==='测试二维码定位','quick add editor');
    await idle();
    const alarm=()=>h.editor.reminder;
    ok(alarm().active_id==='10' && h.editor.alarmLabel.label.includes('14:50'),'reminder in editor');
    h.editor.time.text='16:00';
    alarm().active_id='30';
    await idle();
    ok(h.editor.alarmLabel.label.includes('15:30'),'reschedule preview');
    click(h.editor.save);await idle();
    ok(read()===saved.replace('15:00','16:00').replace('10m','30m')+'\n','save new offset');
    alarm().active_id='0';
    click(h.editor.save);await idle();
    ok(read().includes('remind:0m') && alarm().active_id==='0','on time remains selectable');
    alarm().active_id='';
    click(h.editor.save);await idle();
    ok(!read().includes('remind:') && read().includes('T16:00'),'remove just the reminder');
    h.win.close();
    await wait(120);
    ok(h.dead,'no spurious dirty flag after quick task edits');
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
