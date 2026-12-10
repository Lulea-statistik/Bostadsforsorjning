#!/usr/bin/env python3
"""Download Lulea new-build starts and completions; retain partial latest year."""
import json
import pathlib
import re
import urllib.request
import urllib.error
import http.client
import time
from collections import defaultdict
from datetime import datetime, timezone

API = "https://api.scb.se/OV0104/v1/doris/sv/ssd/BO/BO0101/BO0101C/LagenhetNyKv26"
DEST = pathlib.Path("docs/data/housing_construction.json")
MEASURES = {"started": "påbörjade lägenheter i nybyggda hus",
            "completed": "färdigställda lägenheter i nybyggda hus"}
QUARTER = re.compile(r"^(\d{4})K([1-4])$")

def request(payload=None):
    headers = {"Accept": "application/json", "User-Agent": "Lulea-statistik-Bostadsforsorjning/1.0"}
    data = None
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    for attempt in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(API, data=data, headers=headers), timeout=45) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if error.code not in (429, 500, 502, 503, 504) or attempt == 2:
                raise
        except (urllib.error.URLError, http.client.RemoteDisconnected, TimeoutError, ConnectionError):
            if attempt == 2:
                raise
        time.sleep(2 ** attempt)

def detect_measure(label):
    normalized = " ".join(label.casefold().split())
    matches = [key for key, expected in MEASURES.items() if normalized == expected]
    if len(matches) != 1:
        raise ValueError(f"Unknown SCB housing measure: {label!r}")
    return matches[0]

def select_total(variable):
    matches = [code for code, name in zip(variable["values"], variable["valueTexts"])
               if " ".join(name.casefold().split()) in
               ("totalt", "total", "samtliga hustyper", "totalt, samtliga hustyper")]
    if len(matches) == 1:
        return matches[0]
    if len(matches) == 0 and variable.get("elimination") is True:
        return None
    raise ValueError(f"No unique all-building-types total: {list(zip(variable['values'], variable['valueTexts']))}")

BUILDING_LABELS = {
    "multi": "Flerbostadshus exklusive specialbostäder",
    "small": "Småhus",
    "special_other": "Övriga specialbostäder",
    "special_student": "Studentbostäder",
    "special_elderly": "Specialbostäder för äldre och funktionshindrade",
}
SPECIAL_KEYS = ("special_other", "special_student", "special_elderly")

def building_types(variable):
    selections = {"total": select_total(variable)}
    for key, label in BUILDING_LABELS.items():
        matches = [code for code, name in zip(variable["values"], variable["valueTexts"])
                   if " ".join(name.casefold().split()) == label.casefold()]
        if len(matches) != 1:
            raise ValueError(f"No unique SCB building type {label!r}: {list(zip(variable['values'], variable['valueTexts']))}")
        selections[key] = matches[0]
    if len(set(selections.values())) != len(selections):
        raise ValueError("Duplicate SCB building type codes")
    return selections

_DEFAULT_TOTAL = object()

def convert(metadata, result, region="2580", building_type=_DEFAULT_TOTAL):
    variables = {v["code"]: v for v in metadata["variables"]}
    if not {"Region", "Tid", "ContentsCode"}.issubset(variables):
        raise ValueError("Missing required SCB metadata dimensions")
    measure_var = variables["ContentsCode"]
    chosen = {detect_measure(label): code for code, label in
              zip(measure_var["values"], measure_var["valueTexts"])
              if "lägenheter i nybyggda hus" in label.casefold()}
    if set(chosen) != set(MEASURES) or len(set(chosen.values())) != 2:
        raise ValueError(f"Expected two uniquely mapped SCB measures: {chosen}")
    columns = result["columns"]
    dimensions = [c for c in columns if c.get("type") in ("d", "t")]
    measures = [c for c in columns if c.get("type") == "c"]
    codes = [c["code"] for c in dimensions]
    if (region is not None and codes.count("Region") != 1) or codes.count("Region") > 1 or codes.count("Tid") != 1 or len(codes) != len(set(codes)):
        raise ValueError(f"Unexpected SCB dimensions {codes}")
    if len(measures) != 2:
        raise ValueError(f"Expected two measure columns, found {measures}")
    selected = {code: metric for metric, code in chosen.items()}
    # PxWeb JSON measure columns use selected measure codes, with readable text.
    measure_keys = []
    for col in measures:
        code = col["code"]
        if code not in selected:
            raise ValueError(f"Unexpected SCB measure column: {col}")
        measure_keys.append(selected[code])
    if set(measure_keys) != set(MEASURES):
        raise ValueError("Missing/duplicate SCB measures")
    building_var = variables.get("Hustyp") or variables.get("hustyp")
    building_code = building_var["code"] if building_var else None
    selected_type = (select_total(building_var) if building_var else None) if building_type is _DEFAULT_TOTAL else building_type
    if selected_type is not None and building_code not in codes:
        raise ValueError("Selected building type dimension missing")
    if any(c not in ("Region", "Tid", building_code) for c in codes):
        raise ValueError(f"Unexpected unaggregated housing dimension: {codes}")
    time_index = codes.index("Tid")
    region_index = codes.index("Region") if "Region" in codes else None
    totals = defaultdict(dict)
    for row in result["data"]:
        keys = row["key"]
        if len(keys) != len(codes) or (region is not None and keys[region_index] != region) or (region is None and region_index is not None and keys[region_index].casefold() not in ("00", "0", "tot", "total", "totalt", "riket")):
            raise ValueError(f"Wrong municipality/dimension keys: {keys}")
        if building_code in codes:
            if selected_type is None or keys[codes.index(building_code)] != selected_type:
                raise ValueError(f"Unexpected building type: {keys}")
        match = QUARTER.fullmatch(keys[time_index])
        if not match:
            raise ValueError(f"Not a calendar quarter: {keys[time_index]}")
        quarter = keys[time_index]
        if quarter in totals:
            raise ValueError(f"Duplicate quarter: {quarter}")
        values = row["values"]
        if len(values) != 2:
            raise ValueError(f"Missing quarterly measure for {quarter}")
        item = {}
        for metric, raw in zip(measure_keys, values):
            if not re.fullmatch(r"\d+", str(raw).strip()):
                raise ValueError(f"Missing/suppressed housing value {quarter}: {metric}={raw!r}")
            item[metric] = int(raw)
        totals[quarter] = item
    return totals

def aggregate(quarter_data):
    years = defaultdict(dict)
    for period, values in quarter_data.items():
        match = QUARTER.fullmatch(period)
        years[int(match.group(1))][int(match.group(2))] = values
    if not years:
        raise ValueError("No quarterly observations")
    latest = max(years)
    output = []
    for year in sorted(years):
        quarters = years[year]
        n = len(quarters)
        if set(quarters) != set(range(1, n + 1)):
            raise ValueError(f"Missing quarter in {year}: {sorted(quarters)}")
        if year < latest and n != 4:
            raise ValueError(f"Incomplete historic year {year}")
        output.append({"year": year, "started": sum(v["started"] for v in quarters.values()),
                       "completed": sum(v["completed"] for v in quarters.values()),
                       "partial": n != 4, "through_quarter": n})
    if not any(not item["partial"] for item in output):
        raise ValueError("No complete annual data")
    return output

def national_region(variable):
    matches = [code for code, label in zip(variable["values"], variable["valueTexts"])
               if " ".join(label.casefold().split()) in ("riket", "hela riket", "sverige", "00 riket", "00 hela riket", "totalt")]
    if len(matches) == 1:
        return matches[0]
    if not matches and variable.get("elimination") is True:
        return None  # PxWeb aggregate over the eliminated region dimension.
    raise ValueError("No unique national region or metadata-supported region elimination")

def combine_regions(local, national):
    if set(local) != set(national):
        raise ValueError("Lulea and national quarter coverage differs")
    for quarter in local:
        if national[quarter]["completed"] < local[quarter]["completed"]:
            raise ValueError(f"National completions below Lulea in {quarter}")
    national_by_year = {r["year"]: r for r in aggregate(national)}
    rows = aggregate(local)
    for row in rows:
        other = national_by_year[row["year"]]
        if row["through_quarter"] != other["through_quarter"]:
            raise ValueError("Different quarterly coverage")
        row["national_completed"] = other["completed"]
    return rows

def combine_special(series):
    """Sum the three directly queried, mutually exclusive SCB categories."""
    components = [series[key] for key in SPECIAL_KEYS]
    periods = lambda rows: [(r["year"], r["through_quarter"], r["partial"]) for r in rows]
    if not components[0] or any(periods(rows) != periods(components[0]) for rows in components[1:]):
        raise ValueError("Special housing categories have different period coverage")
    result = []
    for group in zip(*components):
        row = {key: group[0][key] for key in ("year", "through_quarter", "partial")}
        row.update({metric: sum(r[metric] for r in group) for metric in ("started", "completed", "national_completed")})
        row["components"] = {key: {"completed": item["completed"], "national_completed": item["national_completed"]}
                             for key, item in zip(SPECIAL_KEYS, group)}
        result.append(row)
    return result

def main():
    meta = request()
    variables = {v["code"]: v for v in meta["variables"]}
    required = ["Region", "ContentsCode", "Tid"]
    if any(c not in variables for c in required) or "2580" not in variables["Region"]["values"]:
        raise ValueError("Required region/measure/time metadata missing")
    measure_codes = {}
    for code, label in zip(variables["ContentsCode"]["values"], variables["ContentsCode"]["valueTexts"]):
        try:
            measure_codes[detect_measure(label)] = code
        except ValueError:
            continue
    if set(measure_codes) != set(MEASURES):
        raise ValueError(f"Both housing measures required: {measure_codes}")
    query = [
        {"code": "Region", "selection": {"filter": "item", "values": ["2580"]}},
        {"code": "ContentsCode", "selection": {"filter": "item", "values": [measure_codes[k] for k in ("started", "completed")]}},
        {"code": "Tid", "selection": {"filter": "item", "values": variables["Tid"]["values"]}},
    ]
    remaining = [v for v in meta["variables"] if v["code"] not in required]
    building_var = next((v for v in remaining if v["code"].casefold() == "hustyp"), None)
    if building_var is None:
        raise ValueError("SCB building type dimension missing")
    selections = building_types(building_var)
    for variable in remaining:
        if variable is building_var or variable.get("elimination") is True:
            continue
        raise ValueError(f"Unrecognized mandatory SCB dimension: {variable['code']}")
    national_code = national_region(variables["Region"])
    series = {}
    quarter_series = {}
    for key, code in selections.items():
        local_query = list(query)
        if code is not None:
            local_query.append({"code": building_var["code"], "selection": {"filter": "item", "values": [code]}})
        national_query = [item for item in local_query if item["code"] != "Region"]
        if national_code is not None:
            national_query.insert(0, {"code": "Region", "selection": {"filter": "item", "values": [national_code]}})
        local = convert(meta, request({"query": local_query, "response": {"format": "json"}}), building_type=code)
        national = convert(meta, request({"query": national_query, "response": {"format": "json"}}), region=national_code, building_type=code)
        quarter_series[key] = (local, national)
        series[key] = combine_regions(local, national)
        print(f"Building type {key}: SCB code {code!r}, {len(series[key])} years, latest {series[key][-1]}")
    for region_idx in (0, 1):
        total, multi, small = (quarter_series[key][region_idx] for key in ("total", "multi", "small"))
        if set(total) != set(multi) or set(total) != set(small):
            raise ValueError("Building types have different quarter coverage")
        if set(total) != set(variables["Tid"]["values"]):
            raise ValueError("Incomplete metadata quarter coverage")
        components = [quarter_series[key][region_idx] for key in SPECIAL_KEYS]
        if any(set(values) != set(total) for values in components):
            raise ValueError("Special housing quarter coverage differs from total")
        residuals = []
        for quarter in total:
            summed = multi[quarter]["completed"] + small[quarter]["completed"] + sum(values[quarter]["completed"] for values in components)
            if summed > total[quarter]["completed"]:
                raise ValueError(f"Building type subtotals exceed total: {quarter}")
            if summed != total[quarter]["completed"]:
                residuals.append((quarter, total[quarter]["completed"] - summed))
        print(f"Region index {region_idx}: quarters with remaining unallocated housing completions: {len(residuals)}; examples {residuals[:5]}")
    series["special"] = combine_special(series)
    print(f"Special housing total: latest {series['special'][-1]}")
    data = series["total"]
    payload = {"municipality": "2580", "name": "Luleå", "source_url": API,
               "updated_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
               "measure_labels": MEASURES, "national_name": "Riket",
               "national_region": national_code,
               "method_note": "Fyra kvartal summeras för helår. Senaste året visas också när färre än fyra kvartal finns, märkt 'hittills i år'. Luleå och riket har samma kvartalstäckning. Delår visas utan uppräkning; streckad linje och transparent stapel.",
               "data": data, "series": series,
               "building_types": {key: {"code": code, "label": BUILDING_LABELS.get(key, "Samtliga hustyper")}
                                  for key, code in selections.items()}}
    DEST.parent.mkdir(parents=True, exist_ok=True)
    DEST.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Saved {len(data)} years. Latest {data[-1]}")

if __name__ == "__main__":
    main()
