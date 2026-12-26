// SPDX-License-Identifier: GPL-3.0-only
// Only the GNOME extension sends notifications, even while the app is open.
const {GLib} = imports.gi;
const minute = 60000;

function events(T,tasks,path,now,delivered) {
    const due = [];
    let next = Infinity;
    const ordinal = new Map();
    for (const task of tasks) {
        if (task.reminder == null) continue;
        const at = T.reminderAt(task.plan,task.reminder);
        if (!at) continue;
        const time = at.getTime();
        const expires = time + (task.reminder + 1) * minute;
        if (expires <= now) continue;
        if (time > now) {
            if (!task.isCompleted) next = Math.min(next,time);
            continue;
        }
        // Keep simultaneous identical tasks separate and survive sorting.
        const name = JSON.stringify([path,task.text,task.plan,task.reminder]);
        const count = ordinal.get(name) || 0;
        ordinal.set(name,count+1);
        if (task.isCompleted) continue;
        const id = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256,name+':'+count,-1);
        if (!delivered[id]) due.push({id,expires,task,time});
    }
    return {next,due};
}

var ReminderClock = class ReminderClock {
    constructor(todo,File,notify) {
        this._todo = todo;
        this._File = File;
        this._notify = notify;
        this._timer = 0;
        this._generation = 0;
        this._delivered = Object.create(null);
        this._path = GLib.build_filenamev([GLib.get_user_state_dir(),'todo-desk','reminders.json']);
        if (GLib.file_test(this._path,GLib.FileTest.IS_REGULAR)) {
            try {
                const past = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(this._path)[1]));
                for (const [id,time] of Object.entries(past))
                    if (/^[a-f0-9]{64}$/.test(id) && Number.isFinite(time) && time > Date.now())
                        this._delivered[id] = time;
            } catch (_) { log('[TodoWidget42] Could not read the reminder cache.'); }
        }
    }

    _record() {
        // No task title, note, project or file path is written to this cache.
        for (const id of Object.keys(this._delivered))
            if (this._delivered[id] <= Date.now()) delete this._delivered[id];
        try {
            GLib.mkdir_with_parents(GLib.path_get_dirname(this._path),0o700);
            GLib.file_set_contents(this._path,JSON.stringify(this._delivered));
        } catch (_) { log('[TodoWidget42] Could not persist reminder delivery.'); }
    }

    stop() {
        this._generation++;
        if (this._timer) GLib.source_remove(this._timer);
        this._timer = 0;
        this._tasks = [];
    }

    // Use all tasks, including those outside the widget's selected project
    // and its rendering limit. Never notify from an optimistic write.
    watch(path,tasks) {
        this.stop();
        this._file = path;
        this._tasks = tasks.filter(t=>t.reminder != null);
        if (this._tasks.length) this._schedule(false);
    }

    _after(ms,action) {
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT,ms,() => {
            this._timer = 0;
            action();
            return GLib.SOURCE_REMOVE;
        });
    }

    _schedule(confirmed) {
        const now = Date.now();
        const {next,due} = events(this._todo,this._tasks,this._file,now,this._delivered);
        if (due.length) {
            if (!confirmed) {
                this._after(120,() => this.refresh());
                return;
            }
            if (!this._notify(due.map(e=>e.task))) {
                this._after(5000,() => this.refresh());
                return;
            }
            for (const entry of due) this._delivered[entry.id] = entry.expires;
            this._record();
        }
        if (Number.isFinite(next)) {
            // Recompute local wall time after clock changes or resume.
            const wait = next - now;
            this._after(Math.min(wait,minute),() => {
                if (Date.now() >= next || wait <= minute) this.refresh();
                else this._schedule(false);
            });
        }
    }

    // Recheck the committed file at delivery, including while a local draft
    // keeps the widget's on-screen list frozen. A completed or removed task
    // must not notify, even if the file monitor has not yet delivered an event.
    async refresh() {
        if (!this._file) return;
        this.stop();
        const revision = this._generation;
        const file = new this._File(this._file);
        try {
            await file.read();
            if (revision !== this._generation) return;
            const blocks = this._todo.splitTodoBlocks(file.text.split('\n'));
            this._tasks = this._todo.parseTodoTasks(blocks).filter(t=>t.reminder != null);
            this._schedule(true);
        } catch (_) {
            if (revision === this._generation) this._after(15000,() => this.refresh());
        }
    }
};
