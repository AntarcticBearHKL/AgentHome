# GridHome 实现说明

更新于 2026-12-17。这里说明代码怎样组织，以及主要的用电规则。

## 1. 三层分离

```text
src/agents   智能体：看到什么、决定做什么
     │  工具调用                ▲  感知文字、拒绝理由
     ▼                          │
src/kernel   内核：时间、空间、家具、库存、动作是否合法
     │  设备状态
     ▼
src/kernel/power.ts   用电核算：状态 + 实测功率片段 → 每分钟功率
```

- 内核不引用 `src/agents`、Electron 或模型 SDK。
- 默认条件下，用电数据不进入智能体的上下文，`src/agents/audit.ts` 按禁词表检查。
- 有反馈的电价与政策实验（EX5、EX7、EX13）是有意的例外：显示屏把功率和花费给智能体看。

用电规则：

- 洗衣机、洗碗机、烘干机、水壶、微波炉和面包机启动时，从 `data/traces/` 的实测曲线库里抽一条，按分钟重放。烘干机用的是洗烘一体机的曲线。
- 电灶（900、1,800、2,400 W）、烤箱（2,200 W）、电视（90 W）、电脑（60 W）、灯（10 W）和吹风机（1,200 W）用固定功率。灶台一直开着，直到智能体把它关掉。
- 冰箱是合成的压缩机周期，运行时 70 W。

## 2. 时间与唤醒

- 一天从 04:00 到次日 04:00，时间单位是分钟。
- 事件驱动，没有固定步长。智能体在计划或动作结束、动作被拒、有人对它说话、回到家等时刻被唤醒。
- 同一分钟的先后次序由运行种子决定，所以结果可以重放。

## 3. 工具

| 类别 | 工具 |
|---|---|
| 观察 | `look_at`、`read_board` |
| 移动 | `go_to`、`go_out` |
| 行动 | `use`（操作家具）、`do`（进行活动） |
| 交流 | `say`、`write_board` |
| 计划 | `plan`（一次给出 1–6 步） |

共 9 个，定义在 `src/agents/tools.ts`（其中的 `look` 默认不提供给智能体）。非法动作由内核拒绝，理由原样返回，系统不替智能体修改动作。

## 4. 事件

外部事件以一句中性英文写进智能体的指令，定义在 `src/agents/events.ts`；政策实验的通知在 `policy.ts`，电价在 `prices.ts`。

## 5. 运行包

每个户日一个目录，主要文件：

| 文件 | 内容 |
|---|---|
| `manifest.json`、`config.json` | 版本、种子、参数、家庭配置 |
| `events.jsonl`、`activity.jsonl` | 事件日志、活动时间线 |
| `power.jsonl`、`power_total.jsonl` | 分设备与全户逐分钟功率 |
| `audit.json`、`power.hash` | 审计结果、负荷哈希 |

只用事件日志和配置就能重建负荷，并与 `power.hash` 核对。

## 6. 实验运行

- `src/runs/experiments.ts`：实验清单，代码编号 T1–T14。与论文 EX 编号的对应见 `../../experiments/experiment-id-map.md`。
- `src/runs/exp.ts`：并行运行、断点续跑、多密钥调度。
- `src/runs/validity.ts`：判断户日是否有效。
- 分析和作图在 `analysis/eval/`（Python）。

## 7. 桌面应用

- 主窗口路由 `#/research`，四个视图在 `src/renderer/src/research/`。
- 人物窗口路由 `#/research-person/<id>`。
- 渲染进程只通过 preload 的 `window.grid` 接口访问主进程。
- 旧编辑器的人物窗口 `#/person/<id>` 仍在代码里，主界面没有入口。
