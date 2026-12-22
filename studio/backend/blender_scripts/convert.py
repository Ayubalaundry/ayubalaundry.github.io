# Runs INSIDE Blender (blender -b --python convert.py -- <input> <output>).
# Opens or imports the input, then saves/exports the output with Blender's own tools.
import bpy, os, sys

src, dst = sys.argv[sys.argv.index("--") + 1:][:2]
ext = os.path.splitext(src)[1].lower()
out = os.path.splitext(dst)[1].lower()

if ext == ".blend":
    bpy.ops.wm.open_mainfile(filepath=src)
else:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=src)
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=src, automatic_bone_orientation=True)
    elif ext == ".obj":
        bpy.ops.wm.obj_import(filepath=src)
    elif ext == ".stl":
        if hasattr(bpy.ops.wm, "stl_import"):
            bpy.ops.wm.stl_import(filepath=src)
        else:
            bpy.ops.import_mesh.stl(filepath=src)

if out == ".glb":
    bpy.ops.export_scene.gltf(filepath=dst, export_format="GLB", export_animations=True, export_skins=True, export_apply=False)
elif out == ".blend":
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=dst, compress=True)
elif out == ".fbx":
    bpy.ops.export_scene.fbx(filepath=dst, add_leaf_bones=False)
