// SPDX-License-Identifier: GPL-3.0-only
// Values are milliseconds. A positive step brings the next page in from
// the right or bottom. All content moves in logical, whole GTK pixels.
const {GObject, Graphene, Gsk, Gtk} = imports.gi;
var PAGE_MS = 275;
var DRAWER_MS = 255;
var STRIP_MS = 210;
var FLOAT_MS = 185;

function enabled(w) {
    return w.get_mapped() && w.get_settings().gtk_enable_animations;
}

function still(w) {
    const paintable = Gtk.WidgetPaintable.new(w);
    const image = paintable.get_current_image();
    paintable.set_widget(null);
    return image.get_intrinsic_width() > 0 && image.get_intrinsic_height() > 0 ? image : null;
}

function translate(snapshot, axis, delta) {
    snapshot.translate(new Graphene.Point({x:axis === 'x' ? delta : 0, y:axis === 'y' ? delta : 0}));
}

// Small overlays travel from their anchor without moving the underlying
// list. Removing the overlay (e.g. moving off a date) cancels the tick.
function floatIn(card, bottom = false, distance = 8) {
    if (!enabled(card)) return;
    const edge = bottom ? 'margin_bottom' : 'margin_top';
    const base = card[edge];
    const set = p => {
        card[edge] = Math.max(0,base - Math.round((1-p)*distance));
        card.opacity = 0.3 + 0.7*p;
    };
    let first, tick;
    const unmap = card.connect('unmap',() => {
        if (tick) card.remove_tick_callback(tick);
        card.disconnect(unmap);
        set(1);
    });
    set(0);
    tick = card.add_tick_callback((_w,clock) => {
        const t = clock.get_frame_time();
        if (first === undefined) first = t;
        const p = enabled(card) ? Math.min(1,(t-first)/(0.8*FLOAT_MS*1000)) : 1;
        set(1-(1-p)**3);
        if (p < 1) return true;
        card.disconnect(unmap);
        return false;
    });
}

// A single selected pill travels opposite to the moving pages. Both use
// the same frame clock. Clip a white copy of the underlying labels and
// icons to the moving pill, so even an intermediate button stays legible.
var Selection = GObject.registerClass(class TodoDeskSelection extends Gtk.Box {
    _init(orientation, spacing, highlight = false) {
        super._init({orientation,spacing});
        this.highlight = highlight;
        if (highlight) {
            this.add_css_class('task-path');
            return;
        }
        this.matrix = new Graphene.Matrix();
        this.matrix.init_scale(0,0,0);
        this.white = new Graphene.Vec4();
        this.white.init(1,1,1,0);
    }

    bounds(button) {
        if (!button?.get_mapped()) return null;
        const [ok,r] = button.compute_bounds(this);
        if (!ok || r.get_width() < 1) return null;
        return [r.get_x(),r.get_y(),r.get_width(),r.get_height()];
    }

    follow(run, start, end) {
        if (!run || !start || !end) return;
        const ink = this.get_root()?.has_css_class('night') ? 'desk_selection_night' : 'desk_selection';
        const [found,color] = this.get_style_context().lookup_color(this.highlight ? ink : 'desk_blue');
        if (!found) return;
        this.path = {run,start,end,color};
        run.indicator = this;
        this.add_css_class('travelling');
        this.queue_draw();
    }

    position() {
        if (!this.path) return null;
        const {run,start,end} = this.path;
        return start.map((v,i) => Math.round(v+(end[i]-v)*run.progress));
    }

    stop() {
        if (this.path) this.path.run.indicator = null;
        this.path = null;
        this.remove_css_class('travelling');
        this.queue_draw();
    }

    vfunc_snapshot(snapshot) {
        if (!this.path) return super.vfunc_snapshot(snapshot);
        if (!this.highlight) super.vfunc_snapshot(snapshot);
        const rect = new Graphene.Rect();
        rect.init(...this.position());
        const mask = new Gsk.RoundedRect();
        mask.init_from_rect(rect,this.highlight ? 14 : 12);
        snapshot.push_rounded_clip(mask);
        snapshot.append_color(this.path.color,rect);
        if (this.highlight) {
            snapshot.pop();
            // The task text and icons keep their original colours.
            super.vfunc_snapshot(snapshot);
            return;
        }
        snapshot.push_color_matrix(this.matrix,this.white);
        super.vfunc_snapshot(snapshot);
        snapshot.pop();
        snapshot.pop();
    }
});

// The old page is an immutable GSK drawing, never a second editor or a
// copy of the task model. The destination stays live and owns all input.
var Page = GObject.registerClass(class TodoDeskPage extends Gtk.Box {
    _init(body, duration = PAGE_MS) {
        super._init({orientation:Gtk.Orientation.VERTICAL,overflow:Gtk.Overflow.HIDDEN});
        this.body = body;
        this.duration = duration;
        this.append(body);
        this.connect('unmap', () => {
            this.finish();
            this.frozen = null;
        });
    }

    turn(axis, step, from, to, indicator = null, source = null, target = null) {
        // A navigation request also describes the destination when GTK
        // disables transitions. Never infer the user's intent from a tick.
        const move = step ? {axis,sign:Math.sign(step),from,to} : null;
        this.play(move,indicator,source,target);
        return move;
    }

    play(move, indicator = null, source = null, target = null) {
        if (!move || !enabled(this)) {
            this.finish();
            return;
        }
        const {axis,sign,from,to} = move;
        const run = this.slide;
        const reverse = run && !run.composite && run.axis === axis && run.to === from &&
            run.from === to && run.sign === -sign;
        // Reversing travels back only the part already covered. A third
        // selection starts at the last displayed composite, without queuing.
        const start = reverse ? 1 - run.progress : 0;
        const image = start < 1 ? still(reverse ? this.body : this) : null;
        const origin = (!reverse && indicator?.position()) || indicator?.bounds(source);
        const destination = indicator?.bounds(target);
        this.finish();
        if (!image) return;
        const duration = Math.max(95,this.duration * (run ? 0.8 : 1) * Math.sqrt(1-start));
        const slide = this.slide = {...move,image,progress:start,composite:!!run && !reverse};
        indicator?.follow(slide,origin,destination);
        this.body.can_target = false;
        let previous, p = 0;
        this.tick = this.add_tick_callback((_w,clock) => {
            const t = clock.get_frame_time();
            // On a cold GL renderer, shader setup can outlast an entire
            // turn. Bound the time charged to one frame so the first
            // visible movement and the destination cannot be the same frame.
            if (previous !== undefined) {
                const delta = Math.max(0,t-previous)/(duration*1000);
                p += Math.min(delta,p === 0 ? 0.14 : 0.28);
            }
            previous = t;
            if (p >= 1 || !enabled(this)) {
                this.tick = 0;
                this.finish();
                return false;
            }
            // Quick pickup, followed by a long, smooth deceleration.
            slide.progress = start + (1-start) * (1 - (1-p)**3 * (1 + 1.6*p));
            slide.indicator?.queue_draw();
            this.queue_draw();
            return true;
        });
        this.queue_draw();
    }

    finish() {
        if (!this.slide) return;
        if (this.tick) this.remove_tick_callback(this.tick);
        this.slide.indicator?.stop();
        this.tick = 0;
        this.slide = null;
        this.body.can_target = true;
        this.queue_draw();
    }

    vfunc_snapshot(snapshot) {
        if (this.frozen) {
            this.frozen.snapshot(snapshot,this.frozen.get_intrinsic_width(),this.frozen.get_intrinsic_height());
            return;
        }
        if (!this.slide) {
            super.vfunc_snapshot(snapshot);
            return;
        }
        const {image,axis,progress,sign} = this.slide;
        const w = this.get_width(), h = this.get_height();
        if (w < 1 || h < 1) return;
        const span = axis === 'x' ? w : h;
        const offset = -sign * Math.round(span*progress);
        snapshot.save();
        translate(snapshot,axis,offset);
        image.snapshot(snapshot,image.get_intrinsic_width(),image.get_intrinsic_height());
        snapshot.restore();
        snapshot.save();
        translate(snapshot,axis,offset+sign*span);
        super.vfunc_snapshot(snapshot);
        snapshot.restore();
    }
});

// On wide windows GTK continuously allocates the free space to the list.
// Keep the old drawing on the rail until it leaves the viewport so the
// live editor can be detached immediately, including all its input events.
var Drawer = class Drawer {
    constructor(body,width,right) {
        this.body = body;
        this.page = new Page(body);
        this.page.width_request = width;
        this.edge = new Gtk.Separator({orientation:Gtk.Orientation.VERTICAL});
        const rail = new Gtk.Box();
        rail.append(right ? this.edge : this.page);
        rail.append(right ? this.page : this.edge);
        this.reveal = new Gtk.Revealer({child:rail,hexpand:false,overflow:Gtk.Overflow.HIDDEN,
            transition_type:right ? Gtk.RevealerTransitionType.SLIDE_LEFT : Gtk.RevealerTransitionType.SLIDE_RIGHT});
    }

    show(open, full, animate) {
        const r = this.reveal;
        if (open || !animate) this.page.frozen = null;
        else if (r.reveal_child && enabled(this.page)) this.page.frozen = still(this.page);
        if (!open) this.page.finish();
        this.edge.visible = !full;
        this.body.visible = open;
        this.body.hexpand = this.page.hexpand = r.hexpand = open && full;
        r.can_target = open;
        r.transition_duration = animate ? DRAWER_MS : 0;
        r.reveal_child = open;
        this.page.queue_draw();
    }
};
