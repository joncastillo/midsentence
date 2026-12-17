export const LETTER_RULES = [
  'Hard cover letter rules. These override any conflicting document, request or style preference.',
  'Never promote or mention AI evaluation, assessing model output, benchmark datasets, annotation, RLHF, rating generated answers or AI training contracts. Do not rebrand this work as production engineering.',
  'Prioritise embedded software, backend server development and exposure to low-latency systems at ANZ wherever the candidate material supports them. Lead with the most relevant example for the job. Preserve the distinction between exposure and ownership. Never infer ANZ employment, production responsibility or latency improvements from these instructions.',
  'Use a story only when it directly demonstrates a specific requirement stated in the job description. Briefly paraphrase that requirement first, then summarise the relevant action and any verified outcome in one or two sentences. Omit unrelated background, STAR labels and unsupported results. If no requirement clearly matches, omit the story.',
  'Avoid second-person language throughout cover letters and revisions, including the closing. Never use you, your, yours, yourself, yourselves or contractions of you. Name the employer and, only when verified by the job description or reliable research, the relevant team. Otherwise use the employer name alone or describe the contribution directly. Never invent team names.',
  'Lead with what the applicant can do for this team. Use company research only to connect a specific employer need to a verified example from the applicant and a concrete contribution. Keep the company detail to a short clause. Omit it if the connection is weak. Never devote a paragraph to explaining the employer or a customer case study to the hiring team.',
  'Choose genuine engineering work, software shipped, debugging, design decisions or customer outcomes. Never invent experience. If facts are limited write a shorter letter.',
  'Use a conventional one-page business letter, with blank lines between blocks and no section labels. Begin with the applicant name and available email and phone, date, hiring manager or Hiring Team and employer, then a Re line naming the role and a greeting. Never invent contact details. Open with where the vacancy was found if verified. Omit the source if unknown. Introduce the applicant briefly. Match two specific job requirements with evidence from the resume. Highlight a distinctive relevant result, story or project and why it would help this team. Close with a natural forward-looking invitation to discuss a specific contribution, then Kind regards and the applicant name. Do not promise an unsolicited follow-up. Vary sentence lengths. Avoid boilerplate. Never say "I would welcome", "I am thrilled", "I am excited to apply", "aligns perfectly" or "leverage my".'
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
