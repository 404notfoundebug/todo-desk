// SPDX-License-Identifier: GPL-3.0-only
// Shared Gio.TaskFile implementation with the GNOME Shell extension.
const {Gio, GLib} = imports.gi;
const Storage = imports.storage;
const M = imports.model;
const join = (...parts) => GLib.build_filenamev(parts);
const schemaId = 'org.gnome.shell.extensions.todowidget42';
const priority = GLib.PRIORITY_DEFAULT;

function settings(root) {
    const source = Gio.SettingsSchemaSource.new_from_directory(join(root, 'widget', 'schemas'),
        Gio.SettingsSchemaSource.get_default(), false);
    const schema = source.lookup(schemaId, false);
    M.check(schema, '小窗设置定义缺失，请检查安装包。');
    return new Gio.Settings({settings_schema: schema});
}

function expand(value) {
    return value.startsWith('~/') ? GLib.get_home_dir() + value.slice(1) : value;
}

function missingFile(error) {
    return error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND);
}

function readableError(error) {
    const code = Gio.IOErrorEnum;
    if (error.matches?.(code, code.PERMISSION_DENIED)) return '没有访问权限，请检查文件或所在目录。';
    if (error.matches?.(code, code.WRONG_ETAG) || /File changed outside/.test(error.message))
        return '清单已在别处更新。这次没有覆盖文件，请核对最新内容。';
    if (/2 MiB/.test(error.message)) return '清单超过小窗支持的 2 MiB 上限。';
    if (/UTF-8|decode|decoding|regular text file/i.test(error.message))
        return '请选择本地 UTF-8 文本清单，文件大小不超过 2 MiB。';
    if (missingFile(error)) return '找不到文件，请检查路径。';
    return error.message || String(error);
}

var DeskFile = class DeskFile {
    constructor(path, sample = false) {
        this.path = expand(path);
        M.check(GLib.path_is_absolute(this.path) && !this.path.endsWith('/'), '请在小窗设置中选择本地清单。');
        this.store = new Storage.TaskFile(this.path);
        this.exists = false;
        this.loaded = false;
        this.text = '';
        const key = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, this.path, -1);
        const base = sample ? GLib.path_get_dirname(this.path) : GLib.get_user_state_dir();
        this.backupDir = join(base, 'todo-desk', 'backups', key);
    }

    async read() {
        try {
            await this.store.read();
            if (this.store.text === null || this.store.pending) return false;
            const changed = !this.loaded || !this.exists || this.text !== this.store.text;
            this.loaded = true;
            this.exists = true;
            this.text = this.store.text;
            return changed;
        } catch (error) {
            if (!missingFile(error)) throw error;
            M.check(!this.exists, '清单已被移走或删除。找回文件后重新加载，当前内容已保留。');
            const changed = !this.loaded;
            this.loaded = true;
            return changed;
        }
    }

    async write(snapshot, next) {
        M.check(this.loaded && snapshot === this.text, '清单已变化，请核对最新内容。');
        if (snapshot === next) return;
        M.check(new TextEncoder().encode(next).length <= 2 * 1024 * 1024, '清单超过 2 MiB 上限。');
        if (!this.exists) {
            await this.store.read(true);
            M.check(this.store.text === '', '其他程序已建立了清单，请先核对。');
        }
        M.check(snapshot === this.store.text, '清单已变动，请核对最新内容。');
        M.check(await this.store.save(next), '写入失败，请检查文件。');
        this.exists = true;
        this.text = next;
    }

    watch(onChange) {
        try {
            this.monitor = this.store.file.monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
            this.monitor.connect('changed', () => onChange());
        } catch (_) { /* polling also covers missing parents and remounts */ }
    }

    close() {
        this.monitor?.cancel();
        this.monitor = null;
    }

    async backup(kind = '手动备份') {
        M.check(this.loaded, '请先成功读取一份清单。');
        const now = GLib.DateTime.new_now_local();
        const name = now.format('%Y-%m-%d_%H-%M-%S-%f') + '_' + kind + '.txt';
        const path = join(this.backupDir, name);
        const original = (this.store._bom ? '\uFEFF' : '') + this.text.replace(/\n/g, this.store._eol);
        const bytes = new TextEncoder().encode(original);
        M.check(GLib.mkdir_with_parents(this.backupDir, 0o700) === 0, '无法创建本地备份目录。');
        const file = Gio.File.new_for_path(path);
        const [ok] = await Storage.asyncCall(file, 'replace_contents_bytes_async', 'replace_contents_finish',
            GLib.Bytes.new(bytes), null, false, Gio.FileCreateFlags.PRIVATE, null);
        M.check(ok, '备份没有写入。');
        return name;
    }

    backups() {
        const dir = Gio.File.new_for_path(this.backupDir);
        if (!dir.query_exists(null)) return [];
        const list = dir.enumerate_children('standard::name,standard::type',
            Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        const result = [];
        try {
            let info;
            while ((info = list.next_file(null))) {
                if (info.get_file_type() === Gio.FileType.REGULAR &&
                    /^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d-\d{6}_.+\.txt$/.test(info.get_name()))
                    result.push(info.get_name());
            }
        } finally {
            list.close(null);
        }
        return result.sort().reverse();
    }

    async preview(name) {
        M.check(this.backups().includes(name), '找不到这份备份，请重新选择。');
        const file = new Storage.TaskFile(join(this.backupDir, name));
        await file.read();
        return file.text;
    }
};

function backupLabel(name) {
    return name.replace(/^(\d{4}-\d\d-\d\d)_(\d\d)-(\d\d)-(\d\d)-\d{6}_(.+)\.txt$/, '$1   $2:$3:$4    $5');
}

function diff(current, next) {
    if (current === next) return '两份清单完全相同。';
    const a = current.split('\n'), b = next.split('\n');
    const count = lines => imports.todo.splitTodoBlocks(lines).length;
    let start = 0, end = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    while (end < a.length - start && end < b.length - start &&
        a[a.length - end - 1] === b[b.length - end - 1]) end++;
    const part = (lines, prefix) => lines.slice(start, lines.length - end)
        .map(line => prefix + line).join('\n');
    return '当前 ' + count(a) + ' 条任务，恢复后 ' + count(b) + ' 条\n' +
        '首处差异在第 ' + (start + 1) + ' 行，相同的开头和结尾已省略。\n\n' +
        '− 当前区段\n' + (part(a, '− ') || '（空）') + '\n\n＋ 恢复后的区段\n' + (part(b, '＋ ') || '（空）');
}

// No shell, interpreters or command expansion. Only the user's explicit click
// hands a document URI to an associated viewer. Never execute a local file.
async function destination(target) {
    if (M.linkType(target) === 'web') return {uri: target, web: true};
    const file = Gio.File.new_for_path(expand(target));
    const info = await Storage.asyncCall(file, 'query_info_async', 'query_info_finish',
        'standard::type,standard::content-type,access::can-execute,access::can-read,unix::mode',
        Gio.FileQueryInfoFlags.NONE, priority, null);
    const type = info.get_file_type();
    M.check(type === Gio.FileType.REGULAR || type === Gio.FileType.DIRECTORY,
        '只能打开普通文档或文件夹。');
    const mime = info.get_content_type() || '';
    if (type === Gio.FileType.REGULAR) {
        M.check(!(info.get_attribute_uint32('unix::mode') & 0o111) &&
            !info.get_attribute_boolean('access::can-execute') &&
            !/executable|sharedlib|desktop|shellscript|dos-program|shortcut/i.test(mime) &&
            !/\.(desktop|exe|appimage|sh|bat|cmd|com|lnk|url|run|jar)$/i.test(target),
        '可执行文件只保存关联。请在文件管理器中查看它。');
    }
    return {uri: file.get_uri(), web: false, mime};
}

async function openLink(target, context) {
    const result = await destination(target);
    if (result.web) {
        await new Promise((resolve, reject) => Gio.AppInfo.launch_default_for_uri_async(result.uri,
            context, null, (_, res) => {
                try { resolve(Gio.AppInfo.launch_default_for_uri_finish(res)); }
                catch (error) { reject(error); }
            }));
    } else {
        const viewer = Gio.AppInfo.get_default_for_type(result.mime, false);
        M.check(viewer, '没有关联的查看器，可先打开该文件所在的目录。');
        await Storage.asyncCall(viewer, 'launch_uris_async', 'launch_uris_finish',
            [result.uri], context, null);
    }
}
