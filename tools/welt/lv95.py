"""LV95 <-> WGS84 (Näherungsformeln swisstopo, Genauigkeit rund 1 m) und das Kachelraster der AFC-Welt."""
E0, N0, S0 = 2_550_000.0, 1_095_000.0, 131_072.0   # Ursprung (unten links) und Seitenlänge der Wurzelkachel in m
ZMAX = 11

def wgs_to_lv95(lat, lon):
    p = (lat * 3600 - 169028.66) / 10000
    l = (lon * 3600 - 26782.5) / 10000
    e = 2600072.37 + 211455.93 * l - 10938.51 * l * p - 0.36 * l * p * p - 44.54 * l ** 3
    n = 1200147.07 + 308807.95 * p + 3745.25 * l * l + 76.63 * p * p - 194.56 * l * l * p + 119.79 * p ** 3
    return e, n

def lv95_to_wgs(e, n):
    y = (e - 2600000) / 1e6
    x = (n - 1200000) / 1e6
    l = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y ** 3
    p = 16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.0140 * x ** 3
    return p * 100 / 36, l * 100 / 36

def size(z):
    return S0 / (1 << z)

def bounds(z, x, y):
    s = size(z)
    return E0 + x * s, N0 + y * s, E0 + (x + 1) * s, N0 + (y + 1) * s
