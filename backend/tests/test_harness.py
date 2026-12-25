"""The page's Python runner (frontend/src/practice/technical/harness.py), on this computer's own Python."""
import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location("harness", Path(__file__).resolve().parents[2] / "frontend/src/practice/technical/harness.py")
assert spec and spec.loader
harness = importlib.util.module_from_spec(spec)
spec.loader.exec_module(harness)


def call(name, params, returns, **more):
    return dict(name=name, params=params, returns=returns, **more)


def test_lists_trees_and_changes_in_place():
    flip = "class Solution:\n    def flip(self, head: Optional[ListNode]) -> Optional[ListNode]:\n        prev = None\n        while head:\n            head.next, prev, head = prev, head, head.next\n        return prev"
    assert harness.run(flip, call("flip", ["ListNode"], "ListNode"), [[[1, 2, 3]], [[]]])["cases"] == [{"value": [3, 2, 1]}, {"value": []}]
    mirror = "class Solution:\n    def mirror(self, root):\n        if root:\n            root.left, root.right = self.mirror(root.right), self.mirror(root.left)\n        return root"
    assert harness.run(mirror, call("mirror", ["TreeNode"], "TreeNode"), [[[1, 2, 3, None, 4]]])["cases"] == [{"value": [1, 3, 2, None, None, 4]}]
    zeroes = "class Solution:\n    def z(self, nums: list[int]) -> None:\n        nums.sort(key=lambda x: x == 0)"
    assert harness.run(zeroes, call("z", ["integer[]"], "void", out=0), [[[0, 1, 0, 3]]])["cases"] == [{"value": [1, 3, 0, 0]}]


def test_the_library_leetcode_has_ready():
    code = "class Solution:\n    def f(self, s: str) -> List[str]:\n        c = Counter(s)\n        d = defaultdict(list)\n        h = [(-n, x) for x, n in c.items()]\n        heapify(h)\n        print(inf, pow(2, 5, 7))\n        return [heappop(h)[1], s[::-1]]"
    out = harness.run(code, call("f", ["string"], "list<string>"), [["abb"]])
    assert out == {"cases": [{"value": ["b", "bba"]}], "printed": "inf 4\n"}


def test_a_class_is_driven_by_its_calls():
    code = "class Box:\n    def __init__(self, n):\n        self.n = n\n    def put(self, k, v):\n        self.v = v\n    def get(self, k):\n        return self.v"
    assert harness.run(code, call("Box", [], "", design=True), [[["Box", "put", "get"], [[1], [1, 5], [1]]]])["cases"] == [{"value": [None, None, 5]}]


def test_failures_say_what_and_where():
    plain = call("solve", ["integer[]", "integer[]"], "integer[]")
    assert harness.run("def solve(a, b)\n    pass", plain, [[[1], [2]]]) == {"error": "SyntaxError: expected ':'", "line": 1, "kind": "syntax"}
    out = harness.run("def solve(a, b):\n    return a[b[0]]", plain, [[[1], [0]], [[1], [4]]])["cases"]
    assert out[0] == {"value": 1} and out[1] == {"error": "IndexError: list index out of range", "line": 2, "kind": "runtime"}
    assert harness.run("from sortedcontainers_missing import x", plain, [])["kind"] == "setup"
    loop = "class Solution:\n    def f(self, h):\n        h.next = h\n        return h"
    assert "cycle" in harness.run(loop, call("f", ["ListNode"], "ListNode"), [[[1]]])["cases"][0]["error"]
