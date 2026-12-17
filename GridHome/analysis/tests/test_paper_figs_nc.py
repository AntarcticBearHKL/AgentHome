import matplotlib
import matplotlib.pyplot as plt

from eval import paper_figs_nc as N


def test_restyle_moves_titles_removes_greens_and_adds_panel_letters():
    fig, axes = plt.subplots(1, 2)
    axes[0].plot([0, 1], [0, 1], color="#7A9E7E", lw=0.5)
    axes[0].set_title("(a) Load by arm")
    axes[1].bar([0], [1], color="#7FA88C")
    N.restyle(fig, "fig_policy")
    assert axes[0].get_title(loc="left") == "Load by arm"
    line = axes[0].lines[0]
    assert matplotlib.colors.to_hex(line.get_color()) == "#e0a458" and line.get_linewidth() == 1.0
    assert matplotlib.colors.to_hex(axes[1].patches[0].get_facecolor()) == "#8fc1e3"
    assert [t.get_text() for ax in axes for t in ax.texts] == ["a", "b"]
    plt.close(fig)
