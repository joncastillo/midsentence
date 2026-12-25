// A solution as a whole program that runs a problem's examples (user, 2026-12-26: any language, "compile and run tests").
// Each language gets LeetCode's surroundings (its imports, ListNode, TreeNode) and a main that calls the solution once an
// example and prints "@@ms <example> <answer as JSON>", or "@@ms <example>! <line> <what went wrong>". remote.ts runs it.
import type {Call,Language,Sample} from './exercises.ts'

type T={k:'arr'|'list';of:T}|{k:'integer'|'long'|'double'|'string'|'character'|'boolean'|'ListNode'|'TreeNode'|'void'}
type Scalar=Exclude<T,{of:T}>['k']
export function typeOf(s:string):T{
  const t=s.trim(), list=/^list<(.*)>$/i.exec(t)
  if(list)return {k:'list',of:typeOf(list[1])}
  if(t.endsWith('[]'))return {k:'arr',of:typeOf(t.slice(0,-2))}
  return {k:(/node$/i.test(t)?t:/^float$/i.test(t)?'double':t.toLowerCase()) as Scalar}
}
const isSeq=(t:T):t is {k:'arr'|'list';of:T}=>'of' in t

type Lang={
  names?:(name:string)=>string // LeetCode's way of writing a function's name in this language
  type:(t:T)=>string
  seq:(t:{k:'arr'|'list';of:T},items:string[])=>string
  text?:(s:string)=>string
  char?:(s:string)=>string
  long?:(n:string)=>string
  none?:string // an absent node in a tree's list
  list?:(items:string[])=>string
  tree?:(items:string[])=>string
  let:(name:string,t:T,value:string)=>string
  pass?:(name:string,t:T,changed:boolean)=>string
  func:(name:string,args:string)=>string
  make:(name:string,args:string)=>string
  open?:string // the string that gathers a class's answers
  add?:(json:string)=>string
  close?:string
  json?:(t:T,value:string)=>string
  say:(i:number,json:string)=>string
  /** One example on its own, with what it throws reported. */
  one:(i:number,body:string[])=>string
  /** before: what comes ahead of the solution; its lines are taken off the line numbers unless the language can name them. */
  before:(code:string)=>string
  after:(code:string,ones:string[])=>string
  end?:string
  sign:(name:string,params:{name:string;type:T}[],returns:T)=>string // the template
}
const bare=(code:string)=>code.replace(/\/\*[\s\S]*?\*\/|\/\/.*|^\s*#(?!\s*(?:define|include)).*$/gm,'')
const defines=(code:string,name:string)=>new RegExp('\\b(?:class|struct|type)\\s+'+name+'\\b').test(bare(code))
const nodes=(code:string,list:string,tree:string)=>(defines(code,'ListNode')?'':list+'\n')+(defines(code,'TreeNode')?'':tree+'\n')
const quote=(s:string)=>JSON.stringify(s)
const braced=(s:string)=>quote(s).replace(/\\u([\da-f]{4})/gi,'\\u{$1}')
const single=(s:string)=>s==="'"?"'\\''":s==='"'?"'\"'":"'"+quote(s).slice(1,-1)+"'"
const pascal=(s:string)=>s[0].toUpperCase()+s.slice(1)
const snake=(s:string)=>s.replace(/([a-z\d])([A-Z])/g,'$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g,'$1_$2').toLowerCase()
const typer=(names:Partial<Record<Scalar,string>>,arr:(of:string,t:T)=>string,list=arr)=>{
  const type=(t:T):string=>isSeq(t)?(t.k==='arr'?arr:list)(type(t.of),t.of):names[t.k]??t.k
  return type
}

const cpp:Lang={
  type:typer({integer:'int',long:'long long',character:'char',boolean:'bool',ListNode:'ListNode*',TreeNode:'TreeNode*'},of=>'vector<'+of+'>'),
  seq:(t,items)=>cpp.type(t)+'{'+items.join(', ')+'}',
  text:s=>'string('+quote(s)+')',char:single,long:n=>n+'LL',none:'nullopt',
  list:v=>'ms::L({'+v+'})',tree:v=>'ms::T({'+v+'})',
  let:(n,t,v)=>cpp.type(t)+' '+n+' = '+v,
  func:(n,a)=>'Solution().'+n+'('+a+')',make:(n,a)=>'auto& obj = *new '+n+'('+a+')',
  open:'string s = "[null"',json:(_t,v)=>'ms::J('+v+')',say:(i,j)=>'ms::say('+i+', '+j+')',
  one:(i,b)=>'static void ms'+i+'() { try { '+b.join(' ')+' } catch (const exception& e) { cout << "\\n@@ms '+i+'! 0 " << e.what() << endl; } }',
  before:()=>'#include <bits/stdc++.h>\n#include <unistd.h>\nusing namespace std;\nstruct ListNode { int val; ListNode *next; ListNode(int x = 0, ListNode *n = nullptr) : val(x), next(n) {} };\n'+
    'struct TreeNode { int val; TreeNode *left, *right; TreeNode(int x = 0, TreeNode *l = nullptr, TreeNode *r = nullptr) : val(x), left(l), right(r) {} };\n#line 1 "solution.cpp"\n',
  after:(_c,ones)=>'\n#line 1 "tests.cpp"\n'+'extern "C" const char* __asan_default_options() { return "detect_leaks=0:handle_abort=1"; }\n'+'namespace ms {\n'+
    'ListNode* L(vector<int> v) { ListNode d, *c = &d; for (int x : v) c = c->next = new ListNode(x); return d.next; }\n'+
    'TreeNode* T(vector<optional<int>> v) { if (v.empty() || !v[0]) return nullptr; auto r = new TreeNode(*v[0]); queue<TreeNode*> q; q.push(r); size_t i = 1; while (!q.empty() && i < v.size()) { auto n = q.front(); q.pop(); if (v[i]) q.push(n->left = new TreeNode(*v[i])); if (++i < v.size() && v[i]) q.push(n->right = new TreeNode(*v[i])); ++i; } return r; }\n'+
    'string J(bool x) { return x ? "true" : "false"; }\nstring J(int x) { return to_string(x); }\nstring J(long x) { return to_string(x); }\nstring J(long long x) { return to_string(x); }\nstring J(unsigned x) { return to_string(x); }\nstring J(unsigned long x) { return to_string(x); }\nstring J(double x) { ostringstream o; o << setprecision(12) << x; return o.str(); }\n'+
    'string J(const string& s) { string o = "\\""; for (char c : s) { if (c == \'"\' || c == \'\\\\\') { o += \'\\\\\'; o += c; } else if (c == \'\\n\') o += "\\\\n"; else o += (unsigned char)c < 32 ? \' \' : c; } return o + "\\""; }\nstring J(const char* s) { return J(string(s)); }\nstring J(char c) { return J(string(1, c)); }\n'+
    'string J(ListNode* n) { string o = "["; for (int k = 0; n; n = n->next) { if (++k > 10000) throw runtime_error("The returned list never ends: its nodes form a cycle."); o += (k > 1 ? "," : "") + to_string(n->val); } return o + "]"; }\n'+
    'string J(TreeNode* r) { vector<string> v; queue<TreeNode*> q; if (r) q.push(r); while (!q.empty()) { auto n = q.front(); q.pop(); if (v.size() > 100000) throw runtime_error("The returned tree never ends: its nodes form a cycle."); v.push_back(n ? to_string(n->val) : "null"); if (n) { q.push(n->left); q.push(n->right); } } while (!v.empty() && v.back() == "null") v.pop_back(); string o = "["; for (size_t i = 0; i < v.size(); i++) o += (i ? "," : "") + v[i]; return o + "]"; }\n'+
    'template <class X> string J(const vector<X>& v) { string o = "["; for (size_t i = 0; i < v.size(); i++) { if (i) o += ","; o += J((X)v[i]); } return o + "]"; }\n'+
    'void say(int i, const string& j) { cout << "\\n@@ms " << i << " " << j << endl; }\n}\n'+ones.join('\n')+'\nint main() { alarm(5); '+ones.map((_,i)=>'ms'+i+'();').join(' ')+' cout.flush(); _exit(0); }\n',
  sign:(n,p,r)=>'class Solution {\npublic:\n    '+cpp.type(r)+' '+n+'('+p.map(x=>cpp.type(x.type)+(isSeq(x.type)?'& ':' ')+x.name).join(', ')+') {\n        \n    }\n};\n',
}

// Java, Kotlin and Scala share the Java library
const watchdog='Thread w = new Thread(() -> { try { Thread.sleep(5000); } catch (Exception e) { } Runtime.getRuntime().halt(124); }); w.setDaemon(true); w.start();'
const boxed=typer({integer:'Integer',long:'Long',double:'Double',string:'String',character:'Character',boolean:'Boolean'},of=>of+'[]',of=>'List<'+of+'>')
const java:Lang={
  type:t=>isSeq(t)?t.k==='list'?boxed(t):java.type(t.of)+'[]':({integer:'int',string:'String',character:'char'} as Record<string,string>)[t.k]??t.k,
  seq:(t,v)=>t.k==='list'?'new ArrayList<'+boxed(t.of)+'>(List.of('+v.join(', ')+'))':'new '+java.type(t)+'{'+v.join(', ')+'}',
  char:single,long:n=>n+'L',none:'null',list:v=>'Main.L('+v+')',tree:v=>'Main.T('+v+')',
  let:(n,t,v)=>java.type(t)+' '+n+' = '+v,
  func:(n,a)=>'new Solution().'+n+'('+a+')',make:(n,a)=>n+' obj = new '+n+'('+a+')',
  open:'String s = "[null"',json:(t,v)=>(t.k==='ListNode'?'JL':t.k==='TreeNode'?'JT':'J')+'('+v+')',say:(i,j)=>'say('+i+', '+j+')',
  one:(i,b)=>'  static void ms'+i+'() { try { '+b.join(' ')+' } catch (Throwable t) { bad('+i+', t); } }',
  before:()=>'import java.util.*; import java.util.function.*; import java.util.stream.*; import java.math.*;\n',
  after:(c,ones)=>'\n'+nodes(c,'class ListNode { int val; ListNode next; ListNode() { } ListNode(int val) { this.val = val; } ListNode(int val, ListNode next) { this.val = val; this.next = next; } }',
    'class TreeNode { int val; TreeNode left, right; TreeNode() { } TreeNode(int val) { this.val = val; } TreeNode(int val, TreeNode left, TreeNode right) { this.val = val; this.left = left; this.right = right; } }')+
    'class Main {\n'+
    '  static ListNode L(int... v) { ListNode d = new ListNode(0), c = d; for (int x : v) { c.next = new ListNode(x); c = c.next; } return d.next; }\n'+
    '  static TreeNode T(Integer... v) { if (v.length == 0 || v[0] == null) return null; TreeNode r = new TreeNode(v[0]); Deque<TreeNode> q = new ArrayDeque<>(); q.add(r); int i = 1; while (!q.isEmpty() && i < v.length) { TreeNode n = q.poll(); if (v[i] != null) q.add(n.left = new TreeNode(v[i])); if (++i < v.length && v[i] != null) q.add(n.right = new TreeNode(v[i])); ++i; } return r; }\n'+
    '  static String JL(ListNode n) { StringJoiner o = new StringJoiner(",", "[", "]"); for (int k = 0; n != null; n = n.next) { if (++k > 10000) throw new RuntimeException("The returned list never ends: its nodes form a cycle."); o.add("" + n.val); } return o.toString(); }\n'+
    '  static String JT(TreeNode r) { List<String> v = new ArrayList<>(); LinkedList<TreeNode> q = new LinkedList<>(); if (r != null) q.add(r); while (!q.isEmpty()) { TreeNode n = q.poll(); if (v.size() > 100000) throw new RuntimeException("The returned tree never ends: its nodes form a cycle."); v.add(n == null ? "null" : "" + n.val); if (n != null) { q.add(n.left); q.add(n.right); } } while (!v.isEmpty() && v.get(v.size() - 1).equals("null")) v.remove(v.size() - 1); return "[" + String.join(",", v) + "]"; }\n'+
    '  static String J(Object o) { if (o == null) return "null"; if (o instanceof ListNode) return JL((ListNode) o); if (o instanceof TreeNode) return JT((TreeNode) o); if (o instanceof String || o instanceof Character) { StringBuilder b = new StringBuilder("\\""); for (char c : o.toString().toCharArray()) { if (c == \'"\' || c == \'\\\\\') b.append(\'\\\\\').append(c); else if (c == \'\\n\') b.append("\\\\n"); else b.append(c < 32 ? \' \' : c); } return b.append(\'"\').toString(); }\n'+
    '    StringJoiner a = new StringJoiner(",", "[", "]"); if (o instanceof Iterable) { for (Object x : (Iterable<?>) o) a.add(J(x)); return a.toString(); } if (o.getClass().isArray()) { for (int i = 0; i < java.lang.reflect.Array.getLength(o); i++) a.add(J(java.lang.reflect.Array.get(o, i))); return a.toString(); } return o.toString(); }\n'+
    '  static void say(int i, String j) { System.out.println("\\n@@ms " + i + " " + j); System.out.flush(); }\n'+
    '  static void bad(int i, Throwable t) { int l = 0; for (StackTraceElement e : t.getStackTrace()) if (!e.getClassName().startsWith("Main")) { if (e.getFileName() != null && e.getFileName().startsWith("example")) { l = e.getLineNumber(); break; } } System.out.println("\\n@@ms " + i + "! " + l + " " + t.toString().replace(\'\\n\', \' \')); System.out.flush(); }\n'+
    ones.join('\n')+'\n  public static void main(String[] args) { '+watchdog+' '+ones.map((_,i)=>'ms'+i+'();').join(' ')+' System.out.flush(); }\n}\n',
  sign:(n,p,r)=>'class Solution {\n    public '+java.type(r)+' '+n+'('+p.map(x=>java.type(x.type)+' '+x.name).join(', ')+') {\n        \n    }\n}\n',
}
const KT:Record<string,string>={integer:'IntArray',long:'LongArray',double:'DoubleArray',character:'CharArray',boolean:'BooleanArray'}
const kotlin:Lang={
  type:typer({integer:'Int',long:'Long',double:'Double',string:'String',character:'Char',boolean:'Boolean',ListNode:'ListNode?',TreeNode:'TreeNode?',void:'Unit'},(of,t)=>KT[t.k]??'Array<'+of+'>',of=>'List<'+of+'>'),
  seq:(t,v)=>t.k==='list'?'listOf<'+kotlin.type(t.of)+'>('+v.join(', ')+')':KT[t.of.k]?KT[t.of.k][0].toLowerCase()+KT[t.of.k].slice(1)+'Of('+v.join(', ')+')':'arrayOf<'+kotlin.type(t.of)+'>('+v.join(', ')+')',
  text:s=>quote(s).replace(/\$/g,'\\$'),char:s=>single(s).replace('$','\\$'),long:n=>n+'L',none:'null',list:v=>'msL('+v+')',tree:v=>'msT('+v+')',
  let:(n,t,v)=>'val '+n+': '+kotlin.type(t)+' = '+v,
  func:(n,a)=>'Solution().'+n+'('+a+')',make:(n,a)=>'val obj = '+n+'('+a+')',open:'var s = "[null"',end:'; ',
  json:(t,v)=>(t.k==='ListNode'?'msJL':t.k==='TreeNode'?'msJT':'msJ')+'('+v+')',say:(i,j)=>'println("\\n@@ms '+i+' " + '+j+')',
  one:(i,b)=>'fun ms'+i+'() { try { '+b.join('')+' } catch (t: Throwable) { msBad('+i+', t) } }',
  before:()=>'import java.util.*; import kotlin.math.*\n',
  after:(c,ones)=>'\n'+nodes(c,'class ListNode(var `val`: Int) { var next: ListNode? = null }','class TreeNode(var `val`: Int) { var left: TreeNode? = null; var right: TreeNode? = null }')+
    'fun msL(vararg v: Int): ListNode? { val d = ListNode(0); var c = d; for (x in v) { val n = ListNode(x); c.next = n; c = n }; return d.next }\n'+
    'fun msT(vararg v: Int?): TreeNode? { if (v.isEmpty() || v[0] == null) return null; val r = TreeNode(v[0]!!); val q = ArrayDeque<TreeNode>(); q.add(r); var i = 1; while (q.isNotEmpty() && i < v.size) { val n = q.poll(); v[i]?.let { val x = TreeNode(it); n.left = x; q.add(x) }; i++; if (i < v.size) v[i]?.let { val x = TreeNode(it); n.right = x; q.add(x) }; i++ }; return r }\n'+
    'fun msJL(l: ListNode?): String { val o = StringJoiner(",", "[", "]"); var n = l; var k = 0; while (n != null) { if (++k > 10000) throw RuntimeException("The returned list never ends: its nodes form a cycle."); o.add(n.`val`.toString()); n = n.next }; return o.toString() }\n'+
    'fun msJT(r: TreeNode?): String { val v = ArrayList<String>(); val q = LinkedList<TreeNode?>(); if (r != null) q.add(r); while (q.isNotEmpty()) { val n = q.removeAt(0); if (v.size > 100000) throw RuntimeException("The returned tree never ends: its nodes form a cycle."); v.add(if (n == null) "null" else n.`val`.toString()); if (n != null) { q.add(n.left); q.add(n.right) } }; while (v.isNotEmpty() && v[v.size - 1] == "null") v.removeAt(v.size - 1); return "[" + v.joinToString(",") + "]" }\n'+
    'fun msJ(o: Any?): String = when (o) { null -> "null"; is ListNode -> msJL(o); is TreeNode -> msJT(o); is String, is Char -> "\\"" + o.toString().replace("\\\\", "\\\\\\\\").replace("\\"", "\\\\\\"").replace("\\n", "\\\\n") + "\\""; is Iterable<*> -> "[" + o.joinToString(",") { msJ(it) } + "]"; is Array<*> -> msJ(o.asList()); is IntArray -> msJ(o.asList()); is LongArray -> msJ(o.asList()); is DoubleArray -> msJ(o.asList()); is CharArray -> msJ(o.asList()); is BooleanArray -> msJ(o.asList()); else -> o.toString() }\n'+
    'fun msBad(i: Int, t: Throwable) { val e = t.stackTrace.firstOrNull { (it.fileName ?: "").startsWith("example") && !it.className.startsWith("ExampleKt") }; println("\\n@@ms " + i + "! " + (e?.lineNumber ?: 0) + " " + t.toString().replace(\'\\n\', \' \')) }\n'+
    ones.join('\n')+'\nfun main() { val w = Thread { try { Thread.sleep(5000) } catch (e: Exception) { }; Runtime.getRuntime().halt(124) }; w.isDaemon = true; w.start(); '+ones.map((_,i)=>'ms'+i+'()').join('; ')+' }\n',
  sign:(n,p,r)=>'class Solution {\n    fun '+n+'('+p.map(x=>x.name+': '+kotlin.type(x.type)).join(', ')+')'+(r.k==='void'?'':': '+kotlin.type(r))+' {\n        \n    }\n}\n',
}
const scala:Lang={
  type:typer({integer:'Int',long:'Long',double:'Double',string:'String',character:'Char',boolean:'Boolean',void:'Unit'},of=>'Array['+of+']',of=>'List['+of+']'),
  seq:(t,v)=>(t.k==='arr'?'Array':'List')+'['+scala.type(t.of)+']('+v.join(', ')+')',
  char:single,long:n=>n+'L',none:'null',list:v=>'Main.L('+v+')',tree:v=>'Main.T('+v+')',
  let:(n,t,v)=>'val '+n+': '+scala.type(t)+' = '+v,
  func:(n,a)=>'Solution.'+n+'('+a+')',make:(n,a)=>'val obj = new '+n+'('+a+')',open:'var s = "[null"',
  json:kotlin.json&&((t,v)=>(t.k==='ListNode'?'JL':t.k==='TreeNode'?'JT':'J')+'('+v+')'),say:(i,j)=>'println("\\n@@ms '+i+' " + '+j+')',
  one:(i,b)=>'  def ms'+i+'(): Unit = { try { '+b.join(' ')+' } catch { case t: Throwable => bad('+i+', t) } }',
  before:()=>'',
  after:(c,ones)=>'\n'+nodes(c,'class ListNode(_x: Int = 0, _next: ListNode = null) { var next: ListNode = _next; var x: Int = _x }','class TreeNode(_value: Int = 0, _left: TreeNode = null, _right: TreeNode = null) { var value: Int = _value; var left: TreeNode = _left; var right: TreeNode = _right }')+
    'object Main {\n'+
    '  def L(v: Int*): ListNode = v.foldRight(null: ListNode)((x, n) => new ListNode(x, n))\n'+
    '  def T(v: Integer*): TreeNode = { if (v.isEmpty || v(0) == null) null else { val r = new TreeNode(v(0).intValue); val q = new java.util.ArrayDeque[TreeNode](); q.add(r); var i = 1; while (!q.isEmpty && i < v.length) { val n = q.poll(); if (v(i) != null) { n.left = new TreeNode(v(i).intValue); q.add(n.left) }; i += 1; if (i < v.length && v(i) != null) { n.right = new TreeNode(v(i).intValue); q.add(n.right) }; i += 1 }; r } }\n'+
    '  def JL(l: ListNode): String = { val b = new java.util.ArrayList[String](); var n = l; while (n != null) { if (b.size > 10000) throw new RuntimeException("The returned list never ends: its nodes form a cycle."); b.add(n.x.toString); n = n.next }; "[" + String.join(",", b) + "]" }\n'+
    '  def JT(r: TreeNode): String = { val v = new java.util.ArrayList[String](); val q = new java.util.LinkedList[TreeNode](); if (r != null) q.add(r); while (!q.isEmpty) { val n = q.removeFirst(); if (v.size > 100000) throw new RuntimeException("The returned tree never ends: its nodes form a cycle."); v.add(if (n == null) "null" else n.value.toString); if (n != null) { q.add(n.left); q.add(n.right) } }; while (!v.isEmpty && v.get(v.size - 1) == "null") v.remove(v.size - 1); "[" + String.join(",", v) + "]" }\n'+
    '  def J(o: Any): String = o match { case null => "null"; case n: ListNode => JL(n); case n: TreeNode => JT(n); case s: String => "\\"" + s.replace("\\\\", "\\\\\\\\").replace("\\"", "\\\\\\"").replace("\\n", "\\\\n") + "\\""; case c: Char => J(c.toString); case a: Array[?] => J(a.toList); case i: Iterable[?] => i.map(J).mkString("[", ",", "]"); case x => x.toString }\n'+
    '  def bad(i: Int, t: Throwable): Unit = { val e = t.getStackTrace.find(x => x.getFileName != null && x.getFileName.startsWith("example") && !x.getClassName.startsWith("Main")); println("\\n@@ms " + i + "! " + e.map(_.getLineNumber).getOrElse(0) + " " + t.toString.replace(\'\\n\', \' \')) }\n'+
    ones.join('\n')+'\n  def main(args: Array[String]): Unit = { val w = new Thread(() => { try { Thread.sleep(5000) } catch { case e: Exception => () }; Runtime.getRuntime.halt(124) }); w.setDaemon(true); w.start(); '+ones.map((_,i)=>'ms'+i+'()').join('; ')+' }\n}\n',
  sign:(n,p,r)=>'object Solution {\n    def '+n+'('+p.map(x=>x.name+': '+scala.type(x.type)).join(', ')+'): '+scala.type(r)+' = {\n        \n    }\n}\n',
}

const csharp:Lang={
  names:pascal,
  type:typer({integer:'int',long:'long',character:'char',boolean:'bool'},of=>of+'[]',of=>'IList<'+of+'>'),
  seq:(t,v)=>'new '+(t.k==='list'?'List<'+csharp.type(t.of)+'>':csharp.type(t))+' {'+v.join(', ')+'}',
  char:single,long:n=>n+'L',none:'null',list:v=>'MsMain.L('+v+')',tree:v=>'MsMain.T(new int?[] {'+v+'})',
  let:(n,t,v)=>csharp.type(t)+' '+n+' = '+v,
  func:(n,a)=>'new Solution().'+n+'('+a+')',make:(n,a)=>'var obj = new '+n+'('+a+')',open:'string s = "[null"',
  json:(t,v)=>(t.k==='ListNode'?'JL':t.k==='TreeNode'?'JT':'J')+'('+v+')',say:(i,j)=>'say('+i+', '+j+')',
  one:(i,b)=>'  static void Ms'+i+'() { try { '+b.join(' ')+' } catch (Exception t) { bad('+i+', t); } }',
  before:()=>'using System; using System.Collections; using System.Collections.Generic; using System.Linq; using System.Text;\n#line 1 "solution.cs"\n',
  after:(c,ones)=>'\n#line 1 "tests.cs"\n'+nodes(c,'public class ListNode { public int val; public ListNode next; public ListNode(int val = 0, ListNode next = null) { this.val = val; this.next = next; } }',
    'public class TreeNode { public int val; public TreeNode left; public TreeNode right; public TreeNode(int val = 0, TreeNode left = null, TreeNode right = null) { this.val = val; this.left = left; this.right = right; } }')+
    'class MsMain {\n'+
    '  public static ListNode L(params int[] v) { ListNode r = null; for (int i = v.Length - 1; i >= 0; i--) r = new ListNode(v[i], r); return r; }\n'+
    '  public static TreeNode T(int?[] v) { if (v.Length == 0 || v[0] == null) return null; var r = new TreeNode(v[0].Value); var q = new Queue<TreeNode>(); q.Enqueue(r); int i = 1; while (q.Count > 0 && i < v.Length) { var n = q.Dequeue(); if (v[i] != null) q.Enqueue(n.left = new TreeNode(v[i].Value)); if (++i < v.Length && v[i] != null) q.Enqueue(n.right = new TreeNode(v[i].Value)); ++i; } return r; }\n'+
    '  static string JL(ListNode n) { var o = new List<string>(); for (; n != null; n = n.next) { if (o.Count > 10000) throw new Exception("The returned list never ends: its nodes form a cycle."); o.Add(n.val.ToString()); } return "[" + string.Join(",", o) + "]"; }\n'+
    '  static string JT(TreeNode r) { var v = new List<string>(); var q = new Queue<TreeNode>(); if (r != null) q.Enqueue(r); while (q.Count > 0) { var n = q.Dequeue(); if (v.Count > 100000) throw new Exception("The returned tree never ends: its nodes form a cycle."); v.Add(n == null ? "null" : n.val.ToString()); if (n != null) { q.Enqueue(n.left); q.Enqueue(n.right); } } while (v.Count > 0 && v[v.Count - 1] == "null") v.RemoveAt(v.Count - 1); return "[" + string.Join(",", v) + "]"; }\n'+
    '  static string J(object o) { if (o == null) return "null"; if (o is ListNode l) return JL(l); if (o is TreeNode t) return JT(t); if (o is bool b) return b ? "true" : "false"; if (o is string || o is char) return "\\"" + o.ToString().Replace("\\\\", "\\\\\\\\").Replace("\\"", "\\\\\\"").Replace("\\n", "\\\\n") + "\\""; if (o is IEnumerable e) return "[" + string.Join(",", e.Cast<object>().Select(J)) + "]"; return Convert.ToString(o, System.Globalization.CultureInfo.InvariantCulture); }\n'+
    '  static void say(int i, string j) { Console.WriteLine("\\n@@ms " + i + " " + j); Console.Out.Flush(); }\n'+
    '  static void bad(int i, Exception t) { var m = System.Text.RegularExpressions.Regex.Match(t.StackTrace ?? "", "solution\\\\.cs:line (\\\\d+)"); say2(i + "! " + (m.Success ? m.Groups[1].Value : "0") + " " + t.GetType().Name + ": " + t.Message.Replace("\\n", " ").Replace("\\r", "")); }\n'+
    '  static void say2(string x) { Console.WriteLine("\\n@@ms " + x); Console.Out.Flush(); }\n'+
    ones.join('\n')+'\n  static void Main() { var w = new System.Threading.Thread(() => { System.Threading.Thread.Sleep(5000); Environment.Exit(124); }); w.IsBackground = true; w.Start(); '+ones.map((_,i)=>'Ms'+i+'();').join(' ')+' }\n}\n',
  sign:(n,p,r)=>'public class Solution {\n    public '+csharp.type(r)+' '+n+'('+p.map(x=>csharp.type(x.type)+' '+x.name).join(', ')+') {\n        \n    }\n}\n',
}

// LeetCode's Go has these ready. One is imported only when it is used: Go refuses an unused import.
const GO=['bufio','bytes','cmp','container/heap','container/list','container/ring','errors','fmt','maps','math','math/big','math/bits','math/rand','os','regexp','slices','sort','strconv','strings','sync','time','unicode','unicode/utf8']
const goImports=(code:string)=>{
  const c=bare(code).replace(/"(?:[^"\\\n]|\\.)*"/g,s=>/^"[\w/]+"$/.test(s)?s:'""')
  return GO.filter(path=>{
    const name=path.split('/').pop()!
    return new RegExp('\\b'+name+'\\.[A-Z]').test(c)&&!c.includes('"'+path+'"')&&!new RegExp('\\b'+name+'\\s*:=|[(,]\\s*'+name+'\\s+[\\w*\\[]|\\bvar\\s+'+name+'\\b').test(c)
  }).map(path=>'import "'+path+'"; ').join('')
}
const go:Lang={
  type:typer({integer:'int',long:'int64',double:'float64',character:'byte',boolean:'bool',ListNode:'*ListNode',TreeNode:'*TreeNode',void:''},of=>'[]'+of),
  seq:(t,v)=>go.type(t)+'{'+v.join(', ')+'}',char:single,none:'nil',list:v=>'msL('+v+')',tree:v=>'msT('+v+')',
  let:(n,t,v)=>'var '+n+' '+go.type(t)+' = '+v,
  func:(n,a)=>n+'('+a+')',make:(_n,a)=>'obj := Constructor('+a+')',open:'s := "[null"',
  json:(t,v)=>(t.k==='ListNode'?'msJL':t.k==='TreeNode'?'msJT':'msJ')+'('+v+')',say:(i,j)=>'msfmt.Printf("\\n@@ms %d %s\\n", '+i+', '+j+')',
  one:(i,b)=>'func ms'+i+'() { defer func() { if e := recover(); e != nil { msBad('+i+', e) } }(); '+b.join(' ')+' }',
  before:c=>'package main\nimport msfmt "fmt"; import msreflect "reflect"; import msstrings "strings"; import msos "os"; import mstime "time"; import msdebug "runtime/debug"; import msregexp "regexp"; '+goImports(c)+'\n//line solution.go:1\n',
  after:(c,ones)=>'\n//line tests.go:1\n'+nodes(c,'type ListNode struct { Val int; Next *ListNode }','type TreeNode struct { Val int; Left *TreeNode; Right *TreeNode }')+
    'func msL(v ...int) *ListNode { var r *ListNode; for i := len(v) - 1; i >= 0; i-- { r = &ListNode{Val: v[i], Next: r} }; return r }\n'+
    'func msT(v ...any) *TreeNode { if len(v) == 0 || v[0] == nil { return nil }; r := &TreeNode{Val: v[0].(int)}; q := []*TreeNode{r}; for i := 1; len(q) > 0 && i < len(v); i++ { n := q[0]; q = q[1:]; if v[i] != nil { n.Left = &TreeNode{Val: v[i].(int)}; q = append(q, n.Left) }; i++; if i < len(v) && v[i] != nil { n.Right = &TreeNode{Val: v[i].(int)}; q = append(q, n.Right) } }; return r }\n'+
    'func msJL(n *ListNode) string { o := []string{}; for ; n != nil; n = n.Next { if len(o) > 10000 { panic("The returned list never ends: its nodes form a cycle.") }; o = append(o, msfmt.Sprint(n.Val)) }; return "[" + msstrings.Join(o, ",") + "]" }\n'+
    'func msJT(r *TreeNode) string { v := []string{}; q := []*TreeNode{}; if r != nil { q = append(q, r) }; for len(q) > 0 { n := q[0]; q = q[1:]; if len(v) > 100000 { panic("The returned tree never ends: its nodes form a cycle.") }; if n == nil { v = append(v, "null") } else { v = append(v, msfmt.Sprint(n.Val)); q = append(q, n.Left, n.Right) } }; for len(v) > 0 && v[len(v)-1] == "null" { v = v[:len(v)-1] }; return "[" + msstrings.Join(v, ",") + "]" }\n'+
    'func msJ(o any) string { switch x := o.(type) { case nil: return "null"; case *ListNode: return msJL(x); case *TreeNode: return msJT(x); case string: return "\\"" + msstrings.NewReplacer("\\\\", "\\\\\\\\", "\\"", "\\\\\\"", "\\n", "\\\\n").Replace(x) + "\\""; case byte: return msJ(string(rune(x))) }; v := msreflect.ValueOf(o); if v.Kind() == msreflect.Slice { a := []string{}; for i := 0; i < v.Len(); i++ { a = append(a, msJ(v.Index(i).Interface())) }; return "[" + msstrings.Join(a, ",") + "]" }; return msfmt.Sprint(o) }\n'+
    'func msBad(i int, e any) { l := "0"; if m := msregexp.MustCompile("solution\\\\.go:(\\\\d+)").FindStringSubmatch(string(msdebug.Stack())); m != nil { l = m[1] }; msfmt.Printf("\\n@@ms %d! %s %s\\n", i, l, msstrings.ReplaceAll(msfmt.Sprint(e), "\\n", " ")) }\n'+
    ones.join('\n')+'\nfunc main() { mstime.AfterFunc(5*mstime.Second, func() { msos.Exit(124) }); '+ones.map((_,i)=>'ms'+i+'()').join('; ')+' }\n',
  sign:(n,p,r)=>'func '+n+'('+p.map(x=>x.name+' '+go.type(x.type)).join(', ')+') '+(r.k==='void'?'':go.type(r)+' ')+'{\n    \n}\n',
}

const rust:Lang={
  names:snake,
  type:typer({integer:'i32',long:'i64',double:'f64',string:'String',character:'char',boolean:'bool',ListNode:'Option<Box<ListNode>>',TreeNode:'Option<Rc<RefCell<TreeNode>>>',void:'()'},of=>'Vec<'+of+'>'),
  seq:(_t,v)=>'vec!['+v.join(', ')+']',text:s=>braced(s)+'.to_string()',char:s=>single(s).replace(/\\u([\da-f]{4})/i,'\\u{$1}'),none:'None',
  list:v=>'ms::l(vec!['+v+'])',tree:v=>'ms::t(vec!['+v.map(x=>x==='None'?x:'Some('+x+')')+'])',
  let:(n,t,v)=>'let mut '+n+': '+rust.type(t).replace(/Rc<RefCell</g,'std::rc::Rc<std::cell::RefCell<')+' = '+v,
  pass:(n,_t,changed)=>changed?'&mut '+n:n,
  func:(n,a)=>'Solution::'+n+'('+a+')',make:(n,a)=>'let mut obj = '+n+'::new('+a+')',open:'let mut s = String::from("[null")',
  add:j=>'s = s + "," + &'+j,close:'s + "]"',json:(_t,v)=>'ms::Json::j(&'+v+')',say:(i,j)=>'println!("\\n@@ms {} {}", '+i+', '+j+')',
  one:(i,b)=>'fn ms'+i+'() { if std::panic::catch_unwind(|| { '+b.join(' ')+' }).is_err() { println!("\\n@@ms {}! {}", '+i+', ms::BAD.lock().unwrap()); } }',
  before:()=>'#![allow(warnings)]\nstruct Solution;\n',
  after:(c,ones)=>'\n'+nodes(c,'#[derive(PartialEq, Eq, Clone, Debug)] pub struct ListNode { pub val: i32, pub next: Option<Box<ListNode>> } impl ListNode { pub fn new(val: i32) -> Self { ListNode { next: None, val } } }',
    '#[derive(Debug, PartialEq, Eq)] pub struct TreeNode { pub val: i32, pub left: Option<std::rc::Rc<std::cell::RefCell<TreeNode>>>, pub right: Option<std::rc::Rc<std::cell::RefCell<TreeNode>>> } impl TreeNode { pub fn new(val: i32) -> Self { TreeNode { val, left: None, right: None } } }')+
    'mod ms {\nuse super::{ListNode, TreeNode}; use std::{rc::Rc, cell::RefCell, collections::VecDeque};\npub static BAD: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());\npub type Tree = Option<Rc<RefCell<TreeNode>>>;\n'+
    'pub fn l(v: Vec<i32>) -> Option<Box<ListNode>> { let mut r = None; for x in v.into_iter().rev() { let mut n = Box::new(ListNode::new(x)); n.next = r; r = Some(n); } r }\n'+
    'pub fn t(v: Vec<Option<i32>>) -> Tree { if v.is_empty() || v[0].is_none() { return None; } let r = Rc::new(RefCell::new(TreeNode::new(v[0].unwrap()))); let mut q = VecDeque::new(); q.push_back(r.clone()); let mut i = 1; while i < v.len() { let n = match q.pop_front() { Some(n) => n, None => break }; if let Some(x) = v[i] { let k = Rc::new(RefCell::new(TreeNode::new(x))); n.borrow_mut().left = Some(k.clone()); q.push_back(k); } i += 1; if i < v.len() { if let Some(x) = v[i] { let k = Rc::new(RefCell::new(TreeNode::new(x))); n.borrow_mut().right = Some(k.clone()); q.push_back(k); } } i += 1; } Some(r) }\n'+
    'pub trait Json { fn j(&self) -> String; }\nmacro_rules! plain { ($($t:ty)*) => { $(impl Json for $t { fn j(&self) -> String { self.to_string() } })* } }\nplain!(i32 i64 u32 u64 usize f64 bool);\n'+
    'impl Json for String { fn j(&self) -> String { format!("\\"{}\\"", self.replace("\\\\", "\\\\\\\\").replace("\\"", "\\\\\\"").replace("\\n", "\\\\n")) } }\nimpl Json for char { fn j(&self) -> String { self.to_string().j() } }\nimpl<X: Json> Json for Vec<X> { fn j(&self) -> String { format!("[{}]", self.iter().map(|x| x.j()).collect::<Vec<_>>().join(",")) } }\n'+
    'impl Json for Option<Box<ListNode>> { fn j(&self) -> String { let mut v = vec![]; let mut n = self; while let Some(b) = n { v.push(b.val); n = &b.next; } v.j() } }\n'+
    'impl Json for Tree { fn j(&self) -> String { let mut v: Vec<String> = vec![]; let mut q = VecDeque::new(); if self.is_some() { q.push_back(self.clone()); } while let Some(n) = q.pop_front() { if v.len() > 100000 { panic!("The returned tree never ends: its nodes form a cycle."); } match n { None => v.push("null".to_string()), Some(b) => { v.push(b.borrow().val.to_string()); q.push_back(b.borrow().left.clone()); q.push_back(b.borrow().right.clone()); } } } while v.last().map_or(false, |x| x == "null") { v.pop(); } format!("[{}]", v.join(",")) } }\n}\n'+
    ones.join('\n')+'\nfn main() { std::thread::spawn(|| { std::thread::sleep(std::time::Duration::from_secs(5)); std::process::exit(124); }); std::panic::set_hook(Box::new(|p| { let m = p.payload().downcast_ref::<String>().cloned().or(p.payload().downcast_ref::<&str>().map(|x| x.to_string())).unwrap_or_default(); *ms::BAD.lock().unwrap() = format!("{} {}", p.location().map_or(0, |l| if l.file().contains("example") { l.line() } else { 0 }), m.replace("\\n", " ")); })); '+ones.map((_,i)=>'ms'+i+'();').join(' ')+' }\n',
  sign:(n,p,r)=>(/TreeNode/.test(JSON.stringify([p,r]))?'use std::rc::Rc;\nuse std::cell::RefCell;\n':'')+'impl Solution {\n    pub fn '+n+'('+p.map((x,i)=>snake(x.name)+': '+(r.k==='void'&&!i?'&mut ':'')+rust.type(x.type)).join(', ')+')'+(r.k==='void'?'':' -> '+rust.type(r))+' {\n        \n    }\n}\n',
}

const swift:Lang={
  type:typer({integer:'Int',long:'Int',double:'Double',string:'String',character:'Character',boolean:'Bool',ListNode:'ListNode?',TreeNode:'TreeNode?',void:'Void'},of=>'['+of+']'),
  seq:(t,v)=>'(['+v.join(', ')+'] as '+swift.type(t)+')',text:braced,char:s=>'Character('+braced(s)+')',none:'nil',list:v=>'msL(['+v+'])',tree:v=>'msT(['+v+'])',
  let:(n,t,v)=>'var '+n+': '+swift.type(t)+' = '+v,pass:(n,_t,changed)=>changed?'&'+n:n,
  func:(n,a)=>'Solution().'+n+'('+a+')',make:(n,a)=>'let obj = '+n+'('+a+')',open:'var s = "[null"',end:'; ',
  json:(t,v)=>(t.k==='ListNode'?'msJL':t.k==='TreeNode'?'msJT':'msJ')+'('+v+')',say:(i,j)=>'print("\\n@@ms '+i+' " + '+j+'); fflush(stdout)',
  one:(i,b)=>'func ms'+i+'() { '+b.join('')+' }',
  before:()=>'import Foundation\n#sourceLocation(file: "solution.swift", line: 1)\n',
  after:(c,ones)=>'\n#sourceLocation(file: "tests.swift", line: 1)\n'+nodes(c,'public class ListNode { public var val: Int; public var next: ListNode?; public init() { self.val = 0; self.next = nil }; public init(_ val: Int) { self.val = val; self.next = nil }; public init(_ val: Int, _ next: ListNode?) { self.val = val; self.next = next } }',
    'public class TreeNode { public var val: Int; public var left: TreeNode?; public var right: TreeNode?; public init() { self.val = 0 }; public init(_ val: Int) { self.val = val }; public init(_ val: Int, _ left: TreeNode?, _ right: TreeNode?) { self.val = val; self.left = left; self.right = right } }')+
    'func msL(_ v: [Int]) -> ListNode? { var r: ListNode? = nil; for x in v.reversed() { let n = ListNode(x); n.next = r; r = n }; return r }\n'+
    'func msT(_ v: [Int?]) -> TreeNode? { guard let first = v.first, let top = first else { return nil }; let r = TreeNode(top); var q = [r]; var i = 1; while !q.isEmpty && i < v.count { let n = q.removeFirst(); if let x = v[i] { n.left = TreeNode(x); q.append(n.left!) }; i += 1; if i < v.count, let x = v[i] { n.right = TreeNode(x); q.append(n.right!) }; i += 1 }; return r }\n'+
    'func msJL(_ l: ListNode?) -> String { var o: [String] = []; var n = l; while let x = n { if o.count > 10000 { fatalError("The returned list never ends: its nodes form a cycle.") }; o.append(String(x.val)); n = x.next }; return "[" + o.joined(separator: ",") + "]" }\n'+
    'func msJT(_ r: TreeNode?) -> String { var v: [String] = []; var q: [TreeNode?] = r == nil ? [] : [r]; while !q.isEmpty { let n = q.removeFirst(); if v.count > 100000 { fatalError("The returned tree never ends: its nodes form a cycle.") }; if let x = n { v.append(String(x.val)); q.append(x.left); q.append(x.right) } else { v.append("null") } }; while v.last == "null" { v.removeLast() }; return "[" + v.joined(separator: ",") + "]" }\n'+
    'func msJ(_ o: Any) -> String { if let x = o as? ListNode { return msJL(x) }; if let x = o as? TreeNode { return msJT(x) }; if let x = o as? Bool { return x ? "true" : "false" }; if let x = o as? Character { return msJ(String(x)) }; if let x = o as? String { return "\\"" + x.replacingOccurrences(of: "\\\\", with: "\\\\\\\\").replacingOccurrences(of: "\\"", with: "\\\\\\"").replacingOccurrences(of: "\\n", with: "\\\\n") + "\\"" }; if let x = o as? [Any] { return "[" + x.map(msJ).joined(separator: ",") + "]" }; return String(describing: o) }\n'+
    ones.join('\n')+'\nalarm(5)\n'+ones.map((_,i)=>'ms'+i+'()').join('\n')+'\n',
  sign:(n,p,r)=>'class Solution {\n    func '+n+'('+p.map((x,i)=>'_ '+x.name+': '+(r.k==='void'&&!i?'inout ':'')+swift.type(x.type)).join(', ')+')'+(r.k==='void'?'':' -> '+swift.type(r))+' {\n        \n    }\n}\n',
}

const ruby:Lang={
  names:snake,type:()=>'',seq:(_t,v)=>'['+v.join(', ')+']',text:s=>quote(s).replace(/#/g,'\\#'),char:s=>quote(s).replace(/#/g,'\\#'),none:'nil',list:v=>'ms_l(['+v+'])',tree:v=>'ms_t(['+v+'])',
  let:(n,_t,v)=>n+' = '+v,func:(n,a)=>n+'('+a+')',make:(n,a)=>'obj = '+n+'.new('+a+')',open:'s = "[null"',end:'; ',
  json:(t,v)=>(t.k==='ListNode'?'ms_jl':t.k==='TreeNode'?'ms_jt':'ms_j')+'('+v+')',say:(i,j)=>'puts "\\n@@ms '+i+' " + '+j,
  one:(i,b)=>'begin; '+b.join('')+'; rescue Exception => e; ms_bad('+i+', e); end',
  before:()=>'',
  after:(c,ones)=>'\n'+nodes(c,'class ListNode; attr_accessor :val, :next; def initialize(val = 0, _next = nil); @val = val; @next = _next; end; end','class TreeNode; attr_accessor :val, :left, :right; def initialize(val = 0, left = nil, right = nil); @val = val; @left = left; @right = right; end; end')+
    "require 'json'; require 'set'; $stdout.sync = true\n"+
    'def ms_l(v); v.reverse.inject(nil) { |n, x| ListNode.new(x, n) }; end\n'+
    'def ms_t(v); return nil if v.empty? || v[0].nil?; r = TreeNode.new(v[0]); q = [r]; i = 1; while !q.empty? && i < v.size; n = q.shift; (n.left = TreeNode.new(v[i]); q << n.left) unless v[i].nil?; i += 1; (n.right = TreeNode.new(v[i]); q << n.right) unless i >= v.size || v[i].nil?; i += 1; end; r; end\n'+
    'def ms_jl(n); o = []; while n; raise "The returned list never ends: its nodes form a cycle." if o.size > 10000; o << n.val; n = n.next; end; o.to_json; end\n'+
    'def ms_jt(r); v = []; q = r ? [r] : []; until q.empty?; n = q.shift; raise "The returned tree never ends: its nodes form a cycle." if v.size > 100000; v << (n && n.val); q << n.left << n.right if n; end; v.pop while !v.empty? && v[-1].nil?; v.to_json; end\n'+
    'def ms_j(o); case o; when ListNode then ms_jl(o); when TreeNode then ms_jt(o); when Array, Set then "[" + o.map { |x| ms_j(x) }.join(",") + "]"; else o.to_json; end; end\n'+
    'def ms_bad(i, e); l = (e.backtrace_locations || []).find { |x| x.path == __FILE__ }; puts "\\n@@ms #{i}! #{l ? l.lineno : 0} #{e.class}: #{e.message.gsub("\\n", " ")}"; end\n'+
    'Thread.new { sleep 5; exit!(124) }\n'+ones.join('\n')+'\n',
  sign:(n,p)=>'def '+n+'('+p.map(x=>snake(x.name)).join(', ')+')\n    \nend\n',
}

const php:Lang={
  type:t=>isSeq(t)?'array':({integer:'int',long:'int',double:'float',character:'string',boolean:'bool',ListNode:'?ListNode',TreeNode:'?TreeNode'} as Record<string,string>)[t.k]??t.k,
  seq:(_t,v)=>'['+v.join(', ')+']',text:s=>braced(s).replace(/\$/g,'\\$'),char:s=>braced(s).replace(/\$/g,'\\$'),none:'null',list:v=>'ms_l(['+v+'])',tree:v=>'ms_t(['+v+'])',
  let:(n,_t,v)=>'$'+n+' = '+v,pass:n=>'$'+n,func:(n,a)=>'(new Solution())->'+n+'('+a+')',make:(n,a)=>'$obj = new '+n+'('+a+')',open:'$s = "[null"',
  add:j=>'$s .= "," . '+j,close:'$s . "]"',json:(t,v)=>(t.k==='ListNode'?'ms_jl':t.k==='TreeNode'?'ms_jt':'ms_j')+'('+v.replace(/^(?=(?:a\d+|obj)\b)/,'$')+')',say:(i,j)=>'echo "\\n@@ms '+i+' " . '+j+' . "\\n"',
  one:(i,b)=>'try { '+b.join(' ')+' } catch (Throwable $e) { echo "\\n@@ms '+i+'! " . $e->getLine() . " " . get_class($e) . ": " . str_replace("\\n", " ", $e->getMessage()) . "\\n"; }',
  before:()=>'<?php ', // on the solution's own first line, so the lines keep their numbers
  after:(c,ones)=>'\n'+nodes(c,'class ListNode { public $val = 0; public $next = null; function __construct($val = 0, $next = null) { $this->val = $val; $this->next = $next; } }','class TreeNode { public $val = null; public $left = null; public $right = null; function __construct($val = 0, $left = null, $right = null) { $this->val = $val; $this->left = $left; $this->right = $right; } }')+
    'function ms_l($v) { $r = null; foreach (array_reverse($v) as $x) { $n = new ListNode($x); $n->next = $r; $r = $n; } return $r; }\n'+
    'function ms_t($v) { if (!$v || $v[0] === null) return null; $r = new TreeNode($v[0]); $q = [$r]; $i = 1; while ($q && $i < count($v)) { $n = array_shift($q); if ($v[$i] !== null) $q[] = $n->left = new TreeNode($v[$i]); $i++; if ($i < count($v) && $v[$i] !== null) $q[] = $n->right = new TreeNode($v[$i]); $i++; } return $r; }\n'+
    'function ms_jl($n) { $o = []; for (; $n; $n = $n->next) { if (count($o) > 10000) throw new Exception("The returned list never ends: its nodes form a cycle."); $o[] = $n->val; } return json_encode($o); }\n'+
    'function ms_jt($r) { $v = []; $q = $r ? [$r] : []; while ($q) { $n = array_shift($q); if (count($v) > 100000) throw new Exception("The returned tree never ends: its nodes form a cycle."); $v[] = $n ? $n->val : null; if ($n) { $q[] = $n->left; $q[] = $n->right; } } while ($v && end($v) === null) array_pop($v); return json_encode($v); }\n'+
    'function ms_j($o) { if ($o instanceof ListNode) return ms_jl($o); if ($o instanceof TreeNode) return ms_jt($o); if (is_array($o)) return "[" . implode(",", array_map("ms_j", array_values($o))) . "]"; return json_encode($o); }\n'+
    'set_error_handler(function ($no, $text, $file, $line) { throw new ErrorException($text, 0, $no, $file, $line); }); set_time_limit(5);\n'+ones.join('\n')+'\n',
  sign:(n,p,r)=>'<?php\nclass Solution {\n    function '+n+'('+p.map((x,i)=>php.type(x.type)+' '+(r.k==='void'&&!i?'&':'')+'$'+x.name).join(', ')+')'+(r.k==='void'?'':': '+php.type(r))+' {\n        \n    }\n}\n',
}

const dart:Lang={
  type:typer({integer:'int',long:'int',string:'String',character:'String',boolean:'bool',ListNode:'ListNode?',TreeNode:'TreeNode?'},of=>'List<'+of+'>'),
  seq:(t,v)=>'<'+dart.type(t.of)+'>['+v.join(', ')+']',text:s=>braced(s).replace(/\$/g,'\\$'),char:s=>braced(s).replace(/\$/g,'\\$'),none:'null',list:v=>'msL(['+v+'])',tree:v=>'msT(['+v+'])',
  let:(n,t,v)=>dart.type(t)+' '+n+' = '+v,func:(n,a)=>'Solution().'+n+'('+a+')',make:(n,a)=>'final obj = '+n+'('+a+')',open:'String s = "[null"',
  json:(t,v)=>(t.k==='ListNode'?'msJL':t.k==='TreeNode'?'msJT':'msJ')+'('+v+')',say:(i,j)=>'print("\\n@@ms '+i+' " + '+j+')',
  one:(i,b)=>'void ms'+i+'() { try { '+b.join(' ')+' } catch (e, st) { final m = RegExp(r"example\\.dart:(\\d+)").firstMatch(st.toString()); print("\\n@@ms '+i+'! " + (m?.group(1) ?? "0") + " " + e.toString().replaceAll("\\n", " ")); } }',
  before:()=>"import 'dart:collection'; import 'dart:math'; import 'dart:convert' as msconvert;\n",
  after:(c,ones)=>'\n'+nodes(c,'class ListNode { int val; ListNode? next; ListNode([this.val = 0, this.next]); }','class TreeNode { int val; TreeNode? left; TreeNode? right; TreeNode([this.val = 0, this.left, this.right]); }')+
    'ListNode? msL(List<int> v) { ListNode? r; for (final x in v.reversed) r = ListNode(x, r); return r; }\n'+
    'TreeNode? msT(List<int?> v) { if (v.isEmpty || v[0] == null) return null; final r = TreeNode(v[0]!); final q = Queue<TreeNode>()..add(r); int i = 1; while (q.isNotEmpty && i < v.length) { final n = q.removeFirst(); if (v[i] != null) q.add(n.left = TreeNode(v[i]!)); i++; if (i < v.length && v[i] != null) q.add(n.right = TreeNode(v[i]!)); i++; } return r; }\n'+
    'String msJL(ListNode? n) { final o = <int>[]; for (; n != null; n = n.next) { if (o.length > 10000) throw Exception("The returned list never ends: its nodes form a cycle."); o.add(n.val); } return msconvert.jsonEncode(o); }\n'+
    'String msJT(TreeNode? r) { final v = <int?>[]; final q = Queue<TreeNode?>(); if (r != null) q.add(r); while (q.isNotEmpty) { final n = q.removeFirst(); if (v.length > 100000) throw Exception("The returned tree never ends: its nodes form a cycle."); v.add(n?.val); if (n != null) { q.add(n.left); q.add(n.right); } } while (v.isNotEmpty && v.last == null) v.removeLast(); return msconvert.jsonEncode(v); }\n'+
    'String msJ(Object? o) { if (o is ListNode) return msJL(o); if (o is TreeNode) return msJT(o); if (o is Iterable) return "[" + o.map(msJ).join(",") + "]"; return msconvert.jsonEncode(o); }\n'+
    ones.join('\n')+'\nvoid main() { '+ones.map((_,i)=>'ms'+i+'();').join(' ')+' }\n',
  sign:(n,p,r)=>'class Solution {\n  '+dart.type(r)+' '+n+'('+p.map(x=>dart.type(x.type)+' '+x.name).join(', ')+') {\n    \n  }\n}\n',
}

const LANGS:Partial<Record<Language,Lang>>={'C++':cpp,Java:java,Kotlin:kotlin,Scala:scala,'C#':csharp,Go:go,Rust:rust,Swift:swift,Ruby:ruby,PHP:php,Dart:dart}

// C has no containers: an array travels with its sizes, and a returned one says its size through a pointer
const CT:Record<string,string>={integer:'int',long:'long long',double:'double',string:'char*',character:'char',boolean:'bool',ListNode:'struct ListNode*',TreeNode:'struct TreeNode*',void:'void'}
const depth=(t:T):number=>isSeq(t)?1+depth(t.of):0
const base=(t:T):Scalar=>isSeq(t)?base(t.of):t.k
const cType=(t:T)=>CT[base(t)]+'*'.repeat(depth(t))
const cScalar=(k:Scalar,v:unknown):string=>k==='string'?'strdup('+quote(String(v))+')':k==='character'?single(String(v)):k==='ListNode'||k==='TreeNode'?(k==='ListNode'?'ms_l':'ms_t')+'((int[]){'+[...(v as (number|null)[]??[]),0].map(x=>x??'MS_NONE').join(', ')+'}, '+((v as unknown[]|null)?.length??0)+')':String(v)
const cPrint=(k:Scalar,x:string)=>k==='string'?'ms_s('+x+')':k==='character'?'ms_c('+x+')':k==='boolean'?'printf('+x+' ? "true" : "false")':k==='double'?'printf("%.10g", (double)('+x+'))':k==='ListNode'?'ms_jl('+x+')':k==='TreeNode'?'ms_jt('+x+')':'printf("%lld", (long long)('+x+'))'
const cSeq=(t:T,x:string,n:string,cols:string)=>!isSeq(t)?cPrint(base(t),x)+';':
  'putchar(\'[\'); for (int i = 0; i < '+n+'; i++) { if (i) putchar(\',\'); '+(depth(t)>1?'putchar(\'[\'); for (int j = 0; j < '+cols+'[i]; j++) { if (j) putchar(\',\'); '+cPrint(base(t),x+'[i][j]')+'; } putchar(\']\');':cPrint(base(t),x+'[i]')+';')+' } putchar(\']\');'
/** One call: its arguments made, the call, and its answer (or the argument it changed) printed. */
function cCall(fn:string,first:string[],params:T[],args:unknown[],returns:T,out:number,tag:string){
  const pass=[...first], lines:string[]=[]
  params.forEach((t,p)=>{
    const a=tag+p, v=args[p]
    if(!isSeq(t)){lines.push(cType(t)+' '+a+' = '+cScalar(t.k,v)+';');pass.push(a);return}
    const rows=v as unknown[], n=rows.length
    lines.push(cType(t)+' '+a+' = calloc('+(n+1)+', sizeof(*'+a+')); int '+a+'n = '+n+';')
    pass.push(a,a+'n')
    if(isSeq(t.of)){
      lines.push('int* '+a+'c = calloc('+(n+1)+', sizeof(int));')
      pass.push(a+'c')
      rows.forEach((row,i)=>{const r=row as unknown[];lines.push(a+'['+i+'] = calloc('+(r.length+1)+', sizeof(**'+a+')); '+a+'c['+i+'] = '+r.length+'; '+r.map((x,j)=>a+'['+i+']['+j+'] = '+cScalar(base(t),x)+';').join(' '))})
    }else lines.push(rows.map((x,i)=>a+'['+i+'] = '+cScalar(base(t),x)+';').join(' '))
  })
  if(isSeq(returns)){lines.push('int '+tag+'rn = 0;'+(depth(returns)>1?' int* '+tag+'rc = 0;':''));pass.push('&'+tag+'rn',...(depth(returns)>1?['&'+tag+'rc']:[]))}
  const call=fn+'('+pass.join(', ')+')'
  if(returns.k==='void')lines.push(call+';',...(out<0?['printf("null");']:[cSeq(params[out],tag+out,tag+out+'n',tag+out+'c')]))
  else lines.push(cType(returns)+' '+tag+'r = '+call+';',cSeq(returns,tag+'r',tag+'rn',tag+'rc'))
  return lines.join(' ')
}
const cParams=(p:{name:string;type:T}[],r:T)=>[...p.flatMap(x=>[cType(x.type)+' '+x.name,...(isSeq(x.type)?['int '+x.name+'Size']:[]),...(depth(x.type)>1?['int* '+x.name+'ColSize']:[])]),...(isSeq(r)?['int* returnSize']:[]),...(depth(r)>1?['int** returnColumnSizes']:[])].join(', ')
function cProgram(code:string,call:Call,tests:Sample[],named:(n:string)=>string){
  const say=(i:number)=>'printf("\\n@@ms '+i+' ");'
  const ones=tests.map((t,i)=>{
    if(!call.design)return 'static void ms'+i+'(void) { '+say(i)+' '+cCall(named(call.name),[],call.params.map(typeOf),t.args,typeOf(call.returns),call.out??0,'a')+' putchar(\'\\n\'); fflush(stdout); }'
    const [ops,lists]=t.args as [string[],unknown[][]]
    const made=cCall(named(call.name+'Create'),[],call.params.map(typeOf),lists[0],{k:'void'},-1,'c').replace(/(\w+\([^;]*\)); printf\("null"\);$/,(_w,x)=>call.name+'* obj = '+x+'; printf("[null");')
    return 'static void ms'+i+'(void) { '+say(i)+' '+made+' '+ops.slice(1).map((op,n)=>{
      const m=call.methods!.find(x=>x.name===op)!
      return 'putchar(\',\'); { '+cCall(named(call.name+pascal(op)),['obj'],m.params.map(typeOf),lists[n+1],typeOf(m.returns),-1,'m')+' }'
    }).join(' ')+' puts("]"); fflush(stdout); }'
  })
  return '#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\n#include <stdbool.h>\n#include <limits.h>\n#include <math.h>\n#include <ctype.h>\n#include <stdint.h>\n#include <unistd.h>\nstruct ListNode { int val; struct ListNode *next; };\nstruct TreeNode { int val; struct TreeNode *left; struct TreeNode *right; };\n#line 1 "solution.c"\n'+code+
    '\n#line 1 "tests.c"\nconst char* __asan_default_options(void) { return "detect_leaks=0"; }\n#define MS_NONE INT_MIN\n'+
    'static struct ListNode* ms_l(int* v, int n) { struct ListNode* r = 0; while (n--) { struct ListNode* x = malloc(sizeof *x); x->val = v[n]; x->next = r; r = x; } return r; }\n'+
    'static struct TreeNode* ms_n(int v) { struct TreeNode* x = calloc(1, sizeof *x); x->val = v; return x; }\n'+
    'static struct TreeNode* ms_t(int* v, int n) { if (!n || v[0] == MS_NONE) return 0; struct TreeNode** q = calloc(n + 1, sizeof *q); int h = 0, e = 0, i = 1; q[e++] = ms_n(v[0]); while (h < e && i < n) { struct TreeNode* x = q[h++]; if (v[i] != MS_NONE) q[e++] = x->left = ms_n(v[i]); if (++i < n && v[i] != MS_NONE) q[e++] = x->right = ms_n(v[i]); ++i; } return q[0]; }\n'+
    'static void ms_jl(struct ListNode* n) { putchar(\'[\'); for (int k = 0; n; n = n->next, k++) { if (k > 10000) { fprintf(stderr, "The returned list never ends: its nodes form a cycle.\\n"); exit(1); } printf(k ? ",%d" : "%d", n->val); } putchar(\']\'); }\n'+
    'static void ms_jt(struct TreeNode* r) { static struct TreeNode* q[200010]; int h = 0, e = 0, last = 0; if (r) q[e++] = r; while (h < e) { struct TreeNode* x = q[h++]; if (h > 100000) { fprintf(stderr, "The returned tree never ends: its nodes form a cycle.\\n"); exit(1); } if (x) { last = h; q[e++] = x->left; q[e++] = x->right; } } putchar(\'[\'); for (int i = 0; i < last; i++) { if (i) putchar(\',\'); if (q[i]) printf("%d", q[i]->val); else printf("null"); } putchar(\']\'); }\n'+
    'static void ms_c1(char c) { if (c == \'"\' || c == \'\\\\\') putchar(\'\\\\\'); if (c == \'\\n\') printf("\\\\n"); else putchar(c); }\nstatic void ms_s(const char* s) { if (!s) { printf("null"); return; } putchar(\'"\'); while (*s) ms_c1(*s++); putchar(\'"\'); }\nstatic void ms_c(char c) { putchar(\'"\'); ms_c1(c); putchar(\'"\'); }\n'+
    ones.join('\n')+'\nint main(void) { alarm(5); '+ones.map((_,i)=>'ms'+i+'();').join(' ')+' fflush(stdout); _exit(0); }\n'
}

const LOCAL:Partial<Record<Language,(name:string,params:{name:string;type:T}[],returns:T)=>string>>={
  Python:(n,p)=>'class Solution:\n    def '+n+'(self, '+p.map(x=>x.name).join(', ')+'):\n        ',
  JavaScript:(n,p)=>'function '+n+'('+p.map(x=>x.name).join(', ')+') {\n    \n}\n',
  TypeScript:(n,p,r)=>{const ty=typer({integer:'number',long:'number',double:'number',character:'string',ListNode:'ListNode | null',TreeNode:'TreeNode | null'},(of,t)=>/ /.test(of)&&!isSeq(t)?'Array<'+of+'>':of+'[]');return 'function '+n+'('+p.map(x=>x.name+': '+ty(x.type)).join(', ')+'): '+ty(r)+' {\n    \n}\n'},
  C:(n,p,r)=>(isSeq(r)?'// The returned array must be allocated with malloc, and *returnSize set to its length.\n':'')+cType(r)+' '+n+'('+cParams(p,r)+') {\n    \n}\n',
}
/** The starting code of a function in a language, when LeetCode's own is not at hand. A class (design) has none. */
export function template(language:Language,call:Call):string{
  if(call.design)return ''
  const params=call.params.map((t,i)=>({name:call.names?.[i]??'arg'+(i+1),type:typeOf(t)}))
  return (LOCAL[language]??LANGS[language]?.sign)?.(LANGS[language]?.names?.(call.name)??call.name,params,typeOf(call.returns))??''
}

/** Whether a problem's examples can be compiled and run in a language: Other has no compiler, and C cannot say every type. */
export const canRun=(language:Language,call:Call,tests:Sample[]|undefined,starter='')=>!!tests?.length&&
  (/^(?:Python|JavaScript|TypeScript)$/.test(language)||program(language,starter,call,tests,starter)!==null)

/** The whole program, and how many lines stand before the solution's first one. null: these examples cannot be written in this language. */
export function program(language:Language,code:string,call:Call,tests:Sample[],starter=''):{source:string;before:number}|null{
  const plain=(s:string)=>s.replace(/_/g,'').toLowerCase()
  // A name as the starting code writes it: LeetCode has its own idea of twoSum in every language
  const written=[...new Set((bare(starter)+'\n'+bare(code)).match(/\w+/g)??[])]
  const L=LANGS[language]
  const named=(n:string,own=true)=>written.find(w=>plain(w)===plain(n))??(own?L?.names?.(n):undefined)??n
  if(call.design&&(!call.methods||tests.some(t=>(t.args[0] as string[]).slice(1).some(op=>!call.methods!.some(m=>m.name===op)))))return null
  if(language==='C'){
    const types=[...call.params,call.returns,...(call.methods??[]).flatMap(m=>[...m.params,m.returns])].filter(Boolean).map(typeOf)
    return types.some(t=>depth(t)>2)?null:{source:cProgram(code,call,tests,named),before:0}
  }
  if(!L)return null
  const value=(t:T,v:unknown):string=>{
    if(isSeq(t))return L.seq(t,(v as unknown[]).map(x=>value(t.of,x)))
    if(t.k==='ListNode')return L.list!((v as number[]|null??[]).map(String))
    if(t.k==='TreeNode')return L.tree!((v as (number|null)[]|null??[]).map(x=>x===null?L.none!:String(x)))
    if(t.k==='string')return (L.text??quote)(String(v))
    if(t.k==='character')return (L.char??quote)(String(v))
    if(t.k==='double')return Number.isInteger(v)?v+'.0':String(v)
    return t.k==='long'&&L.long?L.long(String(v)):String(v)
  }
  const end=L.end??'; ', json=L.json!
  const ones=tests.map((test,i)=>{
    const body:string[]=[], put=(s:string)=>body.push(s+end)
    let made=0
    const given=(types:string[],args:unknown[],out:number)=>types.map(typeOf).map((t,p)=>{
      const n='a'+made++
      put(L.let(n,t,value(t,args[p])))
      return (L.pass??(x=>x))(n,t,p===out)
    }).join(', ')
    if(!call.design){
      const out=call.returns==='void'?call.out??0:-1
      const made=L.func(named(call.name),given(call.params,test.args,out))
      if(out<0)put(L.say(i,json(typeOf(call.returns),made)))
      else{put(made);put(L.say(i,json(typeOf(call.params[out]),'a'+out)))}
      return L.one(i,body)
    }
    const [ops,lists]=test.args as [string[],unknown[][]]
    const add=L.add??(j=>'s = s + "," + '+j)
    const obj=language==='PHP'?'$obj->':'obj.'
    put(L.make(named(call.name,false),given(call.params,lists[0],-1)))
    put(L.open!)
    ops.slice(1).forEach((op,n)=>{
      const m=call.methods!.find(x=>x.name===op)!, returns=typeOf(m.returns)
      const made=obj+named(op)+'('+given(m.params,lists[n+1],-1)+')'
      if(returns.k==='void'){put(made);put(add('"null"').replace('&"','"'))}else put(add(json(returns,made)))
    })
    put(L.say(i,L.close??'s + "]"'))
    return L.one(i,body)
  })
  const own=language==='PHP'?code.replace(/^\s*<\?php[ \t]?/,''):language==='Go'?code.replace(/^\s*package \w+/,''):code
  // C#: unoptimised, or a crash names the caller's line; an attribute may not stand before a using of the solution's own
  const slow=language==='C#'&&!/^\s*using\s+[\w.]+\s*;/m.test(own)?'[assembly: System.Diagnostics.Debuggable(System.Diagnostics.DebuggableAttribute.DebuggingModes.DisableOptimizations | System.Diagnostics.DebuggableAttribute.DebuggingModes.Default)]\n':''
  const before=L.before(own).replace('#line',slow+'#line'), numbered=/#line|\/\/line|#sourceLocation/.test(before)
  return {source:before+own+L.after(own,ones),before:numbered?0:before.split('\n').length-1}
}
