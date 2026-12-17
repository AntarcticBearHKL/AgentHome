set -u
UA="Mozilla/5.0 (Windows NT 10.0; Win64; x64) research-data-fetch"
R="${1:-$(cd "$(dirname "$0")/../../.." && pwd)/data/raw}"
mkdir -p "$R"/{atus,lcl,crest,refit_zenodo,ons,openmeteo,ukdale,refit}
get(){ echo "[$(date +%T)] $2"; curl -sSL -A "$UA" --retry 3 -C - -o "$1" "$2" || echo "FAIL $2"; }
for f in atusresp atusrost atusact atuswho atuscps atussum; do get "$R/atus/$f-0324.zip" "https://www.bls.gov/tus/datafiles/$f-0324.zip"; done
get "$R/atus/atuscodelex_0324.pdf" "https://www.bls.gov/tus/lexicons/lexiconnoex0324.pdf"
get "$R/crest/CREST_Demand_Model_v2.3.3.xlsm" "https://ndownloader.figshare.com/files/22693271"
get "$R/ons/census2021-ts003.zip" "https://www.nomisweb.co.uk/output/census/2021/census2021-ts003.zip"
get "$R/ons/census2021-ts017.zip" "https://www.nomisweb.co.uk/output/census/2021/census2021-ts017.zip"
get "$R/openmeteo/london_2013.json" "https://archive-api.open-meteo.com/v1/archive?latitude=51.51&longitude=-0.13&start_date=2013-01-01&end_date=2013-12-31&hourly=cloud_cover,precipitation,temperature_2m,is_day&timezone=Europe%2FLondon"
get "$R/openmeteo/loughborough_2013_2015.json" "https://archive-api.open-meteo.com/v1/archive?latitude=52.77&longitude=-1.20&start_date=2013-10-01&end_date=2015-07-31&hourly=cloud_cover,precipitation,temperature_2m,is_day&timezone=Europe%2FLondon"
get "$R/lcl/Tariffs.xlsx" "https://data.london.gov.uk/download/vqm0d/14855047-44c2-4856-8a48-e5649200e6ce/Tariffs.xlsx"
get "$R/lcl/Partitioned_LCL_Data.zip" "https://data.london.gov.uk/download/vqm0d/04feba67-f1a3-4563-98d0-f3071e3d56d1/Partitioned%20LCL%20Data.zip"
for h in 1 2 3 4 5 11; do get "$R/refit_zenodo/CLEAN_House$h.csv" "https://zenodo.org/api/records/5063428/files/CLEAN_House$h.csv/content"; done
# UK-DALE（CEDA 归档，3.6 GB）
mkdir -p "$R/ukdale"
U="https://data.ceda.ac.uk/edc/d1/7d78f943-f9fe-413b-af52-1816f9d968b0"
get "$R/ukdale/metadata.json" "$U/metadata/metadata.json"
get "$R/ukdale/ukdale.zip" "$U/data/version_0/ukdale.zip"
# REFIT 全量 20 户：Strathclyde 门户拦截脚本，需在浏览器手动下载
#   https://pureportal.strath.ac.uk/en/datasets/refit-electrical-load-measurements-cleaned/
#   CLEAN_REFIT_081116.7z 与 MetaData_Tables.xlsx → $R/refit/
echo "[$(date +%T)] DONE"
