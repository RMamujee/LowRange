# Renders the loading-screen art from art/blender/loading_screen.blend in HD (keeps your hand edits):
#
#   "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --factory-startup ^
#       art/blender/loading_screen.blend --python tools/blender/render_loading.py [-- lc70 taco] [--save]
#
# Every scene named Loading_<id> is rendered as two plates, so any screen shape is covered by real pixels:
#   wide  3456x1440  the hand-framed 16:9 shot (2560x1440, the scene camera as saved) in the middle, plus side
#                    room for ultrawide screens
#   tall  1440x2560  portrait: the same camera position, re-aimed (lens shift + width) on the vehicle
# Outputs (public/loading/ is what the game loads, src/ui/loading.js):
#   public/loading/<id>_<plate>.webp         the still (frame 1)
#   public/loading/<id>_<plate>_settle.webp  only the rectangle that moves in the 8-frame settle loop (frames
#                                            1-8, the body bobbing on its springs), as a sprite sheet
#   src/ui/loading_art.json                  per shot and plate: size, the 16:9 frame, the vehicle's box (the
#                                            loader keeps it on screen), the settle rectangle and sheet layout
#   docs/previews/loading_<id>.jpg           the 16:9 frame, for review
# The look: EEVEE with anti-aliasing (TAA + pixel filter), the toon materials and their Closest-sampled pixel
# textures unchanged, and Freestyle ink lines in place of the inverted-hull outlines (those break up into
# slivers at this resolution; they stay on in the viewport). The [gfx comfort] colour grade the game used
# to apply on top of the old shots (saturate / brightness / contrast) is baked into the files.
# --save stores these render settings in the .blend (through blend_save.py, so no local paths are kept).
# LOADING_STRIP=0 skips the settle loop (stills only, quick look).
import json
import os
import re
import sys

import bpy
import numpy as np
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
OUT = os.path.join(REPO, 'public', 'loading')
PREV = os.path.join(REPO, 'docs', 'previews')
MANIFEST = os.path.join(REPO, 'src', 'ui', 'loading_art.json')
TMP = os.path.join(HERE, 'out', 'loading')
STRIP = os.environ.get('LOADING_STRIP', '1') != '0'

FRAME = (2560, 1440)            # the 16:9 composition: scene resolution and camera as saved in the .blend
PLATES = {
    'wide': dict(size=(3456, 1440)),
    # fill: share of the plate width the vehicle (and the block it stands on) spans; centre: where it sits
    'tall': dict(size=(1440, 2560), fill=0.74, centre=(0.5, 0.54)),
}
SAMPLES = 24
LINES = {'LR_Contour': 4.0, 'LR_Detail': 2.2}   # Freestyle line width in px at the frame's 1440 px height
LINE_COLOR = '#2a1a14'                           # the game's outline ink
CREASE = 2.2                                     # rad; sharper edges than this get a detail line
QUALITY = 88                                     # WebP quality, stills and sheets
SHEET_MAX = 16383                                # WebP's size limit
FPS = 5
GRADE = dict(saturate=0.86, brightness=0.95, contrast=0.96)   # [gfx comfort] CSS-filter equivalent, sRGB


def lin(h):
    h = h.lstrip('#')
    return tuple((v / 12.92) if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
                 for v in (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)))


# ------------------------------------------------------------------ render settings
def setup_lines(sc):
    vid = sc.name.split('_', 1)[1]
    sc.render.use_freestyle = True
    sc.render.line_thickness_mode = 'ABSOLUTE'
    sc.render.line_thickness = 1.0
    vl = sc.view_layers[0]
    vl.use_freestyle = True
    fs = vl.freestyle_settings
    fs.crease_angle = CREASE
    backdrop = bpy.data.collections.get(f'Backdrop_{vid}')
    for ls in list(fs.linesets):
        if ls.name not in LINES:
            fs.linesets.remove(ls)
    for name, width in LINES.items():
        ls = fs.linesets.get(name) or fs.linesets.new(name)
        ls.select_by_visibility = True
        ls.visibility = 'VISIBLE'
        ls.select_by_edge_types = True
        ls.edge_type_combination = 'OR'
        contour = name == 'LR_Contour'
        ls.select_silhouette = ls.select_border = ls.select_external_contour = contour
        ls.select_crease = not contour
        ls.select_material_boundary = ls.select_contour = ls.select_ridge_valley = False
        ls.select_suggestive_contour = ls.select_edge_mark = False
        ls.select_by_collection = backdrop is not None
        if backdrop is not None:
            ls.collection = backdrop
            ls.collection_negation = 'EXCLUSIVE'
        style_name = f'{name}_{vid}'
        if ls.linestyle is None or ls.linestyle.name != style_name:
            ls.linestyle = bpy.data.linestyles.get(style_name) or bpy.data.linestyles.new(style_name)
        st = ls.linestyle
        st.color = lin(LINE_COLOR)
        st.thickness = width
        st.thickness_position = 'CENTER'
        st.caps = 'ROUND'
        st.use_chaining = True
    for st in list(bpy.data.linestyles):
        if st.users == 0:
            bpy.data.linestyles.remove(st)


def setup_render(sc):
    """The HD look, at the 16:9 frame size. Idempotent; build_loading.py calls it on a fresh scene too."""
    try:
        sc.render.engine = 'BLENDER_EEVEE'
    except TypeError as e:
        print('[render] engine:', e)
    sc.eevee.taa_render_samples = SAMPLES
    sc.render.filter_size = 1.5
    sc.render.resolution_x, sc.render.resolution_y = FRAME
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGB'
    sc.render.image_settings.color_depth = '8'
    sc.render.film_transparent = False
    try:
        sc.view_settings.view_transform = 'Standard'
    except TypeError as e:
        print('[render] view transform:', e)
    sc.view_settings.look = 'None'
    sc.render.fps = 8
    # use_stamp only burns text in; the use_stamp_* fields still write File/Date/... into the PNG metadata
    for k in dir(sc.render):
        if k.startswith('use_stamp'):
            setattr(sc.render, k, False)
    # inverted-hull outlines: viewport only (Freestyle draws the lines in renders)
    for o in sc.objects:
        md = o.modifiers.get('Outline')
        if md is not None and md.type == 'SOLIDIFY':
            md.show_render = False
    setup_lines(sc)


# ------------------------------------------------------------------ image helpers (rows top-down, uint8 RGB)
def read_png(path):
    im = bpy.data.images.load(path, check_existing=False)
    W, H = im.size
    a = np.empty(W * H * 4, np.float32)
    im.pixels.foreach_get(a)
    bpy.data.images.remove(im)
    return np.round(a.reshape(H, W, 4)[::-1, :, :3] * 255).astype(np.uint8)


def write_img(a, path, fmt='WEBP', quality=QUALITY):
    H, W = a.shape[:2]
    out = bpy.data.images.new('lr_out', W, H, alpha=False)
    rgba = np.ones((H, W, 4), np.float32)
    rgba[..., :3] = a[::-1] / 255.0
    out.pixels.foreach_set(rgba.ravel())
    out.file_format = fmt
    out.filepath_raw = path
    out.save(filepath=path, quality=quality)
    bpy.data.images.remove(out)
    return os.path.getsize(path)


def grade(a):
    """The CSS filter `saturate() brightness() contrast()` the game used to run on the shots, per pixel."""
    s, b, c = GRADE['saturate'], GRADE['brightness'], GRADE['contrast']
    m = np.array([[0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s],
                  [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s],
                  [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s]], np.float32)
    f = np.clip((a.astype(np.float32) / 255) @ m.T, 0, 1)
    f = np.clip(f * b, 0, 1)
    f = np.clip((f - 0.5) * c + 0.5, 0, 1)
    return np.round(f * 255).astype(np.uint8)


# ------------------------------------------------------------------ camera per plate
def focus_points(sc, vid):
    """World positions of the vehicle and the blocks it stands on (not the set-dressing props)."""
    dg = bpy.context.evaluated_depsgraph_get()
    pts = []
    for cname in (f'Vehicle_{vid}', f'Terrain_{vid}'):
        coll = bpy.data.collections.get(cname)
        for o in (coll.all_objects if coll else []):
            if o.type != 'MESH' or o.name.startswith('Prop_'):
                continue
            ev = o.evaluated_get(dg)
            me = ev.to_mesh()
            n = len(me.vertices)
            if n:
                co = np.empty(n * 3, np.float32)
                me.vertices.foreach_get('co', co)
                M = np.array(ev.matrix_world, np.float32)
                pts.append(co.reshape(n, 3) @ M[:3, :3].T + M[:3, 3])
            ev.to_mesh_clear()
    return np.concatenate(pts)


def tangent_box(cam_obj, pts):
    """Points -> (x0, x1, y0, y1) in camera tangent space (x right, y up)."""
    Mi = np.array(cam_obj.matrix_world.inverted(), np.float32)
    p = pts @ Mi[:3, :3].T + Mi[:3, 3]
    z = -p[:, 2]
    tx, ty = p[:, 0] / z, p[:, 1] / z
    return float(tx.min()), float(tx.max()), float(ty.min()), float(ty.max())


def plate_camera(sc, cam_obj, name, box):
    """Sets the camera for a plate; returns its view (centre and width in tangent units) and line scale."""
    cam = cam_obj.data
    assert cam.sensor_fit == 'HORIZONTAL', 'loading cameras fit the sensor horizontally'
    FW, FH = FRAME
    tw_f = cam.sensor_width / cam.lens           # frame width in tangent units
    cx, cy = cam.shift_x * tw_f, cam.shift_y * tw_f   # shift is in units of the fitted (horizontal) size
    W, H = PLATES[name]['size']
    p = PLATES[name]
    if name == 'wide':
        tw = tw_f * W / FW                       # same pixels per tangent unit, wider frame
    else:
        x0, x1, y0, y1 = box
        tw = (x1 - x0) / p['fill']
        th = tw * H / W
        cx = (x0 + x1) / 2 - (p['centre'][0] - 0.5) * tw
        cy = (y0 + y1) / 2 + (p['centre'][1] - 0.5) * th
    cam.sensor_width = tw * cam.lens
    cam.shift_x, cam.shift_y = cx / tw, cy / tw
    sc.render.resolution_x, sc.render.resolution_y = W, H
    return dict(cx=cx, cy=cy, tw=tw, th=tw * H / W, W=W, H=H, lines=(W / tw) / (FW / tw_f))


def to_px(view, x0, x1, y0, y1):
    l, t = view['cx'] - view['tw'] / 2, view['cy'] + view['th'] / 2
    sx, sy = view['W'] / view['tw'], view['H'] / view['th']
    return [round((x0 - l) * sx), round((t - y1) * sy), round((x1 - x0) * sx), round((y1 - y0) * sy)]


# ------------------------------------------------------------------ rendering
def render_frame(sc, frame, path):
    sc.frame_set(frame)
    sc.render.use_stamp = False  # no file paths or dates in PNG metadata
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True, scene=sc.name)
    return read_png(path)


def settle_rect(frames, W, H, pad=8):
    """Bounding box of every pixel that changes during the loop, padded and snapped to 4 px."""
    f0 = frames[0].astype(np.int16)
    moved = np.zeros((H, W), bool)
    for f in frames[1:]:
        moved |= (np.abs(f.astype(np.int16) - f0) > 3).any(-1)
    ys, xs = np.nonzero(moved)
    if not len(xs):
        return None
    x0, y0 = max(0, (xs.min() - pad) // 4 * 4), max(0, (ys.min() - pad) // 4 * 4)
    x1, y1 = min(W, -(-(xs.max() + 1 + pad) // 4) * 4), min(H, -(-(ys.max() + 1 + pad) // 4) * 4)
    return [int(x0), int(y0), int(x1 - x0), int(y1 - y0)]


def sheet(frames, rect):
    x, y, w, h = rect
    n = len(frames)
    best = None
    for cols in range(1, n + 1):
        rows = -(-n // cols)
        if cols * w > SHEET_MAX or rows * h > SHEET_MAX:
            continue
        side = max(cols * w, rows * h)
        if best is None or side < best[0]:
            best = (side, cols, rows)
    _, cols, rows = best
    s = np.zeros((rows * h, cols * w, 3), np.uint8)
    for i, f in enumerate(frames):
        r, c = divmod(i, cols)
        s[r * h:(r + 1) * h, c * w:(c + 1) * w] = f[y:y + h, x:x + w]
    return s, cols


def render_plate(sc, vid, cam_obj, name, box, styles):
    view = plate_camera(sc, cam_obj, name, box)
    for st, width in styles:
        st.thickness = width * view['lines']
    W, H = view['W'], view['H']
    last = sc.frame_end if STRIP and sc.frame_end > sc.frame_start else sc.frame_start
    frames = []
    for f in range(sc.frame_start, last + 1):
        frames.append(grade(render_frame(sc, f, os.path.join(TMP, f'{vid}_{name}_{f:02d}.png'))))
    still = os.path.join(OUT, f'{vid}_{name}.webp')
    entry = dict(w=W, h=H, focus=to_px(view, *box), tint='#%02x%02x%02x' % tuple(int(v) for v in frames[0].reshape(-1, 3).mean(0)))
    entry['frame'] = [(W - FRAME[0]) // 2, (H - FRAME[1]) // 2, *FRAME] if name == 'wide' else [0, 0, W, H]
    print(f'[render] {vid} {name}: still {write_img(frames[0], still) // 1024} KB')
    if name == 'wide':
        x, y = entry['frame'][:2]
        write_img(frames[0][y:y + FRAME[1], x:x + FRAME[0]], os.path.join(PREV, f'loading_{vid}.jpg'), 'JPEG', 90)
    rect = settle_rect(frames, W, H) if len(frames) > 1 else None
    settle = os.path.join(OUT, f'{vid}_{name}_settle.webp')
    if rect:
        s, cols = sheet(frames, rect)
        print(f'[render] {vid} {name}: settle {rect} x{len(frames)} -> {s.shape[1]}x{s.shape[0]},'
              f' {write_img(s, settle) // 1024} KB')
        entry['settle'] = dict(rect=rect, cols=cols, frames=len(frames))
    elif STRIP and os.path.exists(settle):
        os.remove(settle)
    return entry


def render_scene(sc, manifest):
    vid = sc.name.split('_', 1)[1]
    # frame_set only re-evaluates the animation of the window's scene: without this every scene but the
    # active one rendered 8 identical settle frames
    if bpy.context.window is not None:
        bpy.context.window.scene = sc
    setup_render(sc)
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(TMP, exist_ok=True)
    os.makedirs(PREV, exist_ok=True)
    cam_obj = sc.camera
    cam = cam_obj.data
    saved = (cam.sensor_width, cam.shift_x, cam.shift_y)
    vl = sc.view_layers[0]
    styles = [(ls.linestyle, LINES[ls.name]) for ls in vl.freestyle_settings.linesets if ls.name in LINES]
    sc.frame_set(sc.frame_start)
    box = tangent_box(cam_obj, focus_points(sc, vid))
    shot = dict(fps=FPS)
    try:
        for name in PLATES:
            shot[name] = render_plate(sc, vid, cam_obj, name, box, styles)
    finally:
        cam.sensor_width, cam.shift_x, cam.shift_y = saved
        for st, width in styles:
            st.thickness = width
        sc.render.resolution_x, sc.render.resolution_y = FRAME
        sc.frame_set(sc.frame_start)
    manifest[vid] = shot
    print('[render]', vid, 'done')


def render_all(only=None):
    try:
        with open(MANIFEST, encoding='utf8') as fh:
            manifest = json.load(fh)
    except (OSError, ValueError):
        manifest = {}
    for sc in bpy.data.scenes:
        vid = sc.name.split('_', 1)[1] if sc.name.startswith('Loading_') else None
        if vid and (not only or vid in only):
            render_scene(sc, manifest)
    text = json.dumps(dict(sorted(manifest.items())), indent=1)
    text = re.sub(r'\[\s+([-\d,\s]+?)\s+\]', lambda m: '[' + re.sub(r'\s+', ' ', m.group(1)) + ']', text)
    with open(MANIFEST, 'w', encoding='utf8', newline='\n') as fh:
        fh.write(text + '\n')
    print('[render] wrote', os.path.relpath(MANIFEST, REPO))


if __name__ == '__main__':
    args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    if bpy.data.filepath and any(s.name.startswith('Loading_') for s in bpy.data.scenes):
        if '--save' in args:
            sys.path.insert(0, HERE)
            import blend_save
            for s in bpy.data.scenes:
                if s.name.startswith('Loading_'):
                    setup_render(s)
            blend_save.save(bpy.data.filepath, log=lambda *a: print('[render]', *a))
            print('[render] saved the HD render settings into', os.path.basename(bpy.data.filepath))
        render_all([a for a in args if not a.startswith('--')] or None)
