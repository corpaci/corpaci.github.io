"""Run with the map-visualisations directory as argument to refresh static data."""
import gzip
import json
from pathlib import Path
import shutil
import sqlite3
import sys

source = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(source / '.deps'))
import rasterio

data = source / 'data'
out = Path(__file__).resolve().parents[1] / 'wherewelive'
shutil.copyfile(data / 'points.bin', out / 'points.bin')
shutil.copyfile(data / 'countries.json.gz', out / 'countries.bin')

# Use the original aggregated 2020 counts for the globe and regional views.
grid = out / 'grid'
grid.mkdir(exist_ok=True)
for resolution in (4000, 8000, 16000, 32000, 64000):
    with rasterio.open(data / f'history/2020/{resolution}.tif') as ds:
        for (y, x), window in ds.block_windows(1):
            window = rasterio.windows.Window(window.col_off, window.row_off, 512, 512)
            tile = ds.read(1, window=window, boundless=True, fill_value=-1)
            (grid / f'{resolution}-{x}-{y}.bin').write_bytes(
                gzip.compress(tile.astype('<f4').tobytes(), compresslevel=5, mtime=0))

# Partition by the first two folded code points so searches fetch one small file.
places = out / 'places'
places.mkdir(exist_ok=True)
with sqlite3.connect(f"file:{data / 'places.db'}?mode=ro", uri=True) as db:
    db.execute('pragma temp_store=MEMORY')
    rows = db.execute("""SELECT k,name,cc,lat,lon FROM places WHERE length(k)>=2
                         ORDER BY rank,length(k),k""")
    buckets = [bytearray() for _ in range(512)]
    for row in rows:
        key = row[0]
        bucket = (ord(key[0])*31 + ord(key[1])) % len(buckets)
        buckets[bucket].extend((json.dumps(row, ensure_ascii=False, separators=(',', ':'))+'\n').encode())
    for i, contents in enumerate(buckets):
        (places / f'{i}.bin').write_bytes(gzip.compress(contents, compresslevel=4, mtime=0))
