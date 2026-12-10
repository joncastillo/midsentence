"""Turn one picture of a face into a 3D head mesh with Hunyuan3D-2 (development aid for the interviewer's face).

Run with the Hunyuan3D-2 environment, not the backend's:
    D:\\ai_models\\hunyuan3d2\\.venv\\Scripts\\python.exe scripts\\head_from_image.py <image> <out_dir> [--texture]

Writes <out_dir>/input_rgba.png (background removed), head.glb and head.obj; with --texture also head_textured.glb.
Shape needs about 6 GB of VRAM, shape plus texture about 16 GB (Hunyuan3D-2 README).
"""
from __future__ import annotations

import argparse
import time
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("image", type=Path)
    parser.add_argument("out_dir", type=Path)
    parser.add_argument("--texture", action="store_true")
    parser.add_argument("--steps", type=int, default=50)
    parser.add_argument("--seed", type=int, default=1234)
    parser.add_argument("--octree", type=int, default=380)
    args = parser.parse_args()

    import torch
    from PIL import Image
    from hy3dgen.rembg import BackgroundRemover
    from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline

    args.out_dir.mkdir(parents=True, exist_ok=True)
    image = Image.open(args.image).convert("RGBA")
    if image.getextrema()[3][0] == 255:  # no transparency yet
        image = BackgroundRemover()(image.convert("RGB"))
    image.save(args.out_dir / "input_rgba.png")

    started = time.time()
    shape = Hunyuan3DDiTFlowMatchingPipeline.from_pretrained("tencent/Hunyuan3D-2")
    mesh = shape(
        image=image,
        num_inference_steps=args.steps,
        octree_resolution=args.octree,
        generator=torch.manual_seed(args.seed),
    )[0]
    mesh.export(args.out_dir / "head.glb")
    mesh.export(args.out_dir / "head.obj")
    print(f"shape: {len(mesh.vertices)} vertices, {len(mesh.faces)} faces, {time.time() - started:.0f}s")
    print(f"bounds: {mesh.bounds.tolist()}")

    if args.texture:
        del shape
        torch.cuda.empty_cache()
        from hy3dgen.texgen import Hunyuan3DPaintPipeline

        started = time.time()
        paint = Hunyuan3DPaintPipeline.from_pretrained("tencent/Hunyuan3D-2")
        textured = paint(mesh, image=image)
        textured.export(args.out_dir / "head_textured.glb")
        print(f"texture: {time.time() - started:.0f}s")


if __name__ == "__main__":
    main()
