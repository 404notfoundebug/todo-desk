// SPDX-License-Identifier: GPL-3.0-only
const {Adw, Gtk, GLib, Gdk, Gio} = imports.gi;
const T = imports.todo, M = imports.model, D = imports.data;
const U = imports.ui, Lists = imports.list, Editors = imports.editor;
const Motion = imports.motion;
const {row,column,add,pad,label,button,icon,pic,style,spacer,clipped} = U;
const safeIndex = (doc, t) => {
    if (!t) return null;
    const candidate = doc.tasks[t.originalIndex];
    if (candidate?.source === t.source) return candidate;
    const matches = doc.tasks.filter(one => one.source === t.source);
    return matches.length === 1 ? matches[0] : null;
};

var Desktop = class Desktop {
    constructor(app, root, samplePath, view) {
        this.root = root;
        this.sample = !!samplePath;
        this.settings = this.sample ? null : D.settings(root);
        this.app = app;
        this.f = M.defaults(view || (this.sample ? '@today' : '@all'));
        this.doc = M.parse('');
        this.projects = [];
        this.dead = this.busy = this.loading = this.retry = this.conflict = false;
        this.editor = this.file = null;
        this.emptyDetail = false;
        this.issue = '';
        this.navMode = null;
        this.detailMode = null;
        this.width = 1150;
        this.lastMinute = -1;
        this.win = new Gtk.ApplicationWindow({application:app,title:this.sample?'待办清单 · 样例':'待办清单',
            default_width:1160,default_height:760});
        this.win.set_size_request(384,416);
        Gtk.IconTheme.get_for_display(this.win.get_display()).add_search_path(
            GLib.build_filenamev([this.root,'app','icons']));
        this.win.connect('close-request',() => {
            if (this.busy) { this.notice('正在保存，请稍候。'); return true; }
            if (this.editor?.dirty) {
                this.guard(() => this.win.close());
                return true;
            }
            this.stop();
            return false;
        });
        this.header();
        this.overlay = new Gtk.Overlay();
        this.win.set_child(this.overlay);
        this.layout = column();
        this.overlay.set_child(this.layout);
        this.banner = pad(row(10,'alert-bar'),0,0);
        this.problem = U.wrapped('','small');
        this.solve = button('重新加载',() => this.resolve(),'flat');
        add(this.banner,this.problem,this.solve);
        this.banner.visible = false;
        this.split = row();
        this.split.vexpand = true;
        this.panel = new Lists.ListPane(this);
        this.slot = column(0,'detail');
        this.left = new Motion.Drawer(this.panel.sidebar,186,false);
        this.right = new Motion.Drawer(this.slot,346,true);
        add(this.split,this.left.reveal,this.panel.center,this.right.reveal);
        this.sections = new Motion.Page(this.split,Motion.DRAWER_MS);
        add(this.layout,this.banner,this.sections);
        this.keys();
        this.win.connect('notify::default-width', () => this.adapt());
        this.win.connect('notify::default-height', () => this.adapt());
        this.win.connect('map', () => this.adapt());
        this.win.connect('notify::is-active', () => {
            if (this.win.is_active && !this.dead) this.requestRead();
            else this.panel.agenda.hidePreview();
        });
        this.settingsChanged = this.settings?.connect('changed::todo-file-path', () => this.checkPath());
        this.timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT,3,() => {
            if (this.dead) return GLib.SOURCE_REMOVE;
            this.reload();
            const minute = Math.floor(Date.now()/60000);
            if (minute !== this.lastMinute && this.file?.loaded) {
                this.lastMinute = minute;
                this.panel.render();
                this.editor?.syncActions();
            }
            return GLib.SOURCE_CONTINUE;
        });
        this.layoutReady = true;
        this.adapt();
        this.loadFile(samplePath || this.settings.get_string('todo-file-path'));
    }

    header() {
        style(this.win,'desk-shell');
        const bar = this.bar = style(new Gtk.HeaderBar({decoration_layout: ':minimize,maximize,close'}),'desk-header');
        this.win.set_titlebar(bar);
        this.navButton = icon('desk-sidebar-symbolic','展开或收起分类', () => {
            this.navMode = !this.panel.sidebar.visible;
            if (this.width < 985 && this.navMode) this.detailMode = false;
            this.adapt();
        });
        const mark = Gtk.Image.new_from_file(GLib.build_filenamev([this.root,'app','io.local.TodoDesk.svg']));
        mark.pixel_size = 24;
        this.brand = add(row(7),mark,label(this.sample ? '待办清单 · 样例' : '待办清单','header-title'));
        this.brand.margin_start = 6;
        bar.pack_start(this.navButton);
        bar.pack_start(this.brand);
        this.search = new Gtk.SearchEntry({placeholder_text:'搜索标题、备注或项目   Ctrl + F'});
        this.search.set_size_request(270,-1);
        this.search.connect('search-changed', () => {
            if (this.search.text === this.f.query || this.dead) return;
            this.f.query = this.search.text;
            this.panel.render(true,false);
            this.matchSelection(false);
        });
        this.search.connect('stop-search', () => {this.search.text = '';});
        bar.set_title_widget(this.search);
        this.more = U.popup('open-menu-symbolic','清单菜单');
        const menu = pad(column(2),4);
        const command = (text, fn) => menu.append(button(text, () => {
            this.more.popdown();
            fn();
        },'flat'));
        command('新建任务      Ctrl + N', () => this.create());
        command('搜索任务      Ctrl + F', () => this.focusSearch());
        command('重新加载      Ctrl + R', () => this.reload());
        command('切换全屏      F11', () => this.toggleFullscreen());
        menu.append(U.line());
        command('备份与恢复…',() => this.history());
        command('查看清单信息',() => this.info());
        menu.append(U.line());
        command('关于与开源许可', () => imports.legal.show(this.win,
            GLib.build_filenamev([this.root, 'widget']), (_, zh) => zh,
            GLib.build_filenamev([this.root, 'app', 'io.local.TodoDesk.svg'])));
        this.more.popover.set_child(menu);
        bar.pack_end(this.more);
        this.appearance = new imports.appearance.Appearance(this);
        bar.pack_end(this.appearance.menu);
        this.addButton = style(new Gtk.Button({valign:Gtk.Align.CENTER}),'suggested-action primary');
        this.addText = label('新建任务');
        this.addButton.set_child(add(row(5),pic('list-add-symbolic'),this.addText));
        U.named(this.addButton,'新建任务  Ctrl + N');
        this.addButton.connect('clicked', () => this.create());
        bar.pack_end(this.addButton);
    }

    toggleFullscreen() {
        if (this.win.is_fullscreen()) this.win.unfullscreen();
        else this.win.fullscreen();
    }

    keys() {
        const actions = [
            ['new','<Control>n',() => this.create()],
            ['search','<Control>f',() => this.focusSearch()],
            ['save','<Control>s',() => { if (this.editor) this.saveEditor(this.editor); }],
            ['refresh','<Control>r',() => this.reload()],
            ['fullscreen','F11',() => this.toggleFullscreen()],
            ['close','<Control>w',() => this.win.close()],
        ];
        for (const [name,code,fn] of actions) {
            const a = new Gio.SimpleAction({name});
            a.connect('activate',fn);
            this.win.add_action(a);
            this.app.set_accels_for_action('win.'+name,[code]);
        }
        const shortcuts = new Gtk.EventControllerKey();
        shortcuts.connect('key-pressed', (_,key) => {
            if (key !== Gdk.KEY_Escape) return false;
            if (this.panel.agenda.expanded && this.panel.center.visible) {
                this.panel.agenda.setExpanded(false);
                return true;
            }
            if (this.win.is_fullscreen()) { this.win.unfullscreen(); return true; }
            if (this.slot.visible) { this.closeDetail(); return true; }
            if (this.width < 610 && this.panel.sidebar.visible) {
                this.navMode = false;
                this.adapt();
                return true;
            }
            return false;
        });
        this.win.add_controller(shortcuts);
    }

    focusSearch() {
        if (this.panel.agenda.expanded) this.panel.agenda.setExpanded(false);
        if (this.width < 710) {
            this.navMode = this.detailMode = false;
            this.adapt();
        }
        this.search.grab_focus();
        this.search.select_region(0,-1);
    }

    adapt() {
        if (!this.layoutReady || this.dead) return;
        const [w,height] = this.win.get_default_size();
        const resize = this.width !== w || this.height !== height;
        const bp = n => n >= 985 ? 3 : n >= 710 ? 2 : n >= 575 ? 1 : 0;
        if (bp(w) !== bp(this.width)) {
            this.navMode = null;
            this.detailMode = this.editor?.dirty ? true : null;
        }
        this.width = w;
        this.height = height;
        this.brand.visible = w >= 845;
        U.toggle(this.bar,'compact-header',w < 570);
        this.addText.visible = w >= 635;
        this.search.placeholder_text = w >= 835 ? '搜索标题、备注或项目   Ctrl + F' :
            w >= 635 ? '搜索任务   Ctrl + F' : '搜索';
        this.search.set_size_request(w >= 835 ? 303 : w >= 635 ? 206 : 102,-1);
        const hasDetail = (!!this.editor || (this.emptyDetail && w >= 985)) && (this.detailMode ?? w >= 985);
        const hasNav = (this.navMode ?? w >= 575) && (w >= 985 || !hasDetail);
        const hasList = !(hasDetail && w < 710) && !(hasNav && w < 575);
        // At phone widths a single panel fills the viewport. A whole page
        // takes the place of a drawer, without competing for minimum width.
        const section = hasList ? 1 : hasNav ? 0 : 2;
        const animate = !resize && this.section !== undefined && !this.syncing && Motion.enabled(this.split);
        if (animate && this.section !== section)
            this.sections.turn('x',section-this.section,this.section,section);
        else if (resize) {
            const a = this.panel.agenda;
            for (const page of [this.sections,this.panel.page,this.right.page,a.headingPage,a.weekPage,a.monthPage,a.gridPage])
                page?.finish();
        }
        const drawers = animate && hasList && this.section === section;
        this.section = section;
        this.left.show(hasNav,!hasList,drawers);
        this.right.show(hasDetail,!hasList,drawers);
        this.panel.center.visible = hasList;
        if (!hasList && this.panel.agenda.expanded) this.panel.agenda.setExpanded(false);
        this.panel.agenda.resize(w - (hasNav ? 187 : 0) - (hasDetail ? 347 : 0),height);
        this.panel.filter.get_child().get_last_child().visible = w >= 1035 || (w >= 610 && !hasDetail);
    }

    notice(title, caption, fn) {
        if (this.dead) return;
        this.dismissNotice();
        const bar = row(9,'notice');
        bar.halign = Gtk.Align.CENTER;
        bar.valign = Gtk.Align.END;
        bar.margin_bottom = 19;
        const message = U.wrapped(title);
        message.max_width_chars = this.width > 650 ? 36 : 15;
        const action = caption ? button(caption, () => {
            this.dismissNotice();
            fn();
        }, 'flat') : null;
        add(bar,message,action,icon('window-close-symbolic','关闭提示',() => this.dismissNotice(),'flat tiny'));
        this.overlay.add_overlay(bar);
        Motion.floatIn(bar,true,14);
        const timeout = U.later(() => {
            this.toast.timeout = 0;
            this.dismissNotice();
        },action ? 9000 : 2600);
        this.toast = {title,action,bar,timeout};
    }

    dismissNotice() {
        if (!this.toast) return;
        if (this.toast.timeout) GLib.source_remove(this.toast.timeout);
        this.overlay.remove_overlay(this.toast.bar);
        this.toast = null;
    }

    stop() {
        if (this.dead) return;
        this.win.set_focus(null);
        this.dismissNotice();
        this.panel.stopFilling();
        this.panel.agenda.hidePreview();
        this.appearance.stop();
        this.dead = true;
        for (const id of [this.timer,this.refresh]) if (id) GLib.source_remove(id);
        if (this.settingsChanged) this.settings.disconnect(this.settingsChanged);
        this.file?.close();
    }

    setBusy(busy) {
        if (busy) this.win.set_focus(null);
        this.busy = busy;
        this.layout.sensitive = !busy;
        this.bar.sensitive = !busy;
        if (!busy) {
            this.checkPath();
            if (this.retry) this.requestRead();
        }
    }

    guard(fn) {
        if (this.busy || this.dead) return;
        if (!this.editor?.dirty) { fn(); return; }
        if (this.confirming) { this.confirming.present(); return; }
        this.confirming = U.ask(this.win,'放弃尚未保存的修改？',
            '选择取消可以返回编辑，按 Ctrl + S 保存草稿。',[[1,'放弃修改','destructive-action']], id => {
                this.confirming = null;
                if (id !== 1) return;
                this.setEditor(null);
                if (this.conflict) {
                    this.conflict = false;
                    this.updateBanner();
                }
                fn();
            });
    }

    chooseView(id) {
        this.guard(() => {
            const move = this.panel.turnView(id);
            this.f = M.defaults(id);
            this.panel.agenda.reset();
            this.search.text = '';
            if (this.width < 985) this.detailMode = null;
            if (this.width < 575) this.navMode = false;
            this.panel.render(true,false);
            const selected = this.width >= 985 && this.detailMode !== false ? this.panel.visible[0] : null;
            this.setEditor(selected,null,{move});
        });
    }

    setFilters(values, reset = false) {
        const move = this.panel.turnDay(values.day);
        this.f = reset ? {...values, query:this.f.query,sort:this.f.sort} : values;
        this.panel.render(true,false);
        this.matchSelection(false,move);
    }

    setEditor(task, preset = null, {show = null, y = 0, move = null} = {}) {
        const placeholder = !task && !preset && show !== false &&
            (!!this.f.day || !!(move && this.slot.visible && this.width >= 985));
        const next = task || preset || placeholder;
        if (move && next && this.slot.visible && task !== this.editor?.task) {
            const rows = this.panel.itemRows;
            if (move.to === task && move.axis === 'y')
                this.right.page.play(move,this.panel.tasks,rows.get(move.from)?.box,rows.get(task)?.box);
            else this.right.page.play(move);
        } else this.right.page.finish();
        if (this.win.get_focus()?.is_ancestor(this.slot))
            this.win.set_focus(null);
        this.emptyDetail = placeholder;
        this.editor = null;
        if (show !== null) this.detailMode = show;
        // Capture the outgoing inspector before detaching its children.
        // On small windows the outgoing drawing is the entire content area.
        if (!next) this.adapt();
        U.clear(this.slot);
        if (task || preset) {
            const editor = this.editor = new Editors.Editor(this,task,preset);
            editor.container.vexpand = true;
            this.slot.append(editor.container);
            if (y) U.later(() => {
                if (this.editor === editor && !this.dead) editor.scroll.vadjustment.value = y;
            },40);
        } else if (placeholder) {
            // Keep the calendar under the pointer while browsing empty days.
            const empty = add(column(12),pic('desk-calendar-symbolic',36,'soft'),
                label('未选择任务','quiet'));
            empty.halign = empty.valign = Gtk.Align.CENTER;
            empty.vexpand = true;
            const close = icon('window-close-symbolic','收起详情',() => this.closeDetail(),'flat small-button');
            add(this.slot,pad(add(row(6),label('任务详情','section-title',true),close),17,13,9),empty);
        }
        this.panel.focusTask(task);
        if (next) this.adapt();
    }

    matchSelection(auto,move = null) {
        if (this.editor?.dirty || this.conflict) return;
        const items = this.panel.visible || [];
        if (this.editor && items.includes(this.editor.task)) return;
        if (this.editor && !this.editor.task) return;
        const selected = (auto || this.detailMode !== false) && this.width >= 985 ? items[0] : null;
        this.setEditor(selected,null,{move});
    }

    select(task) {
        if (!this.doc.tasks.includes(task)) return;
        if (this.editor?.task === task) {
            this.detailMode = true;
            this.adapt();
            return;
        }
        this.guard(() => {
            if (!this.doc.tasks.includes(task)) return;
            const from = this.editor?.task;
            const order = this.panel.visible;
            const delta = order.indexOf(task) - order.indexOf(from);
            const move = from && order.includes(from) && order.includes(task) ? {axis:'y',sign:Math.sign(delta),from,to:task} :
                {axis:'x',sign:1,from,to:task};
            this.setEditor(task,null,{show:true,move});
        });
    }

    closeDetail() {
        this.guard(() => {
            this.setEditor(null,null,{show:false});
            if (this.deferredPath) this.checkPath();
        });
    }

    revertEditor(editor) {
        if (this.editor !== editor) return;
        this.guard(() => {
            this.setEditor(safeIndex(this.doc,editor.task));
            if (this.deferredPath) this.checkPath();
        });
    }

    create() {
        if (this.panel.agenda.expanded) this.panel.agenda.setExpanded(false);
        this.guard(() => {
            if (!this.file?.loaded || this.issue || this.deferredPath)
                return this.notice('请先检查清单文件。');
            const f = this.f;
            const tag = f.view.startsWith('#') ? f.view : f.project.startsWith('#') ? f.project : '';
            const date = f.day || (T.dateFromKey(f.when) ? f.when :
                ['@today','@week'].includes(f.view) ? T.localDateKey() : '');
            this.setEditor(null,{tags:tag ? [tag] : [],priority:f.view === '@star'?'A':'',
                plan:date ? {date,time:''} : null},{show:true,move:{axis:'x',sign:1,from:this.editor?.task,to:'new'}});
            this.editor.title.grab_focus();
        });
    }

    checkPath() {
        if (this.dead || this.sample || this.busy) return;
        const path = this.settings.get_string('todo-file-path');
        this.deferredPath = null;
        if (D.expand(path) !== this.file?.path) {
            if (this.editor?.dirty) {
                this.deferredPath = path || ' ';
                this.updateBanner();
            } else {
                this.loadFile(path);
            }
        } else this.updateBanner();
    }

    loadFile(path) {
        this.file?.close();
        this.file = null;
        this.doc = M.parse('');
        this.conflict = false;
        this.issue = '';
        this.deferredPath = null;
        this.setEditor(null);
        this.panel.render(true);
        try {
            this.file = new D.DeskFile(path,this.sample);
            this.file.watch(() => this.requestRead());
            this.reload();
        } catch (err) {
            this.issue = D.readableError(err);
            this.updateBanner();
        }
    }

    requestRead() {
        if (this.dead || this.refresh) return;
        this.refresh = U.later(() => {
            this.refresh = 0;
            this.reload();
        },100);
    }

    async reload() {
        const file = this.file;
        if (this.dead || !file) return;
        if (this.loading || this.busy) { this.retry = true; return; }
        this.loading = true;
        this.retry = false;
        const initial = !file.loaded;
        try {
            const changed = await file.read();
            if (this.dead || file !== this.file || this.busy) return;
            if (changed || this.issue) {
                this.issue = '';
                this.lastMinute = Math.floor(Date.now()/60000);
                this.syncing = true;
                try { this.external(M.parse(file.text),initial); }
                finally { this.syncing = false; }
            }
        } catch (err) {
            if (this.dead || file !== this.file || this.busy) return;
            this.issue = D.readableError(err);
        } finally {
            this.loading = false;
            if (!this.dead) {
                this.updateBanner();
                if (this.retry) this.requestRead();
            }
        }
    }

    external(doc,initial) {
        const ed = this.editor;
        const prev = ed?.task;
        const match = safeIndex(doc,prev);
        this.doc = doc;
        this.conflict = false;
        if (ed?.dirty) {
            // A pending edit can only follow an unchanged, unambiguous block.
            // Never use a row number alone after a file replacement.
            if (prev && (!match || (ed.source.text !== doc.text &&
                (doc.tasks.filter(t=>t.source===prev.source).length > 1 ||
                 ed.source.tasks.filter(t=>t.source===prev.source).length > 1)))) {
                this.conflict = true;
            } else {
                ed.task = match;
                ed.source = doc;
            }
        } else if (ed) {
            const current = match || (prev ? doc.tasks[prev.originalIndex] : null);
            this.setEditor(current,prev ? null : ed.initial);
        }
        this.panel.render(initial);
        this.matchSelection(initial);
        this.updateBanner();
    }

    updateBanner() {
        if (this.dead) return;
        const msg = this.issue || (this.deferredPath ?
            '小窗切换了清单。草稿仍属于原文件，保存或放弃后再切换。' : this.conflict ?
                '另一端修改了正在编辑的任务。草稿已保留，请核对。' : '');
        this.banner.visible = !!msg;
        this.problem.label = msg;
        this.solve.label = this.issue ? '重新加载' : this.deferredPath ? '切换清单' : '核对更改';
        this.addButton.sensitive = !!this.file?.loaded && !this.issue && !this.deferredPath;
    }

    resolve() {
        if (this.issue) {
            if (this.file) this.reload();
            else this.checkPath();
        } else if (this.deferredPath) this.guard(() => this.checkPath());
        else if (this.conflict) this.review();
    }

    async write(doc, change, opts = {}) {
        if (this.dead || this.busy) return false;
        if (this.issue || !this.file?.loaded) { this.notice('请先检查清单文件。'); return false; }
        if (doc !== this.doc || this.conflict) { this.notice('当前清单有更新，请先核对。'); return false; }
        if (this.loading) {
            // Reads are short and can be triggered by the focus event immediately
            // before a click. Wait rather than dispatching a write from an old row.
            await new Promise(resolve => U.later(resolve,30));
            return this.write(doc, change, opts);
        }
        if (opts.editor && (this.editor !== opts.editor || this.editor.revision !== opts.revision)) {
            this.notice('草稿有新内容，请重新保存。');
            return false;
        }
        const file = this.file;
        this.setBusy(true);
        try {
            if (opts.backup) await file.backup(opts.backup);
            const previousIndex = this.editor?.task?.originalIndex;
            const y = this.editor?.scroll.vadjustment.value || 0;
            await file.write(doc.text,change.text);
            if (this.dead) return false;
            this.doc = M.parse(change.text);
            this.conflict = false;
            const target = this.doc.tasks[change.index];
            const keep = opts.preserve ? this.doc.tasks[previousIndex] : target;
            const available = M.visible(this.doc.tasks,this.f);
            let selected = available.includes(keep) ? keep : null;
            if (opts.newTask && target && !available.includes(target)) {
                this.f = M.defaults('@all');
                this.panel.agenda.reset();
                this.search.text = '';
                selected = target;
            }
            if (opts.restore || opts.remove) selected = null;
            if (!selected && this.width < 985) this.detailMode = false;
            this.setEditor(selected,null,{y:opts.keepScroll ? y : 0});
            this.panel.render(!!opts.restore);
            if (opts.newTask || opts.move) this.panel.reveal(selected);
            if (opts.undo) {
                const post = this.doc;
                const oldIndex = opts.undoIndex ?? change.index;
                this.notice(opts.undo,'撤销',() => {
                    if (this.file !== file || post.text !== this.doc.text || this.editor?.dirty || this.busy) {
                        this.notice('内容已有变化，未撤销本次操作。');
                        return;
                    }
                    this.write(this.doc,{text:doc.text,index:oldIndex},{success:'已撤销'});
                });
            } else if (opts.success) this.notice(opts.success);
            else if (!selected && target && !opts.preserve) this.notice('已保存，任务不在当前筛选范围内。');
            return true;
        } catch (error) {
            if (!this.dead) {
                const message = D.readableError(error);
                if (this.editor?.dirty) this.editor.showError(message);
                else this.notice(message);
                this.retry = true;
            }
            return false;
        } finally {
            if (!this.dead) {
                this.setBusy(false);
                this.requestRead();
            }
        }
    }

    saveEditor(ed, mode = '') {
        if (ed !== this.editor || this.busy || this.dead) return;
        if (this.conflict) { this.review(); return; }
        if (ed.task && !ed.dirty) return;
        try {
            const raw = M.serialize(ed.task,ed.values());
            const change = M.replace(ed.source,ed.task,raw);
            const opts = {editor:ed, revision:ed.revision, newTask:!ed.task,
                keepScroll:!!mode, success:ed.task ? '已保存修改' : '已添加任务'};
            if (ed.task && (mode === 'plan' || !M.eq(ed.task.plan,ed.values().plan)))
                opts.undo = mode === 'plan' ? '计划时间已更新' : '已保存修改和计划时间';
            if (mode === 'step') opts.success = '';
            return this.write(ed.source,change,opts);
        } catch (e) { ed.showError(D.readableError(e)); }
    }

    removeTask(ed) {
        if (this.editor !== ed || this.busy || !ed.task) return;
        if (this.conflict) return this.review();
        const doc = ed.source;
        U.ask(this.win,'删除这条任务？','“' + ed.task.text.slice(0,120) +
            '”及其备注、步骤和关联路径将从清单移除。原文件保留，删除前会备份清单。' +
            (ed.dirty?' 未保存的修改也会放弃。':''),
        [[1,'删除任务','destructive-action']],id => {
            if (id !== 1 || this.editor !== ed) return;
            try {
                this.write(doc,M.replace(doc,ed.task,null),{backup:'删除前',remove:true,success:'任务已删除，已保留备份'});
            } catch (e) { ed.showError(D.readableError(e)); }
        });
    }

    toggleTask(t) {
        const doc = this.doc;
        this.guard(() => {
            if (!doc.tasks.includes(t)) return;
            try {
                this.write(doc,M.toggle(doc,t),{preserve:this.editor?.task !== t,
                    undo:t.isCompleted?'已恢复到待办':'已移至已完成'});
            } catch (e) { this.notice(D.readableError(e)); }
        });
    }

    starTask(t) {
        if (!this.doc.tasks.includes(t)) return;
        if (t.priority && t.priority !== 'A') {
            this.select(t);
            if (this.editor?.task === t) this.editor.priority.grab_focus();
            return;
        }
        const doc = this.doc;
        this.guard(() => {
            try {
                const v = M.fields(t);
                v.priority = t.priority ? '' : 'A';
                this.write(doc,M.replace(doc,t,M.serialize(t,v)),{preserve:this.editor?.task !== t,
                    undo:t.priority ? '已取消重要标记' : '已标为重要'});
            } catch (err) { this.notice(D.readableError(err)); }
        });
    }

    reorder(source,target,after) {
        if (this.editor?.dirty || this.busy || this.f.sort !== 'manual' ||
            !this.doc.tasks.includes(source) || !this.doc.tasks.includes(target) || source === target) return;
        try {
            const change = M.move(this.doc,source.originalIndex,target.originalIndex,after);
            if (change.text !== this.doc.text)
                this.write(this.doc,change,{move:true, undo:'已移动任务',undoIndex:source.originalIndex});
        } catch (e) { this.notice(D.readableError(e)); }
    }

    review() {
        const ed = this.editor;
        if (!this.conflict || !ed?.task) return;
        const doc = this.doc;
        const {win,body} = U.dialog(this.win,'核对外部修改',600,590);
        const latest = doc.tasks[ed.task.originalIndex];
        let draft, reason;
        try { draft = M.serialize(ed.task,ed.values()); }
        catch (e) { reason = D.readableError(e); }
        add(body,U.wrapped('其他程序已更改清单。该行可能已移动，确认前不会覆盖任何任务。'),
            label('当前清单中原位置的内容','section'),U.preview(latest?.source || '（此位置已没有任务）').scroll,
            label('你的草稿','section'),U.preview(draft || reason).scroll);
        const copy = button('草稿另存为新任务',() => {
            if (!draft || doc !== this.doc || this.editor !== ed) {
                win.close(); this.notice('清单已变化，请重新核对。'); return;
            }
            try {
                const change = M.replace(doc,null,draft.replace(/^x /,''));
                win.close();
                this.conflict = false;
                this.write(doc,change,{newTask:true,success:'草稿已另存，外部修改已保留'}).then(ok => {
                    if (!ok && this.editor === ed) { this.conflict = true; this.updateBanner(); }
                });
            } catch (e) { this.notice(D.readableError(e)); }
        }, 'suggested-action primary');
        copy.sensitive = !!draft;
        const use = button('放弃草稿并加载',() => {
            win.close();
            this.guard(() => this.setEditor(this.doc.tasks[ed.task.originalIndex]));
        },'flat danger');
        add(body,add(row(6),use,spacer(),button('返回编辑',() => win.close()),copy));
        win.present();
    }

    history() {
        if (this.busy || !this.file?.loaded || this.issue) { this.notice('请先正确读取清单。'); return; }
        const file = this.file;
        const {win,body} = U.dialog(this.win,'备份与恢复',620,530);
        const top = row(8);
        const choose = U.named(new Gtk.ComboBoxText({hexpand:true}),'可用备份');
        const info = U.wrapped('','small quiet');
        const preview = U.preview('');
        let base, text, generation = 0, closed = false;
        const create = button('立即备份',async () => {
            create.sensitive = false;
            try {
                const name = await file.backup();
                if (!closed) populate(name);
            } catch (e) { if (!closed) info.label = D.readableError(e); }
            finally { if (!closed) create.sensitive = true; }
        },'suggested-action primary');
        const restore = button('恢复所选备份…',() => {
            if (this.doc !== base || this.file !== file || this.editor?.dirty || !this.file?.loaded || this.issue) {
                info.label = '清单或草稿有更新，请先保存并重新核对差异。';
                return;
            }
            const selected = text;
            const before = base;
            U.ask(win,'用所选备份恢复清单？','恢复前会先备份当前清单。继续后，独立窗口和小窗都会显示恢复后的任务。',
                [[1,'备份并恢复','destructive-action']],id => {
                    if (id !== 1) return;
                    if (before !== this.doc || file !== this.file) {
                        info.label = '预览后文件有更新，请重新核对。'; return;
                    }
                    win.close();
                    this.write(before,{text:selected,index:null},{backup:'恢复前',restore:true,success:'已恢复清单，操作前的内容已备份'});
                });
        });
        restore.sensitive = false;
        choose.connect('changed',async () => {
            const name = choose.active_id;
            const gen = ++generation;
            restore.sensitive = false;
            if (!name) return;
            base = this.doc;
            try {
                const value = await file.preview(name);
                if (gen !== generation || closed) return;
                text = value;
                preview.view.buffer.text = D.diff(base.text,text);
                restore.sensitive = text !== base.text && !this.editor?.dirty;
                info.label = this.editor?.dirty ? '有未保存草稿。本次只备份磁盘清单，恢复前请先处理草稿。' :
                    '预览当前清单与备份的差异。资料文件本身不包含在备份中。';
            } catch (e) { if (!closed) info.label = D.readableError(e); }
        });
        const populate = selected => {
            try {
                choose.remove_all();
                const backups = file.backups();
                for (const name of backups) choose.append(name,D.backupLabel(name));
                if (backups.length) choose.active_id = selected || backups[0];
                else {
                    info.label = '本清单还没有备份。';
                    preview.view.buffer.text = '点「立即备份」保存当前磁盘上的清单。';
                }
            } catch (e) { info.label = D.readableError(e); }
        };
        add(body,add(top,choose,create),info,preview.scroll,add(row(8),
            button('关闭',() => win.close(),'flat'),spacer(),restore));
        this.backupUI = {win,create,choose,restore,preview,info};
        win.connect('close-request',() => { closed = true; this.backupUI = null; return false; });
        populate();
        win.present();
    }

    info() {
        const {win,body} = U.dialog(this.win,'清单信息',510,360);
        const path = this.file?.path || '';
        const where = U.wrapped(path,'small');
        where.selectable = true;
        const backup = U.wrapped(this.file?.backupDir || '','small');
        backup.selectable = true;
        add(body,label('待办清单 1.3.1','section-title'),
            U.wrapped(this.sample ? '样例模式使用单独的临时目录。' : '使用与桌面小窗相同的本地清单，关闭窗口后应用退出。'),
            label('当前文件','section'),where,label('本地备份目录','section'),backup,
            U.wrapped('Ctrl + N 新建　Ctrl + F 搜索　Ctrl + S 保存　Esc 返回','small quiet'),
            button('关闭', () => win.close(),'flat'));
        win.present();
    }
};
