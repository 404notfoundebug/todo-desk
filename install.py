#!/usr/bin/python3
"""Install Todo Desk and its matching widget for the current user only."""
# SPDX-License-Identifier: GPL-3.0-only
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parent
DATA = Path(os.environ.get('XDG_DATA_HOME') or Path.home() / '.local/share')
STATE = Path(os.environ.get('XDG_STATE_HOME') or Path.home() / '.local/state')
UUID = 'todo-widget-42@local'
APP = 'io.local.TodoDesk'
HISTORY = STATE / 'todo-desk/install-history'
DEST = {
    'app': DATA / 'todo-desk',
    'widget': DATA / 'gnome-shell/extensions' / UUID,
    'icon': DATA / 'icons/hicolor/scalable/apps' / (APP + '.svg'),
    'desktop': DATA / 'applications' / (APP + '.desktop'),
}

def digest(path):
    if path.is_symlink():
        raise RuntimeError(f'目标是符号链接，已停止操作。请检查 {path}')
    if not path.exists():
        return None
    def checksum(p):
        if p.is_symlink() or not p.is_file():
            raise RuntimeError(f'无法备份特殊文件 {p}')
        return hashlib.sha256(p.read_bytes()).hexdigest()
    if path.is_file():
        return checksum(path)
    out = {}
    for p in sorted(path.rglob('*')):
        if p.is_symlink():
            raise RuntimeError(f'请先核对链接 {p}')
        if not p.is_dir():
            out[str(p.relative_to(path))] = checksum(p)
    return out

def copy(src, dst):
    if src.is_dir():
        shutil.copytree(src, dst)
    else:
        shutil.copy2(src, dst)

def build(tmp):
    if not Path('/usr/bin/gjs').exists() or not shutil.which('glib-compile-schemas'):
        raise RuntimeError('需要系统的 gjs 和 glib-compile-schemas。')
    subprocess.run(['/usr/bin/gjs', '-c',
        "imports.gi.versions.Gtk='4.0';imports.gi.versions.Adw='1';"
        "const {Gtk,Adw}=imports.gi; if(Gtk.get_minor_version()<6 || Adw.get_minor_version()<1) "
        "throw new Error('需要 GTK 4.6 和 libadwaita 1.1 或更高版本');"], check=True)
    todo = tmp / 'app'
    todo.mkdir()
    copy(ROOT / 'app', todo / 'app')
    copy(ROOT / 'widget', tmp / 'widget')
    copy(ROOT / 'THIRD_PARTY_NOTICES.md', tmp / 'widget' / 'THIRD_PARTY_NOTICES.md')
    (todo / 'app/main.js').chmod(0o755)
    subprocess.run(['glib-compile-schemas','--strict',str(tmp/'widget/schemas')],check=True)
    lib = todo / 'widget'
    lib.mkdir()
    for name in ('storage.js','todo.js','legal.js','schemas','LICENSE','THIRD_PARTY_NOTICES.md'):
        copy(tmp/'widget'/name,lib/name)
    copy(todo/'app'/(APP+'.svg'), tmp/'icon')
    launcher = str(DEST['app'] / 'app/main.js')
    if any(c in launcher for c in '\r\n'):
        raise RuntimeError('安装目录含换行符。')
    quoted = launcher.replace('\\','\\\\\\\\').replace('"','\\\\"').replace('$','\\\\$').replace('`','\\\\`').replace('%','%%')
    desktop = tmp / (APP + '.desktop')
    desktop.write_text(
        '[Desktop Entry]\nType=Application\nName=待办清单\nName[en]=Todo Desk\n'
        'Comment=查看待办、计划时间与项目\n'
        f'Exec=/usr/bin/gjs "{quoted}"\n'
        f'Icon={APP}\nTerminal=false\nCategories=Office;ProjectManagement;GTK;\n'
        f'StartupWMClass={APP}\nStartupNotify=true\n'
        'Keywords=Todo;Tasks;待办;清单;计划;任务;\n',encoding='utf-8')
    if shutil.which('desktop-file-validate'):
        subprocess.run(['desktop-file-validate',str(desktop)],check=True)
    desktop.rename(tmp/'desktop')

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--undo',action='store_true',help='恢复最近一次安装前的程序文件')
    mode.add_argument('--app-only',action='store_true',help='只更新独立应用、图标和启动器，保留现有桌面小窗')
    args = parser.parse_args()
    if os.geteuid() == 0:
        raise RuntimeError('请使用自己的桌面账号安装，无需 sudo。')
    if not (DATA.is_absolute() and STATE.is_absolute()):
        raise RuntimeError('XDG 目录必须使用绝对路径。')
    os.umask(0o077)
    HISTORY.mkdir(parents=True,exist_ok=True)
    DATA.mkdir(parents=True,exist_ok=True)
    pointer = HISTORY/'latest'
    with tempfile.TemporaryDirectory(prefix='.todo-desk-stage-',dir=DATA) as stage:
        tmp = Path(stage)
        old = {name:digest(dst) for name,dst in DEST.items()}
        if args.undo:
            if not pointer.is_file():
                raise RuntimeError('没有可回退的版本。')
            name = pointer.read_text().strip()
            if not name.isdigit():
                raise RuntimeError('安装记录无效。')
            saved = HISTORY/name
            manifest = json.loads((saved/'manifest.json').read_text())
            if old != manifest['after']:
                raise RuntimeError('安装后程序文件有变化，为保护手动修改已停止。')
            for key in DEST:
                if digest(saved/key) != manifest['before'][key]:
                    raise RuntimeError('备份校验失败，未回退。')
                if manifest['before'][key] is not None:
                    copy(saved/key,tmp/key)
        else:
            if DEST['app'].exists() and not (DEST['app']/'app/main.js').is_file():
                raise RuntimeError('安装目录内已有其他文件，已停止。')
            build(tmp)
        expected = {k:digest(tmp/k) for k in DEST}
        # Keep a complete rollback manifest compatible with previous installers.
        # The copy in the app is self-contained. Never swap the live extension
        # for an app-only upgrade, even when its bundled files differ.
        if args.app_only:
            expected['widget'] = old['widget']
        if old == expected:
            print('文件已是目标版本，未重复写入。')
            return
        new_record = HISTORY/str(time.time_ns())
        new_record.mkdir()
        for key,dst in DEST.items():
            if old[key] is not None:
                copy(dst,new_record/key)
                if digest(new_record/key) != old[key]:
                    raise RuntimeError('未能完整备份，安装已停止。')
        previous = pointer.read_text().strip() if pointer.is_file() else ''
        record = {'before':old, 'after':expected, 'previous':previous}
        (new_record/'manifest.json').write_text(json.dumps(record,ensure_ascii=False,indent=2))
        moved = []
        try:
            for key,dst in DEST.items():
                if old[key] == expected[key]:
                    continue
                if digest(dst) != old[key]:
                    raise RuntimeError('安装时程序目录发生变化，已停止。')
                dst.parent.mkdir(parents=True,exist_ok=True)
                if dst.exists():
                    dst.rename(tmp/('previous-'+key))
                moved.append(key)
                if expected[key] is not None:
                    (tmp/key).rename(dst)
                if digest(dst) != expected[key]:
                    raise RuntimeError('安装校验失败。')
            target = manifest['previous'] if args.undo else new_record.name
            if target:
                pending = new_record/'next'
                pending.write_text(target)
                pending.replace(pointer)
            elif pointer.exists():
                pointer.unlink()
        except BaseException:
            for key in reversed(moved):
                dst = DEST[key]
                if dst.exists():
                    dst.rename(tmp/('interrupted-'+key))
                if (tmp/('previous-'+key)).exists():
                    (tmp/('previous-'+key)).rename(dst)
            raise
    if args.undo:
        print('程序已回退。')
    elif args.app_only:
        print('待办清单 1.3.1 已安装并校验，桌面小窗未改动。')
    else:
        print('待办清单 1.3.1 和第 4 版小窗已安装并校验。')
    print('程序备份位于', new_record)
    print('清单和设置未改动。请保存草稿后重开应用。')
    if old['widget'] != expected['widget']:
        print('重载 GNOME Shell 或重新登录后，小窗版本更新。')

if __name__ == '__main__':
    try:
        main()
    except (OSError,ValueError,KeyError,RuntimeError,subprocess.CalledProcessError) as e:
        print('操作失败。', e,file=sys.stderr)
        sys.exit(1)
