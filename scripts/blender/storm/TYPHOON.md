# MidSentence typhoon loops

Open `data/background/storm/ultra/preview.html` to switch shots at the same time. Both videos contain lightning flashes. Each silent loop lasts 24 seconds at 3840 × 2160 and 60 fps.

## Sources

The room, furniture, wood geometry, lighting and camera paths are built in Blender by `hurricane.py` and `furnish.py`. The packed Blender files contain a stationary camera for the lighting passes and a pan preview camera. The finished motion also requires `typhoon.py`, which draws the sky, pines, weather, candle and steam with OpenGL. The individual lighting passes are intermediates.

The diffuse and OpenGL normal maps are [Poly Haven CC0 textures](https://polyhaven.com/license) for [coated pine](https://polyhaven.com/a/coated_pine), [dark planks](https://polyhaven.com/a/dark_planks), [Japanese cedar](https://polyhaven.com/a/japanese_cedar_planks) and [American walnut](https://polyhaven.com/a/american_walnut_veneer). Both output directories contain the 8K JPEGs named `asset-Diffuse.jpg` and `asset-nor_gl.jpg`. Texture quality and lighting depend on the source materials.

## Rendering

Use Blender 5.3, Python with ModernGL, NumPy and Pillow, and FFmpeg with h264_nvenc. Use a fresh output directory with the eight textures for each shot. These commands run from the repository root.

```powershell
$src = 'scripts/blender/storm'
$take = 'data/background/storm/ultra'
$python = 'data/background/storm/venv/Scripts/python.exe'
$blender = 'D:/Apps/blender/blender-5.3.1-windows-x64/blender.exe'
& $blender -b --python-exit-code 1 -P "$src/hurricane.py" -- $take 8192 128 0
& $blender -b --python-exit-code 1 -P "$src/hurricane.py" -- "$take/wide" 8192 128 1.12
& $python "$src/typhoon.py" $take 3840 2160 60 still 0 1.97 12 19.38 24
& $python "$src/typhoon.py" $take 3840 2160 60 typhoon-window
& $python "$src/typhoon.py" "$take/wide" 3840 2160 60 typhoon-cabin
```

For the original close shot the final desk dressing was rendered separately with an extra `desk` argument after the camera offset. The compositor includes these cropped passes whenever present. A fresh full render already contains those props.

## Corner window revision

The later, separately rendered version lives in data/background/storm/glass. Use the same commands with glasshouse.py, glass.py and the glass-window and glass-cabin output names. Use the glass folder in place of ultra. The front and left window apertures use corner.frag, with the outside drawn by panorama.frag and grove.vert/frag. Roots share a wind field, branches inherit the trunk deflection at their attachment height, and shoots receive a smaller delayed motion. Needle and leaf clusters are procedurally drawn alpha textures on 3D branches. Window reflections and refraction are shader approximations. The sole warm practical is the candle. The sky and display provide the cool light.
