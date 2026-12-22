# Roadmap

Plans, not promises. No dates are set.

## Near term

- Ship the iOS and Android apps (currently in development).

## 3D and XR

The [3D viewer](using.md#3d-graph) compares surfaces, parametric curves, points and vectors on shared axes. You can set the x, y and t sampling ranges. The [scene format](architecture.md#3d-scenes) carries the geometry, scale and colors as JSON data. The web app starts three.js only when a surface opens.

1. **Quest VR via WebXR.** Draw a scene in the headset browser with no install.
2. **Native XR fallback.** If WebXR falls short, Godot is the main option since its MIT license matches this repo and it exports to Quest.
3. **Slopculator Unreal Edition.** A calculator that needs a AAA engine to draw a parabola is funny. It has to be a separate download because Epic's EULA can't ship inside an MIT repo.
