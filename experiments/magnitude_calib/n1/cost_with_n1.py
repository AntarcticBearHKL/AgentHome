"""成本表加入 N1（并入 EX1）：照搬 runs/exp/cost/compute.py，只改输出位置并给 EX1 加上 N1 的目录。不写 runs/exp/cost。"""
from pathlib import Path
src = (Path(__file__).resolve().parents[2] / "exp" / "cost" / "compute.py").read_text(encoding="utf-8")
src = src.replace('HERE = Path(__file__).resolve().parent\nEXP = HERE.parent',
                  'EXP = Path(r"%s")\nHERE = Path(r"%s")' % (Path(__file__).resolve().parents[2] / "exp",
                                                         Path(__file__).resolve().parents[1] / "results" / "cost_with_n1"))
src = src.replace('[EXP / "T1" / "jobs"]', '[EXP / "T1" / "jobs", Path(r"%s")]' % (Path(__file__).resolve().parent / "output" / "T1" / "jobs"))
assert src.count("cost_with_n1") == 1 and src.count("n1") >= 2
exec(compile(src, "compute_with_n1", "exec"), {"__file__": __file__, "__name__": "__main__"})
