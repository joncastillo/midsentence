import { useSyncExternalStore, type ImgHTMLAttributes } from 'react'

// Her still picture: the one the administrator made in the Interviewer tab if there is one (kept by the site), else the
// picture the page was built with.
let version = 0
const seen = new Set<() => void>()
/** Call after the picture on the site changed, so every page showing her loads it again. */
export function facePictureChanged() {
  version++
  seen.forEach((f) => f())
}
const BUILT_IN = '/interviewer.jpg'

export function HerPicture(props: ImgHTMLAttributes<HTMLImageElement>) {
  const v = useSyncExternalStore(
    (f) => (seen.add(f), () => void seen.delete(f)),
    () => version,
  )
  return (
    <img
      alt="Your interviewer"
      {...props}
      key={v}
      src={`/api/interviewer/face.jpg?v=${v}`}
      onError={(e) => {
        const img = e.currentTarget
        if (img.src.endsWith(BUILT_IN)) img.hidden = true
        else img.src = BUILT_IN
      }}
    />
  )
}
