## 实验编号映射

EX 编号与论文表 `tab:design`（Experimental designs）一致，以 `paper/main.tex` 2026-12-10 版（c4d6d15）为准。运行目录、任务清单和分析脚本仍沿用 T 编号；`GridHome/src/runs/` 与 `GridHome/analysis/eval/` 中的 T 编号不变。

### 论文中的实验

| EX 编号 | 实验 | English name | 运行目录 |
|---|---|---|---|
| EX1 | 公共假日（含 15 户退休家庭 N1） | Public holiday | [exp/T1](exp/T1)；N1：[magnitude_calib/n1](magnitude_calib/n1) |
| EX2 | 居家令 | Stay-at-home order | [exp/T4](exp/T4) |
| EX3 | 假日提示稳健性（温度 0.3/0.7/1.0、措辞） | Holiday prompt robustness | 温度：[temperature_sens](temperature_sens)；措辞与原 8 户温度臂：[exp/T5](exp/T5) |
| EX4 | 虚构火山灰事件 | Fictitious event | [exp/T8](exp/T8) |
| EX5 | 电价与家庭用电反馈 | Price with feedback | [exp/T7](exp/T7)；去掉"钱紧"一句的臂：[exp/T7/display_only](exp/T7/display_only) |
| EX6 | 电价提示 | Price message | [exp/T10](exp/T10) |
| EX7 | 晚高峰政策工具 | Policy instruments | [exp/T14](exp/T14) |
| EX8 | 普通日对照 | Ordinary-day control | [exp/T9](exp/T9) |
| EX9 | 研究目的披露（能源盲消融） | Purpose disclosure | [exp/T11](exp/T11) |
| EX10 | REFIT 普通日对照 | REFIT control days | [exp/T12](exp/T12) |
| EX11 | 一次性日程对照 | One-shot schedule | [exp/T13](exp/T13) |
| EX12 | 假日提示信息量（只给假日名称） | Holiday prompt information | [EX15-holiday-prompt/output/T1](EX15-holiday-prompt/output/T1) |
| EX13 | 通知呈现方式（EX7 的弱化版） | Notice exposure | [friction_F/EX7-F](friction_F/EX7-F) |

### 已运行但不进论文的实验（不占 EX 编号）

以下实验不会出现在论文中，因此不分配 EX 编号。T2、T3、T6 都没有得到与实测一致的明确效应，运行数据已于 2026-12-17 归档，不在本文件夹；汇总结果仍在 `exp/EVENTS.json` 和 `exp/T6T7.json`，实验定义仍在 `GridHome/src/runs/experiments.ts`。

| 原编号 | 实验 | English name | 运行目录 |
|---|---|---|---|
| T2 | 夏令时切换 | Clock change | 已归档 |
| T3 | 阴天与晴天 | Overcast versus bright days | 已归档 |
| T6 | 阴天与室内照度 | Overcast days with indoor illuminance | 已归档 |
| — | EX5 的弱化版（显示屏只在厨房可见、关注程度人设，通知仍每次唤醒出现） | EX5 with partial friction | [friction_F/EX5-F](friction_F/EX5-F) |
| — | 政策响应幅度的后续尝试：一次性通知、显示屏与递进设定、信息到达、日常消息、降幅分布、遵从性检验（都没有压低过度反应，已归档） | Follow-ups on response magnitude (archived) | `../design/archive/experiments/` |
