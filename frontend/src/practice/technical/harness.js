// The JavaScript side of harness.py, run inside QuickJS (jsRunner.ts): the same cases, the same answers.
function ListNode(val, next) { this.val = val === undefined ? 0 : val; this.next = next === undefined ? null : next }
function TreeNode(val, left, right) { this.val = val === undefined ? 0 : val; this.left = left === undefined ? null : left; this.right = right === undefined ? null : right }
var __printed = ''
var console = { log: function () { __printed = (__printed + Array.prototype.map.call(arguments, function (x) { return typeof x === 'string' ? x : JSON.stringify(x) }).join(' ') + '\n').slice(-500) } }
function __given(kind, v) {
  if (/^(ListNode|TreeNode)\[\]$/.test(kind)) return v.map(function (x) { return __given(kind.slice(0, -2), x) })
  if (kind === 'ListNode') return (v || []).reduceRight(function (next, x) { return new ListNode(x, next) }, null)
  if (kind === 'TreeNode') {
    if (!v || !v.length) return null
    var root = new TreeNode(v[0]), row = [root], i = 1
    while (row.length && i < v.length) {
      var node = row.shift()
      ;['left', 'right'].forEach(function (side) {
        var x = v[i++]
        if (x !== null && x !== undefined) row.push(node[side] = new TreeNode(x))
      })
    }
    return root
  }
  return v
}
function __plain(v, kind) {
  var out = []
  if (v instanceof ListNode) {
    for (; v; v = v.next) if (out.push(v.val) > 10000) throw new Error('The returned list never ends: its nodes form a cycle.')
    return out
  }
  if (v instanceof TreeNode) {
    for (var row = [v]; row.length;) {
      var node = row.shift()
      if (out.push(node ? node.val : null) > 100000) throw new Error('The returned tree never ends: its nodes form a cycle.')
      if (node) row.push(node.left, node.right)
    }
    while (out.length && out[out.length - 1] === null) out.pop()
    return out
  }
  if (v === undefined || v === null) return kind === 'ListNode' || kind === 'TreeNode' ? [] : null
  if (Array.isArray(v)) return v.map(function (x) { return __plain(x, /\[\]$/.test(kind || '') ? kind.slice(0, -2) : '') })
  return v
}
function __failure(e) {
  var text = e && e.name ? e.name + ': ' + e.message : String(e)
  var at = /solution\.js:(\d+)/.exec((e && e.stack) || '')
  // LeetCode's own page has these libraries ready, this one does not: not the solution's mistake
  var missing = /^ReferenceError: '?(_|\w*PriorityQueue|Queue|Deque|Heap)'? is not defined/.test(text)
  return { error: text.slice(0, 300), line: at ? Number(at[1]) : null, kind: missing ? 'setup' : 'runtime' }
}
function __run(call, cases, target) {
  return JSON.stringify({ cases: cases.map(function (args) {
    try {
      if (typeof target !== 'function') throw new ReferenceError(call.name + ' is not defined')
      if (call.design) {
        var made = new target(...args[1][0])
        return { value: [null].concat(args[0].slice(1).map(function (name, i) { return __plain(made[name](...args[1][i + 1])) })) }
      }
      var given = args.map(function (a, i) { return __given(call.params[i], a) })
      var value = target(...given)
      return { value: call.returns === 'void' ? __plain(given[call.out || 0], call.params[call.out || 0]) : __plain(value, call.returns) }
    } catch (e) { return __failure(e) }
  }), printed: __printed })
}
