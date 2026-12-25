export type Kind='coding'|'design'
export type Offer={general?:boolean;kind:Kind;minutes:number;label:string;evidence:string}
export type TechnicalJob={leetcode?:{name:string;at:string}|null;description:string;id:number;signature:string;company:string;title:string;rounds:Offer[]}
export type Turn={role:'interviewer'|'candidate'|'coach';text:string}
export type Review={criteria:string[];scores:number[];notes:string[];summary:string;next:string;writer:string;visual:boolean}
export type Reply={coach?:string;speech:string;advance:boolean;writer:string;visual:boolean}
export type Sample={args:unknown[];expected:unknown}
/** The function (or, with design, the class) a solution defines. out: the argument changed in place when it returns nothing.
 *  anyOrder: the answer's items may come in any order. loose: other answers than the printed one may be right too. */
export type Call={name:string;params:string[];returns:string;out?:number;design?:boolean;anyOrder?:boolean;loose?:boolean}
export const plainCall:Call={name:'solve',params:['integer[]','integer[]'],returns:'integer[]'}
/** spoken: said at the start in place of a long prompt. hints: for the interviewer only. */
export type Challenge={name:string;prompt:string;example:string;follow:string;scale:string;tests?:Sample[];call?:Call;spoken?:string;hints?:string[];starters?:Partial<Record<Language,string>>}
const sample=(input:number[],expected:number[],extra?:number[]):Sample=>({args:extra?[input,extra]:[input],expected})

const coding:Challenge[]=[
  {name:'Rolling latency monitor',prompt:'Return the largest latency in each consecutive window of k readings. The first argument is the readings array. The second is [k]. Invalid window sizes return an empty array. Preserve repeated readings.',
    scale:'Up to 1 million signed readings. The monitoring service processes one event at a time.',
    example:'[4, 2, 7, 1, 3], [3] → [7, 7, 7]',
    follow:'Handle a live stream with bounded memory, then discuss backpressure and cancellation in a framework from the job.',
    tests:[sample([4,2,7,1,3],[7,7,7],[3]),sample([],[],[1]),sample([4,4,1,2],[4,4,2],[2]),sample([-4,-7,-2],[-4,-2],[2]),sample([1,2],[],[0]),sample([5,1],[5,1],[1]),sample([4,9],[],[3])]},
  {name:'Release dependencies',prompt:'Plan a release in the fewest parallel waves. The inputs are matching lists of prerequisite IDs and dependent IDs. Return each ID’s earliest wave, starting at 1, in ascending ID order. Include all IDs from 0 to the largest ID. A cycle or no jobs returns []. Duplicate edges are valid.',
    scale:'100,000 jobs and 500,000 dependencies. Every job takes one wave.',
    example:'[0, 0, 1, 2], [1, 2, 3, 3] → [1, 2, 2, 3]',
    follow:'A worker can now fail and retry. Probe cycle detection, scheduling fairness and idempotency in the role’s runtime.',
    tests:[sample([0,0,1,2],[1,2,2,3],[1,2,3,3]),sample([1,2],[],[2,1]),sample([3],[1,2,1,1],[1]),sample([0,0],[1,2],[1,1]),sample([],[],[]),sample([0],[],[0])]},
  {name:'Retrieval gateway',prompt:'Build the core of a search gateway. Given two ranked lists of document IDs, interleave results, taking one from the first list then one from the second. Emit each ID only the first time it appears. Continue with the remaining list when the other is exhausted.',
    scale:'Up to 1 million results per source. IDs are non-negative integers. Preserve the source rankings.',
    example:'[8, 2, 7], [2, 8, 3] → [8, 2, 7, 3]',
    follow:'Extend the solution into an asynchronous search endpoint in the job’s framework. Probe timeout handling, pagination, deduplication across shards, tenant permissions and how to test a slow dependency.',
    tests:[sample([8,2,7],[8,2,7,3],[2,8,3]),sample([],[],[]),sample([1,1,1],[1,3,2],[3,2]),sample([],[9,4],[9,4,9]),sample([0,7,3],[0,7,3],[]),sample([5,1,9,6],[5,8,1,9,6],[8,1])]},
  {name:'Telemetry burst detector',prompt:'An event stream is already sorted by arrival time in milliseconds. Find the shortest inclusive time range that contains at least k distinct sensor IDs. Return [start, end]. On ties choose the earliest start. Return [] if impossible. The first array is timestamps, the second contains k followed by the sensor IDs.',
    scale:'Up to 500,000 events. Simultaneous events are possible. k is positive.',
    example:'[1, 3, 7, 8], [2, 4, 4, 2, 3] → [7, 8]',
    follow:'Probe memory limits, counter overflow and synchronisation when sensor messages arrive out of order.',
    tests:[sample([1,3,7,8],[7,8],[2,4,4,2,3]),sample([1,1,2],[1,1],[2,1,2,3]),sample([1,2,3],[1,2],[2,7,8,9]),sample([1,4],[],[2,4,4]),sample([],[],[1]),sample([8],[8,8],[1,2])]}
]
const design:Challenge[]=[
  {name:'Global playback continuity',prompt:'Design the service that lets a viewer resume a programme on a different device. A household can have several profiles and watch offline. Start by establishing the product contract.',
    scale:'120 million daily viewers · 18 million simultaneous sessions · 25 regions',example:'Pause on TV → travel offline → resume on mobile',
    follow:'Clients checkpoint every ten seconds. Reads need p99 below 150 ms. A regional failover replays a backlog while a second device rewinds intentionally. Explore conflict semantics, load and migration.'},
  {name:'Flash sale reservations',prompt:'Design stock reservation for a global marketplace. A shopper holds an item while paying. Decide which guarantees the system makes to shoppers and merchants.',
    scale:'3 million requests per second at launch · 60,000 units of one item · 8 regions',example:'Reserve → payment pending → confirm or release',
    follow:'Holds last 120 seconds. Payments arrive late, one region is isolated and a popular SKU receives 80 percent of traffic. Push on oversell, quotas, reconciliation and failover.'},
  {name:'Private knowledge search',prompt:'Design a multi-tenant service that answers questions over private enterprise documents with verifiable citations. Permissions can change during a search. Establish what users should observe.',
    scale:'2 billion documents · 40,000 queries per second · 12 regions',example:'Upload → permission change → cited answer',
    follow:'First token p99 under two seconds. Revocations must take effect within five seconds. An embedding migration doubles storage while a region loses capacity. Probe freshness, tenant isolation, cost and rollback.'},
  {name:'Real-time fleet telemetry',prompt:'Design a service ingesting device telemetry over unreliable mobile networks. Operators need live regional dashboards, alerts and historical replay.',
    scale:'15 million devices · one event every 2 seconds · 30 days of replay',example:'Device disconnects → buffers events → reconnects',
    follow:'An outage causes one million simultaneous reconnects. Alerts must be fresh within ten seconds. Probe partition keys, stale state, time windows and replay without duplicate notifications.'}
]
// Original variants of topics from joncastillo/leetcode_atlassian_cpp at ad8aeef.
export const extra:Challenge[]=[
  {name:'Maintenance windows',prompt:'Merge overlapping or touching maintenance windows. Arrays a and b contain paired start and end times. Return flattened [start, end, ...] pairs sorted by start. Reject the entire input with [] for mismatched lengths or a reversed window.',
    scale:'Up to 500,000 windows, including duplicates and zero-duration events.',example:'[8, 2, 5], [10, 5, 7] → [2, 7, 8, 10]',
    follow:'Windows now arrive during a release. Support incremental insertion and determine whether a requested instant is covered. Discuss concurrency in the job’s framework.',
    tests:[sample([8,2,5],[2,7,8,10],[10,5,7]),sample([],[],[]),sample([4,1,1],[1,9],[5,9,2]),sample([3],[],[2]),sample([0,3],[],[4]),sample([1,1],[1,1],[1,1])]},
  {name:'Latency threshold',prompt:'Find the kth largest observation in array a, counting duplicates. Array b contains [k]. Return [value, count], including the total occurrences of that value. Return [] for invalid k.',
    scale:'10 million signed integers. Minimise additional memory.',example:'[9, 6, 9, 1], [2] → [9, 2]',
    follow:'Now the input is a stream across shards. Explain how to combine local results, compute exact counts and handle slow producers.',
    tests:[sample([9,6,9,1],[9,2],[2]),sample([-5,-2],[-5,1],[2]),sample([4,4],[4,2],[1]),sample([],[],[1]),sample([1],[],[0]),sample([3],[],[2])]},
  {name:'Failure domains',prompt:'A row-major binary grid a marks failed hosts with 1. Array b contains [rows, columns]. Adjacent failed hosts share a domain along horizontal and vertical edges only. Return domain sizes in descending order. Empty or malformed grids return [].',
    scale:'Up to one million hosts. A domain may fill the entire grid.',example:'[1, 1, 0, 0, 0, 1], [2, 3] → [2, 1]',
    follow:'The grid is partitioned into tiles on separate workers. How would the service join domains across boundaries and avoid double-counting on retries?',
    tests:[sample([1,1,0,0,0,1],[2,1],[2,3]),sample([1,0,0,1],[1,1],[2,2]),sample([1,1,1,1],[4],[2,2]),sample([0],[],[1,1]),sample([1],[],[2,1]),sample([2],[],[1,1])]},
  {name:'Storage arbitrage',prompt:'Array a gives consecutive energy prices. Charge once and sell once strictly later. Array b contains [fee] paid once per trade. Return [best net gain, buy index, sell index] or [] if no positive gain exists. Break ties by earliest buy then earliest sale.',
    scale:'One million non-negative prices up to 1 million. Indices start at zero.',example:'[8, 2, 6, 1, 5], [1] → [3, 1, 2]',
    follow:'Allow two non-overlapping trades. Explain how the state changes and implement a test that distinguishes a greedy approach from the optimum.',
    tests:[sample([8,2,6,1,5],[3,1,2],[1]),sample([1,1,3,3],[2,0,2],[0]),sample([3,2,1],[],[0]),sample([3,4],[],[1]),sample([],[],[0]),sample([1,7,0,9],[7,2,3],[2])]}
]

export function exercise(kind:Kind,jd:string,variant:number){
  if(kind==='coding' && variant>=4)return extra[variant-4]
  const pool=kind==='design'?design:coding
  const index=/\b(?:RAG|LLMs?|retrieval|machine learning|AI engineer|generative AI)\b/i.test(jd)?2:
    /embedded|firmware|telemetry|traffic management|IoT/i.test(jd)?3:
    /marketplace|retail|checkout|e-commerce|platform engineering/i.test(jd)?1:0
  return pool[(index+variant)%pool.length]
}
export const phases={
  coding:['Clarify the contract','Choose a data structure and algorithm','Implement and explain','Test and analyse complexity','Language and framework integration'],
  design:['Define scope and success metrics','Estimate load and storage','Draw APIs, data and request paths','Stress the design with a failure','Defend trade-offs and operating cost']
}
export const starters={
  Python:'def solve(a, b):\n    pass\n',
  JavaScript:'function solve(a, b) {\n  \n}\n',
  'C++':'#include <vector>\nusing namespace std;\n\nvector<int> solve(const vector<int>& a, const vector<int>& b) {\n    \n}\n',
  Java:'class Solution {\n    int[] solve(int[] a, int[] b) {\n        \n    }\n}\n',
  Go:'func solve(a, b []int) []int {\n    \n}\n',
  Rust:'fn solve(a: Vec<i32>, b: Vec<i32>) -> Vec<i32> {\n    \n}\n',
  'C#':'int[] Solve(int[] a, int[] b) {\n    \n}\n',
  TypeScript:'function solve(a: number[], b: number[]): number[] {\n    \n}\n',
  Kotlin:'fun solve(a: IntArray, b: IntArray): IntArray {\n    \n}\n',
  Swift:'func solve(_ a: [Int], _ b: [Int]) -> [Int] {\n    \n}\n',
  Ruby:'def solve(a, b)\n  \nend\n',
  PHP:'<?php\nfunction solve(array $a, array $b): array {\n    \n}\n',
  C:'// Set *outSize to the number of elements returned.\nint *solve(const int *a, int n, const int *b, int m, int *outSize) {\n    \n}\n',
  Other:''
}
export type Language=keyof typeof starters
/** The languages whose examples run in the page. */
export const runs=(language:string)=>language==='Python'||language==='JavaScript'
export function preferredLanguage(jd:string):Language{
  const found:Array<{language:Language;rank:number}>=[]
  let heading=0
  for(const line of jd.split(/\n|[.;]\s+|\s+but\s+|,\s+/i)){
    if(/^(?:required skills|requirements|must.have|minimum qualifications)/i.test(line))heading=2
    if(/^(?:optional|bonus|nice.to.have|preferred qualifications)/i.test(line))heading=-3
    const rank=/\b(optional|nice.to.have|bonus|not required|preferred|a plus)\b/i.test(line)?-4:
      /\b(must|required|essential|mandatory|proficien\w*|primary language|coding in|strong experience)\b/i.test(line)?5:heading
    for(const m of line.matchAll(/\b(?:C\+\+|C#|Golang|JavaScript|TypeScript|Java|Kotlin|Swift|Python|Rust|PHP|Ruby|C|Go)(?![\w+#])/gi)){
      if(m[0].toLowerCase()==='go' && (m[0]==='go'||/^(?:-to| live| beyond| to | further)/i.test(line.slice(m.index+2))))continue
      if(/^c$/i.test(m[0]) && (m[0]==='c'||line[m.index+1]==='-'))continue
      const language=Object.keys(starters).find(k=>k.toLowerCase()===m[0].toLowerCase()) as Language|undefined
      found.push({language:language??'Go',rank})
    }
  }
  const best=found.sort((a,b)=>b.rank-a.rank)[0]
  if(best && best.rank>=0)return best.language
  return /ASP\.NET|\.NET Core/i.test(jd)?'C#':/Spring Boot/i.test(jd)?'Java':/React|Node\.?js/i.test(jd)?'JavaScript':best?.language??'Python'
}
