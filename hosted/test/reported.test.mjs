// Questions candidates report: taken from the research, every one of them written for practice (user, 2026-12-18).
import test from 'node:test'
import assert from 'node:assert/strict'
import { REPORTED_MAX, reportedFor, reportedQuestions, reportedSection, researchExcerpt, withoutQuestions } from '../src/reported.ts'
import { generateQuestions, pruneQuestions } from '../src/coach.ts'
import { offers } from '../src/technical.ts'

const line = (i, kind = 'coding') => `@question | ${kind} | Reported question number ${i}: topic${i} with limit${i} and shape${i} | Engineer, onsite, 2025 | https://example.org/${i}`
const filler = '# The role in practice\n' + 'The team builds services for customers. '.repeat(400) + '\n'
const group = (id) => ({ id, title: 'Reported questions', guidance: 'Use the context first.', count: 5 })
const ai = (answer) => ({ asked: [], async run(_, input) { this.asked.push(input.messages[1].content); return { response: answer(input.messages[1].content, this.asked.length) } } })

test('question lines are read, also when a PDF broke them, and sorted into their group', () => {
  const text = [line(1), '- @question | Behavioral | Tell me about a', 'conflict at work | Phone screen,', '2024 | https://example.org/b', '', '@question | motivation | Why this company? | unknown | https://example.org/c', line(1), '@question | coding | short'].join('\n')
  const all = reportedQuestions(text)
  assert.deepEqual(all.map((q) => q.kind), ['coding', 'behavioural', 'motivation'])
  assert.equal(all[1].text, 'Tell me about a conflict at work')
  assert.equal(all[1].url, 'https://example.org/b')
  assert.equal(reportedFor('reported_behavioral', text).length, 2)
  assert.equal(reportedFor('reported_technical', text).length, 0)
  assert.equal(reportedFor('reported_coding', text).length, 1)
  assert.equal(reportedFor('algorithms', text).length, 0)
})

test('every reported question is written, also past the old limit and when the model leaves one out', async () => {
  const research = filler + '# Reported questions\n' + Array.from({ length: 23 }, (_, i) => line(i + 1)).join('\n')
  const writer = ai((prompt) => ({ questions: [...prompt.matchAll(/^(\d+)\. \[coding\] (.+?) \(/gm)].slice(1).map((m) => ({ n: Number(m[1]), text: 'Say: ' + m[2], code: '', listen_for: ['a'], tip: 'b' })) }))
  const { questions } = await generateQuestions(writer, group('reported_coding'), { resume: 'private resume', job_description: 'C++', context: research }, [])
  assert.equal(questions.length, 23)
  assert.equal(writer.asked.length, 3)
  assert.equal(questions[0].text, 'Reported question number 1: topic1 with limit1 and shape1') // left out by the model: kept as reported
  assert.equal(questions[22].text, 'Say: Reported question number 23: topic23 with limit23 and shape23')
  assert.equal(questions[22].reported, 'Engineer, onsite, 2025 | https://example.org/23')
  assert.equal(new Set(questions.map((q) => q.id)).size, 23)
  assert.ok(writer.asked.every((p) => !p.includes('private resume')))
  await assert.rejects(generateQuestions({ run: async () => { throw new Error('down') } }, group('reported_coding'), { resume: '', job_description: 'C++', context: research }, []), /down/)
})

test('research without question lines: its section reaches the writer, and more than five may be written', async () => {
  const research = filler.replace('# ', '') + 'Reported questions and rumours\nCandidates were asked to design an order book.\nOffers, rejections and feedback\nNone.'
  assert.equal(reportedSection(research), 'Candidates were asked to design an order book.')
  assert.equal(reportedSection(filler), '')
  const writer = ai(() => ({ questions: Array.from({ length: 12 }, (_, i) => ({ text: 'Question ' + i, listen_for: [], tip: '' })) }))
  const { questions } = await generateQuestions(writer, group('reported_technical'), { resume: '', job_description: '', context: research }, [])
  assert.equal(questions.length, 12)
  assert.match(writer.asked[0], /design an order book/)
  await generateQuestions(writer, { ...group('algorithms'), count: 4 }, { resume: '', job_description: '', context: research }, [])
  assert.match(writer.asked[1], /design an order book/)
})

test('an excerpt leads with the reported questions and keeps to its size', () => {
  const research = filler + Array.from({ length: 200 }, (_, i) => line(i)).join('\n')
  const cut = researchExcerpt(research, 6000)
  assert.ok(cut.length < 6200 && cut.startsWith('Questions candidates report being asked:') && cut.includes('The role in practice'))
  assert.equal(researchExcerpt('short', 6000), 'short')
})

test('reported questions are never pruned, and never taken for a confirmed round', async () => {
  const groups = [{ where: 'technical/reported_technical', title: 'R', reported: true, questions: ['a', 'b', 'c'].map((id) => ({ id, text: id })) }, { where: 'technical/algorithms', title: 'A', questions: ['d', 'e', 'f'].map((id) => ({ id, text: id })) }]
  const { drop } = await pruneQuestions(ai(() => ({ remove: [{ group: groups[0].where, id: 'a', why: 'unlikely' }, { group: groups[1].where, id: 'd', why: 'duplicate of a' }] })), { resume: '', job_description: '' }, groups)
  assert.deepEqual(drop.map((d) => d.id), ['d'])
  assert.deepEqual(offers('@question | coding | In the live coding interview I was asked to reverse a list | Engineer | https://example.org'), [])
})

test('the most useful come first: several sources, this role, lately, a real question; near repeats last', () => {
  const q = (text, where) => `@question | coding | ${text} | ${where} | https://example.org/x`
  const text = [q('Topic only: graphs and trees', 'Backend Engineer, 2025'), q('Build a nested checkbox component', 'Frontend, 2025'), q('Reverse a linked list in groups', 'unknown'),
    q('Design a tennis court booking function', 'Backend Engineer, onsite, 2025'), q('Merge overlapping meeting intervals', 'unknown, reported by 4 sources'), q('Merge the overlapping meeting intervals now', 'Backend Engineer, 2025')].join('\n')
  const order = reportedFor('reported_coding', text, 'Example: Backend Engineer').map((x) => x.text.split(' ').slice(0, 2).join(' '))
  assert.deepEqual(order, ['Merge overlapping', 'Design a', 'Reverse a', 'Build a', 'Topic only:', 'Merge the'])
  assert.ok(reportedFor('reported_coding', text, 'Example: Frontend Engineer').findIndex((x) => x.text.startsWith('Build')) < 3)
  assert.equal(REPORTED_MAX, 40)
})

test('letters and resumes do not get the question lines; an edit sees as many as fit', () => {
  const text = ['# Role', line(1), line(2), 'Pay is unknown.'].join('\n')
  assert.equal(withoutQuestions(text), '# Role\nPay is unknown.')
  assert.match(withoutQuestions(text, line(1).length + 5), /number 1[\s\S]*\[1 more question lines/)
  assert.equal(withoutQuestions('plain'), 'plain')
})
