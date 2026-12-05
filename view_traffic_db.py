import sqlite3

db = sqlite3.connect("data/traffic-demo.sqlite3")
db.row_factory = sqlite3.Row

print("=== TABLES ===")
for row in db.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"):
    print(row["name"])

print("\n=== VEHICLES ===")
for row in db.execute("SELECT * FROM vehicles LIMIT 10"):
    print(dict(row))

print("\n=== TRAFFIC METRICS ===")
for row in db.execute("SELECT * FROM traffic_metrics LIMIT 10"):
    print(dict(row))

print("\n=== ANOMALIES ===")
for row in db.execute("SELECT * FROM anomalies LIMIT 10"):
    print(dict(row))

db.close()
