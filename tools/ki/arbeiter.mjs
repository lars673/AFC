// Wetter-KI: lernt einen Baum-Satz in einem eigenen Prozessorkern (gestartet von tools/ki/lernen.mjs).
import { parentPort } from 'node:worker_threads';
import { lerneBaeume } from '../../lib/ki.js';

parentPort.on('message', ({ X, y, n, opt }) => parentPort.postMessage(lerneBaeume(X, y, n, opt)));
