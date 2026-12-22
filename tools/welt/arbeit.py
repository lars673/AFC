"""Arbeit auf mehrere Prozesse verteilen, ohne je stillzustehen: Stirbt ein Prozess (z. B. zu wenig Speicher) oder kommt
lange kein Ergebnis, bricht der Schritt mit Fehler ab. region.sh startet ihn dann neu, Fertiges bleibt."""
import multiprocessing, os, sys, time
from concurrent.futures import FIRST_COMPLETED, ProcessPoolExecutor, wait

# Netzzugriffe von GDAL: ohne Zeitgrenze wartet eine abgerissene Verbindung für immer
for k, v in {'GDAL_DISABLE_READDIR_ON_OPEN': 'EMPTY_DIR', 'CPL_VSIL_CURL_ALLOWED_EXTENSIONS': '.tif', 'GDAL_HTTP_MAX_RETRY': '6', 'GDAL_HTTP_RETRY_DELAY': '3',
             'GDAL_HTTP_CONNECTTIMEOUT': '15', 'GDAL_HTTP_TIMEOUT': '120', 'GDAL_HTTP_LOW_SPEED_TIME': '20', 'GDAL_HTTP_LOW_SPEED_LIMIT': '2000', 'GDAL_CACHEMAX': '128'}.items():
    os.environ.setdefault(k, v)


def verteilen(fn, jobs, prozesse, grenze=900):
    """Ergebnisse von fn(job) in der Reihenfolge, in der sie fertig werden. grenze: höchstens so viele Sekunden ohne Ergebnis."""
    # «spawn» statt «fork»: ein Abbild eines Prozesses mit laufenden Threads (GDAL, curl) kann sich selbst blockieren
    ex = ProcessPoolExecutor(prozesse, mp_context=multiprocessing.get_context('spawn'))
    jobs, offen, voll = iter(jobs), set(), prozesse * 3
    try:
        while True:
            while len(offen) < voll:
                j = next(jobs, None)
                if j is None:
                    break
                offen.add(ex.submit(fn, j))
            if not offen:
                break
            fertig, offen = wait(offen, timeout=grenze, return_when=FIRST_COMPLETED)
            if not fertig:
                raise TimeoutError(f'{fn.__name__}: seit {grenze} s kein Ergebnis')
            for f in fertig:
                yield f.result()
        ex.shutdown()
    except BaseException as e:
        print('ABBRUCH', type(e).__name__, e, file=sys.stderr, flush=True)
        for p in list((ex._processes or {}).values()):
            p.kill()
        ex.shutdown(wait=False, cancel_futures=True)
        raise
