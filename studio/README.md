# Motion 3D Studio

Your own 3D animation studio in the browser. Works on Android, iPhone and computers. Every part is original code in this folder: no outside engines, libraries or AI services.

Open it: **https://ayubalaundry.github.io/studio/**

On a phone you can add it to your home screen (Share → Add to Home Screen on iPhone, ⋮ → Add to Home screen on Android) so it opens like an app.

## What it does

| Area | What you can do |
|---|---|
| Viewport | One finger orbits, two fingers zoom and pan. Mouse: drag, wheel, right-drag. |
| Edit | Tap to select. Move / Rotate / Scale tools with axis lock. Exact numbers in the Object tab. Undo / redo. |
| Built-in assets | Characters (man, woman, elder, rigged with a jaw), houses, office tower, bungalow, walls, fence, gate, road, street lamp, car, bench, trees, palm tree, rock, bush, grass, table, chair, bed, sofa, pulpit, basic shapes. |
| Import | GLB (best: keeps rig, textures, animations), glTF (select it with its .bin and images), OBJ. FBX must be converted to GLB first. |
| Image → 3D | Upload one picture or a character sheet. It finds every view, uses the front for shape and face, the side for body depth, the back for the back texture, then auto-rigs it. |
| Rigging | 18-joint skeleton with jaw. Pose mode shows joint dots: tap one, rotate it. "Auto-rig as character" works on any standing person model. |
| Animation | ◆ Key saves the pose or object at the current time. Imported animations appear in the clip list. |
| Lip sync | Select a character → Object tab → Voice recording. The jaw follows the real voice and the sound plays with the animation and goes into video recordings (on browsers that allow it). |
| Output | Record video (1024×576, 576×1024, 1024×1024, 1920×1080), PNG still, GLB export, save/open project (.m3d). Work is autosaved in the browser. |

## Command console (for Claude or scripts)

File → Command console, paste a JSON list. Also available as `studio.run([...])`.

```json
[
  {"clear": true},
  {"add": "Grass ground"},
  {"add": "House", "at": [-5, 0, -7]},
  {"character": {"name": "Tunde", "shirt": "#b3141a", "trousers": "#1d1d22", "skin": "#7a4b2e"}, "at": [0, 0, 0]},
  {"pose": {"character": "Tunde", "bone": "upperarm.L", "r": [0, 0, -70], "time": 0}},
  {"pose": {"character": "Tunde", "bone": "upperarm.L", "r": [0, 0, 40], "time": 1.5}},
  {"set": {"name": "Tunde", "t": [0, 0, 2], "r": [0, 30, 0], "time": 2}},
  {"env": {"sunHeight": 15, "sunColor": "#ffb070"}},
  {"camera": {"target": [0, 1, 0], "dist": 6, "yaw": 25, "pitch": 12}},
  {"duration": 6}
]
```

Joint names: hips, spine, chest, neck, head, jaw, upperarm.L/R, forearm.L/R, hand.L/R, thigh.L/R, shin.L/R, foot.L/R.

A scene file placed in this repo can be opened straight from a link: `https://ayubalaundry.github.io/studio/?project=projects/my-scene.m3d`

## Files

- `js/math.js`: matrices, quaternions
- `js/gl.js`: WebGL2 renderer (lighting, shadows, skinning, picking)
- `js/geo.js`: shapes, asset library, humanoid character
- `js/loaders.js`: GLB / glTF / OBJ importers
- `js/img3d.js`: character sheet → 3D
- `js/rig.js`: auto-rigging
- `js/app.js`: the studio app
