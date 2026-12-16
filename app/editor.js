// SPDX-License-Identifier: GPL-3.0-only
const {Gio, GLib, Gtk, Gdk} = imports.gi;
const M = imports.model;
const D = imports.data;
const T = imports.todo;
const U = imports.ui;
const {row, column, label, icon, button, add, pad, style, input, spacer, clipped, pic, named} = U;

var Editor = class Editor {
    constructor(host, task, preset) {
        this.host = host;
        this.task = task;
        this.source = host.doc;
        this.initial = task ? M.fields(task) : {...M.fields(null), ...preset};
        this.editing = true;
        this.stepRows = [];
        this.linkRows = [];
        this.revision = 0;
        this.dirty = false;
        this.modified = () => {
            if (this.editing) return;
            this.revision++;
            this.dirty = true;
            this.save.sensitive = true;
            this.indicator.label = '未保存';
            this.error.visible = false;
            this.syncActions();
        };
        const d = this.initial;
        const container = this.container = column(0, 'detail');
        container.width_request = 346;
        const header = pad(row(6),17,13,9);
        const back = icon('window-close-symbolic', '收起详情', () => host.closeDetail(), 'flat small-button');
        const heading = task ? (task.isCompleted ? '已完成任务' : '任务详情') : '新建任务';
        this.indicator = label('', 'small quiet');
        add(header,label(heading,'section-title',true),this.indicator,back);
        const content = pad(column(11),18,2,16);
        this.scroll = U.scroller(content);
        this.title = named(input('任务标题',d.title), '任务标题');
        style(this.title, 'title-entry');
        this.title.connect('changed', this.modified);
        this.title.connect('activate', () => host.saveEditor(this));
        if (d.title) this.title.tooltip_text = d.title;
        const projectRow = row(8);
        this.project = named(input('未分类，多个项目用空格分开',d.tags.join(' ')), '项目，例如 #开发 #测试');
        this.project.connect('changed', this.modified);
        const chooseProject = U.popup('pan-down-symbolic','添加已有项目', '');
        const tags = column(2);
        const tagScroll = U.scroller(tags);
        tagScroll.max_content_height = 240;
        tagScroll.min_content_width = 180;
        tagScroll.propagate_natural_height = true;
        chooseProject.popover.set_child(tagScroll);
        chooseProject.popover.connect('show', () => {
            U.clear(tags);
            for (const name of host.projects) {
                const b = button('', () => {
                    chooseProject.popdown();
                    this.project.text = (this.project.text.trim() + ' #' + name).trim();
                },'flat');
                b.set_child(clipped('#' + name));
                tags.append(b);
            }
            tags.append(button('清空项目', () => {this.project.text = ''; chooseProject.popdown();}, 'flat'));
        });
        add(projectRow,label('项目','field-name'),add(row(0,'linked'),this.project,chooseProject));
        add(content,this.title,projectRow,U.line());

        const planHead = row(4);
        this.planState = label('', 'small');
        this.clearPlan = button('清空', () => this.setPlan(null),'flat small-button','清除计划日期与时刻');
        add(planHead,pic('preferences-system-time-symbolic',15,'brand'),label('计划开始','section',true),
            this.planState,this.clearPlan);
        this.date = U.dateField('计划日期',d.plan?.date || '',this.modified,
            key => this.chooseDay(key), '选择日期');
        this.time = named(input('时:分',d.plan?.time || '',6,false), '时刻可留空，如 14:30 或 1430');
        this.time.connect('changed', () => {
            if (!this.editing && !this.date.entry.text && this.time.text.trim())
                this.date.entry.text = T.localDateKey();
            this.modified();
        });
        this.time.connect('activate', () => host.saveEditor(this));
        const planRow = add(row(8), this.date.group,this.time);
        const quick = row(5,'quick-row');
        quick.homogeneous = true;
        this.later = button('+30 分钟', () => this.shift('later'),'quick','从原计划时刻推迟 30 分钟');
        this.tomorrow = button('明天', () => this.shift('tomorrow'),'quick','保留时刻，改到明天');
        this.monday = button('下周一', () => this.shift('monday'),'quick','保留时刻，改到下周一');
        add(quick,this.later,this.tomorrow,this.monday);
        const due = column(5), priority = column(5);
        this.due = U.dateField('截止日期',d.due,this.modified,null,'无截止日期');
        this.priority = U.combo(U.priorityOptions(),d.priority,'优先级');
        this.priority.connect('changed',this.modified);
        this.dueTitle = label('截止日期','field-name',true);
        add(due,this.dueTitle,this.due.group);
        add(priority,label('优先级','field-name'),this.priority);
        add(content, add(column(5),planHead,planRow,quick),add(row(8),due,priority),U.line());
        this.stepsBox = column(4);
        this.stepLabel = label('', 'small brand');
        const addStep = icon('list-add-symbolic','添加步骤', () => this.addStep({done:false,text:''},true), 'flat small-button');
        this.progress = style(new Gtk.ProgressBar(),'step-meter');
        const head = add(row(7),pic('view-list-ordered-symbolic',15,'brand'),label('步骤','section'),this.stepLabel,spacer(),addStep);
        add(content,add(column(5),head,this.progress,this.stepsBox));
        for (const s of d.steps) this.addStep(s,false);
        this.updateSteps();

        const notes = column(6);
        this.note = named(style(new Gtk.TextView({wrap_mode:Gtk.WrapMode.WORD_CHAR,
            top_margin:8,bottom_margin:8,left_margin:9,right_margin:9,pixels_below_lines:2,
            accepts_tab:false}), 'note-entry'),'多行备注');
        this.note.buffer.text = d.note;
        this.note.buffer.connect('changed',this.modified);
        const noteScroll = U.scroller(this.note,'note-frame');
        noteScroll.min_content_height = 63;
        noteScroll.max_content_height = 155;
        noteScroll.vexpand = false;
        noteScroll.propagate_natural_height = true;
        add(notes,add(row(7),pic('document-edit-symbolic',15,'brand'),label('备注','section')),noteScroll);

        this.linksBox = column(5);
        const lh = add(row(4),pic('insert-link-symbolic',15,'brand'),label('关联资料','section',true),
            icon('document-open-symbolic','选择本地文件', () => this.pickFile(false),'flat small-button'),
            icon('folder-open-symbolic','选择文件夹', () => this.pickFile(true),'flat small-button'),
            icon('list-add-symbolic','添加路径或网页链接', () => this.addLink('',true),'flat small-button'));
        add(content,U.line(),add(column(5),lh,this.linksBox),U.line(),notes);
        for (const target of d.links) this.addLink(target,false);

        const footer = pad(row(6),15,10);
        this.save = button(task ? '保存修改' : '添加任务', () => host.saveEditor(this),
            'suggested-action primary','保存  Ctrl + S');
        this.save.sensitive = !task;
        this.remove = icon('edit-delete-symbolic','删除这条任务',() => host.removeTask(this),'flat danger');
        this.remove.visible = !!task;
        this.discard = button(task ? '还原' : '取消', () => host.revertEditor(this),'flat');
        add(footer,this.remove,spacer(),this.discard,this.save);
        this.error = pad(U.wrapped('','error small'),16,4);
        this.error.visible = false;
        add(container,header,this.scroll,this.error,U.line(),footer);
        this.editing = false;
        this.syncActions();
    }

    showError(text) {
        this.error.label = text;
        this.error.visible = true;
    }

    syncActions() {
        const date = this.date.entry.text, time = T.normalizePlanTime(this.time.text);
        this.later.sensitive = !!(time && T.dateFromKey(date));
        this.clearPlan.sensitive = !!(date || this.time.text);
        const past = T.dateFromKey(date) && M.past({plan:{date,time:time || ''}},new Date());
        this.planState.label = this.task?.isCompleted ? '' : past ? '已过计划' :
            date && !time ? '只设日期' : '';
        U.toggle(this.planState,'late-plan',past);
        const due = M.dueKey(this.due.entry.text);
        const overdue = !this.task?.isCompleted && due && due < T.localDateKey();
        this.dueTitle.label = overdue ? '截止日期 · 已逾期' : '截止日期';
        U.toggle(this.dueTitle,'danger',overdue);
        this.discard.sensitive = !this.task || this.dirty;
    }

    setPlan(plan) {
        this.editing = true;
        this.date.entry.text = plan?.date || '';
        this.time.text = plan?.time || '';
        this.editing = false;
        this.modified();
    }

    chooseDay(key) {
        if (!key) {
            this.setPlan(null);
            return;
        }
        if (!T.dateFromKey(this.date.entry.text) && this.date.entry.text.trim()) {
            this.date.entry.text = key;
            return;
        }
        this.shift(key);
    }

    shift(action) {
        try {
            const prev = M.planFrom(this.date.entry.text,this.time.text);
            const next = M.reschedule(prev,action);
            if (M.eq(prev,next)) return;
            const immediate = this.task && !this.dirty;
            this.setPlan(next);
            if (immediate) this.host.saveEditor(this, 'plan');
            else {
                const version = this.revision;
                this.host.notice('已更新草稿中的计划', '撤销', () => {
                    if (this.host.editor === this && version === this.revision) this.setPlan(prev);
                    else this.host.notice('草稿已变化，本次未撤销。');
                });
            }
        } catch (err) {
            this.showError(D.readableError(err));
        }
    }

    addStep(data, focus) {
        const item = row(5,'step-line');
        const check = named(new Gtk.CheckButton({active:data.done}), '完成此步骤');
        const entry = named(input('填写步骤，回车继续添加',data.text),'步骤内容');
        style(entry,'sub-entry');
        U.toggle(entry,'checked',data.done);
        const controls = {check,entry,item,existing:!focus};
        const remove = icon('window-close-symbolic','移除步骤', () => {
            this.stepsBox.remove(item);
            this.stepRows.splice(this.stepRows.indexOf(controls),1);
            this.updateSteps();
            this.modified();
        },'flat tiny');
        add(item,check,entry,remove);
        this.stepRows.push(controls);
        this.stepsBox.append(item);
        check.connect('toggled', () => {
            const saveNow = !!this.task && !this.dirty;
            U.toggle(entry,'checked',check.active);
            this.updateSteps();
            this.modified();
            if (saveNow) this.host.saveEditor(this,'step');
        });
        entry.connect('changed',this.modified);
        entry.connect('activate', () => {
            if (entry.text.trim()) this.addStep({done:false,text:''},true);
        });
        if (focus) {
            this.updateSteps();
            this.modified();
            entry.grab_focus();
        }
    }

    updateSteps() {
        const count = this.stepRows.length;
        const done = this.stepRows.filter(s => s.check.active).length;
        this.stepLabel.label = count ? done + ' / ' + count : '';
        this.progress.visible = count > 0;
        this.progress.fraction = count ? done / count : 0;
        this.stepsBox.visible = count > 0;
    }

    pickFile(folder, field = null) {
        const chooser = Gtk.FileChooserNative.new(folder ? '关联文件夹' : '关联本地文件',
            this.host.win,folder ? Gtk.FileChooserAction.SELECT_FOLDER : Gtk.FileChooserAction.OPEN,
            '关联','取消');
        chooser.modal = true;
        chooser.connect('response', (_, id) => {
            const file = id === Gtk.ResponseType.ACCEPT ? chooser.get_file() : null;
            if (file && this.host.editor === this) {
                const path = file.get_path();
                if (!path || !file.is_native()) this.showError('请使用本地文件或目录。');
                else if (field) field.text = path;
                else this.addLink(path,true);
            }
            chooser.set_transient_for(null);
            chooser.destroy();
            this.chooser = null;
        });
        this.chooser = chooser;
        chooser.show();
    }

    addLink(value, focus) {
        const item = row(4,'link-line');
        const entry = named(style(input('文件路径或 https://…',value),'sub-entry'),value || '本地绝对路径或网页');
        const controls = {entry,item};
        const openTarget = async () => {
            try {
                const context = this.host.win.get_display().get_app_launch_context();
                await D.openLink(entry.text.trim(),context);
                this.error.visible = false;
            } catch (err) {
                this.showError(D.missingFile(err) ? '找不到资料。可编辑路径，或点左侧按钮重新关联。' : D.readableError(err));
            }
        };
        const open = icon('go-next-symbolic','打开资料',openTarget,'flat tiny brand');
        const display = button('',openTarget,'flat link-text');
        const caption = clipped('','brand');
        display.set_child(caption);
        display.hexpand = true;
        const showLink = () => {
            const path = entry.text.trim();
            const web = /^https?:\/\//i.test(path);
            caption.label = web ? path.replace(/^https?:\/\//i,'') : GLib.path_get_basename(path || '/');
            caption.tooltip_text = null;
            display.tooltip_text = path;
            entry.visible = !path;
            display.visible = !!path;
        };
        const edit = icon('document-edit-symbolic','编辑路径或网址', () => {
            display.visible = false;
            entry.visible = true;
            entry.grab_focus();
            entry.set_position(-1);
        },'flat tiny');
        const menu = U.popup('insert-link-symbolic','重新关联本地文件或目录','flat tiny');
        menu.popover.set_child(add(column(3),
            button('更换文件', () => {menu.popdown(); this.pickFile(false,entry);},'flat'),
            button('更换文件夹', () => {menu.popdown(); this.pickFile(true,entry);},'flat')));
        const remove = icon('window-close-symbolic','解除关联，保留原文件', () => {
            this.linksBox.remove(item);
            this.linkRows.splice(this.linkRows.indexOf(controls),1);
            this.modified();
        },'flat tiny');
        entry.connect('changed', () => {
            entry.tooltip_text = entry.text;
            if (!entry.visible) showLink();
            this.modified();
        });
        entry.connect('activate', () => this.host.saveEditor(this));
        if (value) entry.set_position(-1);
        add(item,menu,display,entry,edit,open,remove);
        showLink();
        this.linkRows.push(controls);
        this.linksBox.append(item);
        if (focus) {
            this.modified();
            if (entry.visible) entry.grab_focus();
            else display.grab_focus();
        }
    }

    values() {
        return {
            title:this.title.text, tags:this.project.text, plan:M.planFrom(this.date.entry.text,this.time.text),
            priority:this.priority.get_active_id() || '', due:this.due.entry.text,
            note:this.note.buffer.text,
            steps:this.stepRows.filter(s => s.entry.text.trim() || s.check.active || s.existing)
                .map(s => ({done:s.check.active,text:s.entry.text})),
            links:this.linkRows.map(l => l.entry.text),
        };
    }
};
