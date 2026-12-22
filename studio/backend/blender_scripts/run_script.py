# Runs INSIDE Blender: executes the user's bpy script on an empty scene, then exports the result as GLB.
import bpy, sys

code_path, dst = sys.argv[sys.argv.index("--") + 1:][:2]
bpy.ops.wm.read_factory_settings(use_empty=True)
with open(code_path, encoding="utf-8") as f:
    code = f.read()
exec(compile(code, "motion3d_script.py", "exec"), {"__name__": "__main__", "bpy": bpy})
bpy.ops.export_scene.gltf(filepath=dst, export_format="GLB", export_animations=True)
