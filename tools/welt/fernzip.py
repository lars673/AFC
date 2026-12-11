"""ZIP-Datei im Netz lesen, ohne sie ganz zu laden (HTTP Range): Liste und einzelne Mitglieder."""
import io, subprocess, zipfile, sys

class RangeFile(io.RawIOBase):
    def __init__(self, url):
        self.url = url; self.pos = 0
        h = subprocess.check_output(['curl', '-sIL', url]).decode()
        self.size = int([l for l in h.splitlines() if l.lower().startswith('content-length')][-1].split(':')[1])
    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.pos
    def seek(self, o, w=0):
        self.pos = o if w == 0 else self.pos + o if w == 1 else self.size + o
        return self.pos
    def readinto(self, b):
        n = min(len(b), self.size - self.pos)
        if n <= 0: return 0
        for i in range(6):
            try:
                d = subprocess.check_output(['curl', '-sf', '--retry', '5', '-r', f'{self.pos}-{self.pos + n - 1}', self.url])
                break
            except Exception:
                if i == 5: raise
        b[:len(d)] = d; self.pos += len(d)
        return len(d)

def oeffnen(url):
    return zipfile.ZipFile(io.BufferedReader(RangeFile(url), buffer_size=1 << 22))

if __name__ == '__main__':
    z = oeffnen(sys.argv[1])
    for i in z.infolist():
        print(i.filename, i.file_size, i.compress_size)
