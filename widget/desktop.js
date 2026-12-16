// SPDX-License-Identifier: GPL-3.0-only
// GNOME 42 desktop integration for Todo Widget. Added 2026-12-15.
const {Clutter, Meta} = imports.gi;
const Cairo = imports.cairo;
const Main = imports.ui.main;

// On Ubuntu the desktop icons are a transparent DESKTOP window. Place the
// card directly above that window, but still below ordinary app windows.
// On X11 the compositor only receives pointer events in its input region.
// Register just the *uncovered* parts with Shell, never the whole desktop.
var DesktopLayer = class DesktopLayer {
    constructor(widget) {
        this._widget = widget;
        this._onTop = null;
        this._laterId = 0;
        this._input = [];
        this._actors = new Set();
        this._signals = [];
        this._x11 = !Meta.is_wayland_compositor();
        const schedule = () => this._schedule();
        const connect = (obj, name) => this._signals.push([obj, obj.connect(name, schedule)]);
        connect(global.display, 'restacked');
        connect(global.workspace_manager, 'active-workspace-changed');
        connect(global.window_group, 'notify::visible');
        connect(widget, 'notify::allocation');
        connect(widget, 'notify::mapped');
        connect(Main.layoutManager, 'startup-complete');
    }

    place(onTop) {
        if (this._onTop === onTop)
            return;
        this._detach();
        this._onTop = onTop;
        if (onTop) {
            Main.layoutManager.addChrome(this._widget, {affectsStruts: false});
            // Keep system UI (including the screen shield) above the card.
            Main.layoutManager.uiGroup.set_child_above_sibling(this._widget, global.window_group);
        } else {
            global.window_group.add_child(this._widget);
            this._stack();
            this._schedule();
        }
    }

    _stack() {
        const group = global.window_group;
        const children = group.get_children();
        let base = Main.layoutManager._backgroundGroup;
        for (const actor of children) {
            if (actor instanceof Meta.WindowActor &&
                actor.get_meta_window()?.get_window_type() === Meta.WindowType.DESKTOP)
                base = actor;
        }
        if (base && base.get_parent() === group &&
            children.indexOf(this._widget) !== children.indexOf(base) + 1)
            group.set_child_above_sibling(this._widget, base);
    }

    _schedule() {
        if (this._onTop !== false || this._laterId)
            return;
        this._laterId = Meta.later_add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._laterId = 0;
            this._sync();
            return false;
        });
    }

    _sync() {
        this._stack();
        if (!this._x11)
            return;
        const region = new Cairo.Region();
        const widget = this._widget;
        if (widget.mapped) {
            // A relayout can invalidate the allocation without changing its
            // size, in which case notify::allocation will not fire again.
            // Shell's layout manager uses the same allocation barrier.
            widget.get_allocation_box();
            const [x, y] = widget.get_transformed_position();
            const [w, h] = widget.get_transformed_size();
            region.unionRectangle({x: Math.round(x), y: Math.round(y),
                width: Math.round(w), height: Math.round(h)});
        }
        for (const actor of global.get_window_actors()) {
            const win = actor.get_meta_window();
            if (!win || win.get_window_type() === Meta.WindowType.DESKTOP)
                continue;
            if (!this._actors.has(actor)) {
                this._actors.add(actor);
                actor.connectObject(
                    'notify::allocation', () => this._schedule(),
                    'notify::visible', () => this._schedule(),
                    'destroy', () => {
                        this._actors.delete(actor);
                        this._schedule();
                    }, widget);
            }
            if (actor.visible && win.showing_on_its_workspace()) {
                const rect = win.get_frame_rect();
                region.subtractRectangle({x: rect.x, y: rect.y,
                    width: rect.width, height: rect.height});
            }
        }
        this._setInput(region);
    }

    _setInput(region) {
        const count = region ? region.numRectangles() : 0;
        while (this._input.length > count) {
            const actor = this._input.pop();
            Main.layoutManager.removeChrome(actor);
            actor.destroy();
        }
        for (let i = 0; i < count; i++) {
            let actor = this._input[i];
            if (!actor) {
                // Empty, non-reactive actors contribute rectangles to the
                // X11 input shape without drawing or claiming a click.
                actor = new Clutter.Actor({reactive: false});
                this._input.push(actor);
                Main.layoutManager.addChrome(actor, {affectsStruts: false});
            }
            const rect = region.getRectangle(i);
            actor.set_position(rect.x, rect.y);
            actor.set_size(rect.width, rect.height);
        }
    }

    _detach() {
        this._onTop = null;
        if (this._laterId) {
            Meta.later_remove(this._laterId);
            this._laterId = 0;
        }
        this._setInput(null);
        for (const actor of this._actors)
            actor.disconnectObject(this._widget);
        this._actors.clear();
        const parent = this._widget.get_parent();
        if (parent === Main.layoutManager.uiGroup)
            Main.layoutManager.removeChrome(this._widget);
        else if (parent)
            parent.remove_child(this._widget);
    }

    destroy() {
        for (const [obj, id] of this._signals)
            obj.disconnect(id);
        this._signals = [];
        this._detach();
        this._widget = null;
    }
};
