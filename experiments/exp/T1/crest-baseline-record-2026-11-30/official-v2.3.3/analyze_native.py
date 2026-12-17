from __future__ import annotations

import argparse
import json
from pathlib import Path
import numpy as np

LABELS = {"full":"Weekend mapping", "same_date":"Same-date weekend switch", "nomap":"All dates weekdays"}
MODES = ("full", "same_date", "nomap")
DAY = slice(18,32)
SHARED = slice(8,48)


def mean_ci(v):
    rng=np.random.default_rng(20241124)
    subset=rng.integers(0,len(v),(10_000,len(v)))
    return [float(x) for x in np.quantile(v[subset].mean(axis=1),[.025,.975])]


def result(root, aligned_file):
    files=sorted(root.glob("2013-*.npz"))
    homes={}
    for f in files:
        with np.load(f,allow_pickle=False) as p:
            for house,profile,active in zip(p["houses"],p["profiles"].transpose(1,0,2,3,4),p["active"].transpose(1,0,2)):
                assert house not in homes
                homes[str(house)] = (profile,active,int(p["n"]),str(p["dates"][0]))
    assert len(homes)==25
    vals=np.stack([t[0] for t in homes.values()])
    assert vals.shape[1]==4 and vals.shape[-2:]==(48,2)
    before,after=vals[:,2],vals[:,3]
    holidays_weekend,holidays_weekday=vals[:,0],vals[:,1]
    controls=(before+after)/2
    operands={"full":(holidays_weekend,controls),"same_date":(holidays_weekend,holidays_weekday),"nomap":(holidays_weekday,controls)}
    aligned=json.loads(aligned_file.read_text(encoding="utf-8"))
    lcl=aligned["real"]
    ref=np.asarray(lcl["profile"],float)
    assert ref.shape==(40,)
    out={"meta":{"n_houses":len(homes),"reps_per_arm":int(vals.shape[2]),"n_runs":int(vals.shape[0]*vals.shape[1]*vals.shape[2]),
                 "window":"09:00-16:00","profile_window":"04:00-24:00 local",
                 "source":"CREST Demand Model v2.3.3 official Excel/VBA workbook, England, UK appliance stock, London solar coordinates, no PV.",
                 "notes":"Same physical dwelling attributes across arms. The unmodified official VBA independently draws appliance ownership from the same UK probabilities within each arm and generates new activity paths. Climate is sampled once within each workbook date/size batch. CIs resample 25 household means conditional on those draws."},
         "real":lcl,"agent":aligned["agent"],"modes":{},"household_effects":{}}
    for mode,(h,c) in operands.items():
        diff=(h-c).mean(axis=1)
        delta=diff[:,DAY].sum(axis=1)
        hh=delta.sum(axis=1)
        profile=diff[:,SHARED].sum(axis=-1).mean(axis=0)
        effect=hh.mean()
        stats={"mean":float(effect),"ci":mean_ci(hh),"holiday_level":float(h[:,:,DAY,:].sum(axis=(2,3)).mean()),
               "control_level":float(c[:,:,DAY,:].sum(axis=(2,3)).mean()),"abs_error_daytime":float(abs(effect-lcl["daytime"])),
               "lighting_delta":float(delta[:,0].mean()),"appliance_delta":float(delta[:,1].mean()),
               "profile":profile.tolist(),"rmse":float(np.sqrt(np.mean((profile-ref)**2))),"r":float(np.corrcoef(profile,ref)[0,1]),
               "old_mean":aligned["modes"][mode]["daytime"]["mean"],"old_r":aligned["modes"][mode]["corr_real"]}
        out["modes"][mode]=stats
        out["household_effects"][mode]=dict(zip(homes,map(float,hh)))
    o=out["modes"]
    assert np.isclose(o["full"]["mean"],o["same_date"]["mean"]+o["nomap"]["mean"])
    np.testing.assert_allclose(o["full"]["profile"],np.array(o["same_date"]["profile"])+o["nomap"]["profile"],atol=1e-12)
    out["active_occupancy_09_16"]={}
    for n in (1,2):
        a=np.stack([t[1] for t in homes.values() if t[2]==n])
        out["active_occupancy_09_16"][str(n)]=dict(zip(
            ("holiday_weekend","holiday_weekday","control_before","control_after"),map(float,a.mean(axis=(0,2)))
        ))
    return out


def plot(out,target):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    modes=out["modes"]
    fig, plot_axes=plt.subplots(1,2,figsize=(8.6,3.25),layout="constrained",gridspec_kw={"width_ratios":[1.35,1]})
    ax, scores=plot_axes
    edges=4+np.arange(41)/2
    ax.axvspan(9,16,color="#eeeeee",lw=0)
    ax.axhline(0,c="#666666",lw=.7)
    for style,col,key,data in [("-","#22597E","LCL",out["real"]["profile"]),("-","#B64F39","AgentHome",out["agent"]["profile"]),
                               ("--","#317361","Official CREST weekend mapping",modes["full"]["profile"])]:
        ax.stairs(data,edges,baseline=None,label=key,linewidth=1.55,color=col,linestyle=style)
    ax.set(xlim=(4,24),xticks=[4,8,12,16,20,24],xlabel="Local time",ylabel="Change (kWh per half-hour)",title="(a) Holiday load response")
    ax.set_xticklabels([f"{i:02d}:00" for i in [4,8,12,16,20,24]],fontsize=8)
    ax.legend(loc="upper right",fontsize=7,frameon=False)
    scores.axvline(0,c="#666666",lw=.7)
    rows=[("LCL",out["real"]["daytime"],out["real"]["ci"],"#22597E"),
          ("AgentHome",out["agent"]["daytime"],out["agent"]["ci"],"#B64F39")]
    rows += [(LABELS[m],modes[m]["mean"],modes[m]["ci"],"#317361") for m in MODES]
    for i,(label,mean,ci,color) in enumerate(rows):
        scores.errorbar(mean,i,xerr=[[mean-ci[0]],[ci[1]-mean]],fmt="o",c=color,ms=4,capsize=3)
        if i>=2:
            scores.plot(modes[MODES[i-2]]["old_mean"],i,"o",mfc="none",mec="#777777",ms=5)
    scores.set(yticks=np.arange(len(rows)),yticklabels=[r[0] for r in rows],xlabel="Daytime change (kWh per household)",title="(b) 09:00–16:00 contrasts")
    scores.tick_params(axis="y",labelsize=8)
    scores.invert_yaxis()
    scores.plot([],[],"o",mfc="none",mec="#777777",ms=5,label="Previous Python port")
    scores.legend(loc="upper right",fontsize=7,frameon=False)
    for a in plot_axes:
        a.spines[["right","top"]].set_visible(False)
        a.title.set_fontsize(10)
    fig.savefig(target)
    fig.savefig(target.with_suffix(".png"),dpi=200)
    plt.close(fig)


if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("root",type=Path)
    ap.add_argument("aligned_json",type=Path)
    a=ap.parse_args()
    result_data=result(a.root,a.aligned_json)
    (a.root/"CREST_official.json").write_text(json.dumps(result_data,indent=2,allow_nan=False)+"\n",encoding="utf-8")
    plot(result_data,a.root/"fig_crest_official.pdf")
    print(result_data["meta"])
    for key,stats in result_data["modes"].items():
        print(key,{k:np.round(v,5).tolist() for k,v in stats.items() if k!="profile"})
    print("Active occupancy",result_data["active_occupancy_09_16"])

