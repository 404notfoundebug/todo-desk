// SPDX-License-Identifier: GPL-3.0-only
// Render a moving edge and a narrow stripe through the actual GTK overlay.
// Pixel readback only happens in this test, on the disposable test display.
const {Gdk, GObject, Graphene, Gtk} = imports.gi;
const Glass = imports.glass;

function box(x,y,w,h) {
    const b = new Graphene.Rect();
    b.init(x,y,w,h);
    return b;
}

const Target = GObject.registerClass(class TodoDeskGlassTestTarget extends Gtk.Widget {
    _init(front) {
        super._init();
        this.front = front;
        this.edge = 153;
        this.frames = 0;
    }

    vfunc_snapshot(s) {
        this.frames++;
        const color = (red,green,blue) => new Gdk.RGBA({red,green,blue,alpha:1});
        if (this.front) {
            s.append_color(color(1,1,0),box(60,55,5,5));
            return;
        }
        s.append_color(color(0,0,1),box(0,0,418,280));
        s.append_color(color(1,0,0),box(0,0,this.edge,280));
        s.append_color(color(0,1,0),box(80,171,180,6));
        s.append_color(color(0,0,1),box(25,164,4,4));
    }
});

function pixels(win,layer) {
    const s = new Gtk.Snapshot();
    win.snapshot_child(layer,s);
    const texture = win.get_renderer().render_texture(s.to_node(),box(0,0,418,280));
    const buffer = Gdk.pixbuf_get_from_texture(texture);
    const data = buffer.get_pixels();
    const stride = buffer.rowstride, channels = buffer.n_channels;
    return (x,y,c) => data[y*stride+x*channels+c];
}

async function run(app,ok,until) {
    const win = new Gtk.Window({application:app,default_width:418,default_height:280,decorated:false});
    const list = new Target(false), face = new Target(true);
    face.height_request = 170;
    const panel = new Gtk.Revealer({child:face,transition_duration:0,reveal_child:true,
        margin_start:24,margin_end:24,valign:Gtk.Align.START});
    const layer = new Glass.Layer(list,new Gtk.Box(),panel);
    win.set_child(layer);
    try {
        win.present();
        await until(()=>face.frames && list.frames,'glass test window');
        const first = pixels(win,layer);
        const edge = (p,x,y) => p(x-1,y,0)>p(x-1,y,2) && p(x,y,0)<p(x,y,2) &&
            p(x,y,0)>80 && p(x-1,y,2)>80;
        ok(edge(first,153,95),'blurred edge centered on the original boundary');
        ok(first(152,242,0)>250 && first(153,242,0)<5,'uncovered rows stay sharp');
        ok(first(160,169,1)>20 && first(160,170,1)<4 && first(160,171,1)>250,
            'sample beyond the glass edge without leaking the blur');
        ok(first(26,166,2)>250,'rounded corner leaves the list visible');
        ok(first(85,56,1)>250 && first(83,56,1)<5,'foreground marker remains sharp');
        const before = list.frames;
        list.edge = 241;
        list.queue_draw();
        await until(()=>list.frames>before,'changed backdrop');
        const moved = pixels(win,layer);
        ok(edge(moved,241,95) && moved(153,95,0)>250,'live update without a stale copy');
        ok(list.frames===before+1,'one list draw for a changed frame');
        face.height_request = 80;
        await until(()=>panel.get_height()===80,'partial reveal');
        const shorter = pixels(win,layer);
        ok(edge(shorter,241,46) && shorter(241,95,2)>250,'window-space alignment during reveal');
        panel.reveal_child = false;
        await until(()=>!face.get_mapped() && panel.get_height()===0,'hidden material');
        const off = pixels(win,layer);
        ok(off(240,46,0)>250 && off(241,46,0)<5,'no blur or tint after dismissal');
    } finally {
        win.close();
    }
}
