"""Reorder a Wrangler D1 export for restoration into an empty test database."""
from pathlib import Path
import argparse
import sqlite3

parser = argparse.ArgumentParser()
parser.add_argument("source", type=Path, help="Plain SQL export")
parser.add_argument("target", type=Path, help="Prepared SQL output")
args = parser.parse_args()
if args.source.resolve() == args.target.resolve():
    raise SystemExit("Source and target must be different files")

sql = args.source.read_text(encoding="utf-8")
statements = []
pending = ""
for line in sql.splitlines(keepends=True):
    pending += line
    if sqlite3.complete_statement(pending):
        if pending.strip():
            statements.append(pending)
        pending = ""
if pending.strip():
    raise SystemExit("Incomplete SQL statement at end of export")

pragmas = [s for s in statements if s.lstrip().upper().startswith("PRAGMA ")]
tables = [s for s in statements if s.lstrip().upper().startswith("CREATE TABLE ")]
inserts = [s for s in statements if s.lstrip().upper().startswith(("INSERT ", "REPLACE "))]
others = [s for s in statements if s not in pragmas and s not in tables and s not in inserts]
if not tables or not inserts:
    raise SystemExit(f"Unexpected export structure: {len(tables)} tables, {len(inserts)} data statements")
args.target.write_text("\n".join(pragmas + tables + inserts + others), encoding="utf-8")
print(f"Prepared {len(tables)} table definitions, {len(inserts)} data statements, {len(others)} index/other statements")
