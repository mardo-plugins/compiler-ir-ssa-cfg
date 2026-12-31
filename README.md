# SSA Studio

Follow a variable from a Markdown program through a loop, a φ merge and dead-code elimination. Compare the return value, trace and control path at each stage.

<img src="screenshots/loop.png" width="49%" alt="SSA loop with two phi functions and a highlighted back edge"> <img src="screenshots/tree.png" width="49%" alt="Immediate dominators and dominance frontiers of the same loop">

## Start in Mardo 1.2.8+

```sh
mardo plugin install mardo.compiler-ir-ssa-cfg
```

For this local checkout, run `mardo plugin install ./compiler-ir-ssa-cfg` from the parent directory. Put the caret in an `ir`, `cfg` or `ssa` fence and open **View → Command Palette → SSA Studio**. The sole matching fence also works from elsewhere in the note.

```cfg
input n = 5
entry:
  i = 0
  sum = 0
loop:
  if i < n goto body else done
body:
  sum = sum + i
  i = i + 1
  goto loop
done:
  return sum
```

**Show control-flow graph** displays the SSA version. **Inspect a basic block** on `loop` shows why `i` and `sum` need φ functions. **Show dominator tree** lists each frontier. **Compare execution traces** returns 10 for this example.

The structured syntax lowers to the same three-address IR. This example returns 12 and emits 2, 6 and 12.

```ir
input n = 6
i = 1
total = 0
while i <= n {
  if i % 2 == 0 {
    total = total + i
    trace total
  } else {
    scratch = i * 3
  }
  i = i + 1
}
return total
```

Choose **Show optimized graph** to see `scratch` disappear. Copy the analysis or any standalone SVG 1.1 through the **Copy** commands. Only those commands use the clipboard. No document edits, network, default shortcuts, build step or runtime dependencies.

## Language and analysis

- Separate statements with newlines or semicolons. Use braces around structured bodies. Labels fall through, `goto` jumps, and `if … goto … else …` branches. Comments begin with `#` or `//`. Falling off the end returns zero.
- Use ASCII identifiers and signed 32-bit arithmetic. Operators include `+ - * / %`, comparisons, `! && ||` and parentheses. Overflow wraps modulo 2³². Both signs of zero represent the same integer. Division truncates toward zero. Division and remainder by zero yield zero. Comparisons produce 0 or 1.
- Initial `input` declarations set execution defaults. An unassigned read uses a version-zero parameter with default zero. Generated labels and temporaries start with `$`. All three fence tags accept source programs.
- Reachable blocks are numbered in reverse postorder. Cooper–Harvey–Kennedy computes immediate dominators. A natural back edge points to a dominating header. Live sets use the backward fixed point, with φ operands read on their incoming edges.
- Cytron placement uses iterated dominance frontiers before liveness pruning. Renaming walks the dominator tree. The verifier checks unique definitions, use order and edge dominance. Sparse constant propagation and marking from returns, branches and traces remove dead definitions while keeping branches observable.
- The command compares all three executions for the supplied input. It reports a matched prefix if its block budget expires. For worker responsiveness, editor inputs are limited to 20,000 UTF-16 units, 4,096 tokens, 128 source blocks, 512 instructions and 1,024 φ nodes.

## Verify locally

Run `node test/verify.mjs` inside this directory on macOS with Node, Apple JSC and `xmllint`. It compares exact output bytes from the parent and plugin directories and validates every SVG. The 672 seeded programs exhaust 35 signed remainder input classes each. A separate interpreter checks six inputs for all 4,096 ways to connect three conditional blocks and an exit, including paths that reach the step limit. The benchmark optimizes 100 graphs of 30 blocks and draws 50 CFGs. `npm test` runs the three Node suites alone.

MIT · Floof Logic LLC
