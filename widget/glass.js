// SPDX-License-Identifier: GPL-3.0-only
// Shared live glass for the desktop card and the GNOME 42 quick prompt.
const {Clutter,Gio,GLib,GObject,Shell,St} = imports.gi;
const Cairo = imports.cairo;

// Shell 42 blurs a rectangle. Clip its output to the same corners as the
// tint without shrinking the background, which would leave an unblurred rim.
// Cogl's region clip uses framebuffer pixels, local to the current view.
const GlassClip = GObject.registerClass({GTypeName:'TodoDeskGlassClip'},class GlassClip extends St.Widget {
    vfunc_paint(context) {
        const fb = context.get_framebuffer();
        const view = this.peek_stage_views()?.find(v=>v.get_framebuffer()===fb);
        if (!view || !this.radius) {
            super.vfunc_paint(context);
            return;
        }
        const layout = new imports.gi.cairo.RectangleInt();
        view.get_layout(layout);
        const scale = view.get_scale();
        const [left,top] = this.get_transformed_position();
        const x = Math.round((left-layout.x)*scale);
        const y = Math.round((top-layout.y)*scale);
        const w = Math.round(this.width*scale);
        const h = Math.round(this.height*scale);
        const r = Math.min(Math.floor(Math.min(w,h)/2),
            Math.round(this.radius*scale*St.ThemeContext.get_for_stage(global.stage).scale_factor));
        if (r < 1) return super.vfunc_paint(context);
        const id = [x,y,w,h,r].join(',');
        if (id !== this._clipKey) {
            const region = new Cairo.Region();
            region.unionRectangle({x,y:y+r,width:w,height:h-2*r});
            for (let i=0;i<r;i++) {
                const inset = Math.round(r-Math.sqrt(r*r-(r-i-0.5)**2));
                for (const row of [y+i,y+h-i-1])
                    region.unionRectangle({x:x+inset,y:row,width:w-2*inset,height:1});
            }
            this._corners = region;
            this._clipKey = id;
        }
        fb.push_region_clip(this._corners);
        try { super.vfunc_paint(context); }
        finally { fb.pop_clip(); }
    }
});

// This must be the first layer of a BinLayout. Only the background is
// blurred. The tinted panel, text, controls and pointer targets stay above it.
function addBackdrop(card,radius,{modal=false}={}) {
    const clip = new GlassClip({layout_manager:new Clutter.BinLayout(),x_expand:true,y_expand:true});
    clip.radius = radius;
    const glass = new St.Widget({x_expand:true,y_expand:true,style_class:'td-spot-glass'});
    const context = St.ThemeContext.get_for_stage(global.stage);
    const blur = new Shell.BlurEffect({mode:Shell.BlurMode.BACKGROUND,
        sigma:14*context.scale_factor,brightness:1});
    glass.add_effect_with_name('todo-desk-blur',blur);
    clip.add_child(glass);
    card.insert_child_at_index(clip,0);
    context.connectObject('notify::scale-factor',()=>{ blur.sigma = 14*context.scale_factor; },clip);
    // The modal entry's blinking caret can sample the previous frame on
    // Shell 42. Expand damage only while the modal is visible. A permanent
    // stage hook on the desktop card can starve Mutter's idle callbacks.
    if (modal) {
        global.stage.connectObject('before-update',(_stage,view) => {
            if (clip.mapped && clip.is_effectively_on_stage_view(view))
                card.queue_redraw();
        },clip);
    }
    return clip;
}

const path = GLib.build_filenamev([GLib.get_user_config_dir(),'todo-desk','appearance']);

function appearance(system = null) {
    if (GLib.file_test(path,GLib.FileTest.IS_REGULAR)) {
        try {
            const mode = new TextDecoder().decode(GLib.file_get_contents(path)[1]).trim();
            if (mode === 'dark' || mode === 'light') return mode;
        } catch (_) { /* Follow the desktop. */ }
    }
    system = system || new Gio.Settings({schema_id:'org.gnome.desktop.interface'});
    return system.get_string('color-scheme') === 'prefer-dark' ? 'dark' : 'light';
}

// The app writes this file using atomic replacement. On a fresh install the
// directory may not exist until the first time the user chooses a theme.
function watchAppearance(owner,refresh) {
    const system = new Gio.Settings({schema_id:'org.gnome.desktop.interface'});
    const changed = () => refresh(appearance(system));
    system.connectObject('changed::color-scheme',changed,owner);
    const file = Gio.File.new_for_path(path);
    const folder = file.get_parent();
    let monitor;
    const watch = () => {
        monitor?.cancel();
        const exists = folder.query_exists(null);
        const target = exists ? file : folder;
        try {
            monitor = target.get_parent().monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES,null);
            monitor.connectObject('changed',(_m,a,b)=>{
                if (!a?.equal(target) && !b?.equal(target) && !a?.equal(folder)) return;
                if (exists!==folder.query_exists(null)) watch();
                changed();
            },owner);
        } catch (_) {
            // GNOME's color preference is available even without inotify.
        }
    };
    owner.connect('destroy',()=>monitor?.cancel());
    watch();
    return system;
}
