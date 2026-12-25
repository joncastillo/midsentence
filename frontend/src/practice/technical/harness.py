"""Runs a solution on a problem's examples, inside Pyodide in the page (runSamples.ts). The names LeetCode's own Python has
ready are ready here too. Every case is run even when one fails."""
import contextlib
import io
import json
import traceback
from collections import deque

READY = """
import bisect, collections, copy, functools, heapq, itertools, math, operator, random, re, string
from typing import *
from collections import *
from functools import *
from heapq import *
from itertools import *
from bisect import *
from math import *
from builtins import pow
"""


class ListNode:
    def __init__(self, val=0, next=None):
        self.val, self.next = val, next


class TreeNode:
    def __init__(self, val=0, left=None, right=None):
        self.val, self.left, self.right = val, left, right


def given(kind, v):
    """An argument as the solution expects it: LeetCode writes lists and trees as arrays."""
    if kind.endswith("[]") and kind[:-2] in ("ListNode", "TreeNode"):
        return [given(kind[:-2], x) for x in v]
    if kind == "ListNode":
        head = None
        for x in reversed(v or []):
            head = ListNode(x, head)
        return head
    if kind == "TreeNode":
        if not v:
            return None
        rest = iter(v[1:])
        root = TreeNode(v[0])
        row = [root]
        while row:
            after = []
            for node in row:
                for side in ("left", "right"):
                    x = next(rest, None)
                    if x is not None:
                        child = TreeNode(x)
                        setattr(node, side, child)
                        after.append(child)
            row = after
        return root
    return v


def plain(v, kind=""):
    if isinstance(v, ListNode):
        out = []
        while v is not None:
            out.append(plain(v.val))
            v = v.next
            if len(out) > 10000:
                raise ValueError("The returned list never ends: its nodes form a cycle.")
        return out
    if isinstance(v, TreeNode):
        out, row = [], [v]
        while row:
            node = row.pop(0)
            out.append(None if node is None else plain(node.val))
            if node is not None:
                row += [node.left, node.right]
            if len(out) > 100000:
                raise ValueError("The returned tree never ends: its nodes form a cycle.")
        while out and out[-1] is None:
            out.pop()
        return out
    if v is None and kind in ("ListNode", "TreeNode"):
        return []
    if isinstance(v, (list, tuple, deque)):
        return [plain(x, kind[:-2] if kind.endswith("[]") else "") for x in v]
    return v


def failure(e):
    if isinstance(e, SyntaxError):
        return {"error": f"{type(e).__name__}: {e.msg}", "line": e.lineno, "kind": "syntax"}
    lines = [f.lineno for f in traceback.extract_tb(e.__traceback__) if f.filename == "solution.py"]
    missing = isinstance(e, ImportError)  # a library this page does not have is not the solution's mistake
    return {"error": f"{type(e).__name__}: {e}"[:300], "line": lines[-1] if lines else None, "kind": "setup" if missing else "runtime"}


def one(space, call, args):
    if call.get("design"):
        names, values = args
        made = space[names[0]](*values[0])
        out: list = [None]
        for name, value in zip(names[1:], values[1:]):
            out.append(plain(getattr(made, name)(*value)))
        return out
    args = [given(kind, a) for kind, a in zip(call["params"], args)]
    owner = space["Solution"]() if "Solution" in space else None
    value = (getattr(owner, call["name"]) if owner else space[call["name"]])(*args)
    if call["returns"] == "void":
        at = call.get("out") or 0
        return plain(args[at], call["params"][at])
    return plain(value, call["returns"])


def run(code, call, cases):
    space = {"__name__": "solution", "ListNode": ListNode, "TreeNode": TreeNode}
    exec(READY, space)
    printed = io.StringIO()
    with contextlib.redirect_stdout(printed):
        try:
            exec(compile(code, "solution.py", "exec"), space)
        except BaseException as e:  # noqa: BLE001 - whatever it is, it is the solution's
            return failure(e)
        out = []
        for args in cases:
            try:
                value = one(space, call, args)
                json.dumps(value)
                out.append({"value": value})
            except BaseException as e:  # noqa: BLE001
                out.append(failure(e))
    return {"cases": out, "printed": printed.getvalue()[-500:]}


def run_json(text):
    data = json.loads(text)
    return json.dumps(run(data["code"], data["call"], data["cases"]))
