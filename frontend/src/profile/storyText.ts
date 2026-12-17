// Also used by the Worker before saving a new telling.
export function hasStoryBlank(text: string) {
  return !text?.trim() || /[\[\]{}]|<[^>\n]+>|_{2,}|\b(?:TBD|TBC|TODO|XX+|X(?=\s*(?:%|hours?|days?|minutes?|seconds?|times|people))|insert (?:your|the|number|result|detail)|fill in (?:the|your))\b/i.test(text.normalize('NFKC'))
}
