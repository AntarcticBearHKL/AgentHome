"""Plot the verified T1 result stored next to this script."""
import json
from pathlib import Path

import plotly.graph_objects as go
from plotly.subplots import make_subplots

folder = Path(__file__).resolve().parent
data = json.loads((folder / "summary.json").read_text(encoding="utf-8"))
labels = {
    "agenthome": ("原版 AgentHome", "#a8441c", "solid"),
    "reference": ("LCL 实测", "#111827", "solid"),
    "agenthome_crest": ("AgentHome + CREST", "#15806d", "solid"),
    "crest_calendar": ("独立 CREST · 工作日", "#4268b7", "dash"),
    "crest_holiday_weekend": ("独立 CREST · 节假日按周末", "#9557a6", "dot"),
}
series = {arm: data["models"][arm]["half_hour_delta_kwh"] for arm in data["models"]}
series["reference"] = data["reference"]["half_hour_delta_kwh"]
time = [4.25 + i * 0.5 for i in range(48)]
clocks = [f"{(4 + i // 2) % 24:02d}:{i % 2 * 30:02d}" for i in range(48)]
fig = make_subplots(rows=2, cols=1, shared_xaxes=True, vertical_spacing=0.12,
                    subplot_titles=("所有模型，统一纵轴", "放大查看混合版、独立 CREST 和实测"))
for row in (1, 2):
    for arm, (label, color, dash) in labels.items():
        if row == 2 and arm == "agenthome":
            continue
        fig.add_trace(go.Scatter(x=time, y=series[arm], name=label, mode="lines",
                                 line=dict(color=color, dash=dash, width=2.6),
                                 customdata=clocks, legendgroup=arm, showlegend=row == 1,
                                 hovertemplate="%{customdata}  %{y:+.3f} kWh<extra>%{fullData.name}</extra>"),
                      row=row, col=1)
    fig.add_vrect(x0=9, x1=16, fillcolor="#cdd7e4", opacity=0.35,
                  line_width=0, layer="below", row=row, col=1)
    fig.update_yaxes(title_text="变化量（kWh / 30 分钟）", zerolinecolor="#7b8794", row=row, col=1)
fig.update_xaxes(tickvals=[4, 7, 10, 13, 16, 19, 22, 25, 28],
                 ticktext=["04:00", "07:00", "10:00", "13:00", "16:00", "19:00", "22:00", "01:00", "04:00"],
                 range=[4, 28], title_text="伦敦当地时间", row=2, col=1)
fig.update_layout(title=dict(text="T1 节假日用电响应<br>"
                                  "<sup>节假日减前后同星期日均值 · 阴影为 09:00–16:00 主窗口</sup>",
                             x=0.085, xanchor="left"),
                  template="plotly_white", height=770, margin=dict(t=130, b=65),
                  font=dict(family="Arial, Microsoft YaHei, sans-serif", size=13),
                  hovermode="x unified", legend=dict(orientation="h", y=-0.14, x=0))
fig.write_html(folder / "response_curves.html", include_plotlyjs=True,
               config={"displaylogo": False, "responsive": True})

