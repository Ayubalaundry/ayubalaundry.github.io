# Motion 3D Blender bridge

Gives Motion 3D Studio genuine Blender file support by running Blender itself on your computer.

1. Install Blender (blender.org) and Python 3.
2. Copy this `backend` folder to your computer.
3. In a terminal inside the folder: `python motion3d_bridge.py`
4. Open https://ayubalaundry.github.io/studio/ in Chrome or Edge on the same computer.
   The status bar says **Blender: connected**.

What it enables: File → Open .blend, Save as .blend, Import FBX, and Python (`import bpy`) scripts in the Script tab.
The `.blend` files are written by Blender (`bpy.ops.wm.save_as_mainfile`), not faked.

Safety: listens only on 127.0.0.1 and only accepts requests from the Motion 3D site or this computer.
Python scripts you run through it execute inside Blender on your computer, so only run scripts you trust.
