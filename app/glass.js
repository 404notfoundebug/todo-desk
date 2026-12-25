// SPDX-License-Identifier: GPL-3.0-only
// Composite the list and the floating calendar in one GTK render tree.
const {GObject, Graphene, Gsk, Gtk} = imports.gi;

const CORNER = 19; // Matches the lower corners of .calendar-float in desk.css.

function rect(x,y,w,h) {
    const r = new Graphene.Rect();
    r.init(x,y,w,h);
    return r;
}

function bottomRounded(bounds,radius) {
    const square = new Graphene.Size({width:0,height:0});
    const round = new Graphene.Size({width:radius,height:radius});
    const mask = new Gsk.RoundedRect();
    mask.init(bounds,square,square,round,round);
    return mask;
}

// Reference the very same list node on each side of the lens. No raster
// capture, detached paintable or persistent background texture is involved.
function composite(snapshot,scene,width,height,bounds,renderer) {
    const x = bounds.get_x(), y = bounds.get_y();
    const w = bounds.get_width(), h = bounds.get_height();
    const radius = Math.min(CORNER,h,w/2);
    const sharp = (left,top,dx,dy) => {
        if (dx <= 0 || dy <= 0) return;
        snapshot.push_clip(rect(left,top,dx,dy));
        snapshot.append_node(scene);
        snapshot.pop();
    };
    // The unobscured list stays sharp, including the two small areas
    // outside the bottom arcs. Avoid drawing sharp text under the blur.
    sharp(0,0,width,y);
    sharp(0,y,x,h);
    sharp(x+w,y,width-x-w,h);
    sharp(x,y+h,w,height-y-h);
    sharp(x,y+h-radius,radius,radius);
    sharp(x+w-radius,y+h-radius,radius,radius);

    // Filter in list coordinates. Expand the *input* first so text just
    // outside the pane contributes to the blur at its edge. Only the
    // filtered output is clipped to the exact visible rounded boundary.
    // The two GTK 4.6 renderers use different blur kernels. These radii
    // give a comparable spread at a high-contrast edge in logical pixels.
    const cairo = renderer instanceof Gsk.CairoRenderer;
    const blur = cairo ? 8 : 17;
    const pad = blur*3;
    const input = rect(x-pad,y-pad,w+2*pad,h+2*pad);
    snapshot.push_rounded_clip(bottomRounded(bounds,radius));
    // Cairo would inherit the output clip before sampling. A single
    // larger GSK tile isolates its kernel from the curved clip. The
    // entire output lies inside this tile, so it never repeats.
    if (cairo) snapshot.push_repeat(bounds,input);
    snapshot.push_blur(blur);
    snapshot.push_clip(input);
    snapshot.append_node(scene);
    snapshot.pop();
    snapshot.pop();
    if (cairo) snapshot.pop();
    snapshot.pop();
}

var Layer = GObject.registerClass(class TodoDeskGlassLayer extends Gtk.Overlay {
    _init(list,shield,panel) {
        super._init({vexpand:true,hexpand:true});
        this.panel = panel;
        this.shield = shield;
        this.set_child(list);
        this.add_overlay(shield);
        this.add_overlay(panel);
        this.set_measure_overlay(panel,false);
        this.set_clip_overlay(panel,true);
    }

    vfunc_snapshot(snapshot) {
        const panel = this.panel;
        if (!panel.get_child()?.get_mapped() || !panel.get_height())
            return super.vfunc_snapshot(snapshot);
        // GtkRevealer translates its child during a slide. Its own bounds
        // describe the part actually visible at this frame, in our space.
        const [ok,bounds] = panel.compute_bounds(this);
        if (!ok || bounds.get_width() <= 0 || bounds.get_height() <= 0)
            return super.vfunc_snapshot(snapshot);
        const list = new Gtk.Snapshot();
        this.snapshot_child(this.get_child(),list);
        const scene = list.to_node();
        const w = this.get_width(), h = this.get_height();
        if (scene) composite(snapshot,scene,w,h,bounds,this.get_native().get_renderer());
        // Tint, calendar controls and hover text never enter the blur.
        if (this.shield.visible) this.snapshot_child(this.shield,snapshot);
        snapshot.push_clip(rect(0,0,w,h));
        this.snapshot_child(panel,snapshot);
        snapshot.pop();
    }
});
