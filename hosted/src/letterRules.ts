export const LETTER_RULES = [
  'Hard cover letter rules. These override any conflicting document, request or style preference.',
  'Never promote or mention AI evaluation, assessing model output, benchmark datasets, annotation, RLHF, rating generated answers or AI training contracts. Do not rebrand this work as production engineering.',
  'Prioritise embedded software, backend server development and exposure to low-latency systems at ANZ wherever the candidate material supports them. Put the most relevant example first. Preserve the distinction between exposure and ownership. Never infer ANZ employment, production responsibility or latency improvements from these instructions.',
  'Use a story only when it directly demonstrates a specific requirement stated in the job description. Name that requirement first, in a few words taken from the posting and plainly as something the posting asks for, then summarise the relevant action and any verified outcome in one or two sentences. Omit unrelated background, STAR labels and unsupported results. If no requirement clearly matches, omit the story.',
  'Avoid second-person language throughout cover letters and revisions, including the closing. Never use you, your, yours, yourself, yourselves or contractions of you. Name the employer and, only when verified by the job description or reliable research, the relevant team. Otherwise use the employer name alone or describe the contribution directly. Never invent team names.',
  'Never tell the employer what it already knows. Leave out any sentence that explains its business, its software, its needs or general engineering wisdom, such as "The execution software needs to perform under tight constraints and be easy to test" or "Reliable connectivity also depends on diagnosing failures that only appear with particular message sequences". Every sentence in the body must say something about the applicant or name what the posting asks for. Company research may appear only as a short clause giving a verified reason for applying. Omit it if the connection is weak.',
  'Choose genuine engineering work, software shipped, debugging, design decisions or customer outcomes. Never invent experience. If facts are limited write a shorter letter.',
  'Use a conventional one-page business letter, with blank lines between blocks and no section labels. Begin with the applicant name and available email and phone, date, hiring manager or Hiring Team and employer, then a Re line naming the role and a greeting. Never invent contact details.',
  'First paragraph: say which role is being applied for and where the vacancy was found, for example "I am writing to apply for the Software Engineer role at Example, which I found on SEEK." Name the site as people say it (SEEK, LinkedIn, the company careers page), never its web address. Omit the source if unknown. Then give a brief background in one or two sentences: current or latest role, years of experience if stated, and main field.',
  'Next, one short paragraph for each of two or three requirements that matter most in the posting. Follow this order: the requirement, the matching background, one concrete example. For example "The requirements mention modern C++ and Linux. I believe my background in embedded software is a great fit because at Example I wrote and debugged C++ services on Linux." Use that "I believe my background in ... is a great fit because ..." sentence once, in the paragraph for the most important requirement, and go straight to the example in the others, worded a little differently, for example "The role also asks for". Never claim a fit without the example that shows it.',
  'Last paragraph: one or two plain, forward-looking sentences saying the applicant is available for an interview and would be glad to discuss the role, then Kind regards and the applicant name. Do not promise an unsolicited follow-up.',
  'Keep every paragraph simple and direct, with two to four short sentences and one idea in each sentence. Use everyday words. The paragraphs together run to about 180 to 280 words. Avoid scene-setting, abstract subjects, lists of three for rhythm, and sentences that comment on the sentence before. Never say "I would welcome", "I am thrilled", "I am excited to apply", "aligns perfectly" or "leverage my".',
  'Write in plain ASCII characters only, as typed on a keyboard, with straight quotes and apostrophes. No em or en dashes, curly quotes, ellipses, bullet characters, arrows, emoji or emoticons.'
].join(' ')

export function letterProblem(text: string) {
  const s = text.normalize('NFKC').toLowerCase().replace(/\ba\.i\.?/g,'ai').replace(/['’]/g,'').replace(/[^a-z0-9.]+/g,' ')
  const prose = text.normalize('NFKC').replace(/https?:\/\/\S+|[\w.+-]+@[\w.-]+/gi,' ')
  if (/\byou(?:r(?:s|self|selves)?)?\b/i.test(prose)) return 'Replace second-person language with the employer name and a verified team if available. Rephrase the closing without addressing the reader directly.'
  const model = '\\b(?:ai|artificial intelligence|llms?|large language models?|language models?|generative models?|models?|chatbots?|machine learning)\\b'
  const review = '\\b(?:evaluat\\w*|evals?|rating|rated|rater|assess\\w*|scor(?:ing|ed|er)|annotat\\w*|grad(?:ing|ed|er)|benchmark\\w*|rank(?:ing|ed)|review(?:ing|ed|er)?)\\b'
  if (new RegExp(model+'[^.]{0,48}'+review+'|'+review+'[^.]{0,48}'+model).test(s) ||
    /\b(rlhf|rating generated answers|reviewing generated responses|data annotation|ai train(?:er|ing)|training ai|coding datasets?|preference labelling)\b/.test(s)) return 'Use a different engineering example and omit all model evaluation work.'
  if (/\b(i would welcome|id welcome|i welcome the opportunity|i am thrilled|i am excited to apply|im excited to apply|aligns perfectly|leverage my)\b/.test(s)) return 'Replace the formulaic wording with specific personal language.'
  return ''
}

const PLAIN: Record<string, string> = {
  '\u{2018}': "'", '\u{2019}': "'", '\u{201a}': "'", '\u{201b}': "'", '\u{2032}': "'", '\u{201c}': '"', '\u{201d}': '"', '\u{201e}': '"', '\u{2033}': '"',
  '\u{ab}': '"', '\u{bb}': '"', '\u{2022}': '-', '\u{25aa}': '-', '\u{25cf}': '-', '\u{25e6}': '-', '\u{b7}': '-', '\u{2010}': '-', '\u{2011}': '-', '\u{2212}': '-',
  '\u{2044}': '/', '\u{d7}': 'x', '\u{2192}': 'to', '\u{2264}': '<=', '\u{2265}': '>=', '\u{2248}': 'about ', '\u{b5}': 'u', '\u{3bc}': 'u', '\u{b0}': ' degrees ',
  '\u{20ac}': 'EUR ', '\u{a3}': 'GBP ', '\u{df}': 'ss', '\u{e6}': 'ae', '\u{c6}': 'AE', '\u{153}': 'oe', '\u{152}': 'OE', '\u{f8}': 'o', '\u{d8}': 'O',
  '\u{142}': 'l', '\u{141}': 'L', '\u{f0}': 'd', '\u{fe}': 'th', '\u{131}': 'i', '\u{111}': 'd', '\u{110}': 'D',
}
/** Only characters found on a keyboard (user, 2026-12-18): typographic marks in their plain form, accents off, the rest dropped. */
export function plainAscii(text: string) {
  return text
    .replace(/\r\n?|[\u{2028}\u{2029}]/gu, '\n')
    .replace(/[\u{ae}\u{2122}\u{a9}]/gu, '')
    .replace(/(\d)[ \t]*[\u{2012}-\u{2015}][ \t]*(?=\d)/gu, '$1-')
    .replace(/(^|\n)[ \t]*[\u{2012}-\u{2015}][ \t]*/gu, '$1- ')
    .replace(/[^\S\n]*[\u{2012}-\u{2015}][^\S\n]*/gu, ', ')
    .replace(/[^\x00-\x7f]/gu, (c) => PLAIN[c] ?? c)
    .normalize('NFKD')
    .replace(/[^\x00-\x7f]/gu, (c) => PLAIN[c] ?? '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
    .replace(/(^|\s)[:;]-?[)(DPp](?=\s|$)/g, '$1')
    .replace(/(\S)[ \t]{2,}/g, '$1 ')
    .replace(/[ \t]+(?=\n|$)/g, '')
    .replace(/ +([,.])(?=\s|$)/g, '$1')
    .trim()
}
