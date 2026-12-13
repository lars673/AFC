// Gleitschirm und Rettungsschirm für Lernen (three.module.js). Das Modell selbst steht in schirm-modell.js.
import * as THREE from '/vendor/three/three.module.js';
import { makeSchirm } from '/schirm-modell.js';

export const { buildGlider, buildReserve } = makeSchirm(THREE);
