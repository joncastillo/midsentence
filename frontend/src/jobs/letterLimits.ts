export type LetterLimits = { target:number; revisions:number }
export const defaultLimits:LetterLimits = {target:95,revisions:5}
export function validLimits(value:unknown):value is LetterLimits {
  const v=value as LetterLimits | null
  return !!v && Number.isInteger(v.target) && v.target>=80 && v.target<=100 &&
    Number.isInteger(v.revisions) && v.revisions>=0 && v.revisions<=10
}
