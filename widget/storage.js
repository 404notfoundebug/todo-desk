// SPDX-License-Identifier: GPL-3.0-only
// Todo Widget v6, GNOME 42 port. Shared desktop writes revised 2026-12-16.
const {Gio, GLib} = imports.gi;

// Use callbacks locally. Promisifying a prototype would also affect other
// GNOME Shell extensions sharing this GJS process.
function asyncCall(object, method, finish, ...args) {
    return new Promise((resolve, reject) => {
        object[method](...args, (source, result) => {
            try {
                resolve(source[finish](result));
            } catch (error) {
                reject(error);
            }
        });
    });
}

const priority = GLib.PRIORITY_DEFAULT;

// Two processes can both pass GIO's etag check before either rename.
// Use an abstract Linux Unix-domain socket name as a short-lived mutex.
// It never listens, connects or transfers data, leaves no files, and the
// kernel releases it even if a writer exits during a save.
async function lockForWrite(file) {
    const key = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256,
        GLib.get_user_name() + '/' + file.get_path(), -1);
    const address = Gio.UnixSocketAddress.new_with_type(
        new TextEncoder().encode('todo-widget-42-' + key), Gio.UnixSocketAddressType.ABSTRACT);
    for (let tries = 0; tries < 40; tries++) {
        const token = Gio.Socket.new(Gio.SocketFamily.UNIX, Gio.SocketType.STREAM, Gio.SocketProtocol.DEFAULT);
        try {
            token.bind(address, false);
            return token;
        } catch (error) {
            token.close();
            if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.ADDRESS_IN_USE))
                throw error;
            await new Promise(resolve => GLib.timeout_add(priority, 25, () => {
                resolve();
                return GLib.SOURCE_REMOVE;
            }));
        }
    }
    throw new Error('另一端仍在保存，请稍后重试。');
}

function checksum(bytes) {
    return GLib.compute_checksum_for_data(GLib.ChecksumType.SHA256, bytes);
}

async function ensureParent(dir) {
    if (!dir)
        return;
    try {
        await asyncCall(dir, 'make_directory_async', 'make_directory_finish', priority, null);
    } catch (error) {
        if (error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
            return;
        const parent = dir.get_parent();
        if (!parent || !error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
            throw error;
        await ensureParent(parent);
        try {
            await asyncCall(dir, 'make_directory_async', 'make_directory_finish', priority, null);
        } catch (retryError) {
            if (!retryError.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
                throw retryError;
        }
    }
}

function fileInfo(file) {
    return asyncCall(file, 'query_info_async', 'query_info_finish',
        'standard::type,standard::size,etag::value', Gio.FileQueryInfoFlags.NONE, priority, null);
}

async function createEmpty(file) {
    await ensureParent(file.get_parent());
    try {
        const stream = await asyncCall(file, 'create_async', 'create_finish',
            Gio.FileCreateFlags.PRIVATE, priority, null);
        await asyncCall(stream, 'close_async', 'close_finish', priority, null);
    } catch (error) {
        if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
            throw error;
    }
}

// Each path has a separate queue. An old read cannot replace newer edits,
// and a queued write can never be redirected to a newly selected file.
var TaskFile = class TaskFile {
    constructor(path) {
        this.file = Gio.File.new_for_path(path);
        this.text = null;
        this._etag = null;
        this._generation = 0;
        this._chain = Promise.resolve();
        this.pending = 0;
        this._bom = false;
        this._eol = '\n';
    }

    async read(create = false) {
        if (this.pending)
            return false;
        const generation = ++this._generation;
        let info;
        try {
            info = await fileInfo(this.file);
        } catch (error) {
            if (!create || !error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                throw error;
            await createEmpty(this.file);
            info = await fileInfo(this.file);
        }
        if (generation !== this._generation)
            return false;
        if (info.get_file_type() !== Gio.FileType.REGULAR)
            throw new Error('Expected a regular text file');
        if (info.get_size() > 2 * 1024 * 1024)
            throw new Error('The file exceeds the 2 MiB desktop widget limit');
        if (this.text !== null && this._etag && info.get_etag() === this._etag)
            return false;
        const [ok, bytes, etag] = await asyncCall(this.file,
            'load_contents_async', 'load_contents_finish', null);
        if (generation !== this._generation)
            return false;
        if (!ok || !etag || bytes.includes(0))
            throw new Error('Expected a local UTF-8 text file');
        const bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
        const raw = new TextDecoder('utf-8', {fatal: true}).decode(bom ? bytes.subarray(3) : bytes);
        const text = raw.replace(/\r\n/g, '\n');
        const changed = this.text !== text;
        this._etag = etag;
        this._checksum = checksum(bytes);
        this._bom = bom;
        this._eol = raw.includes('\r\n') ? '\r\n' : '\n';
        this.text = text;
        return changed;
    }

    save(text) {
        if (this.text === null || !this._etag)
            throw new Error('No current snapshot to edit');
        const raw = (this._bom ? '\uFEFF' : '') + text.replace(/\n/g, this._eol);
        const bytes = new TextEncoder().encode(raw);
        if (bytes.length > 2 * 1024 * 1024)
            throw new Error('The file exceeds the 2 MiB desktop widget limit');
        this._generation++;
        this.text = text;
        this.pending++;
        const attempt = this._chain.then(async () => {
            // A failed write invalidates all later snapshots in this batch.
            if (!this._etag)
                return false;
            const lock = await lockForWrite(this.file);
            try {
                const info = await fileInfo(this.file);
                if (info.get_etag() !== this._etag || info.get_size() > 2 * 1024 * 1024 ||
                    info.get_file_type() !== Gio.FileType.REGULAR)
                    throw new Error('File changed outside Todo Widget');
                // File systems can give two consecutive writes the same mtime.
                const [loaded, current, etag] = await asyncCall(this.file, 'load_contents_async',
                    'load_contents_finish', null);
                if (!loaded || etag !== this._etag || checksum(current) !== this._checksum)
                    throw new Error('File changed outside Todo Widget');
                const [ok, nextEtag] = await asyncCall(this.file, 'replace_contents_bytes_async',
                    'replace_contents_finish', GLib.Bytes.new(bytes), this._etag, false,
                    Gio.FileCreateFlags.PRIVATE, null);
                if (!ok || !nextEtag)
                    throw new Error('File could not be saved');
                this._etag = nextEtag;
                this._checksum = checksum(bytes);
                return true;
            } finally {
                lock.close();
            }
        });
        const result = attempt.catch(error => {
            this._etag = null;
            this.text = null;
            throw error;
        }).finally(() => { this.pending--; });
        this._chain = result.catch(() => false);
        return result;
    }
};
