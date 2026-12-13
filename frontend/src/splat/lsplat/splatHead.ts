// Vendored from likeness-splat (MIT, Sricharan Chiruvolu, github.com/raincrash/likeness-splat), src/splatAvatar.ts:
// a trained Gaussian-splat head posed by ICT expression weights. The tracker-driven parts are left out (MidSentence
// drives it from the interviewer's voice). See LICENSE in this folder.
// A trained Gaussian-splat head, posed by ICT expression weights and a head rotation.
//
//   const avatar = await SplatHead.load("avatars/synthetic.lsplat", ictModel);
//   scene.add(avatar.object);
import * as THREE from "three";
import type { IctModel } from "./ict";
import { allocFrames, localCovariances, placeGaussians, triangleFrames, type TriangleFrames } from "./binding";
import { boundTriangles, parseAvatar, type SplatAvatar } from "./format";
import { SplatMesh } from "./splatRenderer";

export class SplatHead {
  /** Add this to the scene. Its rotation follows the head; it pivots about the face. */
  readonly object = new THREE.Group();
  readonly mesh: SplatMesh;
  readonly data: SplatAvatar;
  /** Milliseconds of CPU work in the last pose update (mesh, triangle frames, upload prep). */
  lastUpdateMs = 0;

  private readonly pivot = new THREE.Group();
  private readonly tris: Uint32Array;
  private readonly frames: TriangleFrames;
  private readonly positions: Float32Array;
  private readonly weights: Float32Array;
  private readonly gain: Float32Array | null;
  private readonly bias: Float32Array | null;
  private readonly targetQuat = new THREE.Quaternion();

  private readonly model: IctModel;

  private constructor(data: SplatAvatar, model: IctModel) {
    this.model = model;
    this.data = data;
    const h = data.header;
    if (h.expressionNames.length !== model.nE || h.expressionNames.some((n, i) => n !== model.expressionNames[i])) {
      throw new Error("this avatar was trained with a different ICT face model (expression list differs)");
    }
    model.setIdentity(h.identity);
    this.tris = boundTriangles(data, model.tris, model.meta.parts);
    this.frames = allocFrames(h.triangleCount);
    this.positions = new Float32Array(model.nV * 3);
    this.weights = new Float32Array(model.nE);
    const corr = h.expressionCorrection;
    this.gain = corr ? Float32Array.from(corr.gain) : null;
    this.bias = corr ? Float32Array.from(corr.bias) : null;
    const cov = localCovariances(data.quat, data.scale, h.count);
    this.mesh = new SplatMesh(
      { count: h.count, tri: data.tri, mean: data.mean, cov, color: mouthCalmed(data, model.meta.parts), opacity: neckFaded(data, model, this.tris, cov), sh1: data.sh1, filter3d: data.filter3d, dyn: data.dyn },
      h.triangleCount,
    );

    // Pivot about the face (like likeness's built-in head), not the neck.
    const box = new THREE.Box3().setFromArray(model.base);
    const centre = box.getCenter(new THREE.Vector3());
    centre.y += (box.max.y - box.min.y) * 0.1;
    this.mesh.position.copy(centre).negate();
    this.pivot.add(this.mesh);
    this.object.add(this.pivot);
    this.setWeights(this.weights);
  }

  static async load(url: string | ArrayBuffer, model: IctModel): Promise<SplatHead> {
    let buf: ArrayBuffer;
    if (typeof url === "string") {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`loading ${url}: ${res.status}`);
      buf = await res.arrayBuffer();
    } else {
      buf = url;
    }
    return new SplatHead(parseAvatar(buf), model);
  }

  get count(): number {
    return this.data.header.count;
  }

  /**
   * How the avatar was captured: vertical field of view (degrees) and camera distance (metres). Viewing it
   * through the same lens keeps its proportions; avatars from older trainers fall back to a webcam-like view.
   */
  get preferredCamera(): { fovY: number; distance: number } {
    return this.data.header.camera ?? { fovY: 28, distance: 0.72 };
  }

  /** Poses the Gaussians for ICT expression weights (model.expressionNames order). */
  setWeights(weights: ArrayLike<number>): void {
    const t0 = performance.now();
    this.model.evaluate(weights, this.positions);
    triangleFrames(this.positions, this.tris, this.frames);
    this.mesh.setFrames(this.frames);
    const map = this.data.header.dynamicColor?.map;
    if (map) {
      const z = map.map((row) => row.reduce((acc, m, e) => acc + m * (weights[e] ?? 0), 0));
      this.mesh.setDynamicZ(z);
    }
    this.lastUpdateMs = performance.now() - t0;
  }

  /** Head rotation (camera-frame quaternion, as in LikenessFrame); eased towards per frame by update(). */
  setHeadRotation(x: number, y: number, z: number, w: number): void {
    const len = Math.hypot(x, y, z, w);
    if (len > 1e-6 && Number.isFinite(len)) this.targetQuat.set(x / len, y / len, z / len, w / len);
  }

  /**
   * Weights from another source (MidSentence: the voice, through wav2arkit) given the avatar's learnt expression
   * correction, as tracked weights were in training (the part of applyTracker that is left out here).
   */
  setDriven(weights: ArrayLike<number>): void {
    const { gain, bias } = this;
    for (let i = 0; i < this.weights.length; i++) {
      const v = weights[i] ?? 0;
      this.weights[i] = gain && bias ? Math.min(1.2, Math.max(-0.2, v * gain[i] + bias[i])) : v;
    }
    this.setWeights(this.weights);
  }

  /** Call once per rendered frame. */
  update(): void {
    this.pivot.quaternion.slerp(this.targetQuat, 0.5);
  }

  dispose(): void {
    this.mesh.dispose();
  }

}

/**
 * MidSentence: the neck fades out where the training cut-outs ended (user, 2026-12-13: "a multicolor necklace" at the
 * neck, in round 1 and round 2). The points at the foot of the neck, where the training frames' cut-outs ended, were barely
 * seen in training and take most of their colour from the viewing angle, which shows as a band of coloured dots. Below
 * the line (where the neck's skin ends in the training frames, found by eye on both rounds of her_v2) their opacity fades
 * to nothing over 1.5 cm, at rest (the neck hardly moves with the face).
 */
/**
 * MidSentence: the inside of the mouth is drawn in one tint (user, 2026-12-14: "dots like point clouds in front when she
 * speaks"). The training clips almost never showed an open mouth, so the teeth, gums and mouth socket learnt a speckle of
 * red, green and yellow points that shows whenever the mouth opens. Each point of those parts keeps its own brightness
 * (they also paint the lower lip, and the inside's shadow) and takes most of the way the part's middle colour at that
 * brightness: darkening them instead turned the lower lip and chin dark.
 */
const MOUTH_PARTS = new Set(["mouth_socket", "gums_tongue", "teeth"]);
const MOUTH_CALM = 0.85;

function mouthCalmed(data: SplatAvatar, parts: Record<string, { tris: [number, number] }>): Uint8Array {
  const out = Uint8Array.from(data.color);
  const c = data.color;
  const lum = (i: number) => 0.3 * c[i * 3] + 0.59 * c[i * 3 + 1] + 0.11 * c[i * 3 + 2];
  let at = 0;
  for (const name of data.header.parts) {
    const p = parts[name];
    const from = at, to = at + (p ? p.tris[1] - p.tris[0] : 0);
    at = to;
    if (!MOUTH_PARTS.has(name)) continue;
    const mine: number[] = [];
    for (let i = 0; i < data.header.count; i++) if (data.tri[i] >= from && data.tri[i] < to) mine.push(i);
    if (!mine.length) continue;
    const mid = [0, 1, 2].map((k) => mine.map((i) => c[i * 3 + k]).sort((x, y) => x - y)[mine.length >> 1]);
    const midLum = Math.max(1, 0.3 * mid[0] + 0.59 * mid[1] + 0.11 * mid[2]);
    for (const i of mine) {
      const k = lum(i) / midLum;
      for (let ch = 0; ch < 3; ch++)
        out[i * 3 + ch] = Math.round(Math.min(255, c[i * 3 + ch] * (1 - MOUTH_CALM) + mid[ch] * k * MOUTH_CALM));
    }
  }
  return out;
}

const NECK_END_Y = -0.155;
const NECK_FADE_M = 0.015;

function neckFaded(data: SplatAvatar, model: IctModel, tris: Uint32Array, cov: Float32Array): Uint8Array {
  const n = data.header.count;
  const positions = new Float32Array(model.nV * 3);
  model.evaluate(new Float32Array(model.nE), positions);
  const frames = allocFrames(data.header.triangleCount);
  triangleFrames(positions, tris, frames);
  const mean = new Float32Array(n * 3);
  placeGaussians({ count: n, tri: data.tri, mean: data.mean, cov }, frames, mean, new Float32Array(n * 6));
  const out = Uint8Array.from(data.opacity);
  for (let i = 0; i < n; i++) {
    const below = NECK_END_Y - mean[i * 3 + 1];
    if (below > 0) out[i] = Math.round(out[i] * Math.max(0, 1 - below / NECK_FADE_M));
  }
  return out;
}
