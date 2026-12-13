// Files a rented machine fetches from R2 with its rental key (user, 2026-12-13): the boot packs in our own bucket
// midsentence-boot (BOOT), and model files. Models come from our bucket or, read only, from kinetic's bucket
// kinetic-models (SHARED; user, 2026-12-13: "may READ model files", never write, delete, rename or upload there).
// Nothing here writes to any bucket.

/** The only methods ever used on a bucket here. SHARED is reached only through `readOnly`, which keeps just these. */
export type ReadBucket = Pick<R2Bucket, 'get' | 'head'>

/** A bucket with nothing but get and head: no put, delete or multipart upload, whatever the binding itself offers. */
export const readOnly = (b: ReadBucket): ReadBucket => ({ get: b.get.bind(b), head: b.head.bind(b) })

/** Model files a machine may fetch: exact keys, and the bucket each is read from. Extend it here for the splat work. */
export const MACHINE_MODELS: Record<string, 'shared' | 'boot'> = {
  // kinetic-models (read only): MiniMax H3 for clips, Krea 2 for portraits.
  'diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors': 'shared',
  'text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors': 'shared',
  'vae/minimax_h3_video_vae_fp16.safetensors': 'shared',
  'vae/minimax_h3_audio_vae_fp32.safetensors': 'shared',
  'model_patches/minimax_h3_fun_controlnet_union_2.0_pruned_int8_convrot.safetensors': 'shared',
  'diffusion_models/krea2_turbo_int8_convrot.safetensors': 'shared',
  'text_encoders/qwen3vl_4b_fp8_scaled.safetensors': 'shared',
  'vae/qwen_image_vae.safetensors': 'shared',
  // midsentence-boot: what splat clips need that kinetic lacks.
  'models/loras/minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors': 'boot',
}

type Buckets = { BOOT?: ReadBucket; SHARED?: ReadBucket }

const refuse = (status: number, error: string) => new Response(JSON.stringify({ error }), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

/** One object, whole or a byte range (206), or its size for HEAD: what lets a machine fetch a file in parallel streams. */
export async function serveObject(bucket: ReadBucket, key: string, request: Request): Promise<Response> {
  if (request.method === 'HEAD') {
    const h = await bucket.head(key)
    return h ? new Response(null, { headers: { 'Content-Length': String(h.size), 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' } }) : refuse(404, 'No such file')
  }
  if (request.method !== 'GET') return refuse(405, 'GET or HEAD')
  const ranged = request.headers.has('Range')
  const o = await bucket.get(key, ranged ? { range: request.headers } : {}).catch(() => null)
  if (!o) return refuse(404, 'No such file')
  if (!('body' in o)) return refuse(416, 'Bad range')
  const headers = new Headers({ 'Content-Type': 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' })
  const r = o.range as { offset?: number; length?: number; suffix?: number } | undefined
  if (ranged && r) {
    const start = r.suffix !== undefined ? o.size - r.suffix : (r.offset ?? 0)
    const length = r.suffix !== undefined ? r.suffix : (r.length ?? o.size - start)
    headers.set('Content-Range', `bytes ${start}-${start + length - 1}/${o.size}`)
    headers.set('Content-Length', String(length))
    return new Response(o.body, { status: 206, headers })
  }
  headers.set('Content-Length', String(o.size))
  return new Response(o.body, { headers })
}

/** /api/machine/pack/<name>: a boot pack's part or manifest.json, from our own bucket. */
export function packFile(name: string, request: Request, env: Buckets): Promise<Response> | Response {
  if (!env.BOOT || !/^[\w][\w.-]{0,119}$/.test(name)) return refuse(404, 'No such pack')
  return serveObject(env.BOOT, name, request)
}

/** /api/machine/model/<key>: an allow-listed model file; any other key is refused before a bucket is touched. */
export function modelFile(key: string, request: Request, env: Buckets): Promise<Response> | Response {
  const from = Object.hasOwn(MACHINE_MODELS, key) ? MACHINE_MODELS[key] : undefined
  if (!from) return refuse(403, 'Not a file machines may fetch')
  const bucket = from === 'shared' ? (env.SHARED ? readOnly(env.SHARED) : undefined) : env.BOOT
  return bucket ? serveObject(bucket, key, request) : refuse(404, 'No such file')
}
