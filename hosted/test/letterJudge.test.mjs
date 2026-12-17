import test from 'node:test'
import assert from 'node:assert/strict'
import { grade, refineLetter, rubric } from '../src/letterJudge.ts'

const fixture = score=>({
  scores:Object.fromEntries(Object.keys(rubric).map(k=>[k,score])),
  feedback:'Use the debugging example.', unsupportedExperience:false,
  unsupportedCompanyClaim:false, wrongRoleOrEmployer:false, evaluationWork:false, stockLanguage:false,
})
const run = scores => refineLetter(async prior=>({text:'Draft '+(1+(prior?.round||0)),by:'Writer'}),
  async text=>({...grade(scores.shift(),text),judge:'Judge'}),()=>{})

test('weighted score is computed locally without rounding up and incomplete scores fail closed',()=>{
  const r=fixture(95)
  r.scores['Job alignment']=94
  assert.equal(grade(r,'Test').score,94.8)
  r.scores['Factual accuracy']=101
  assert.throws(()=>grade(r,'Test'))
  assert.throws(()=>grade({scores:{}},'Test'))
  assert.throws(()=>grade({...fixture(100),stockLanguage:'false'},'Test'))
  assert.ok(grade(fixture(100),'I would welcome a call').rejected.length)
})
test('five hard failures cannot win at 100 and 95 stops immediately',async()=>{
  const bad=['unsupportedExperience','unsupportedCompanyClaim','wrongRoleOrEmployer','evaluationWork','stockLanguage']
  const result=await run([...bad.map(k=>({...fixture(100),[k]:true})),fixture(95)])
  assert.equal(result.best.round,6)
  assert.equal((await run([fixture(95),fixture(100)])).rounds.length,1)
})
test('only five revisions and keep highest eligible score even if later drafts regress',async()=>{
  const result=await run([80,93,89,90,88,87,99].map(fixture))
  assert.equal(result.rounds.length,6)
  assert.equal(result.best.score,93)
  assert.equal(result.best.text,'Draft 2')
  assert.equal((await run(Array(6).fill({...fixture(99),unsupportedExperience:true}))).best,undefined)
})
test('discussion skips judgement and later model failure preserves a scored draft',async()=>{
  const r=await refineLetter(async()=>({reply:'Advice',text:'',by:'Writer'}),()=>assert.fail(),()=>{})
  assert.equal(r.answer.reply,'Advice')
  const partial=await run([fixture(85)])
  assert.equal(partial.best.score,85)
  assert.ok(partial.stopped)
})

import { judgeSystem } from '../src/letterJudge.ts'
import { LETTER_RULES, plainAscii } from '../src/letterRules.ts'
test('cover letter stories must match the posting and follow the requirement',()=>{
  assert.match(LETTER_RULES,/directly demonstrates a specific requirement stated in the job description/)
  assert.match(LETTER_RULES,/Name that requirement first/)
  assert.match(LETTER_RULES,/one or two sentences/)
  assert.match(judgeSystem,/penalise unrelated anecdotes/)
  assert.match(judgeSystem,/no penalty for omitting one/)
})

test('member target and revision cap apply independently, including zero', async()=>{
  const attempt=(target,revisions)=>refineLetter(async()=>({text:'Test',by:'Writer'}),
    async text=>({...grade(fixture(88),text),judge:'Judge'}),()=>{},{target,revisions})
  assert.equal((await attempt(100,0)).rounds.length,1)
  assert.equal((await attempt(88,10)).rounds.length,1)
  assert.equal((await attempt(89,2)).rounds.length,3)
  assert.equal((await attempt(100,10)).rounds.length,11)
})

test('second-person wording fails even at 100 percent, while names and contact links remain intact',()=>{
  for (const draft of ['I can help YOUR team.', 'Thank you.', 'You’ll find', "You'd see", 'yours sincerely', 'yourself', 'yourselves']) {
    assert.ok(grade(fixture(100),draft).rejected.length)
  }
  for (const draft of ['I can help Mistral’s engineering team.', 'I worked at YouTube.', 'you@example.org https://example.org/your']) {
    assert.equal(grade(fixture(100),draft).rejected.length,0)
  }
})

test('letters follow the usual structure and never explain the employer to itself',()=>{
  for (const part of ['where the vacancy was found','brief background','The requirements mention','is a great fit because','available for an interview'])
    assert.ok(LETTER_RULES.includes(part),part)
  assert.match(LETTER_RULES,/Never tell the employer what it already knows/)
  assert.match(judgeSystem,/no higher than 60 when any sentence tells the employer what it already knows/)
  assert.match(judgeSystem,/Never penalise or flag phrases such as "I am writing to apply for"/)
  assert.equal(grade(fixture(100),'I am writing to apply for the role. The requirements mention C++. I believe my background in firmware is a great fit because I shipped it.').rejected.length,0)
})

test('letters come out in plain ASCII',()=>{
  assert.equal(plainAscii('I\u{2019}m \u{201c}ready\u{201d} \u{2014} really\u{2026}'),'I\'m "ready", really...')
  assert.equal(plainAscii('2019\u{2013}2024 at Caf\u{e9} Nestl\u{e9}\u{ae}'),'2019-2024 at Cafe Nestle')
  assert.equal(plainAscii('\u{2022} C++ \u{2192} 50 \u{3bc}s \u{1F680}\nRegards :)\r\nJos\u{e9}'),'- C++ to 50 us\nRegards\nJose')
  assert.equal(plainAscii('Dear Hiring Team,\n\nC++ (Linux); C#.\nhttps://example.org/a?b=1'),'Dear Hiring Team,\n\nC++ (Linux); C#.\nhttps://example.org/a?b=1')
  assert.match(plainAscii('\u{1F600}\u{4e2d} A\u{a0}B'),/^[\x20-\x7e]+$/)
})
