# SPDX-License-Identifier: GPL-3.0-only
"""Exercise full and app-only installation, idempotence and rollback in isolation."""
from pathlib import Path
import os
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[1]

with tempfile.TemporaryDirectory() as folder:
    home = Path(folder)
    data = home / '.local/share'
    state = home / '.local/state'
    env = dict(os.environ, HOME=folder, XDG_DATA_HOME=str(data), XDG_STATE_HOME=str(state),
               XDG_CONFIG_HOME=str(home/'.config'), XDG_CACHE_HOME=str(home/'.cache'))

    def install(*args):
        subprocess.run([sys.executable, str(root/'install.py'), *args], env=env,
                       check=True, stdout=subprocess.PIPE)

    app = data/'todo-desk/app'
    widget = data/'gnome-shell/extensions/todo-widget-42@local'
    history = state/'todo-desk/install-history/latest'
    tasks = home/'todo.txt'
    tasks.write_text('sample\n')

    install('--app-only')
    assert not widget.exists()
    assert (app/'main.js').is_file()
    assert (app/'icons/hicolor/scalable/actions/desk-calendar-symbolic.svg').is_file()
    assert (data/'todo-desk/widget/schemas/gschemas.compiled').is_file()
    install('--undo')
    assert not (data/'todo-desk').exists() and not widget.exists()
    assert not history.exists()

    install()
    original = history.read_text()
    for name in ('extension.js', 'stylesheet.css', 'quick.js', 'spotlight.js', 'glass.js',
                 'quickPicker.js', 'choices.js', 'reminders.js', 'todo.js', 'prefs.js'):
        assert (widget/name).read_bytes() == (root/'widget'/name).read_bytes()
    assert not (widget/'editor.js').exists() and (app/'editor.js').is_file()
    for key, value in [('theme', "'glass'"), ('border-radius', '17')]:
        result = subprocess.check_output(
            ['gsettings', '--schemadir', str(widget/'schemas'), 'get',
             'org.gnome.shell.extensions.todowidget42', key],
            env=dict(env, GSETTINGS_BACKEND='memory'), text=True)
        assert result.strip() == value, (key, result)
    assert (data/'todo-desk/widget/todo.js').read_bytes() == (widget/'todo.js').read_bytes()
    # Simulate a previous app alongside an independently maintained extension.
    (app/'desk.css').write_text('/* earlier version */\n')
    marker = widget/'keep'
    marker.write_text('local changes')
    identity = (widget.stat().st_ino, marker.stat().st_ino)

    install('--app-only')
    assert (app/'desk.css').read_bytes() == (root/'app/desk.css').read_bytes()
    updated = history.read_text()
    assert updated != original
    install('--app-only')
    assert history.read_text() == updated
    assert identity == (widget.stat().st_ino, marker.stat().st_ino)
    install('--undo')
    assert history.read_text() == original
    assert (app/'desk.css').read_text() == '/* earlier version */\n'
    assert identity == (widget.stat().st_ino, marker.stat().st_ino)
    assert marker.read_text() == 'local changes' and tasks.read_text() == 'sample\n'

print('PASS desktop preview, app-only install, update, idempotence and rollback')
