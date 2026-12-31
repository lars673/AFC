// AFC – Backend: holt Messwerte und Prognosen, rechnet die Bewertung und liefert sie als schlanke JSON-API.
import { readFileSync } from 'node:fs';
import http from 'node:http';
import fs from 'node:fs/promises';
import fsc from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync, backup } from 'node:sqlite';

import { toIsoTime, isNum, circularMean, windDiff, mean, zurichParts, haversineKm } from './lib/util.js';
import { spawn, execFile } from 'node:child_process';
import { LEVELS, DEFAULT_LEVEL } from './lib/scoring.js';
import * as WN from './lib/wn.js';
import { createKacheln } from './lib/wnkacheln.js';
import { fetchForecast, fetchPressureLevels, fetchSecondModel } from './lib/openmeteo.js';
import { SLF_STATIONS, SLF_MAX_AGE, slfOn, fetchSlf, fetchSlfListe } from './lib/slf.js';
import { loadStationList, fetchObservations, fetchFoehnIndex, PRESSURE_STATIONS, CORE_STATIONS } from './lib/stations.js';
import { regionalFromObs } from './lib/regional.js';
import { PlanModel, areasOf, isRanked, REF_POINT, FOEHN_POINTS, MOUNTAIN_ALT, LEARN_DAYS, LEARN_MIN_N, LEARN_WEIGHT } from './lib/plan.js';
import { fetchWindGrid, windSlice, thermalSlice, WIND_LEVELS } from './lib/windgrid.js';
import { createZonen } from './lib/zonenscore.js';
import { FREIGEGEBEN, VORSICHTIG } from './lib/wetterzonen.js';
import { fetchMsWindGrid, uebernehmen, neuerLauf } from './lib/mswind.js';
import { fetchFein, feinWind, feinWolken, feinSchnee, packen as feinPacken, auspacken as feinAuspacken } from './lib/feinfeld.js';
import { REGIONEN, START_REGION, regionById, regionVon, regionenListe, gitterVon, zuschneiden, platzRegion } from './lib/regionen.js';
import { cloudField, cloudPoints } from './lib/clouds.js';
import { openMeteoUsage, initOpenMeteoUsage, addOpenMeteoUsage, openMeteoBlocked } from './lib/http.js';
import { makePlan, everyMs, stretchFactor, needUntilReset, isDue, dayEnd } from './lib/budget.js';
import { createUpdater } from './lib/updater.js';
import { cleanEntry, parseForm, startHtml, founderLeft } from './lib/warteliste.js';
import { cleanNotice, activeNotice, statusSummary, statusHtml } from './lib/status.js';
import { widgetData, scriptableScript } from './lib/widget.js';
import { cleanFlight, cleanGear, cleanSettings, cleanBackup, flightsCsv, siteFeedbackByLevel, cleanPilotSnap, voterLevel } from './lib/logbook.js';
import { loadVapid, sendPush, cleanSubscription } from './lib/webpush.js';
import { buildNotices, cleanPrefs, groupNotice } from './lib/notify.js';
import { camUrlOk, camGeoOk, makeCache } from './lib/media.js';
import { makeRadar, tileOk as radarTileOk, RADAR_SOURCE, GRID as RADAR_GRID } from './lib/radar.js';
import { makeGewitter, stormNear, stormText, stormLevelNow } from './lib/gewitter.js';
import { parseLive, makeTracker } from './lib/live.js';
import { measuredWind } from './lib/windnow.js';
import { readGrid, elevAt } from './lib/pano.js';
import { watchCheck, WATCH_FROM, WATCH_TO, WATCH_MAX } from './lib/watch.js';
import { chooseLearnMode, thermalLearn, stationLearn, simplifyLearned, pressureLearn, modelLearn, STATION_DAYS, PRESSURE_DAYS, siteLearn, siteLearnCheck, boeDerStunde } from './lib/learn.js';
import { fetchRegionalHistory, eventDays } from './lib/backfill.js';
import { cleanPost, siteDay, POST_KINDS } from './lib/community.js';
import { parseShv } from './lib/shvluft.js';
import { parsePlaetze, zuordnen, platzListe, lageKey, windLage } from './lib/shvplaetze.js';
import { gelaendeVon } from './lib/gelaende.js';
import { luftZustand, giltZwischen, pruefeEintraege, ablehnung, unterschied, regionen } from './lib/luftstatus.js';
import { zipHas, zipName, grundNr, parseObstacleAixm, parseObstacleKmz, indexObstacles, obstaclesInBox, obstaclesNear } from './lib/obstacles.js';
import { httpGet } from './lib/http.js';
import { createBahnen, bahnPayload, jungfrauPerioden, jungfrauHeute } from './lib/bahnen.js';
import { planOk, platzBahn } from './lib/fahrplan.js';
import { ablage } from './lib/weltablage.js';
import { BLAETTER, createWelt, weltSpeicher, serveWelt, bucketFromEnv, remoteFromUrl, syncWelt } from './lib/welt.js';
import { createSplats, serveSplat } from './lib/splats.js';
import { fetchEnsemble, ensembleCheck, pairDiff, ENS_MIN } from './lib/ensemble.js';
import { fogFromObs, fogTimeline, fogStateAt } from './lib/fog.js';
import { accuracyData, accuracyHtml } from './lib/genau.js';
import { ecLatest, fetchEcmwf, EC_FRISCH, EC_SOURCE } from './lib/ecmwf.js';
import { waehleRaw, mitEcmwf, gleicheStunden, vergleicheScores, laufVon, MS_FRISCH } from './lib/quelle.js';
import { gebietVon, tagesKennung, auswerten as flugtageAuswerten, tagesart, MIN_TAGE as FLUGTAGE_MIN } from './lib/flugtage.js';
import { stationTruth, ognTruth, pilotTruth, judge, summarize as trefferSummary, FLY_FROM, FLY_TO } from './lib/treffer.js';
import { askMyAfc, myafcError, findSite, toolOverview, toolSite, toolRegion, toolStations, toolProfile, toolSites, MYAFC_MODEL, MYAFC_DAILY } from './lib/myafc.js';
import { testProgress, testBreakdown } from './lib/testphase.js';
import { learnPersonal, personalLevel, PERS, KEY_TEXT, STYLE_TEXT } from './lib/personal.js';
import { needsWx, wxKey, wxFromSitePred, planWxCalls, fetchFlightWx } from './lib/flugwetter.js';
import { cleanUsage, usageSummary, USAGE_KEEP_DAYS } from './lib/usage.js';
import { fetchMsForecast, patchSeries } from './lib/msfc.js';
import { buildMsRaw, compareSources as msCompareRows, SOURCE as MSD_SOURCE, MODELS, latestRef, fetchSurface, mergeSeries, fetchEnsMs } from './lib/msmodel.js';
import { stationChecks, nowcastSummary } from './lib/nowcast.js';
import { fetchGrid as ichGrid, fetchThermals as ichThermals, compareTops, windCompare, SOURCE as ICH_SOURCE, fetchAnalysis, fetchAnalysisClouds, latestAnalysis, KENDA_SOURCE } from './lib/iconch.js';
import { fetchSonde, compareProfile, PAYERNE } from './lib/sonde.js';
import { createSat, SAT_SOURCE } from './lib/sat.js';
import { newSecret, verifyTotp, otpauthUrl, newRecoveryCodes, hashRecovery, useRecovery, seal, unseal, loadKey } from './lib/totp.js';
import { encryptFile, publicKeyOk } from './lib/backupcrypt.js';
import { cleanClass, cleanBrief, briefSnapshot, studentVerdict, quizFor, quizPublic, gradeQuiz, readStatus, briefNotice, CLASS_MAX } from './lib/schule.js';
import { applyPendingImport, umzugCodeOk, UMZUG_FILE, UMZUG_MAX } from './lib/umzug.js';
import { newLive, parseLiveHeader, keyOk, cleanFixes, mergeFixes, asFix, placeName, phoneKey, publicView, LIVE } from './lib/golive.js';
import { thermalsFromFixes, recentThermals } from './lib/thermik.js';
import { sosText, REASON_TEXT } from './lib/notfall.js';
import { smsConfig, sendSms, smsBlocked, e164, alarmSms, clearSms, smsCredits } from './lib/sms.js';
import { parseIgc } from './lib/igc.js';
import { hashPassword, verifyPassword, passwordProblem, newToken, tokenHash, newCode, newId, parseCookies, cleanEmail, cleanName, cleanProfile, cleanUserPrefs, cleanPhoto, cleanFeedback, cleanClientError, wingLoading, FEEDBACK_KINDS, NOFLY_REASONS, LICENSES, STYLES } from './lib/auth.js';
import { serverT, istSprache } from './lib/i18n.js';
import { normTask } from './lib/task.js';
import { createOev } from './lib/oev.js';
import { KI_TABELLEN, archivZeilen, kiStunde, kiVergleich, druckBei } from './lib/ki-betrieb.js';
import { ortsMerkmale } from './lib/ki-orte.js';
import { heuteAnwenden } from './lib/ki-pruefung.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
// Version: eine Quelle (package.json); test/version.test.js prüft, dass App und Service Worker dieselbe tragen
const SERVER_VERSION = (() => { try { return JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version.replace(/\.0$/, ''); } catch { return '?'; } })();
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';
const CORS_ORIGIN = process.env.CORS_ORIGIN || '';          // leer = nur gleiche Herkunft
const PUBLIC_APP = process.env.PUBLIC_APP_URL || '';
const TRUSTED_HOPS = Math.max(0, Number(process.env.AFC_TRUSTED_PROXY_HOPS ?? 1));
const OBS_EVERY_MS = Number(process.env.AFC_OBS_MIN || 10) * 60000;
// Wann Prognose, Windraster und Varianten neu geholt werden, steuert der Tagesplan (lib/budget.js).
const OM_PLAN = makePlan();
const OM_PAUSE = 'Wetterdienst macht kurz Pause, AFC zeigt den letzten Stand';
const MAX_BODY = 16 * 1024;
const DATA = process.env.AFC_DATA_DIR ? path.resolve(process.env.AFC_DATA_DIR) : path.join(ROOT, 'data');

const SITES_FILE = JSON.parse(await fs.readFile(path.join(ROOT, 'lib', 'sites.json'), 'utf8'));
const SITES = SITES_FILE.sites;
// Bahn-Hinweis (12.23): Betriebszeiten der Bahnen zu den Startplätzen, nur Bemerkung, nie im Score
const BAHNEN = createBahnen(JSON.parse(await fs.readFile(path.join(ROOT, 'lib', 'bahnen.json'), 'utf8')));
const SITE_GROUP = Object.fromEntries(SITES.map(x => [x.id, x.group || x.area || null]));
const RANKED = SITES.filter(isRanked);
const SITE_IDS = new Set(RANKED.map(s => s.id));
const AREAS = areasOf(SITES.map(s => ({ ...s })));

/* ------------------------------------------------------------------ Speicher */
let dataDir = DATA;
const storageProblem = { degraded: false, reason: null, requested: DATA };
async function prepareStorage(dir) {
  await fs.mkdir(path.join(dir, 'backups'), { recursive: true });
  await fs.access(dir, fsc.constants.W_OK);
}
try { await prepareStorage(DATA); }
catch (e) {
  // Ein Volume gehört beim ersten Start root. Statt abzustürzen läuft AFC mit flüchtigem Speicher weiter.
  const fallback = path.join(os.tmpdir(), 'afc-data');
  console.error(`AFC: Datenverzeichnis ${DATA} nicht beschreibbar (${e.code || e.message}); Ersatzpfad ${fallback}`);
  await prepareStorage(fallback);
  dataDir = fallback;
  Object.assign(storageProblem, { degraded: true, reason: String(e.code || e.message), actual: fallback });
}
const backupsDir = path.join(dataDir, 'backups');
// Echte 3D-Welt (swisstopo-Kacheln): Ordner (AFC_WELT_DIR oder data/welt) oder Railway Bucket (Variablen BUCKET, ENDPOINT …)
// Pakete der echten 3D-Welt: Ordner (Mac), Railway Bucket (optional), sonst direkt aus dem öffentlichen Daten-Repo lars673/afc-welt (Range-Abrufe; AFC_WELT_TOKEN nur falls privat).
// Sind Bucket und Repo da, kopiert der Server einmal alles in den Bucket und liest danach nur noch dort.
const WELT_URL = process.env.AFC_WELT_URL || 'https://raw.githubusercontent.com/lars673/afc-welt/main/';
const WELT_REMOTE = WELT_URL !== '0' ? remoteFromUrl(WELT_URL, { token: process.env.AFC_WELT_TOKEN }) : null;
const WELT_BUCKET = bucketFromEnv();
const WELT_DIR = process.env.AFC_WELT_DIR || path.join(dataDir, 'welt');
// Geländewind der anderen Regionen: Kacheln im Ordner wind/ neben den Welt-Kacheln (Mac) oder im Bucket
const WIND = createKacheln(async f => { try { return await fs.readFile(path.join(WELT_DIR, 'wind', f)); } catch { return WELT_BUCKET ? WELT_BUCKET.get('wind/v1/' + f) : null; } });
const OBERLAND_SPEICHER = weltSpeicher();      // gemeinsam für «be» (ältere Versionen der App) und «beo»
const WELT = createWelt({ dir: WELT_DIR, bucket: WELT_BUCKET, remote: WELT_REMOTE, speicher: OBERLAND_SPEICHER });
// Das Berner Oberland mit feinen Kacheln um alle Plätze. Ohne Bucket (Mac) liefert «be» die Kacheln.
const WELT_BEO = createWelt({ blatt: 'beo', dir: path.join(WELT_DIR, 'beo'), bucket: WELT_BUCKET, speicher: OBERLAND_SPEICHER, ersatz: WELT });
// Weitere Regionen: je Blatt ein Unterordner (Mac) oder der Bucket unter welt/v1-<blatt>/ (abgelegt über lib/weltablage.js). Ihr Verzeichnis lädt erst bei Bedarf, das spart Arbeitsspeicher.
const WELT_SPEICHER = weltSpeicher({ mem: 48 * 1024 * 1024, blockMem: 96 * 1024 * 1024 });   // gemeinsam für alle weiteren Regionen
const WELTEN = new Map(Object.keys(BLAETTER).map(b => [b, b === 'be' ? WELT : b === 'beo' ? WELT_BEO : createWelt({ blatt: b, dir: path.join(WELT_DIR, b), bucket: WELT_BUCKET, speicher: WELT_SPEICHER })]));
if (!process.env.AFC_WELT_NOWARM && !process.env.NODE_TEST_CONTEXT) {
  // grobe Welt und Verzeichnis sofort, danach die Umgebung der Startplätze: so lädt die 3D-Ansicht auch nach einem Neustart gleich
  const W = WELT_BUCKET ? WELT_BEO : WELT;
  W.warm(m => console.log(m)).then(ok => ok && W.warmAround(SITES.filter(s => Number.isFinite(s.lat)).map(s => [s.lat, s.lon])))
    .then(r => r && console.log(`Welt: Umgebung der Startplätze bereit (${r.files} Dateien)`)).catch(() => {});
}
// Fotoechte Startplätze (Splats) aus demselben Daten-Repo, Ordner splats/
const SPLATS = createSplats({ dir: path.join(dataDir, 'splats'), remote: WELT_URL !== '0' ? remoteFromUrl(WELT_URL.replace(/\/?$/, '/') + 'splats/', { token: process.env.AFC_WELT_TOKEN }) : null });
if (WELT_REMOTE && WELT_BUCKET) setTimeout(() => syncWelt(WELT_REMOTE, WELT_BUCKET, t => console.log(t)).catch(e => console.error('Welt-Kopie:', e.message)), 20000).unref();
// Im Internet gehostet (Railway o. ä., AFC_HOSTED=1): Updates kommen per GitHub von selbst, nicht über den Knopf.
const HOSTED = process.env.AFC_HOSTED === '1';
// 13.1 Testserver (Staging, AFC_STAGING=1): eigene Daten, Banner «Testserver», Push nur an den Admin, nicht in Suchmaschinen.
const STAGING = process.env.AFC_STAGING === '1';
// Bezahlte Version (App Store): Quellen, die nur nicht-kommerziell erlaubt sind, abschalten (kk7, Webcam-Bilder über den Server).
// Das Regenradar kommt seit 12.21 von MeteoSchweiz (Open Data, auch kommerziell erlaubt) und bleibt immer an.
// Während der Testphase bleibt alles an. Einschalten mit AFC_KOMMERZIELL=1 (siehe /quellen).
const COMMERCIAL = process.env.AFC_KOMMERZIELL === '1';
const SRC = Object.freeze({ kk7: !COMMERCIAL, radar: true, camImg: !COMMERCIAL, commercial: COMMERCIAL });
// Wartet ein Umzug vom Mac? Dann vor dem Öffnen der Datenbank auspacken.
const umzug = applyPendingImport(dataDir);
// Open-Meteo-Verbrauch über einen Neustart hinweg mitzählen
const usageFile = path.join(dataDir, 'openmeteo-usage.json');
let usageSaveT = null;
initOpenMeteoUsage((() => { try { return JSON.parse(fsc.readFileSync(usageFile, 'utf8')); } catch { return null; } })(),
  u => { clearTimeout(usageSaveT); usageSaveT = setTimeout(() => fs.writeFile(usageFile, JSON.stringify(u)).catch(() => {}), 2000); usageSaveT.unref?.(); });
// Update über die App: nur im Autostart (launchd startet nach dem Beenden neu) und nur vom eigenen Mac aus
const AUTOSTART = process.env.XPC_SERVICE_NAME === 'ch.afc.server' || process.env.AFC_AUTOSTART === '1';
const updater = createUpdater(ROOT, { enabled: process.env.AFC_UPDATE_CHECK !== '0' });
// Tailscale Funnel (öffentlicher Zugang) leitet über 127.0.0.1 weiter und setzt «Tailscale-Funnel-Request».
// Solche Anfragen kommen aus dem Internet und zählen nie als «dieser Rechner» (kein Update-Knopf, kein Admin ohne Konto).
const isLocal = req => !req.headers['tailscale-funnel-request'] && /^(127\.|::1$|::ffff:127\.)/.test(req.socket.remoteAddress || '');
// Auf einem eigenen Server im Internet (AFC_SERVER=1) sitzt niemand am Rechner: dort darf der Admin mit seinem Konto
// auch von unterwegs Updates einspielen und den Rückblick-Test starten. Ohne Konten geht das nie.
const SERVER_MODE = process.env.AFC_SERVER === '1';
const canOperate = req => isAdmin(req) && (isLocal(req) || (SERVER_MODE && authOn()));
const db = new DatabaseSync(path.join(dataDir, 'afc.sqlite'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL;
CREATE TABLE IF NOT EXISTS observations (id INTEGER PRIMARY KEY, code TEXT NOT NULL, time TEXT NOT NULL, wind REAL, gust REAL, dir REAL, temp REAL, rh REAL, pressure REAL, dew REAL, sun REAL, precip REAL, fetched_at TEXT, UNIQUE(code,time));
CREATE TABLE IF NOT EXISTS flight_reports (id INTEGER PRIMARY KEY, client_hash TEXT, reported_at TEXT, site_id TEXT, site_name TEXT, group_name TEXT, launch_time TEXT, launched INTEGER, quality INTEGER, afc_score REAL, afc_decision TEXT, afc_best_time TEXT, learning_features TEXT, note TEXT, site_revision TEXT);
CREATE TABLE IF NOT EXISTS clients (client_hash TEXT PRIMARY KEY, created_at TEXT, last_seen TEXT);
CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, keys TEXT NOT NULL, prefs TEXT NOT NULL, created TEXT, last_ok TEXT, last_error TEXT);
CREATE TABLE IF NOT EXISTS push_sent (endpoint TEXT NOT NULL, key TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(endpoint,key));
CREATE TABLE IF NOT EXISTS watch (site_id TEXT PRIMARY KEY, date TEXT NOT NULL, level TEXT, state TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS site_fc (site_id TEXT NOT NULL, date TEXT NOT NULL, hour INTEGER NOT NULL, lead REAL, top REAL, base REAL, PRIMARY KEY(site_id,date,hour));
CREATE TABLE IF NOT EXISTS logbook (kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated TEXT, PRIMARY KEY(kind,id));
CREATE TABLE IF NOT EXISTS fc_pred (id INTEGER PRIMARY KEY, code TEXT NOT NULL, target TEXT NOT NULL, issued TEXT NOT NULL, lead REAL, wind REAL, gust REAL, dir REAL, temp REAL, UNIQUE(code,target));
CREATE INDEX IF NOT EXISTS idx_obs_code_time ON observations(code,time);
-- SLF-Bergstationen: eigene Tabelle, damit sie nie in Score, Föhnerkennung oder Lernen geraten
CREATE TABLE IF NOT EXISTS slf_obs (code TEXT NOT NULL, time TEXT NOT NULL, wind REAL, gust REAL, dir REAL, temp REAL, PRIMARY KEY(code,time)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_obs_time ON observations(time);
CREATE INDEX IF NOT EXISTS idx_flight_client ON flight_reports(client_hash,reported_at);
CREATE INDEX IF NOT EXISTS idx_pred_target ON fc_pred(target);`);
// Nach dem Umzug gehören die alten Push-Abos zur alten Adresse (Antippen öffnete den Mac): neu einschalten lassen.
if (umzug?.ok) { db.exec('DELETE FROM push_subs; DELETE FROM push_sent;'); console.log('Umzug: Push-Abos zurückgesetzt, bitte in der App neu einschalten'); }
const dbAll = (sql, p = []) => db.prepare(sql).all(...p);
const dbGet = (sql, p = []) => db.prepare(sql).get(...p);
const dbRun = (sql, p = []) => db.prepare(sql).run(...p);
db.exec(KI_TABELLEN);

/* ------------------------------------------------------------------ Konten (Testphase) */
// Solange es kein Konto gibt, läuft AFC wie bisher ohne Anmeldung (ein Pilot, eigener Mac). Das erste Konto wird
// Admin und übernimmt alle bisherigen Daten (Flugbuch, Wächter, Benachrichtigungen). Danach braucht jede Anfrage
// eine Anmeldung; neue Piloten kommen nur über einen Einladungslink dazu.
db.exec(`CREATE TABLE IF NOT EXISTS reg_fc (target TEXT PRIMARY KEY, lead REAL, fdp REAL, bdp REAL);
CREATE TABLE IF NOT EXISTS reg_obs (time TEXT PRIMARY KEY, odp REAL, obdp REAL, foehn REAL, bise REAL);
CREATE TABLE IF NOT EXISTS model_fc (area TEXT NOT NULL, target TEXT NOT NULL, lead REAL, ig REAL, eg REAL, iw REAL, ew REAL, PRIMARY KEY(area,target));
CREATE TABLE IF NOT EXISTS ens_fc (time TEXT PRIMARY KEY, made TEXT, n INTEGER, pbise REAL, pfoehn REAL);
CREATE TABLE IF NOT EXISTS ich_fc (site_id TEXT NOT NULL, date TEXT NOT NULL, hour INTEGER NOT NULL, lead REAL, top REAL, base REAL, lcl REAL, wstar REAL, inv REAL, invdt REAL, shf REAL, snow REAL, PRIMARY KEY(site_id,date,hour));
CREATE TABLE IF NOT EXISTS ich_ana (site_id TEXT NOT NULL, date TEXT NOT NULL, hour INTEGER NOT NULL, top REAL, base REAL, wstar REAL, wind REAL, dir REAL, PRIMARY KEY(site_id,date,hour));
CREATE TABLE IF NOT EXISTS ich_pay (time TEXT PRIMARY KEY, lead REAL, prof TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sonde (time TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sonde_cmp (time TEXT PRIMARY KEY, lead REAL, mae REAL, bias REAL, inv_s REAL, inv_m REAL, inv_dz REAL);
CREATE TABLE IF NOT EXISTS ich_pred (code TEXT, target TEXT, lead REAL, wind REAL, gust REAL, dir REAL, PRIMARY KEY(code, target));
CREATE TABLE IF NOT EXISTS site_pred (site_id TEXT NOT NULL, target TEXT NOT NULL, lead REAL, wind REAL, gust REAL, dir REAL, PRIMARY KEY(site_id, target));
CREATE TABLE IF NOT EXISTS nc_cmp (code TEXT NOT NULL, target TEXT NOT NULL, lead INTEGER NOT NULL, made TEXT, fw REAL, fg REAL, fd REAL, ow REAL, og REAL, od REAL, nw REAL, ng REAL, nd REAL, PRIMARY KEY(code, target, lead));
CREATE TABLE IF NOT EXISTS ms_cmp (code TEXT NOT NULL, target TEXT NOT NULL, lc INTEGER NOT NULL, src TEXT NOT NULL, lead REAL, wind REAL, gust REAL, dir REAL, temp REAL, PRIMARY KEY(code, target, lc, src));
CREATE TABLE IF NOT EXISTS ogn_spot (date TEXT, hour INTEGER, cell TEXT, lat REAL, lon REAL, climb REAL, top REAL, n INTEGER, PRIMARY KEY(date, hour, cell));
CREATE TABLE IF NOT EXISTS flight_wx (uid TEXT NOT NULL, fid TEXT NOT NULL, k TEXT NOT NULL, data TEXT, at TEXT, PRIMARY KEY(uid, fid));
CREATE TABLE IF NOT EXISTS ms_pred (scope TEXT NOT NULL, id TEXT NOT NULL, date TEXT NOT NULL, kind TEXT NOT NULL, made TEXT NOT NULL, score REAL, PRIMARY KEY(scope, id, date, kind));
CREATE TABLE IF NOT EXISTS day_pred (scope TEXT NOT NULL, id TEXT NOT NULL, date TEXT NOT NULL, kind TEXT NOT NULL, made TEXT NOT NULL, score REAL, site TEXT, peak INTEGER, PRIMARY KEY(scope, id, date, kind));
CREATE TABLE IF NOT EXISTS ogn_day (date TEXT NOT NULL, site_id TEXT NOT NULL, minutes INTEGER NOT NULL DEFAULT 0, maxn INTEGER NOT NULL DEFAULT 0, climb REAL, last TEXT, PRIMARY KEY(date, site_id));
CREATE TABLE IF NOT EXISTS treffer (area TEXT NOT NULL, date TEXT NOT NULL, kind TEXT NOT NULL, score REAL, afc TEXT, outcome TEXT, data TEXT, at TEXT, PRIMARY KEY(area, date, kind));
CREATE TABLE IF NOT EXISTS ogn_flugtag (date TEXT NOT NULL, area TEXT NOT NULL, pilots INTEGER NOT NULL DEFAULT 0, minutes INTEGER NOT NULL DEFAULT 0, maxn INTEGER NOT NULL DEFAULT 0, last TEXT, PRIMARY KEY(date, area));
CREATE TABLE IF NOT EXISTS ogn_gesehen (date TEXT NOT NULL, area TEXT NOT NULL, k TEXT NOT NULL, PRIMARY KEY(date, area, k)) WITHOUT ROWID;`);
// Steigen aus GPS-Höhensprüngen (bis 117 m/s) vor 13.13.1: aus der Thermikkarte und den Flugtagen nehmen
db.exec('CREATE TABLE IF NOT EXISTS app_kv (k TEXT PRIMARY KEY, v TEXT);');
if (db.prepare("SELECT v FROM app_kv WHERE k='fix:ogn-steigen'").get()?.v !== '1') {
  db.exec('DELETE FROM ogn_spot WHERE climb > 10; UPDATE ogn_day SET climb = NULL WHERE climb > 10;');
  db.prepare("INSERT INTO app_kv(k,v) VALUES('fix:ogn-steigen','1') ON CONFLICT(k) DO UPDATE SET v='1'").run();
}
if (!dbAll('PRAGMA table_info(site_fc)').some(c => c.name === 'wstar')) db.exec('ALTER TABLE site_fc ADD COLUMN wstar REAL');
// Hauptgrund der besten Stunde (K.-o. oder erster Abzug), damit sich zu strenge oder zu milde Tage später erklären lassen
if (!dbAll('PRAGMA table_info(day_pred)').some(c => c.name === 'why')) db.exec('ALTER TABLE day_pred ADD COLUMN why TEXT');
// Prognose vom Morgen (Vorlauf mindestens 6 h) neben der jüngsten: zum Vergleich mit der Analyse
if (!dbAll('PRAGMA table_info(ich_fc)').some(c => c.name === 'early_top')) db.exec('ALTER TABLE ich_fc ADD COLUMN early_top REAL');
db.exec(`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, pw TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'pilot', created TEXT, last_seen TEXT, profile TEXT NOT NULL DEFAULT '{}', prefs TEXT NOT NULL DEFAULT '{}', photo_at TEXT);
CREATE TABLE IF NOT EXISTS photos (uid TEXT PRIMARY KEY, type TEXT NOT NULL, data BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, uid TEXT NOT NULL, created TEXT, expires TEXT NOT NULL, device TEXT);
CREATE TABLE IF NOT EXISTS invites (code TEXT PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'invite', note TEXT, uid TEXT, created TEXT, expires TEXT, used_by TEXT, used_at TEXT);
CREATE TABLE IF NOT EXISTS feedback (id INTEGER PRIMARY KEY, uid TEXT, at TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS client_errors (id INTEGER PRIMARY KEY, uid TEXT, at TEXT NOT NULL, sig TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 1, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS app_kv (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS posts (id INTEGER PRIMARY KEY, uid TEXT NOT NULL, at TEXT NOT NULL, parent INTEGER, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_posts_at ON posts(at);
CREATE TABLE IF NOT EXISTS post_likes (post_id INTEGER NOT NULL, uid TEXT NOT NULL, PRIMARY KEY(post_id, uid));
CREATE TABLE IF NOT EXISTS user_days (uid TEXT NOT NULL, day TEXT NOT NULL, PRIMARY KEY(uid, day));
CREATE TABLE IF NOT EXISTS waitlist (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT, area TEXT, ref TEXT, school INTEGER NOT NULL DEFAULT 0, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS wl_codes (uid TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS widget_keys (hash TEXT PRIMARY KEY, uid TEXT NOT NULL UNIQUE, created TEXT NOT NULL, last_used TEXT);
CREATE TABLE IF NOT EXISTS routen (uid TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated TEXT NOT NULL, PRIMARY KEY(uid,id));
CREATE TABLE IF NOT EXISTS igc_files (uid TEXT NOT NULL DEFAULT '', flight_id TEXT NOT NULL, name TEXT, size INTEGER NOT NULL, gz BLOB NOT NULL, created TEXT NOT NULL, PRIMARY KEY(uid, flight_id));
CREATE TABLE IF NOT EXISTS luft_log (id INTEGER PRIMARY KEY, at TEXT NOT NULL, src TEXT NOT NULL, kind TEXT NOT NULL, count INTEGER, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS usage_ev (uid TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, secs INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(uid, day, kind, key));
CREATE INDEX IF NOT EXISTS idx_sessions_uid ON sessions(uid);
CREATE INDEX IF NOT EXISTS idx_feedback_at ON feedback(at);`);
{
  // Flugbuch, Wächter und Benachrichtigungen bekommen eine Spalte für den Piloten ('' = vor den Konten)
  const cols = t => dbAll(`PRAGMA table_info(${t})`).map(c => c.name);
  const lbOld = !cols('logbook').includes('uid'), wOld = !cols('watch').includes('uid'), pOld = !cols('push_subs').includes('uid');
  if (lbOld || wOld || pOld) {
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); fsc.copyFileSync(path.join(dataDir, 'afc.sqlite'), path.join(dataDir, `afc-vor-konten-${Date.now()}.sqlite`)); } catch (e) { console.warn('Kopie vor der Umstellung', e.message); }
    db.exec('BEGIN');
    try {
      if (lbOld) db.exec(`CREATE TABLE logbook_n (uid TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated TEXT, PRIMARY KEY(uid,kind,id));
        INSERT INTO logbook_n(uid,kind,id,data,updated) SELECT '',kind,id,data,updated FROM logbook; DROP TABLE logbook; ALTER TABLE logbook_n RENAME TO logbook;`);
      if (wOld) db.exec(`CREATE TABLE watch_n (uid TEXT NOT NULL DEFAULT '', site_id TEXT NOT NULL, date TEXT NOT NULL, level TEXT, state TEXT, created TEXT, PRIMARY KEY(uid,site_id));
        INSERT INTO watch_n(uid,site_id,date,level,state,created) SELECT '',site_id,date,level,state,created FROM watch; DROP TABLE watch; ALTER TABLE watch_n RENAME TO watch;`);
      if (pOld) db.exec(`ALTER TABLE push_subs ADD COLUMN uid TEXT NOT NULL DEFAULT ''`);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
}
const AUTH = { count: null };
const userCount = () => (AUTH.count ??= dbGet('SELECT COUNT(*) n FROM users').n);
const authOn = () => userCount() > 0;
const adminUid = () => dbGet("SELECT id FROM users WHERE role='admin' ORDER BY created LIMIT 1")?.id ?? '';
const SESSION_DAYS = 90;
const COOKIE = 'afc_s';
/** Angemeldeter Pilot dieser Anfrage (oder null). */
const seenDays = new Map();
function userOf(req) {
  if (req._user !== undefined) return req._user;
  let u = null;
  const t = parseCookies(req.headers.cookie)[COOKIE];
  if (t && authOn()) {
    const s = dbGet('SELECT u.*, s.expires s_expires FROM sessions s JOIN users u ON u.id=s.uid WHERE s.token=?', [tokenHash(t)]);
    if (s && s.s_expires > nowIso()) {
      u = s;
      if (!s.last_seen || Date.now() - Date.parse(s.last_seen) > 5 * 60000) dbRun('UPDATE users SET last_seen=? WHERE id=?', [nowIso(), s.id]);
      // Nutzung je Tag (für die Admin-Übersicht «Wer nutzt AFC?»), einmal pro Pilot und Tag
      const day = zurichDay();
      if (seenDays.get(s.id) !== day) { seenDays.set(s.id, day); dbRun('INSERT OR IGNORE INTO user_days(uid,day) VALUES(?,?)', [s.id, day]); }
    }
  }
  return (req._user = u);
}
const uidOf = req => userOf(req)?.id ?? '';
// Ohne Konten ist der eigene Mac der Admin; mit Konten nur wer als Admin angemeldet ist
const isAdmin = req => (authOn() ? userOf(req)?.role === 'admin' : isLocal(req));
function setSession(req, res, uid) {
  const t = newToken();
  dbRun('INSERT INTO sessions(token,uid,created,expires,device) VALUES(?,?,?,?,?)', [tokenHash(t), uid, nowIso(), new Date(Date.now() + SESSION_DAYS * 86400000).toISOString(), cleanText(req.headers['user-agent'], 160)]);
  const secure = req.headers['x-forwarded-proto'] === 'https' || /\.ts\.net$/.test(String(req.headers.host || '').split(':')[0]) ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`);
}
const clearSession = res => res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
const publicUser = u => (u ? { id: u.id, name: u.name, email: u.email, role: u.role, created: u.created, photo: u.photo_at ? `/api/photo/${u.id}?v=${Date.parse(u.photo_at)}` : null } : null);

/* ------------------------------------------------------------------ Zustand */
const ingest = {
  observations: { ok: false, at: null, error: null, source: null, rows: 0 },
  forecast: { ok: false, at: null, error: null, model: null, points: 0 },
  pressure: { ok: false, at: null, error: null },
  ecmwf: { ok: false, at: null, error: null },
  ensemble: { ok: false, at: null, error: null, model: null, members: 0 },
  foehn: { ok: false, at: null, error: null },
  slf: { ok: false, at: null, error: null, note: null },
  stations: { ok: false, at: null, error: null, note: null },
  windgrid: { ok: false, at: null, error: null },
  msdirect: { ok: false, at: null, error: null, ch1: null, ch2: null, secs: null },
  airspace: { ok: false, at: null, error: null, count: 0, dataAt: null },
  msfc: { ok: false, at: null, error: null, run: null, points: 0, active: false },
  obstacles: { ok: false, at: null, error: null, count: 0, dataAt: null },
  iconch: { ok: false, at: null, error: null, run: null, places: 0, secs: null },
  fein: { ok: false, at: null, error: null, run: null },
  kenda: { ok: false, at: null, error: null, time: null },
  sonde: { ok: false, at: null, error: null, time: null },
  bahnen: { ok: false, at: null, error: null, live: 0 }
};
/* ÖV-Reiseplaner (OJP 2.0): kostenloser Schlüssel von opentransportdata.swiss in AFC_OJP_KEY, sonst nur Schätzungen */
const OEV = createOev({ key: process.env.AFC_OJP_KEY || '', url: process.env.AFC_OJP_URL || 'https://api.opentransportdata.swiss/ojp20' });
if (OEV.on && !process.env.AFC_TEST) { setTimeout(() => OEV.selfTest().catch(() => {}), 20000).unref?.(); setInterval(() => OEV.selfTest().catch(() => {}), 6 * 3600000).unref?.(); }

const state = {
  raw: null, windgrid: null, obs: {}, slf: {}, slfStations: SLF_STATIONS, foehnIndex: {}, regional: null, trend: null,
  stationMeta: {}, stationList: {}, mapStations: {}, version: 0, model: null, modelAt: 0, payloads: new Map(), quality: null, qualityAt: 0
};

const nowIso = () => new Date().toISOString();
const errMsg = e => String(e?.message || e).slice(0, 400);

/* ------------------------------------------------------------------ Messwerte */
function storeObservations(current) {
  const ins = db.prepare('INSERT OR IGNORE INTO observations(code,time,wind,gust,dir,temp,rh,pressure,dew,sun,precip,fetched_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
  const at = nowIso(); let n = 0;
  for (const x of Object.values(current)) {
    const t = toIsoTime(x.time);
    if (t) { ins.run(x.code, t, x.wind, x.gust, x.dir, x.temp, x.rh, x.pressure, x.dew, x.sun, x.precip, at); n++; }
  }
  return n;
}
/**
 * Letzte Messung je Station. gust1h: stärkste Böe der letzten Stunde bis zu dieser Messung (mindestens 4 Werte), so wie die
 * Prognose ihre Böe meint und wie Lernen und Rückblick vergleichen (boeDerStunde). Der Morgen-Abgleich (lib/nowcast.js) nahm
 * bis 13.14 nur die Böe der letzten 10 Minuten und hob die Böen darum zu wenig an.
 */
function latestObs() {
  const o = {};
  for (const r of dbAll('SELECT o.* FROM observations o JOIN (SELECT code, MAX(time) t FROM observations GROUP BY code) m ON o.code=m.code AND o.time=m.t')) o[r.code] = r;
  for (const r of dbAll(`SELECT x.code, CASE WHEN count(x.gust)>=4 THEN max(x.gust) END g FROM observations x JOIN (SELECT code, MAX(time) t FROM observations GROUP BY code) m
    ON x.code=m.code AND x.time>strftime('%Y-%m-%dT%H:%M:%fZ', m.t, '-1 hour') AND x.time<=m.t GROUP BY x.code`)) if (o[r.code] && r.g != null) o[r.code].gust1h = r.g;
  return o;
}
function foehnTrend() {
  const rows = dbAll('SELECT code,time,wind,gust,dir FROM observations WHERE time>=? ORDER BY time', [new Date(Date.now() - 80 * 60000).toISOString()]);
  const by = new Map();
  for (const r of rows) { if (!by.has(r.time)) by.set(r.time, {}); by.get(r.time)[r.code] = r; }
  const times = [...by.keys()].sort();
  if (times.length < 4) return null;
  const s = t => regionalFromObs(by.get(t), {}).foehnScore;
  const last = s(times.at(-1)), first = mean(times.slice(0, 2).map(s));
  return { foehn: last - first };
}

async function collectObservations() {
  const codes = [...new Set([...Object.keys(state.stationList), ...Object.keys(PRESSURE_STATIONS)])];
  try {
    const { data, source } = await fetchObservations(codes, Object.keys(state.mapStations || {}));
    // Luftdruck auf Meereshöhe für Föhn- und Bisedruck (nur im Speicher, nach 10 Minuten wieder frisch)
    state.qff = Object.fromEntries(Object.keys(PRESSURE_STATIONS).filter(c => isNum(data[c]?.qff)).map(c => [c, { qff: data[c].qff, time: data[c].time }]));
    const rows = storeObservations(data);
    ingest.observations = { ok: true, at: nowIso(), error: null, source, rows };
  } catch (e) {
    ingest.observations = { ...ingest.observations, ok: false, at: nowIso(), error: errMsg(e) };
  }
  try {
    state.foehnIndex = await fetchFoehnIndex();
    ingest.foehn = { ok: true, at: nowIso(), error: null };
  } catch (e) { ingest.foehn = { ok: false, at: nowIso(), error: errMsg(e) }; }
  state.obs = latestObs();
  state.regional = Object.keys(state.obs).length ? regionalFromObs(state.obs, state.foehnIndex, state.qff) : null;
  if (ZONEN_ON) try { ZON.neu(); ZON.messen(); } catch (e) { console.warn('Zonen', errMsg(e)); }
  try { state.fogObs = fogFromObs(state.obs, state.stationList); } catch (e) { state.fogObs = null; console.warn('Nebel', errMsg(e)); }
  state.trend = foehnTrend();
  if (state.regional) {
    // Stündlich das Stärkste festhalten: gemessener Druckunterschied und Föhn-/Bise-Signal (für das Nachschärfen)
    const hour = new Date(Math.floor(Date.now() / 3600000) * 3600000).toISOString(), r = state.regional;
    dbRun(`INSERT INTO reg_obs(time,odp,obdp,foehn,bise) VALUES(?,?,?,?,?) ON CONFLICT(time) DO UPDATE SET
      odp=coalesce(excluded.odp, reg_obs.odp), obdp=coalesce(excluded.obdp, reg_obs.obdp), foehn=max(coalesce(reg_obs.foehn,0), coalesce(excluded.foehn,0)), bise=max(coalesce(reg_obs.bise,0), coalesce(excluded.bise,0))`,
    [hour, r.dp?.foehn ?? null, r.dp?.bise ?? null, r.foehnScore ?? null, r.biseScore ?? null]);
  }
  try { storeNowcastChecks(); } catch (e) { console.warn('Morgen-Abgleich prüfen', errMsg(e)); }
  invalidate();
}

/**
 * SLF-Bergstationen (lib/slf.js): nur Anzeige und «Wind jetzt», nie der Score. Das SLF misst alle 30 Minuten; gefragt
 * werden nur Stationen, bei denen ein neuer Wert fällig ist, und höchstens alle 20 Minuten.
 */
let slfTry = 0, slfListeAt = 0;
const SLF_LISTE = () => path.join(dataDir, 'slf-stationen.json');
const loadSlf = () => { state.slf = Object.fromEntries(dbAll('SELECT s.* FROM slf_obs s JOIN (SELECT code, MAX(time) t FROM slf_obs GROUP BY code) m ON s.code=m.code AND s.time=m.t').map(r => [r.code, r])); };
/** Alle Windstationen des SLF: Liste einmal am Tag, bei einem Ausfall gilt die letzte gute, sonst die feste Liste aus lib/slf.js. */
async function slfStationen(now) {
  if (now - slfListeAt < 86400000) return;
  try {
    const neu = await fetchSlfListe();
    if (!neu) throw new Error('Stationsliste nicht lesbar');
    state.slfStations = neu; slfListeAt = now;
    fs.writeFile(SLF_LISTE(), JSON.stringify(neu)).catch(() => {});
  } catch (e) { console.error('SLF-Stationsliste:', errMsg(e)); }
}
async function collectSlf(now = Date.now()) {
  if (!slfOn() || now - slfTry < 19 * 60000) return;
  slfTry = now;
  try {
    await slfStationen(now);
    const rows = await fetchSlf(Object.keys(state.slfStations));
    const up = db.prepare('INSERT OR IGNORE INTO slf_obs(code,time,wind,gust,dir,temp) VALUES(?,?,?,?,?,?)');
    db.exec('BEGIN');
    try { for (const r of rows) up.run(r.code, r.time, r.wind, r.gust, r.dir, r.temp); } finally { db.exec('COMMIT'); }
    loadSlf();
    const all = Object.values(state.slfStations), da = all.filter(s => state.slf[s.code] && now - Date.parse(state.slf[s.code].time) <= 180 * 60000).length;
    ingest.slf = { ok: true, at: nowIso(), error: da < all.length / 2 ? 'mehr als die Hälfte der Stationen liefert gerade nichts' : null, note: `${da} von ${all.length} Windstationen melden, alle 30 Minuten` };
  } catch (e) { ingest.slf = { ...ingest.slf, ok: false, at: nowIso(), error: errMsg(e) }; }
  windNowHit = null;
  state.payloads.clear();
}

/* ------------------------------------------------------------------ Prognose */
const sitePoints = () => RANKED.map(s => ({ id: s.id, lat: s.lat, lon: s.lon }));
const areaPoints = () => [...AREAS.map(a => ({ id: a.id, lat: a.lat, lon: a.lon })), REF_POINT];
const stationPoints = () => Object.values(state.stationList).map(s => ({ id: s.code, lat: s.lat, lon: s.lon }));

async function collectForecast() {
  const [sitesR, areaR, plR, ecR, stR] = await Promise.all([
    fetchForecast(sitePoints()), fetchForecast(areaPoints()), fetchPressureLevels(areaPoints()),
    fetchSecondModel(areaPoints().filter(p => p.id !== 'REF').concat([REF_POINT])), fetchForecast(stationPoints(), { days: 2 })
  ]);
  // Föhnregel: Druck Lugano und Zürich-Kloten (2 Orte, kaum Verbrauch)
  const gradR = await fetchForecast(FOEHN_POINTS).catch(() => ({ byId: {} }));
  const at = nowIso();
  if ([sitesR, areaR, plR, ecR, stR, gradR].some(r => r.limit)) {
    // Open-Meteo sperrt: lieber der ganze letzte Stand als eine halbe neue Prognose
    ingest.forecast = { ...ingest.forecast, ok: !!state.raw, at: ingest.forecast.at, error: OM_PAUSE };
    return;
  }
  if (!areaR.byId.REF) {
    ingest.forecast = { ...ingest.forecast, ok: false, at, error: areaR.errors.slice(-3).join(' | ') || 'keine Referenzdaten' };
    return;
  }
  const raw = { fetchedAt: Date.now(), model: areaR.used?.model, sites: sitesR.byId, areas: {}, ref: { sea: areaR.byId.REF, pl: plR.byId.REF || null }, stations: stR.byId, grad: gradR.byId };
  for (const a of AREAS) raw.areas[a.id] = { sea: areaR.byId[a.id] || null, pl: plR.byId[a.id] || null, ecmwf: ecR.byId[a.id] || null };
  state.raw = raw; state.rawOm = null;
  if (ingest.msfc.active) ingest.msfc = { ...ingest.msfc, active: false };
  const partial = Object.keys(sitesR.byId).length < RANKED.length;
  ingest.forecast = { ok: true, at, error: partial ? `nur ${Object.keys(sitesR.byId).length}/${RANKED.length} Startplätze direkt, Rest über Gebietsmittel` : null, model: sitesR.used?.model || raw.model, points: Object.keys(sitesR.byId).length };
  ingest.pressure = { ok: Object.keys(plR.byId).length > 0, at, error: plR.errors[0] || null };
  ingest.ecmwf = { ok: Object.keys(ecR.byId).length > 0, at, error: ecR.errors[0] || null };
  storePredictions(raw);
  kiMitlaufen(raw);
  invalidate();
  fs.writeFile(path.join(dataDir, 'raw.json.tmp'), JSON.stringify(raw)).then(() => fs.rename(path.join(dataDir, 'raw.json.tmp'), path.join(dataDir, 'raw.json'))).catch(() => {});
}

/* ------------------------------------------------------------------ Zweite Wetterquelle (MeteoSchweiz) */
// Fällt Open-Meteo aus (Sperre, Störung) und ist die letzte Prognose älter als 2 Stunden, ersetzt AFC
// für die kommenden Stunden Bodenwind, Böen, Regen, Wolken und Strahlung durch die Lokalprognose
// von MeteoSchweiz. Höhenwind und Thermik bleiben aus der letzten Open-Meteo-Prognose. Höchstens stündlich.
const MSFC_ON = process.env.AFC_MSFC !== '0';
const MSFC_AFTER = 2 * 3600000;
let msfcTry = 0;
async function maybeBackup(now = Date.now()) {
  if (!MSFC_ON || !state.raw) return false;
  const base = state.rawOm || state.raw;
  const stale = now - (base.fetchedAt || 0) > MSFC_AFTER;
  const failing = !!openMeteoBlocked(now) || !ingest.forecast.ok || !!ingest.forecast.error;
  if (!stale || !failing || now - msfcTry < 55 * 60000) return false;
  msfcTry = now;
  const targets = [];
  for (const [id, x] of Object.entries(base.sites || {})) if (x?.t) { const s = SITES.find(q => q.id === id); targets.push({ key: 's:' + id, lat: s?.lat, lon: s?.lon, alt: x.elevation ?? s?.alt }); }
  for (const a of AREAS) { const x = base.areas?.[a.id]?.sea; if (x?.t) targets.push({ key: 'a:' + a.id, lat: a.lat, lon: a.lon, alt: x.elevation ?? null }); }
  try {
    const r = await fetchMsForecast(targets.filter(t => Number.isFinite(t.lat) && Number.isFinite(t.lon)));
    const raw = structuredClone(base), from = Math.floor(now / 3600000) * 3600000;
    let hours = 0, points = 0;
    for (const [key, v] of Object.entries(r.byKey)) {
      const [kind, id] = [key.slice(0, 1), key.slice(2)];
      const series = kind === 's' ? raw.sites[id] : raw.areas[id]?.sea;
      const n = patchSeries(series, v.vals, from);
      if (n) { hours += n; points++; }
    }
    if (!points) throw new Error('keine passenden MeteoSchweiz-Punkte');
    raw.backup = { source: 'MeteoSchweiz', run: r.run, at: now, points };
    state.rawOm = base; state.raw = raw;
    ingest.msfc = { ok: true, at: new Date(now).toISOString(), error: null, run: r.run, points, missing: r.missing.length, active: true };
    ingest.forecast = { ...ingest.forecast, error: `Open-Meteo gestört: Bodenwind, Böen, Regen und Wolken kommen von MeteoSchweiz (Höhenwind und Thermik vom ${new Date(base.fetchedAt).toLocaleString('de-CH', { timeZone: 'Europe/Zurich', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })})` };
    invalidate();
    console.log(`MeteoSchweiz-Ersatz: Lauf ${r.run}, ${points} Punkte, ${hours} Stunden ersetzt`);
    return true;
  } catch (e) {
    ingest.msfc = { ...ingest.msfc, ok: false, at: new Date(now).toISOString(), error: errMsg(e) };
    return false;
  }
}

/* ------------------------------------------------------------------ Wettervarianten (Ensemble) */
// Alle 6 Stunden (so oft rechnet MeteoSwiss neue Varianten), nur Gebietspunkte und die drei Druckorte, 3 Tage.
const ENS_ON = process.env.AFC_ENSEMBLE ? process.env.AFC_ENSEMBLE === '1' : !process.env.AFC_OPENMETEO_URL;
const ENS_FILE = () => path.join(dataDir, 'ensemble.json');
async function collectEnsemble() {
  const pts = [...AREAS.map(a => ({ id: a.id, lat: a.lat, lon: a.lon })), ...FOEHN_POINTS];
  const r = await fetchEnsemble(pts, { days: 3, model: state.ens?.model || null });
  const at = nowIso();
  if (!r.members) { ingest.ensemble = { ...ingest.ensemble, ok: !!state.ens, at: r.limit ? ingest.ensemble.at : at, error: r.limit ? OM_PAUSE : r.errors.slice(-2).join(' | ') || 'keine Varianten' }; return; }
  state.ens = { byId: r.byId, model: r.model, members: r.members, at: Date.now() };
  ingest.ensemble = { ok: true, at, error: null, model: r.model, members: r.members, points: Object.keys(r.byId).length };
  storeEnsemble(state.ens);
  invalidate();
  fs.writeFile(ENS_FILE() + '.tmp', JSON.stringify(state.ens)).then(() => fs.rename(ENS_FILE() + '.tmp', ENS_FILE())).catch(() => {});
}
/** Für die Selbstprüfung: Anteil der Varianten mit Bise/Föhn je Stunde, die letzte Prognose mindestens 2 h vorher. */
function storeEnsemble(E) {
  const PL = learnGuard().mode === 'off' || learnGuard().off ? null : pressureLearned();
  const t = E.byId.KLO?.t || [], made = nowIso(), min = Date.now() + 2 * 3600000;
  for (const ms of t) {
    if (ms < min) continue;
    const b = pairDiff(E.byId.KLO, E.byId.GVE, ms, PL?.bise?.bias || 0), f = pairDiff(E.byId.LUG, E.byId.KLO, ms, PL?.foehn?.bias || 0);
    if (b.length < ENS_MIN) continue;
    const p = (a, thr) => (a.length >= ENS_MIN ? Math.round(a.filter(x => x >= thr).length / a.length * 100) / 100 : null);
    dbRun('INSERT INTO ens_fc(time,made,n,pbise,pfoehn) VALUES(?,?,?,?,?) ON CONFLICT(time) DO UPDATE SET made=excluded.made, n=excluded.n, pbise=excluded.pbise, pfoehn=excluded.pfoehn',
      [new Date(ms).toISOString(), made, b.length, p(b, PL?.bise?.warn ?? 2), p(f, PL?.foehn?.warn ?? 4)]);
  }
}
/** Selbstprüfung der Varianten (60 Tage, 6 bis 20 Uhr): kam die Bise, obwohl höchstens 1 von 10 Varianten sie hatte? */
function ensCheck() {
  if (state.ensCheck && Date.now() - state.ensCheckAt < 3600000) return state.ensCheck;
  const since = new Date(Date.now() - 60 * 86400000).toISOString();
  const rows = dbAll('SELECT e.time, e.pbise p, o.bise b FROM ens_fc e JOIN reg_obs o ON o.time=e.time WHERE e.time>=? AND e.pbise IS NOT NULL', [since])
    .filter(r => { const h = zurichParts(Date.parse(r.time)).hour; return h >= 6 && h <= 20; })
    .map(r => ({ p: r.p, hit: (r.b || 0) >= 40 }));
  state.ensCheck = ensembleCheck(rows); state.ensCheckAt = Date.now();
  return state.ensCheck;
}

/* ------------------------------------------------------------------ Thermiksäule (MeteoSchweiz ICON-CH1) */
// Höhenprofil direkt von MeteoSchweiz (80 Schichten, 1 km). Nur anzeigen und prüfen, der Score bleibt unverändert,
// bis die Säule an echten Flügen und am Ballon Payerne besser trifft als die bisherige Rechnung.
const ICH_ON = process.env.AFC_ICONCH ? process.env.AFC_ICONCH === '1' : !process.env.AFC_OPENMETEO_URL;
const ICH_FILE = () => path.join(dataDir, 'iconch.json'), ICH_GRID = () => path.join(dataDir, 'iconch-grid.json');
const ICH_SITES = [...SITES.filter(s => s.type === 'start' && isNum(s.lat)).map(s => ({ key: s.id, lat: s.lat, lon: s.lon, alt: s.alt })), PAYERNE];
// Messstationen im Ausschnitt des Geländerasters: Wind auf Stationshöhe zum Prüfen gegen die Messung
const ichStations = () => { const r = ichRaster(); return !r ? [] : Object.values(state.stationList || {}).filter(m => isNum(m.lat) && isNum(m.lon) && isNum(m.alt) && m.lat > r.la0 && m.lat < r.la0 + (r.ny - 1) * r.dla && m.lon > r.lo0 && m.lon < r.lo0 + (r.nx - 1) * r.dlo).map(m => ({ code: m.code, lat: m.lat, lon: m.lon, alt: m.alt })).sort((a, b) => a.code.localeCompare(b.code)); };
const ichPlaces = () => [...ICH_SITES, ...ichStations().map(m => ({ key: 'st:' + m.code, lat: m.lat, lon: m.lon, alt: m.alt, st: true }))];
const ICH_PLACES = ICH_SITES;
const ichPlacesSig = () => crypto.createHash('sha1').update(JSON.stringify(ichPlaces()) + '|raster4').digest('hex').slice(0, 12);
const ichRaster = () => gitterVon(regionById(START_REGION));   // die anderen Regionen: lib/feinfeld.js
async function ichLoadGrid() {
  if (state.ichGrid && state.ichGrid.sig === ichPlacesSig()) return state.ichGrid;
  try {
    const g = JSON.parse(await fs.readFile(ICH_GRID(), 'utf8'));
    if (g.sig === ichPlacesSig() && Date.now() - g.at < 30 * 86400000) {
      const typed = (b64, T) => { if (!b64) return null; const b = Buffer.from(b64, 'base64'), c = new Uint8Array(b.length); c.set(b); return new T(c.buffer); };
      const r = g.raster;
      return (state.ichGrid = { ...g, hsurf: Float32Array.from(g.hsurf), hhl: g.hhl.map(a => Float32Array.from(a)), raster: r?.map ? { ...r, map: typed(r.map, Int32Array), sub: typed(r.sub, Int32Array), hhlSub: typed(r.hhlSub, Int16Array) } : null });
    }
  } catch { /* noch keiner */ }
  const g = await ichGrid(ichPlaces(), { raster: ichRaster() });
  const b64 = a => (a ? Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64') : null);
  const rs = g.raster ? { ...g.raster, map: b64(g.raster.map), sub: b64(g.raster.sub), hhlSub: b64(g.raster.hhlSub) } : null;
  await fs.writeFile(ICH_GRID(), JSON.stringify({ ...g, raster: rs, sig: ichPlacesSig(), at: Date.now(), hsurf: [...g.hsurf], hhl: g.hhl.map(a => [...a]) }));
  return (state.ichGrid = { ...g, sig: ichPlacesSig() });
}
/** Neuer Lauf fällig? MeteoSchweiz rechnet alle 3 h, die Daten liegen rund 2 h später bereit. */
function ichDue(now = Date.now()) {
  const h = zurichParts(now).hour;
  if (h < 4 || h > 21) return false;
  const expect = Math.floor((now - 2.25 * 3600000) / 10800000) * 10800000;
  return !state.ich || state.ich.ref < expect;
}
async function collectIconCh(now = Date.now()) {
  if (!ICH_ON || !ichDue(now)) return;
  const t0 = Date.now();
  try {
    const grid = await ichLoadGrid();
    const places = ichPlaces().filter(p => grid.byKey[p.key]);
    const r = await ichThermals(grid, places, { now, stations: ichStations(), members: process.env.AFC_ICH_ENS !== "0" });
    if (state.ich && r.ref <= state.ich.ref) return;
    state.ich = r;
    for (const k of [...state.payloads.keys()]) if (/^(thermal|wind:10m|film):/.test(k)) state.payloads.delete(k);   // feiner Wind ist neu
    ingest.iconch = { ok: true, at: nowIso(), error: null, run: new Date(r.ref).toISOString(), places: Object.keys(r.byKey).length, secs: Math.round((Date.now() - t0) / 1000) };
    storeIconCh(r, now);
    fs.writeFile(ICH_FILE() + '.tmp', JSON.stringify(r)).then(() => fs.rename(ICH_FILE() + '.tmp', ICH_FILE())).catch(() => {});
  } catch (e) {
    ingest.iconch = { ...ingest.iconch, ok: !!state.ich, at: nowIso(), error: errMsg(e) };
  }
}
/** Für den späteren Vergleich mit Flügen und Ballon: je Startplatz und Stunde die jüngste Prognose festhalten. */
function storeIconCh(r, now = Date.now()) {
  // Die jüngste Prognose ersetzt die ältere; early_top behält die letzte mit mindestens 6 h Vorlauf (was man am Morgen sah)
  const nw = c => `${c}=CASE WHEN excluded.lead<=ich_fc.lead THEN excluded.${c} ELSE ich_fc.${c} END`;
  const up = db.prepare(`INSERT INTO ich_fc(site_id,date,hour,lead,top,base,lcl,wstar,inv,invdt,shf,snow,early_top) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(site_id,date,hour) DO UPDATE SET ${['top', 'base', 'lcl', 'wstar', 'inv', 'invdt', 'shf', 'snow'].map(nw).join(', ')}, early_top=CASE WHEN excluded.lead>=6 AND excluded.lead<=ich_fc.lead THEN excluded.top ELSE ich_fc.early_top END, lead=MIN(excluded.lead, ich_fc.lead)`);
  for (const [id, rows] of Object.entries(r.byKey)) {
    if (id === PAYERNE.key || id.startsWith('st:')) continue;
    for (const x of rows) {
      if (!x || !isNum(x.top)) continue;
      const zp = zurichParts(x.t), lead = Math.max(0, (x.t - now) / 3600000);
      // wie bei site_fc: Thermik endet an der Wolkenbasis
      const top = isNum(x.base) ? Math.min(x.top, x.base) : x.top;
      up.run(id, zp.date, zp.hour, lead, top, x.base, x.lcl, x.wstar, x.inv, x.invDt, x.shf, x.snow, lead >= 6 ? top : null);
    }
  }
  // Bodenwind an den Messstationen: wie bei fc_pred bleibt je Stunde die Prognose mit Vorlauf am nächsten bei 3 h
  const upW = db.prepare(`INSERT INTO ich_pred(code,target,lead,wind,gust,dir) VALUES(?,?,?,?,?,?) ON CONFLICT(code,target) DO UPDATE SET lead=excluded.lead, wind=excluded.wind, gust=excluded.gust, dir=excluded.dir WHERE abs(excluded.lead - 3) < abs(ich_pred.lead - 3)`);
  for (const [code, rows] of Object.entries(r.stations || {})) for (const x of rows) {
    const lead = (x.t - now) / 3600000;
    if (lead >= 1 && lead <= 12) upW.run(code, new Date(x.t).toISOString(), lead, x.wind, x.gust, x.dir);
  }
  // Payerne: das Profil zur Ballonzeit (00/12 UTC), die jüngste Prognose mindestens 3 h vorher
  for (const pr of r.profiles?.[PAYERNE.key] || []) {
    const d = new Date(pr.t);
    if (d.getUTCHours() % 12 || d.getUTCMinutes()) continue;
    const lead = (pr.t - r.ref) / 3600000;
    if (lead < 3) continue;
    dbRun('INSERT INTO ich_pay(time,lead,prof) VALUES(?,?,?) ON CONFLICT(time) DO UPDATE SET lead=excluded.lead, prof=excluded.prof WHERE excluded.lead<ich_pay.lead', [d.toISOString(), lead, JSON.stringify(pr)]);
  }
}
/* Analyse KENDA-CH1: stündlich, rund 2 bis 3 Stunden nach der Zeit. So war die Thermik wirklich (Modell mit allen Messungen). */
async function collectKenda(now = Date.now()) {
  const h = zurichParts(now).hour;
  if (h < 8 || h > 23) return;
  try {
    const ref = await latestAnalysis(now);
    if (!ref || (state.kendaAt && ref <= state.kendaAt)) return;
    const zp = zurichParts(ref);
    if (zp.hour < 7 || zp.hour > 20) { state.kendaAt = ref; return; }
    const grid = await ichLoadGrid();
    const a = await fetchAnalysis(grid, ichPlaces().filter(p => grid.byKey[p.key]), { ref });
    const up = db.prepare('INSERT OR REPLACE INTO ich_ana(site_id,date,hour,top,base,wstar,wind,dir) VALUES(?,?,?,?,?,?,?,?)');
    for (const [id, x] of Object.entries(a.byKey)) {
      if (id === PAYERNE.key) continue;
      if (id.startsWith('st:')) { up.run(id, zp.date, zp.hour, null, null, null, x.wl?.wind ?? null, x.wl?.dir ?? null); continue; }
      up.run(id, zp.date, zp.hour, isNum(x.top) ? (isNum(x.base) ? Math.min(x.top, x.base) : x.top) : null, x.base, x.wstar, x.wl?.wind ?? null, x.wl?.dir ?? null);
    }
    // Wolkenschicht der Analyse: Höhe der Satellitenwolken in 3D
    try { state.kendaCloud = await fetchAnalysisClouds(grid, { ref }); fs.writeFile(path.join(dataDir, 'kenda-cloud.json'), JSON.stringify(state.kendaCloud)).catch(() => {}); } catch { /* ohne: Höhe aus der Prognose */ }
    state.kendaAt = ref;
    ingest.kenda = { ok: true, at: nowIso(), error: null, time: new Date(ref).toISOString() };
  } catch (e) { ingest.kenda = { ...ingest.kenda, ok: false, at: nowIso(), error: errMsg(e) }; }
}
async function collectSonde() {
  try {
    const s = await fetchSonde();
    if (!s) throw new Error('keine Messung in der Datei');
    const iso = new Date(s.time).toISOString();
    ingest.sonde = { ok: true, at: nowIso(), error: null, time: iso };
    if (dbGet('SELECT 1 x FROM sonde WHERE time=?', [iso])) return;
    dbRun('INSERT INTO sonde(time,data) VALUES(?,?)', [iso, JSON.stringify(s.levels)]);
    sondeCompare(iso);
  } catch (e) { ingest.sonde = { ...ingest.sonde, ok: false, at: nowIso(), error: errMsg(e) }; }
}
function sondeCompare(iso) {
  const p = dbGet('SELECT lead, prof FROM ich_pay WHERE time=?', [iso]), s = dbGet('SELECT data FROM sonde WHERE time=?', [iso]);
  if (!p || !s) return null;
  const c = compareProfile(JSON.parse(p.prof), { levels: JSON.parse(s.data) });
  if (c) dbRun('INSERT OR REPLACE INTO sonde_cmp(time,lead,mae,bias,inv_s,inv_m,inv_dz) VALUES(?,?,?,?,?,?,?)', [iso, p.lead, c.mae, c.bias, c.invSonde?.z ?? null, c.invModel?.z ?? null, c.invDz]);
  return c;
}
/** Übersicht für Profil › Technik: Ballonvergleich der letzten 60 Tage und alt gegen neu an den Flügen. */
/* Eichung der eigenen Thermikkarte: wo Gleitschirm- und Deltapiloten (OGN) kreisend steigen. Gespeichert werden nur Ort
   (auf rund 250 m gerundet, wie das Geländeraster), Stunde, bestes Steigen und Höhe, keine Kennungen. Tagsüber jede Minute. */
async function collectOgnSpots(now = Date.now()) {
  const zp = zurichParts(now);
  if (zp.hour < 8 || zp.hour > 19) return;
  const d = await liveData();
  if (d?.ok) { ognDayTick(d, now); try { flugtageTick(now); } catch { /* Zählen darf nichts anderes stören */ } }
  if (!d?.ok || !d.spots?.length) return;
  const up = db.prepare('INSERT INTO ogn_spot(date,hour,cell,lat,lon,climb,top,n) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(date,hour,cell) DO UPDATE SET climb=MAX(climb,excluded.climb), top=MAX(top,excluded.top), n=MAX(n,excluded.n)');
  for (const sp of d.spots) {
    if (sp.min > 3) continue;
    const la = Math.round(sp.lat / 0.00225) * 0.00225, lo = Math.round(sp.lon / 0.0033) * 0.0033;
    up.run(zp.date, zp.hour, `${la.toFixed(5)},${lo.toFixed(4)}`, la, lo, sp.climb, sp.top, sp.n);
  }
}
/* Live-Flüge je Startplatz und Tag für die Trefferquote: Minuten mit Piloten in der Luft, höchste Zahl gleichzeitig,
   bestes Steigen. Nur Summen, keine Kennungen. Eine Minute zählt höchstens einmal (last). */
function ognDayTick(d, now = Date.now()) {
  const zp = zurichParts(now), minute = new Date(Math.floor(now / 60000) * 60000).toISOString();
  const up = db.prepare(`INSERT INTO ogn_day(date,site_id,minutes,maxn,climb,last) VALUES(?,?,?,?,?,?) ON CONFLICT(date,site_id) DO UPDATE SET
    minutes=ogn_day.minutes + (CASE WHEN ogn_day.last<excluded.last AND excluded.maxn>0 THEN 1 ELSE 0 END), maxn=MAX(ogn_day.maxn, excluded.maxn), climb=MAX(coalesce(ogn_day.climb,0), coalesce(excluded.climb,0)), last=MAX(ogn_day.last, excluded.last)`);
  for (const [id, x] of Object.entries(d.sites || {})) if (x?.n > 0 || isNum(x?.climb)) up.run(zp.date, id, x.n > 0 ? 1 : 0, x.n || 0, isNum(x.climb) ? x.climb : null, minute);
}
/* Flugtage (lib/flugtage.js): wie viele verschiedene Piloten heute je Gebiet geflogen sind (Berner Oberland je Gebiet,
   sonst je Wetterzone). Die Geräte werden mit einem Tagesschlüssel unkenntlich gemacht und nur bis Tagesende gehalten.
   Reine Beobachtung, nie im Score. */
const FLUG_STARTS = SITES.filter(s => s.type === 'start' && isNum(s.lat) && s.area);
function flugtageTick(now = Date.now()) {
  const zp = zurichParts(now), minute = new Date(Math.floor(now / 60000) * 60000).toISOString();
  let salt = null;
  try { const v = JSON.parse(kvGet('ogn:tagesschluessel') || 'null'); if (v?.date === zp.date) salt = v.salt; } catch { /* neu */ }
  if (!salt) {
    salt = crypto.randomBytes(16).toString('hex');
    kvSet('ogn:tagesschluessel', JSON.stringify({ date: zp.date, salt }));
    dbRun('DELETE FROM ogn_gesehen WHERE date<?', [zp.date]);   // gestern: nur die Zahl bleibt
  }
  const jetzt = new Map();
  for (const p of liveTrack.inDerLuft(now)) {
    const a = gebietVon(p.lat, p.lon, FLUG_STARTS);
    if (!a) continue;
    if (!jetzt.has(a)) jetzt.set(a, new Set());
    jetzt.get(a).add(tagesKennung(salt, p.id));
  }
  const seen = db.prepare('INSERT OR IGNORE INTO ogn_gesehen(date,area,k) VALUES(?,?,?)');
  const up = db.prepare(`INSERT INTO ogn_flugtag(date,area,pilots,minutes,maxn,last) VALUES(?,?,?,1,?,?) ON CONFLICT(date,area) DO UPDATE SET
    pilots=excluded.pilots, minutes=ogn_flugtag.minutes + (CASE WHEN ogn_flugtag.last<excluded.last THEN 1 ELSE 0 END), maxn=MAX(ogn_flugtag.maxn, excluded.maxn), last=MAX(ogn_flugtag.last, excluded.last)`);
  for (const [a, ks] of jetzt) {
    for (const k of ks) seen.run(zp.date, a, k);
    const n = dbGet('SELECT COUNT(*) n FROM ogn_gesehen WHERE date=? AND area=?', [zp.date, a]).n;
    up.run(zp.date, a, n, ks.size, minute);
  }
}
/** Flugtage für /status.json: Tage, Gebiete und je Gebiet und Tagesart der Median (mit dem, was AFC am Morgen sagte). */
function flugtageStatus(tage = 400) {
  const seit = new Date(Date.now() - tage * 86400000).toISOString().slice(0, 10);
  const rows = dbAll(`SELECT f.date, f.area, f.pilots, f.minutes, f.maxn,
      coalesce(t.score, (SELECT MAX(z.score) FROM zone_treffer z WHERE 'zone:' || z.zone = f.area AND z.date = f.date AND z.kind = 'morgen')) AS score,
      coalesce(t.afc, (SELECT z.afc FROM zone_treffer z WHERE 'zone:' || z.zone = f.area AND z.date = f.date AND z.kind = 'morgen' ORDER BY z.score DESC LIMIT 1)) AS afc
    FROM ogn_flugtag f LEFT JOIN treffer t ON t.area = f.area AND t.date = f.date AND t.kind = 'morgen' WHERE f.date >= ?`, [seit]);
  const a = flugtageAuswerten(rows);
  return { tage: new Set(rows.map(r => r.date)).size, seit: rows.length ? rows.reduce((m, r) => (r.date < m ? r.date : m), rows[0].date) : null, minTage: FLUGTAGE_MIN, bereit: a.bereit, imScore: false, gebiete: a.gebiete, heute: a.tage.filter(t => t.date === zurichParts(Date.now()).date) };
}

function iconchStatus() {
  const since = new Date(Date.now() - 60 * 86400000).toISOString();
  const rows = dbAll('SELECT * FROM sonde_cmp WHERE time>=? ORDER BY time DESC', [since]);
  const avg = k => (rows.length ? Math.round(rows.reduce((a, r) => a + Math.abs(r[k] ?? 0), 0) / rows.length * 100) / 100 : null);
  const invRows = rows.filter(r => isNum(r.inv_dz));
  let flights = { n: 0 };
  try {
    const fl = allFlights().filter(f => f.track?.thermals?.length), dates = [...new Set(fl.map(f => f.date))];
    const mk = table => { const m = new Map(); for (const d of dates) for (const r of dbAll(`SELECT site_id, hour, top FROM ${table} WHERE date=?`, [d])) m.set(`${r.site_id}|${d}|${r.hour}`, { top: r.top }); return m; };
    flights = compareTops(fl, mk('site_fc'), mk('ich_fc'));
  } catch { /* noch keine Flüge */ }
  const ogn = dbGet('SELECT COUNT(*) AS n, COUNT(DISTINCT date) AS days FROM ogn_spot') || { n: 0, days: 0 };
  // Bodenwind ICON-CH1 gegen das bisherige Modell (Open-Meteo), an denselben Stationen und Stunden gemessen
  let wind = { n: 0 };
  try {
    const wr = dbAll('SELECT i.wind iw, i.gust ig, i.dir idr, p.wind pw, p.gust pg, p.dir pd, o.wind ow, o.gust og, o.dir od FROM ich_pred i JOIN fc_pred p ON p.code=i.code AND p.target=i.target JOIN observations o ON o.code=i.code AND o.time=i.target WHERE i.target>=? AND o.wind IS NOT NULL', [since]);
    wind = windCompare(wr);
  } catch { /* noch keine Daten */ }
  return { on: ICH_ON, source: ICH_SOURCE, ingest: ingest.iconch, kenda: ingest.kenda, ognSpots: ogn, wind, sat: [...satInst.values()].at(-1)?.status() ?? null, sonde: { ...ingest.sonde, n: rows.length, mae: avg('mae'), bias: rows.length ? Math.round(rows.reduce((a, r) => a + r.bias, 0) / rows.length * 100) / 100 : null, invN: invRows.length, invDz: invRows.length ? Math.round(invRows.reduce((a, r) => a + Math.abs(r.inv_dz), 0) / invRows.length) : null, last: rows[0] || null }, flights };
}

/* ------------------------------------------------------------------ MeteoSchweiz direkt, parallel (lib/msmodel.js) */
// Die ganze Prognose (Startplätze, Gebiete mit Höhenwind, Stationen, Föhndruck) zusätzlich direkt von MeteoSchweiz
// (ICON-CH1/CH2), im gleichen Aufbau wie von Open-Meteo. Der Score rechnet weiter mit Open-Meteo. AFC hält alle
// 20 Minuten fest, was beide Quellen für die Stationen 3 und 24 Stunden voraus sagen, und vergleicht später mit der
// Messung. Umgestellt wird erst nach mindestens 3 Wochen und nur, wenn MeteoSchweiz direkt mindestens gleich gut ist.
const MSD_ON = process.env.AFC_MSDIRECT ? process.env.AFC_MSDIRECT === '1' : ICH_ON;
let msdCache = null;
function msdPoints() {
  const ok = p => isNum(p.lat) && isNum(p.lon);
  return {
    sites: RANKED.map(s => ({ id: s.id, lat: s.lat, lon: s.lon, alt: s.alt })),
    areas: AREAS.map(a => ({ id: a.id, lat: a.lat, lon: a.lon, alt: state.raw?.areas?.[a.id]?.sea?.elevation ?? null })),
    ref: { ...REF_POINT, alt: state.raw?.ref?.sea?.elevation ?? null },
    stations: Object.values(state.stationList || {}).filter(ok).map(m => ({ id: m.code, lat: m.lat, lon: m.lon, alt: isNum(m.alt) ? m.alt : null })),
    grad: FOEHN_POINTS
  };
}
// Womit der Score rechnet: 'om' (Open-Meteo) oder 'ms' (MeteoSchweiz direkt). Umstellen erst, wenn scoreVergleich() «bereit» sagt.
const QUELLE = process.env.AFC_QUELLE === 'ms' ? 'ms' : 'om';
const scoreRaw = (now = Date.now()) => waehleRaw({ om: state.raw, ms: state.rawMs, ec: state.ecDirekt, modus: QUELLE, now });
/** Stand der Quellen für die App. Rechnet der Score mit MeteoSchweiz direkt, zählen deren Boden- und Höhenwerte statt Open-Meteo. */
function quellenStand() {
  const raw = scoreRaw(), m = ingest.msdirect;
  if (raw?.model !== 'meteoswiss_direct') return ingest;
  const x = { ok: true, at: m.at || new Date(raw.fetchedAt).toISOString(), error: m.ok || !m.at ? null : m.error, model: 'ICON-CH1 und ICON-CH2 direkt' };
  const ens = variantenFuer(raw);
  return { ...ingest, forecast: { ...x, points: Object.keys(raw.sites).length }, pressure: { ...x, ok: Object.values(raw.areas).some(a => a.pl) },
    ...(ecFrisch() ? { ecmwf: { ok: true, at: new Date(state.ecDirekt.at).toISOString(), error: null, model: EC_SOURCE } } : {}),
    ...(ens && ens === state.ensMs ? { ensemble: { ok: true, at: new Date(ens.at).toISOString(), error: null, model: ens.model, members: ens.members, points: Object.keys(ens.byId).length } } : {}) };
}
/* Der zweite Blick (ECMWF) und die Wettervarianten (ICON-CH2-EPS), beide direkt von der Quelle. Sie gehören zu MeteoSchweiz
   direkt: Im Vergleich rechnen sie schon mit, im Score der App erst nach der Umstellung (AFC_QUELLE=ms). */
const ZWEIT_FILE = () => path.join(dataDir, 'zweitblick.json');
const ecFrisch = (now = Date.now()) => !!state.ecDirekt && now - state.ecDirekt.ref <= EC_FRISCH;
const ENS_ALT = 18 * 3600000;
/** Varianten passend zur Prognose: zu MeteoSchweiz direkt die direkten, sonst (oder wenn sie fehlen) die von Open-Meteo. */
function variantenFuer(raw, now = Date.now()) {
  if (raw?.model === 'meteoswiss_direct' && state.ensMs && now - state.ensMs.ref < ENS_ALT) return state.ensMs;
  return state.ens && now - state.ens.at < ENS_ALT ? state.ens : null;
}
async function collectZweitblick(now = Date.now()) {
  const pts = AREAS.map(a => ({ id: a.id, lat: a.lat, lon: a.lon }));
  let neu = false;
  try {
    const ref = await ecLatest(now);
    if (ref != null && ref !== state.ecDirekt?.ref) { state.ecDirekt = { ...await fetchEcmwf(ZONEN_ON ? [...pts, ...ZON.ecPunkte()] : pts, { now, ref }), at: Date.now() }; neu = true; }
    ingest.ecdirekt = { ok: ecFrisch(now), at: nowIso(), error: ref == null ? 'kein Lauf gefunden' : null, run: state.ecDirekt ? new Date(state.ecDirekt.ref).toISOString() : null };
  } catch (e) { ingest.ecdirekt = { ok: ecFrisch(now), at: nowIso(), error: errMsg(e) }; }
  try {
    const ref = await latestRef('ch2', now);
    if (ref != null && ref !== state.ensMs?.ref) { state.ensMs = { ...await fetchEnsMs([...pts, ...FOEHN_POINTS.map(p => ({ ...p, druck: true }))], { now, log: t => console.log(t) }), at: Date.now() }; neu = true; if (QUELLE === 'ms') storeEnsemble(state.ensMs); }
    ingest.ensdirekt = { ok: !!state.ensMs, at: nowIso(), error: null, run: state.ensMs ? new Date(state.ensMs.ref).toISOString() : null, members: state.ensMs?.members };
  } catch (e) { ingest.ensdirekt = { ok: !!state.ensMs && now - state.ensMs.ref < ENS_ALT, at: nowIso(), error: errMsg(e) }; }
  if (!neu) return;
  if (QUELLE === 'ms') invalidate();
  await fs.writeFile(ZWEIT_FILE() + '.tmp', JSON.stringify({ ec: state.ecDirekt || null, ens: state.ensMs || null })).then(() => fs.rename(ZWEIT_FILE() + '.tmp', ZWEIT_FILE())).catch(() => {});
}
/** Scores beider Quellen gegen die Messung, letzte 60 Tage (Admin und /status.json). */
function scoreVergleich() {
  if (state.quVgl && Date.now() - state.quVglAt < 10 * 60000) return state.quVgl;
  const since = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
  const rows = dbAll(`SELECT m.id area, m.date, m.kind, m.score ms, d.score om, t.data FROM ms_pred m
    JOIN day_pred d ON d.scope='area' AND d.id=m.id AND d.date=m.date AND d.kind=m.kind
    JOIN treffer t ON t.area=m.id AND t.date=m.date AND t.kind=m.kind WHERE m.scope='area' AND m.date>=?`, [since]).map(r => {
    const x = JSON.parse(r.data || '{}');
    return { ...r, data: undefined, areaName: AREAS.find(a => a.id === r.area)?.name, station: x.truth ? { truth: x.truth, why: x.why } : null, ogn: x.ogn };
  });
  state.quVgl = { quelle: QUELLE, ...vergleicheScores(rows) };
  state.quVglAt = Date.now();
  return state.quVgl;
}
async function collectMsDirect(now = Date.now()) {
  try {
    const { raw, cache } = await buildMsRaw(msdPoints(), { now, cache: msdCache, log: m => console.log('MeteoSchweiz direkt:', m) });
    msdCache = cache; state.rawMs = raw;
    if (QUELLE === 'ms') invalidate();
    fs.writeFile(path.join(dataDir, 'raw-ms.json.tmp'), JSON.stringify(raw)).then(() => fs.rename(path.join(dataDir, 'raw-ms.json.tmp'), path.join(dataDir, 'raw-ms.json'))).catch(() => {});
    ingest.msdirect = { ok: true, at: nowIso(), error: null, ch1: raw.ms.ch1 ? new Date(raw.ms.ch1).toISOString() : null, ch2: raw.ms.ch2 ? new Date(raw.ms.ch2).toISOString() : null, secs: raw.ms.secs };
  } catch (e) {
    ingest.msdirect = { ...ingest.msdirect, ok: !!state.rawMs, at: nowIso(), error: errMsg(e) };
  }
  storeCompare(now);
  kiArchivieren(state.rawMs?.stations, state.rawMs?.grad, code => kiHoehe(state.rawMs, code), now, state.rawMs?.sites);
}
/**
 * Was beide Quellen jetzt für die Stationen sagen, je 3 und 24 Stunden voraus (es bleibt je Stunde die Prognose,
 * deren Vorlauf am nächsten bei 3 bzw. 24 h lag). Open-Meteo nur, solange es wirklich von Open-Meteo kommt.
 */
const MSD_LEADS = [{ lc: 3, from: 1, to: 6 }, { lc: 24, from: 18, to: 30 }];
function storeCompare(now = Date.now()) {
  const up = db.prepare(`INSERT INTO ms_cmp(code,target,lc,src,lead,wind,gust,dir,temp) VALUES(?,?,?,?,?,?,?,?,?)
    ON CONFLICT(code,target,lc,src) DO UPDATE SET lead=excluded.lead, wind=excluded.wind, gust=excluded.gust, dir=excluded.dir, temp=excluded.temp
    WHERE abs(excluded.lead - excluded.lc) < abs(ms_cmp.lead - ms_cmp.lc)`);
  const srcs = [['om', state.raw && !state.raw.backup ? state.raw : null], ['ms', state.rawMs]];
  const h0 = Math.ceil(now / 3600000) * 3600000;
  for (const [src, raw] of srcs) {
    if (!raw?.stations) continue;
    for (const [code, fc] of Object.entries(raw.stations)) {
      if (!fc?.t) continue;
      for (const L of MSD_LEADS) for (let k = L.from - 1; k <= L.to; k++) {
        const target = h0 + k * 3600000, lead = (target - now) / 3600000, i = fc.t.indexOf(target);
        if (i < 0 || lead < L.from || lead > L.to) continue;
        const w = fc.wind_speed_10m?.[i], g = fc.wind_gusts_10m?.[i];
        if (!isNum(w) && !isNum(g)) continue;
        up.run(code, new Date(target).toISOString(), L.lc, src, lead, w ?? null, g ?? null, fc.wind_direction_10m?.[i] ?? null, fc.temperature_2m?.[i] ?? null);
      }
    }
  }
}
/** Vergleich der letzten 30 Tage (für Admin und den Entscheid). */
function msDirectStatus() {
  if (state.msCmp && Date.now() - state.msCmpAt < 10 * 60000) return state.msCmp;
  const since = new Date(Date.now() - 30 * 86400000).toISOString();
  const rows = dbAll(`SELECT a.code, a.target, a.lc, a.wind om_w, a.gust om_g, a.dir om_d, a.temp om_t, b.wind ms_w, b.gust ms_g, b.dir ms_d, b.temp ms_t, o.wind ow, o.gust og, o.dir od, o.temp ot
    FROM ms_cmp a JOIN ms_cmp b ON b.code=a.code AND b.target=a.target AND b.lc=a.lc AND b.src='ms'
    JOIN observations o ON o.code=a.code AND o.time=a.target WHERE a.src='om' AND a.target>=?`, [since]);
  const cmp = msCompareRows(rows, { dayOf: t => zurichDay(Date.parse(t)) });
  state.msCmp = { on: MSD_ON, source: MSD_SOURCE, ingest: ingest.msdirect, ...cmp };
  state.msCmpAt = Date.now();
  return state.msCmp;
}

/* ------------------------------------------------------------------ Morgen-Abgleich und Startplatz-Lernen (parallel geprüft) */
// 1. Morgen-Abgleich (lib/nowcast.js): bisher eine Station, neu bis zu 3 samt Richtung. Nach jeder Messung sagt AFC jede
//    Station aus den anderen 1 bis 3 Stunden voraus (beide Arten) und vergleicht später mit der Messung.
// 2. Jeder Startplatz lernt selber (lib/learn.js siteLearn): Analyse KENDA-CH1 auf Starthöhe gegen die Prognose.
//    Geprüft an den Messstationen (siteLearnCheck). Beides zählt im Score erst nach dem Beleg (AFC_NOWCAST=blend,
//    AFC_SITELEARN=1).
const NC_BLEND = process.env.AFC_NOWCAST === 'blend', SITE_LEARN_ON = process.env.AFC_SITELEARN === '1';
function storeNowcastChecks(now = Date.now()) {
  if (!state.raw || state.raw.backup) return;
  const rows = stationChecks({ obs: state.obs, stationMeta: state.stationList, raw: state.raw, now });
  const up = db.prepare(`INSERT INTO nc_cmp(code,target,lead,made,fw,fg,fd,ow,og,od,nw,ng,nd) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(code,target,lead) DO NOTHING`);
  for (const r of rows) up.run(r.code, new Date(r.target).toISOString(), r.lead, new Date(now).toISOString(), r.fc.w, r.fc.g, r.fc.d, r.old.w, r.old.g, r.old.d, r.neu.w, r.neu.g, r.neu.d);
}
function nowcastStatus() {
  if (state.ncSum && Date.now() - state.ncSumAt < 10 * 60000) return state.ncSum;
  const since = new Date(Date.now() - 30 * 86400000).toISOString();
  const rows = dbAll(`SELECT c.code, c.target, c.lead, c.fw, c.fg, c.fd, c.ow AS ow_, c.og AS og_, c.od AS od_, c.nw, c.ng, c.nd, o.wind mw, ${boeDerStunde('c.code', 'c.target')} mg, o.dir md
    FROM nc_cmp c JOIN observations o ON o.code=c.code AND o.time=c.target WHERE c.target>=? AND o.wind IS NOT NULL`, [since])
    .map(r => ({ ...r, ow: r.ow_, og: r.og_, od: r.od_ }));
  state.ncSum = { on: NC_BLEND, ...nowcastSummary(rows, { dayOf: t => zurichDay(Date.parse(t)) }) };
  state.ncSumAt = Date.now();
  return state.ncSum;
}
/** Zürcher Datum + Stunde -> ms (UTC). */
function zurichMs(date, hour) {
  const [y, m, d] = date.split('-').map(Number), guess = Date.UTC(y, m - 1, d, hour);
  const off = ((zurichParts(guess).hour - hour) % 24 + 24) % 24;
  return guess - off * 3600000;
}
/** Analyse gegen Prognose: Zeilen für siteLearn (Startplätze) und siteLearnCheck (Stationen, mit Messung). */
function siteLearnRows(days = 30) {
  const since = zurichDay(Date.now() - days * 86400000), sinceIso = new Date(Date.now() - (days + 1) * 86400000).toISOString();
  const ana = dbAll('SELECT site_id, date, hour, wind aw, dir ad FROM ich_ana WHERE date>=? AND wind IS NOT NULL', [since]);
  const sp = new Map(dbAll('SELECT site_id, target, wind, dir FROM site_pred WHERE target>=?', [sinceIso]).map(r => [r.site_id + '|' + r.target, r]));
  const fp = new Map(dbAll('SELECT p.code, p.target, p.wind, p.dir, o.wind ow, o.dir od FROM fc_pred p LEFT JOIN observations o ON o.code=p.code AND o.time=p.target WHERE p.target>=?', [sinceIso]).map(r => [r.code + '|' + r.target, r]));
  const sites = [], stations = [];
  for (const a of ana) {
    const ms = zurichMs(a.date, a.hour), iso = new Date(ms).toISOString();
    if (a.site_id.startsWith('st:')) {
      const code = a.site_id.slice(3), p = fp.get(code + '|' + iso);
      if (p && isNum(p.wind)) stations.push({ code, ms, hour: a.hour, pw: p.wind, pd: p.dir, aw: a.aw, ad: a.ad, ow: p.ow, od: p.od });
    } else {
      const p = sp.get(a.site_id + '|' + iso);
      if (p && isNum(p.wind)) sites.push({ code: a.site_id, ms, hour: a.hour, pw: p.wind, pd: p.dir, aw: a.aw, ad: a.ad });
    }
  }
  return { sites, stations };
}
function siteLearnStatus() {
  if (state.siteL && Date.now() - state.siteLAt < 3600000) return state.siteL;
  let learned = {}, check = null;
  try {
    const { sites, stations } = siteLearnRows();
    learned = siteLearn(sites);
    check = siteLearnCheck(stations, Date.now(), LEARN_WEIGHT);
  } catch (e) { console.warn('Startplatz-Lernen', errMsg(e)); }
  const used = Object.entries(learned).filter(([, l]) => l.n >= 30 && ((l.wind.mode && l.wind.mode !== 'none') || (l.dir.mode && l.dir.mode !== 'none')));
  state.siteL = { on: SITE_LEARN_ON, learned, check, sites: Object.keys(learned).length, active: used.length,
    top: used.map(([id, l]) => ({ id, name: SITES.find(s => s.id === id)?.name || id, n: l.n, wind: l.wind.mode !== 'none' ? l.wind.avg : null, dir: l.dir.mode !== 'none' ? l.dir.avg : null })).sort((a, b) => Math.abs(b.wind ?? 0) - Math.abs(a.wind ?? 0)).slice(0, 8) };
  state.siteLAt = Date.now();
  return state.siteL;
}

/* ------------------------------------------------------------------ MyAFC */
const MYAFC_KEY = () => process.env.ANTHROPIC_API_KEY || '';
// Pausiert bis nach der Testphase (Lars, 12.11.2026): nur mit AFC_MYAFC=1 und Schlüssel eingeschaltet
const MYAFC_ON = () => process.env.AFC_MYAFC === '1' && !!MYAFC_KEY();
const myafc = { conv: new Map(), count: new Map() };   // je Pilot: laufendes Gespräch (2 h) und Fragen heute
const myafcLeft = uid => { const c = myafc.count.get(uid); return Math.max(0, MYAFC_DAILY() - (c?.day === zurichDay() ? c.n : 0)); };
const myNofly = uid => dbAll("SELECT at, data FROM feedback WHERE kind='nofly' AND uid=? ORDER BY at DESC LIMIT 6", [uid]).map(r => { const d = JSON.parse(r.data); return { date: r.at.slice(0, 10), siteId: d.site, reason: d.reason, afcScore: d.score }; });
// Verbrauch heute für den Admin (Profil › Technik): Fragen, Tokens und ungefähre Kosten in Franken (1 USD ≈ 0.9 CHF)
const MYAFC_PRICE = { 'claude-opus-5-5': [4, 20], 'claude-haiku-5-5': [0.1, 0.5], 'claude-sonnet-5-5': [3, 15] };
function myafcUsage() {
  let u = {};
  try { u = JSON.parse(kvGet('myafc-usage') || '{}'); } catch {}
  const day = zurichDay(), d = u.day === day ? u : { q: 0, in: 0, out: 0 };
  const [pi, po] = MYAFC_PRICE[MYAFC_MODEL()] || MYAFC_PRICE['claude-haiku-5-5'];
  return { on: MYAFC_ON(), model: MYAFC_MODEL(), daily: MYAFC_DAILY(), lastErr: myafc.lastErr || null, q: d.q, chf: Math.round((d.in * pi + d.out * po) / 1e6 * 0.9 * 100) / 100 };
}
async function myafcRoute(req, res) {
  if (!clientId(req)) return sendJson(req, res, 400, { error: 'X-AFC-Client fehlt' });
  const me = userOf(req), uid = me?.id ?? '';
  const prefs = me ? cleanUserPrefs(JSON.parse(me.prefs || '{}')) : {}, profile = me ? cleanProfile(JSON.parse(me.profile || '{}')) : {};
  const conv = myafc.conv.get(uid);
  const alive = conv && Date.now() - conv.at < 2 * 3600000;
  if (req.method === 'GET') return sendJson(req, res, 200, { ok: true, enabled: MYAFC_ON(), left: myafcLeft(uid), daily: MYAFC_DAILY(), admin: isAdmin(req), turns: alive ? conv.turns : [] });
  if (req.method !== 'POST') return sendJson(req, res, 405, { error: 'Methode nicht erlaubt' });
  const b = await readBody(req, 16 * 1024);
  if (b.neu) { myafc.conv.delete(uid); if (!b.text) return sendJson(req, res, 200, { ok: true, left: myafcLeft(uid) }); }
  if (!MYAFC_ON()) return sendJson(req, res, 503, { error: 'MyAFC ist noch nicht eingeschaltet.' });
  const text = cleanText(b.text, 800);
  if (!text) return sendJson(req, res, 400, { error: 'Leere Frage' });
  if (limited(req, 'myafc', 12)) return sendJson(req, res, 429, { error: 'Bitte etwas langsamer fragen.' });
  if (!myafcLeft(uid)) return sendJson(req, res, 429, { error: `Heute sind alle ${MYAFC_DAILY()} Fragen gebraucht. Morgen geht es weiter.` });
  const model = currentModel();
  if (!model?.ok) return sendJson(req, res, 503, { error: 'Die Prognose lädt noch. Gleich nochmals versuchen.' });
  const lvl = levelFor(uid, prefs.level || 'normal'), plan = model.planPayload(lvl);
  plan.region = model.regionPayload();
  const run = (name, input) => {
    if (name === 'uebersicht') return toolOverview(plan);
    if (name === 'startplatz') {
      const d = Math.max(0, Math.min(4, Number(input.tag) || 0)), s = findSite(plan, input.name, d);
      if (!s) return { fehler: `Kein Startplatz «${input.name}» gefunden. Werkzeug startplaetze zeigt alle.` };
      const det = model.siteDetail(s.id, lvl);
      if (det) det.days = det.days.slice(d, d + 1);
      return toolSite(det, s);
    }
    if (name === 'lage') return toolRegion(plan, Math.max(0, Math.min(4, Number(input.tag) || 0)));
    if (name === 'messwerte') return toolStations(stationsPayload(true));
    if (name === 'mein_profil') return toolProfile({ name: me?.name, profile, prefs, logbook: logbookData(uid), nofly: myNofly(uid), plan });
    if (name === 'startplaetze') return toolSites(plan);
    throw new Error('unbekanntes Werkzeug');
  };
  const stamp = new Date().toLocaleString('de-CH', { timeZone: 'Europe/Zurich', weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ` · Pilot: ${me?.name || 'Admin'} · Stufe ${lvl}`;
  try {
    const r = await askMyAfc({ apiKey: MYAFC_KEY(), history: alive ? conv.messages : [], text, stamp, run });
    // Gespräche bleiben kurz: ab 40 Einträgen beginnt das nächste neu (kein Zusammenfassen nötig)
    const turns = [...(alive ? conv.turns : []), { q: text, a: r.reply }].slice(-12);
    if (r.messages.length <= 40) myafc.conv.set(uid, { at: Date.now(), messages: r.messages, turns }); else myafc.conv.delete(uid);
    const c = myafc.count.get(uid), day = zurichDay();
    myafc.count.set(uid, { day, n: (c?.day === day ? c.n : 0) + 1 });
    kvSet('myafc-usage', JSON.stringify((u => { const d = u.day === day ? u : { day, q: 0, in: 0, out: 0 }; return { ...d, q: d.q + 1, in: d.in + r.usage.in, out: d.out + r.usage.out }; })((() => { try { return JSON.parse(kvGet('myafc-usage') || '{}'); } catch { return {}; } })())));
    return sendJson(req, res, 200, { ok: true, reply: r.reply, tools: [...new Set(r.tools)], left: myafcLeft(uid), fresh: !alive });
  } catch (e) {
    console.warn('MyAFC', e.status || '', errMsg(e));
    const m = myafcError(e);
    if (m.code === 502) myafc.conv.delete(uid);
    myafc.lastErr = { at: nowIso(), status: e.status || null, msg: errMsg(e) };
    // Der Admin sieht den genauen Grund von Claude (nie den Schlüssel), alle anderen nur die einfache Meldung
    return sendJson(req, res, m.code, { error: m.msg + (isAdmin(req) ? ` (Grund: ${e.status ? 'HTTP ' + e.status + ', ' : ''}${errMsg(e)})` : '') });
  }
}

/* ------------------------------------------------------------------ Windkarte */
/* ---- Luftfahrtdaten: Lufträume (SHV/FSVL) und Hindernisse (BAZL) für die ganze Schweiz.
   Jeder Abruf wird geprüft (lib/luftstatus.js). Nur ein guter Stand ersetzt den alten, sonst bleibt der letzte gute Stand
   mit seinem echten Alter. Der gute Stand liegt als luft-<Quelle>.json.gz im Datenordner, das Protokoll in luft_log. */
const LUFT = { airspace: null, obstacles: null, plaetze: null };   // letzter guter Stand: { at, dataAt, version, count, regions, items, … }
const luftFile = src => path.join(dataDir, `luft-${src}.json.gz`);
const LUFT_ANNEHMEN = new Set((process.env.AFC_LUFT_ANNEHMEN || '').split(',').map(x => x.trim()).filter(Boolean));   // nach Prüfung von Hand: kleineren Datensatz einmal annehmen
const luftLog = (src, kind, count, data) => dbRun('INSERT INTO luft_log(at,src,kind,count,data) VALUES(?,?,?,?,?)', [nowIso(), src, kind, count, JSON.stringify(data)]);
/** Fehler nur festhalten, wenn er neu ist: Bei einem langen Ausfall steht er einmal im Protokoll, nicht stündlich. */
function luftFehler(src, kind, msg) {
  const last = dbGet('SELECT kind, data FROM luft_log WHERE src=? ORDER BY id DESC LIMIT 1', [src]);
  if (last?.kind !== kind || JSON.parse(last.data).grund !== msg) luftLog(src, kind, LUFT[src]?.count ?? null, { grund: msg });
}
async function luftLaden(src) {
  if (LUFT[src]) return;
  try { LUFT[src] = JSON.parse(zlib.gunzipSync(await fs.readFile(luftFile(src)))); } catch (e) { if (e.code !== 'ENOENT') console.warn(`Luftfahrtdaten ${src}: Zwischenspeicher nicht lesbar`, errMsg(e)); }
}
/** Neuen Stand prüfen und übernehmen. Wirft, wenn er den alten nicht ersetzen darf. */
async function luftUebernehmen(src, neu, min) {
  const alt = LUFT[src], q = pruefeEintraege(neu.items);
  const nein = ablehnung(q, alt, { min });
  if (nein && !(LUFT_ANNEHMEN.has(src) && q.items.length)) { luftFehler(src, 'abgelehnt', nein); throw Object.assign(new Error('neuer Datensatz abgelehnt: ' + nein), { protokolliert: true }); }
  const stand = { ...neu, at: nowIso(), items: q.items, maengel: q.maengel, count: q.items.length, regions: regionen(q.items) };
  // Vergleich über JSON: so sieht der geladene Stand gleich aus wie der frisch gelesene
  const d = unterschied(alt?.items, stand.items), n = { neu: d.neu.length, geaendert: d.geaendert.length, entfernt: d.entfernt.length };
  const tmp = luftFile(src) + '.tmp';
  await fs.writeFile(tmp, zlib.gzipSync(JSON.stringify(stand))); await fs.rename(tmp, luftFile(src));
  LUFT[src] = stand;
  // Zwischenspeicher aus Version 13.1 und älter: ersetzt durch luft-<Quelle>.json.gz
  for (const f of src === 'airspace' ? ['airspace-air.txt', 'airspace-wild.txt'] : ['luftfahrthindernis.kmz']) await fs.rm(path.join(dataDir, f), { force: true });
  if (!alt || n.neu || n.geaendert || n.entfernt) luftLog(src, alt ? 'geaendert' : 'erster', stand.count, { ...n, version: stand.version, ...(alt ? { ids: { neu: d.neu.slice(0, 200), geaendert: d.geaendert.slice(0, 200), entfernt: d.entfernt.slice(0, 200) } } : {}), ...(nein ? { trotz: nein } : {}) });
  return stand;
}
/** Zustand für App, /api/health und Statusseite. at = letzter erfolgreicher Abruf (nicht: letzter Versuch). */
function luftIngest(src, err) {
  const s = LUFT[src], last = dbGet("SELECT at, data FROM luft_log WHERE src=? AND kind='geaendert' ORDER BY id DESC LIMIT 1", [src]);
  const c = last && JSON.parse(last.data);
  ingest[src] = { ok: !!s, at: s?.at || null, checkedAt: nowIso(), error: err, count: s?.count || 0, dataAt: s?.dataAt || null, version: s?.version || null, change: c ? { at: last.at, neu: c.neu, geaendert: c.geaendert, entfernt: c.entfernt } : null };
}
const luftAlt = (src, h) => !LUFT[src] || Date.now() - Date.parse(LUFT[src].at) > h * 3600000;
const shvGet = async file => (await httpGet(AIR_BASE() + file, { timeoutMs: 30000, accept: 'application/json' })).json();

const AIR_BASE = () => (process.env.AFC_AIRSPACE_URL || 'https://airspace.shv-fsvl.ch').replace(/\/$/, '');
async function collectAirspace() {
  await luftLaden('airspace');
  let err = null;
  if (luftAlt('airspace', 11)) {
    try {
      const [geo, wild, nat] = await Promise.all(['/api/v2/geojson/airspaces', '/api/v2/geojson/wildlife', '/api/v2/native/airspaces'].map(shvGet));
      const a = parseShv(geo), w = parseShv(wild, true);
      if (Array.isArray(nat?.Airspaces) && nat.Airspaces.length !== geo.features.length) throw new Error(`unvollständig: ${geo.features.length} von ${nat.Airspaces.length} Lufträumen`);
      if (!a.items.length || !w.items.length) throw new Error('Lufträume oder Wildschutzzonen fehlen in der Antwort');
      const t = Date.parse(String(nat?.LastUpdate || '') + 'Z');
      const s = await luftUebernehmen('airspace', { dataAt: Number.isFinite(t) ? new Date(t).toISOString() : null, version: nat?.LastUpdate || null, items: [...a.items, ...w.items], ausgelassen: a.ausgelassen }, process.env.AFC_AIRSPACE_URL ? 1 : 200);
      const by = s.items.reduce((m, x) => ((m[x.k] = (m[x.k] || 0) + 1), m), {});
      console.log(`Lufträume: ${s.count} (${Object.entries(by).map(([k, v]) => k + ' ' + v).join(', ')}), Stand ${s.version || 'unbekannt'}`);
    } catch (e) {
      err = errMsg(e);
      if (!e.protokolliert) luftFehler('airspace', 'fehler', err);
      console.warn('Lufträume: ' + err + (LUFT.airspace ? `, es gilt der Stand vom ${LUFT.airspace.at}` : ', keine Daten'));
    }
  }
  state.airPacked = null;
  luftIngest('airspace', err);
}
/** Lufträume für die App: alles, was heute oder in den nächsten 10 Tagen gilt (v = Gültigkeit). Abgelaufene fehlen. */
function airspacePayload() {
  const s = LUFT.airspace, day = zurichDay();
  if (state.airPacked?.day !== day) state.airPacked = { day, pk: packJson({ ok: true, at: s.at, dataAt: s.dataAt, version: s.version, source: 'SHV/FSVL airspace.shv-fsvl.ch', items: s.items.filter(a => giltZwischen(a.v, day, zurichDay(Date.now() + 10 * 86400000))) }) };
  return state.airPacked.pk;
}

/* ---- Start- und Landeplätze der ganzen Schweiz (SHV, lib/shvplaetze.js). Seit 25.12.2026
   sieht sie jeder angemeldete Pilot (Entscheid von Lars für die Testphase, die Zustimmung des SHV ist noch offen).
   AFC_PLAETZE=admin zeigt sie wieder nur dem Admin, AFC_PLAETZE=0 schaltet sie ganz aus. Die 43 Plätze aus lib/sites.json bleiben, wie sie sind, und bekommen nur die Angaben des SHV dazu. */
const PLAETZE_ON = process.env.AFC_PLAETZE !== '0', PLAETZE_ALLE = process.env.AFC_PLAETZE !== 'admin';
const darfPlaetze = req => PLAETZE_ON && (PLAETZE_ALLE || isAdmin(req));
const GELAENDE_FILE = () => path.join(dataDir, 'plaetze-gelaende.json');
const PLATZ_WETTER_FILE = () => path.join(dataDir, 'platz-wetter.json');
const PLATZ = { byId: new Map(), bySite: {}, belegt: new Set(), gelaende: {}, wetter: null, cache: {}, pk: null };
/* Score je Wetterzone (lib/zonenscore.js). Gerechnet, mit der Messung verglichen und gelernt wird für alle Zonen; in der
   App steht der Score nur für freigegebene Zonen. AFC_ZONEN=gr,tessin gibt weitere ganz frei, AFC_ZONEN=aus schaltet alles ab. */
const ZONEN_ON = PLAETZE_ON && process.env.AFC_ZONEN !== 'aus';
const ZONEN_HOEHE_FILE = () => path.join(dataDir, 'zonen-hoehe.json');
const ZON = createZonen({
  db, stationen: () => ({ ...state.mapStations, ...state.stationList }), obs: () => state.obs, foehnIndex: () => state.foehnIndex, qff: () => state.qff,
  lernen: () => { const g = learnGuard(); return g.off || g.mode === 'off' ? 'off' : 'simple'; }, feedback: () => siteFeedbackByLevel(feedbackRecords()),
  frei: new Set([...FREIGEGEBEN, ...(process.env.AFC_ZONEN || '').split(',').map(x => x.trim()).filter(x => x && x !== 'aus')]),
  vorsicht: new Set(VORSICHTIG)
});
ZON.setEc((id, t) => (ecFrisch() && state.ecDirekt.byId?.[id] ? gleicheStunden(state.ecDirekt.byId[id], t) : null));
/** Urteile der Piloten und Live-Flüge eines Tages für die Startplätze eines Gebiets. */
const zonenWahrheit = () => {
  const flights = allFlights();
  return {
    pilots: (date, ids) => { const c = {}; for (const f of flights) if (f.date === date && ids.has(f.siteId) && f.afcVerdict) c[f.afcVerdict] = (c[f.afcVerdict] || 0) + 1; return pilotTruth(c); },
    ogn: () => null
  };
};
async function zonenLaden() {
  if (ZONEN_ON && !ZON.hoehe()) try { const h = JSON.parse(await fs.readFile(ZONEN_HOEHE_FILE(), 'utf8')); if (Array.isArray(h.byT)) ZON.setHoehe({ ref: h.ref, byT: h.byT }); } catch { /* kein Zwischenspeicher */ }
}
function plaetzeEinrichten() {
  const items = LUFT.plaetze?.items || [], starts = items.filter(x => x.y === 'start');
  PLATZ.byId = new Map(items.filter(x => x.y === 'start' || x.y === 'landung').map(x => [x.id, x]));
  const z = zuordnen(RANKED, starts);
  PLATZ.bySite = z.bySite; PLATZ.belegt = z.belegt; PLATZ.pk = null;
  if (ZONEN_ON) ZON.einrichten(items, PLATZ.gelaende, z.belegt);
}
async function collectPlaetze() {
  if (!PLAETZE_ON) return;
  await luftLaden('plaetze');
  if (!Object.keys(PLATZ.gelaende).length) for (const f of [path.join(ROOT, 'lib', 'plaetze-gelaende.json'), GELAENDE_FILE()]) try { Object.assign(PLATZ.gelaende, JSON.parse(await fs.readFile(f, 'utf8'))); } catch { /* noch keine eigenen Werte */ }
  if (!PLATZ.wetter) try { const w = JSON.parse(await fs.readFile(PLATZ_WETTER_FILE(), 'utf8')); if (w.byId) PLATZ.wetter = w; } catch { /* kein Zwischenspeicher */ }
  let err = null;
  if (luftAlt('plaetze', 11)) {
    try {
      const a = parsePlaetze(await shvGet('/api/v2/geojson/flyingsites')), n = y => a.items.filter(x => x.y === y).length;
      if (!n('start') || !n('landung')) throw new Error('Start- oder Landeplätze fehlen in der Antwort');
      const s = await luftUebernehmen('plaetze', { dataAt: null, version: null, items: a.items, ausgelassen: a.ausgelassen }, process.env.AFC_AIRSPACE_URL ? 1 : 900);
      console.log(`Plätze SHV: ${n('start')} Startplätze, ${n('landung')} Landeplätze, ${s.count} Einträge`);
    } catch (e) {
      err = errMsg(e);
      if (!e.protokolliert) luftFehler('plaetze', 'fehler', err);
      console.warn('Plätze SHV: ' + err);
    }
  }
  luftIngest('plaetze', err);
  plaetzeEinrichten();
  await gelaendeNachrechnen();
  await zonenLaden();
  if (PLATZ.wetter) ZON.setWetter(PLATZ.wetter);
}
/** Neue oder verschobene Plätze: Neigung und Horizont selber rechnen (offene Höhendaten), höchstens 10 je Durchgang. */
async function gelaendeNachrechnen() {
  const fehlt = [...PLATZ.byId.values()].filter(x => PLATZ.gelaende[x.id]?.k !== lageKey(x) && (x.y === 'start' || x.alt == null)).slice(0, 10);
  if (!fehlt.length || process.env.AFC_AIRSPACE_URL) return;
  try {
    const { createDem } = await import('./tools/dem.js'), { elevation } = createDem(12, path.join(dataDir, 'terrain-cache'));
    for (const x of fehlt) PLATZ.gelaende[x.id] = { k: lageKey(x), ...(x.y === 'start' ? await gelaendeVon(elevation, x) : { demAlt: Math.round(await elevation(x.lat, x.lon)) }) };
    await fs.writeFile(GELAENDE_FILE(), JSON.stringify(PLATZ.gelaende));
    PLATZ.pk = null;
  } catch (e) { console.warn('Gelände neuer Startplätze:', errMsg(e)); }
}
/** Prognose je Startplatz direkt aus ICON-CH1/CH2 (Boden): neu, sobald MeteoSchweiz neu gerechnet hat. */
async function collectPlatzWetter(now = Date.now()) {
  const pts = [...PLATZ.byId.values()].filter(x => x.y === 'start' && !PLATZ.belegt.has(x.id)).map(x => ({ id: x.id, lat: x.lat, lon: x.lon, alt: x.alt ?? PLATZ.gelaende[x.id]?.demAlt ?? null }));
  if (ZONEN_ON && pts.length) pts.push(...ZON.punkte());
  if (!ICH_ON || !PLAETZE_ON || !pts.length) return;
  let fehler = null, neu = false;
  const day0 = Math.floor(now / 86400000) * 86400000;
  for (const m of ['ch1', 'ch2']) {
    try {
      if (PLATZ.cache[m]?.ref === await latestRef(m, now) && PLATZ.cache[m].n === pts.length) continue;
      const max = MODELS[m].maxStep;
      PLATZ.cache[m] = { ...await fetchSurface(m, pts, { now, log: t => console.log('Plätze:', t), hours: ref => Array.from({ length: max + 1 }, (_, h) => h).filter(h => ref + h * 3600000 >= now - 6 * 3600000) }), n: pts.length }; neu = true;
    } catch (e) { fehler = errMsg(e); }
  }
  const { ch1, ch2 } = PLATZ.cache;
  if (ch1 || ch2) PLATZ.wetter = { at: now, ch1: ch1?.ref ?? null, ch2: ch2?.ref ?? null, day0, byId: Object.fromEntries(pts.map(p => [p.id, mergeSeries(ch1?.byId[p.id], ch2?.byId[p.id], { day0 })])) };
  if (neu) { ZON.setWetter(PLATZ.wetter); ZON.vorhersagen(now); kiArchivZonen(PLATZ.wetter, now); }
  if (neu) await fs.writeFile(PLATZ_WETTER_FILE() + '.tmp', JSON.stringify(PLATZ.wetter)).then(() => fs.rename(PLATZ_WETTER_FILE() + '.tmp', PLATZ_WETTER_FILE())).catch(() => {});   // nach einem Neustart sofort wieder da
  ingest.platzwetter = { ok: !!PLATZ.wetter, at: nowIso(), error: fehler, run: ch1 || ch2 ? new Date(Math.max(ch1?.ref || 0, ch2?.ref || 0)).toISOString() : null };
}
/** Ein laufender Abruf wird geteilt: Beim Start brauchen Plätze und Windkarte (Höhenprofile der Zonen) dieselbe Liste. */
let plaetzeLauf = null;
const plaetzeLaden = () => (plaetzeLauf ??= collectPlaetze().finally(() => { plaetzeLauf = null; }));
const plaetze = async () => { await plaetzeLaden(); await collectPlatzWetter(); };
/** Bahn-Hinweis zu einem Platz des SHV (nur Bemerkung, nie im Score). */
const bahnZuPlatz = x => (state.fahrplan ? platzBahn(state.fahrplan, { ...x, alt: x.alt ?? PLATZ.gelaende[x.id]?.demAlt ?? null }, bahnTage(), zurichDay()) : null);
function plaetzePayload() {
  if (PLATZ.pkTag !== bahnTage()[0]) { PLATZ.pk = null; PLATZ.pkTag = bahnTage()[0]; }
  if (!PLATZ.pk) {
    const l = platzListe(LUFT.plaetze.items, PLATZ.belegt, PLATZ.gelaende);
    // bz: Tage, an denen die Bahn laut Fahrplan nicht fährt
    for (const s of l.starts) { const b = bahnZuPlatz(PLATZ.byId.get(s.id) || s), zu = b ? Object.keys(b.days).filter(d => b.days[d].k === 'zu') : []; if (zu.length) s.bz = zu; }
    PLATZ.pk = packJson({ ok: true, at: LUFT.plaetze.at, quelle: 'SHV/FSVL', ...l, bySite: PLATZ.bySite });
  }
  return PLATZ.pk;
}
/** Ein Platz mit allem, was AFC dazu weiss. Den Score (bewertung) gibt es erst, wenn die Regeln der Zone geprüft sind. */
function platzPayload(x) {
  const g = PLATZ.gelaende[x.id] || null, alt = x.alt ?? g?.demAlt ?? null, W = PLATZ.wetter, s = W?.byId[x.id], tage = new Map();
  const std = s && Date.now() - Math.max(W.ch1 || 0, W.ch2 || 0) < 18 * 3600000 ? s.t : [];
  std.forEach((ms, i) => {
    const zp = zurichParts(ms), w = s.wind_speed_10m?.[i], dir = s.wind_direction_10m?.[i];
    if (zp.hour < 8 || zp.hour > 20 || !isNum(w)) return;
    if (!tage.has(zp.date)) tage.set(zp.date, []);
    tage.get(zp.date).push({ h: zp.hour, t: new Date(ms).toISOString(), w: Math.round(w), g: isNum(s.wind_gusts_10m?.[i]) ? Math.round(s.wind_gusts_10m[i]) : null, dir, lage: w < 5 ? 'schwach' : windLage(dir, x.asp), temp: s.temperature_2m?.[i] ?? null, regen: s.precipitation?.[i] ?? null, wolken: s.cloud_cover?.[i] ?? null, sonne: s.shortwave_radiation?.[i] ?? null });
  });
  const nah = (m, km) => ({ ...m, km: Math.round(haversineKm(x.lat, x.lon, m.lat, m.lon) * 10) / 10 });
  const { g: _g, b: _b, ...platz } = x;
  return {
    ok: true, quelle: 'SHV/FSVL', stand: LUFT.plaetze.at, region: platzRegion(x.lat, x.lon),
    platz: { ...platz, alt, altQuelle: x.alt != null ? 'SHV' : g ? 'Höhenmodell' : null }, gelaende: g ? { slopeDeg: g.slopeDeg, relief500m: g.relief500m, horizonAngles: g.horizonAngles } : null,
    wetter: tage.size ? { quelle: 'MeteoSchweiz ICON-CH1/CH2', ch1: W.ch1, ch2: W.ch2, tage: [...tage].map(([date, stunden]) => ({ date, stunden })) } : null,
    bahn: x.y === 'start' ? bahnZuPlatz(x) : null,
    stationen: stationsPayload(true).map(m => nah(m, 0)).filter(m => m.km <= 20).sort((a, b) => a.km - b.km).slice(0, 3),
    landungen: [...PLATZ.byId.values()].filter(l => l.y === 'landung').map(l => nah({ id: l.id, n: l.n, lat: l.lat, lon: l.lon, alt: l.alt ?? PLATZ.gelaende[l.id]?.demAlt ?? null, zu: l.zu, offen: l.offen, info: l.info, gefahr: l.gefahr }, 0)).filter(l => l.km <= 8 && (alt == null || l.alt == null || l.alt < alt)).sort((a, b) => a.km - b.km).slice(0, 4),
    flaechen: LUFT.plaetze.items.filter(f => f.sid && f.b && f.b[0] <= x.lat + 0.07 && f.b[2] >= x.lat - 0.07 && f.b[1] <= x.lon + 0.1 && f.b[3] >= x.lon - 0.1).map(({ id, y, d, flaeche, g: l }) => ({ id, y, d, flaeche, g: l }))
  };
}

/* Das BAZL stellt die Hindernisse täglich ab 04 Uhr neu bereit: KMZ mit Geometrie und Merkmalen, AIXM mit Enddatum
   und Bäumen um Flugplätze, die in der KMZ fehlen. Fehlt nur die AIXM, gelten deren letzte Angaben weiter. */
const OBST_URL = () => process.env.AFC_OBSTACLE_URL || 'https://data.geo.admin.ch/ch.bazl.luftfahrthindernis/luftfahrthindernis/luftfahrthindernis_4326.kmz';
const OBST_BOX = [45.8, 5.9, 47.85, 10.55];   // ganze Schweiz
async function collectObstacles() {
  await luftLaden('obstacles');
  let err = null;
  if (luftAlt('obstacles', 20)) {
    try {
      const get = async url => { const r = await httpGet(url, { timeoutMs: 180000, accept: 'application/vnd.google-earth.kmz, application/zip, */*' }); return { buf: Buffer.from(await r.arrayBuffer()), mod: Date.parse(r.headers.get('last-modified') || '') }; };
      const kmz = await get(OBST_URL());
      if (!zipHas(kmz.buf)) throw new Error('keine KML-Datei im Download');
      const items = await parseObstacleKmz(kmz.buf, OBST_BOX), alt = LUFT.obstacles;
      if (!items.length) throw new Error('keine Hindernisse in der Datei erkannt');
      const known = new Set(items.map(it => grundNr(it.id)));
      let ende, extra, aixm = null;
      try {
        const x = await parseObstacleAixm((await get(OBST_URL().replace(/\.kmz$/, '.aixm.zip'))).buf, known);
        ({ ende, extra } = x); aixm = { dataAt: x.dataAt, total: x.total, inaktiv: x.inaktiv };
      } catch (e) {
        err = 'Enddaten nicht aktualisiert: ' + errMsg(e);
        ende = new Map((alt?.items || []).filter(it => it.ende).map(it => [grundNr(it.id), it.ende]));
        extra = (alt?.items || []).filter(it => it.x && !known.has(grundNr(it.id)));
        aixm = alt?.aixm || null;
      }
      const alle = [...items, ...extra.map(it => ({ ...it, x: 1 }))].map(it => { const e = ende.get(grundNr(it.id)); return e ? { ...it, ende: e } : it; });
      const s = await luftUebernehmen('obstacles', { dataAt: Number.isFinite(kmz.mod) ? new Date(kmz.mod).toISOString() : null, version: zipName(kmz.buf)?.replace(/\.kml$/i, '') || null, aixm, items: alle }, process.env.AFC_OBSTACLE_URL ? 1 : 8000);
      const by = s.items.reduce((m, a) => ((m[a.k] = (m[a.k] || 0) + 1), m), {});
      console.log(`Hindernisse: ${s.count} (Seilbahnen ${by.rope || 0}, Kabel ${by.wire || 0}, Punkte ${by.pt || 0}, befristet ${s.items.filter(x => x.ende).length}), Stand ${s.version || 'unbekannt'}${err ? ', ' + err : ''}`);
    } catch (e) {
      err = errMsg(e);
      if (!e.protokolliert) luftFehler('obstacles', 'fehler', err);
      console.warn('Hindernisse: ' + err + (LUFT.obstacles ? `, es gilt der Stand vom ${LUFT.obstacles.at}` : ', keine Daten'));
    }
  } else if (state.obstacles) return;   // aktuelle Daten sind schon geladen
  if (LUFT.obstacles && state.obstStand !== LUFT.obstacles.at) {
    state.obstacles = indexObstacles(LUFT.obstacles.items);
    state.obstStand = LUFT.obstacles.at;
    state.obstPayloads = new Map();
  }
  luftIngest('obstacles', err);
}
/** Stand aller Luftfahrtdaten mit den letzten Änderungen (Profil › Datenquellen). */
function luftStatus() {
  const q = (src, name, daily) => { const i = ingest[src], s = LUFT[src]; return { id: src, name, ...luftZustand({ ...i, daily }), at: i.at, checkedAt: i.checkedAt || null, dataAt: i.dataAt, version: i.version || null, count: i.count, regions: s?.regions || null, maengel: s?.maengel || null, error: i.error }; };
  return {
    now: nowIso(), quellen: [q('obstacles', 'Kabel und Hindernisse (BAZL)', true), q('airspace', 'Lufträume und Wildschutz (SHV)', false)],
    protokoll: dbAll("SELECT at, src, kind, count, data FROM luft_log ORDER BY id DESC LIMIT 12").map(r => { const { ids, ...d } = JSON.parse(r.data); return { at: r.at, src: r.src, kind: r.kind, count: r.count, ...d }; })
  };
}
/* Bahn-Hinweis (12.23): Jungfraubahnen live (Zustand heute alle 20 min, Saison- und Revisionsplan alle 12 h).
   Fällt die Quelle aus, gelten die Fahrpläne aus lib/bahnen.json. Zählt nie zum Score. */
const JUNGFRAU_URL = () => (process.env.AFC_JUNGFRAU_URL || 'https://www.jungfrau.ch').replace(/\/$/, '');
const BAHNEN_LIVE = process.env.AFC_BAHNEN_LIVE !== '0';
const bahnPlanAt = new Map();
async function collectBahnen() {
  const pois = BAHNEN.livePois();
  if (!pois.length) return;
  const errs = [];
  let n = 0;
  try {
    const r = await httpGet(`${JUNGFRAU_URL()}/api/live-data/pois/batch?ids=${pois.map(p => p.poi).join(',')}&locale=de`, { accept: 'application/json', timeoutMs: 20000 });
    const j = await r.json();
    for (const p of pois) { const h = jungfrauHeute(j?.[p.poi]); if (h) { BAHNEN.setLive(p.id, { heute: h, at: Date.now() }); n++; } }
  } catch (e) { errs.push('heute: ' + errMsg(e)); }
  for (const p of pois) {
    if (Date.now() - (bahnPlanAt.get(p.id) || 0) < 12 * 3600000) continue;
    try {
      const r = await httpGet(`${JUNGFRAU_URL()}/api/live-data/pois/${p.poi}/operatingData?locale=de`, { accept: 'application/json', timeoutMs: 20000 });
      const per = jungfrauPerioden(await r.json());
      if (per.length) { BAHNEN.setLive(p.id, { perioden: per }); bahnPlanAt.set(p.id, Date.now()); }
    } catch (e) { errs.push(p.id + ': ' + errMsg(e)); }
  }
  state.bahnPayload = null;
  ingest.bahnen = { ok: !errs.length, at: nowIso(), error: errs.length ? errs.join('; ').slice(0, 400) : null, live: n, checked: BAHNEN.checked };
  if (errs.length) console.log('Bahnen (Jungfraubahnen live) teilweise nicht erreichbar, Fahrplan aus bahnen.json gilt: ' + errs[0]);
}
/* Offizieller Fahrplan (lib/fahrplan.js): Bahnzeiten für alle Regionen und Lücken im Berner Oberland. Einmal pro Woche
   nachts neu, in einem eigenen Prozess. Fällt das aus, gilt der letzte Stand, sonst der mitgelieferte. */
const FAHRPLAN_ON = process.env.AFC_FAHRPLAN !== '0';
const FAHRPLAN_FILE = () => path.join(dataDir, 'fahrplan.json');
async function fahrplanLesen() {
  for (const f of [path.join(ROOT, 'lib', 'fahrplan.json'), FAHRPLAN_FILE()]) try {
    const p = JSON.parse(await fs.readFile(f, 'utf8'));
    if (planOk(p) && !(state.fahrplan?.stand >= p.stand)) state.fahrplan = p;
  } catch { /* noch kein eigener Stand */ }
  BAHNEN.setFahrplan(state.fahrplan || null);
  state.bahnPayload = null; PLATZ.pk = null;
}
async function collectFahrplan() {
  if (!state.fahrplan) await fahrplanLesen();
  const h = zurichParts(Date.now()).hour, alt = await fs.stat(FAHRPLAN_FILE()).then(s => Date.now() - s.mtimeMs, () => Infinity);
  if (!FAHRPLAN_ON || alt < 6.5 * 86400000 || h < 1 || h > 4) return;
  const err = await new Promise(r => execFile(process.execPath, ['--max-old-space-size=512', path.join(ROOT, 'tools', 'fahrplan.mjs'), FAHRPLAN_FILE()], { timeout: 15 * 60000 }, (e, _o, se) => r(e ? String(se || e.message).trim().split('\n').slice(-3).join(' ').slice(0, 300) : null)));
  await fahrplanLesen();
  ingest.fahrplan = { ok: !err, at: nowIso(), error: err, stand: state.fahrplan?.stand || null };
  console.log(err ? 'Fahrplan der Bahnen nicht neu geladen, der alte gilt weiter: ' + err : `Fahrplan der Bahnen: Stand ${state.fahrplan?.stand}, ${state.fahrplan?.stationen.length} Bergstationen`);
}
/** Die Tage der Prognose, für die Bahn-Hinweise. */
const bahnTage = () => (currentModel()?.dates?.length ? currentModel().dates : Array.from({ length: 10 }, (_, i) => zurichDay(Date.now() + i * 86400000)));
/** Bahn-Hinweise für die Prognosetage, 5 min zwischengespeichert. */
function bahnResponse() {
  const today = zurichDay();
  if (state.bahnPayload && Date.now() - state.bahnPayloadAt < 5 * 60000 && state.bahnPayloadDay === today) return state.bahnPayload;
  state.bahnPayload = packJson(bahnPayload(BAHNEN, bahnTage(), today));
  state.bahnPayloadAt = Date.now(); state.bahnPayloadDay = today;
  return state.bahnPayload;
}

const obstOut = it => ({ id: it.id, t: it.t, k: it.k, h: it.h, top: it.top, m: it.m, l: it.l, len: it.len, ab: it.ab, ende: it.ende, g: it.g, ...(it.d != null ? { d: it.d, deg: it.deg } : {}) });

/* Windkarte der ganzen Schweiz direkt von MeteoSchweiz (lib/mswind.js). Open-Meteo liefert sie nur noch als Ersatz fürs
   Berner Oberland, wenn das Raster von MeteoSchweiz fehlt oder sein Lauf älter als 15 Stunden ist (neu alle 6 Stunden). */
const MSW_ON = process.env.AFC_MSWIND ? process.env.AFC_MSWIND === '1' : ICH_ON;
const mswFrisch = (now = Date.now()) => !!state.windgrid?.run && now - state.windgrid.run.ch2 < 15 * 3600000;
let mswCache = null;
async function collectMsWind(now = Date.now()) {
  if (!MSW_ON) return;
  try {
    if (state.windgrid?.run && !(ZONEN_ON && ZON.hoeheFehlt()) && !(await neuerLauf(state.windgrid, now))) return;
    const { wg, cache } = await fetchMsWindGrid({ now, cache: mswCache, profil: ZONEN_ON ? ZON.profile() : [], log: m => console.log('Windkarte:', m) });
    mswCache = cache;
    if (ZONEN_ON && ZON.setHoehe(cache.hoehe)) fs.writeFile(ZONEN_HOEHE_FILE() + '.tmp', JSON.stringify(ZON.hoehe())).then(() => fs.rename(ZONEN_HOEHE_FILE() + '.tmp', ZONEN_HOEHE_FILE())).catch(() => {});
    setWindGrid(uebernehmen(wg, state.windgrid?.run ? state.windgrid : null), { source: wg.source, run: wg.run });
  } catch (e) {
    ingest.windgrid = { ...ingest.windgrid, ok: !!state.windgrid, error: errMsg(e) };
    console.warn('Windkarte', errMsg(e));
  }
}
function setWindGrid(wg, info = {}) {
  state.windgrid = wg;
  windNowHit = null;
  for (const k of [...state.payloads.keys()]) if (/^(wind|thermal|film):/.test(k)) state.payloads.delete(k);
  ingest.windgrid = { ok: true, at: nowIso(), error: null, ...info };
  fs.writeFile(path.join(dataDir, 'windgrid.json.tmp'), JSON.stringify(wg)).then(() => fs.rename(path.join(dataDir, 'windgrid.json.tmp'), path.join(dataDir, 'windgrid.json'))).catch(() => {});
}
/* Feine Karten (1 km) der ganzen Schweiz aus ICON-CH1: Bodenwind, Wärmestrom, Schnee, 3D-Wolken (lib/feinfeld.js) */
const FEIN_FILE = () => path.join(dataDir, 'feinfeld.json');
async function collectFein(now = Date.now()) {
  const h = zurichParts(now).hour;
  if (!MSW_ON || h < 4 || h > 21 || (state.fein && now - state.fein.ref < 5.25 * 3600000)) return;   // neuer Lauf alle 3 h, rund 2 h später da
  try {
    const F = await fetchFein({ now, alt: state.fein, log: m => console.log('Karten:', m) });
    if (!F) return;
    state.fein = F;
    for (const k of [...state.payloads.keys()]) if (/^(wind:10m|thermal|film):/.test(k)) state.payloads.delete(k);
    ingest.fein = { ok: true, at: nowIso(), error: null, run: new Date(F.ref).toISOString(), wolken: !!F.cloud };
    fs.writeFile(FEIN_FILE() + '.tmp', feinPacken(F)).then(() => fs.rename(FEIN_FILE() + '.tmp', FEIN_FILE())).catch(() => {});
  } catch (e) { ingest.fein = { ...ingest.fein, ok: !!state.fein, at: nowIso(), error: errMsg(e) }; }
}
async function collectWindGrid() {
  try {
    setWindGrid(await fetchWindGrid());
  } catch (e) {
    ingest.windgrid = { ...ingest.windgrid, ok: !!state.windgrid, at: e.limit ? ingest.windgrid.at : nowIso(), error: e.limit ? OM_PAUSE : errMsg(e) };
  }
}
/** «Wind jetzt»: Windkarte der laufenden Stunde, an die Messwerte der Stationen angepasst (lib/windnow.js). Fünf Minuten gemerkt. */
let windNowHit = null;
function windNow() {
  const wg = state.windgrid;
  if (!wg) return null;
  const bucket = Math.floor(Date.now() / 300000);
  if (windNowHit && windNowHit.bucket === bucket && windNowHit.fetchedAt === wg.fetchedAt) return windNowHit;
  let h = 0, bd = Infinity;
  for (let i = 0; i < wg.t.length; i++) { const d = Math.abs(wg.t[i] - Date.now()); if (d < bd) { bd = d; h = i; } }
  if (bd > 90 * 60000) return null;
  const g = wg.grid;
  wg.nodeElev ??= Array.from({ length: g.nx * g.ny }, (_, i) => { const x = i % g.nx, y = (i - x) / g.nx; return liveElev(g.la0 + y * g.dla, g.lo0 + x * g.dlo); });
  const levels = Object.fromEntries(Object.entries(wg.levels).map(([k, l]) => [k, { u: l.u[h], v: l.v[h] }]));
  const m = measuredWind(levels, g, wg.nodeElev, stationsPayload(true).filter(s => !s.map || regionVon(s.lat, s.lon) !== START_REGION));   // Berner Oberland wie bisher nur mit den Modellstationen
  windNowHit = { bucket, fetchedAt: wg.fetchedAt, at: nowIso(), ...m, raster: { grid: g, t: [wg.t[h]], fetchedAt: wg.fetchedAt, levels: Object.fromEntries(Object.entries(m.levels).map(([k, l]) => [k, { u: [l.u], v: [l.v] }])) } };
  return windNowHit;
}
/** Stationen im Fenster einer Region (ohne Region alle). */
const imFenster = (list, r) => { if (!r) return list; const g = gitterVon(r); return list.filter(s => s.lat >= g.la0 && s.lat <= g.la0 + (g.ny - 1) * g.dla && s.lon >= g.lo0 && s.lon <= g.lo0 + (g.nx - 1) * g.dlo); };
/** Was AFC in einer Region hat und was fehlt (Profil › Datenquellen). Lücken stehen als null oder 0 da, nie als «alles gut». */
function regionStand(id) {
  const r = regionById(id), wg = state.windgrid, ms = Math.floor(Date.now() / 3600000) * 3600000;
  const da = !!(wg && windSlice(wg, ms, '10m', r)), hier = m => regionVon(m.lat, m.lon) === id;
  return {
    wind: da ? { at: new Date(wg.run?.ch2 || wg.fetchedAt).toISOString(), src: wg.run ? 'MeteoSchweiz' : 'Open-Meteo' } : null,
    fein: !!state.fein?.t.includes(ms) || (id === START_REGION && !!ingest.iconch?.ok),
    stationen: stationsPayload(true).filter(hier).length,
    startplaetze: RANKED.filter(hier).length, score: RANKED.some(hier)
  };
}
/** Region einer Anfrage (?r=gr), ohne Angabe das Berner Oberland. null, wenn es sie nicht gibt. */
const regionOf = u => regionById(u.searchParams.get('r') || START_REGION);
function windResponse(ms, level, r) {
  const hourMs = Math.round(ms / 3600000) * 3600000;
  const key = `wind:${level}:${r ? r.id : 'ch'}:${hourMs}`;
  let p = state.payloads.get(key);
  if (p) return p;
  const sl = windSlice(state.windgrid, hourMs, level, r);
  if (!sl) return null;
  if (level === '10m' && r) sl.fine = feinAt(r, hourMs);
  p = packJson(sl);
  state.payloads.set(key, p);
  return p;
}
/** Wolkenbasis und Nebelmeer einer Stunde für die 3D-Ansicht (lib/clouds.js); null, wenn die Prognose fehlt.
 *  Heute gilt, solange er hält, der gemessene Nebel (lib/fog.js) statt des geschätzten. */
function cloudAt(grid, ms, r) {
  if (r.id !== START_REGION) return cloudGrid(grid, ms);
  let c = null;
  const raw = scoreRaw();
  try { c = raw ? cloudField(cloudPoints(raw, ms, SITES, AREAS, REF_POINT), grid) : null; } catch { c = null; }
  const F = fogNow();
  if (F?.obs?.top && fogStateAt(F.tl, ms) === 'measured') c = { ...(c || { base: null, up: null }), fog: { top: F.obs.top, measured: true } };
  return c;
}
/** Dasselbe für Regionen ohne eigene Prognosepunkte: aus den Bodenwerten des Windrasters (T und Feuchte je 9 km). */
function cloudGrid(grid, ms) {
  const wg = state.windgrid, B = wg?.boden, h = wg?.t.indexOf(ms) ?? -1;
  if (!B || h < 0) return null;
  const G = wg.grid, y0 = Math.round((grid.la0 - G.la0) / G.dla), x0 = Math.round((grid.lo0 - G.lo0) / G.dlo), pts = [];
  for (let y = 0; y < grid.ny; y++) for (let x = 0; x < grid.nx; x++) {
    const i = (y0 + y) * G.nx + x0 + x;
    pts.push({ lat: grid.la0 + y * grid.dla, lon: grid.lo0 + x * grid.dlo, elev: B.elev[i], t2: B.t2[h][i], rh: B.rh[h][i], low: wg.thermal.low[h][i] });
  }
  return cloudField(pts, grid);
}
/** Gemessener Nebel und wie lange er laut Prognose hält (heute, 10 Minuten zwischengespeichert). */
function fogNow(raw = scoreRaw()) {
  const o = state.fogObs;
  if (!o) return null;
  const key = `${o.at}|${raw?.model}|${raw?.fetchedAt || 0}`;
  if (state.fogTl?.key === key) return state.fogTl.v;
  const fc = {};
  if (o.top && raw) {
    const t0 = Math.floor(Date.parse(o.at) / 3600000) * 3600000, today = zurichParts(Date.now()).date;
    for (let ms = t0 - 3600000; zurichParts(ms).date === today && zurichParts(ms).hour <= 21; ms += 3600000) {
      try { fc[ms] = cloudField(cloudPoints(raw, ms, SITES, AREAS, REF_POINT), null)?.fog?.top ?? null; } catch { fc[ms] = null; }
    }
  }
  const v = { obs: o, tl: o.top ? fogTimeline(o, fc) : null };
  state.fogTl = { key, v };
  return v;
}
function thermalResponse(ms, r) {
  const hourMs = Math.round(ms / 3600000) * 3600000;
  const key = `thermal:${r.id}:${hourMs}`;
  let p = state.payloads.get(key);
  if (p) return p;
  const sl = thermalSlice(state.windgrid, hourMs, r);
  if (!sl) return null;
  sl.cloud = cloudAt(sl.grid, hourMs, r);
  sl.fine = feinAt(r, hourMs, true);
  p = packJson(sl);
  state.payloads.set(key, p);
  return p;
}

/** Tagesfilm: alle Stunden eines Tages (höchstens 18) in einer Antwort, damit die Karte den Tag flüssig abspielen kann. */
function filmResponse(ms, n, r) {
  const t0 = Math.round(ms / 3600000) * 3600000;
  const key = `film:${r.id}:${t0}:${n}`;
  let p = state.payloads.get(key);
  if (p) return p;
  const hours = [];
  for (let i = 0; i < n; i++) { const ms1 = t0 + i * 3600000, sl = thermalSlice(state.windgrid, ms1, r); if (sl) { sl.cloud = cloudAt(sl.grid, ms1, r); sl.fine = feinAt(r, ms1, true); hours.push(sl); } }
  if (hours.length < 2) return null;
  p = packJson({ grid: hours[0].grid, fetchedAt: hours[0].fetchedAt, hours: hours.map(({ grid, fetchedAt, ...h }) => h) });
  state.payloads.set(key, p);
  return p;
}

/**
 * Prognose je Station festhalten, später mit der Messung verglichen (Lernen aus Messwerten). Gespeichert werden die
 * nächsten 1–6 Stunden; pro Stunde bleibt die Prognose, die am nächsten bei 3 Stunden Vorlauf lag. So fehlt keine
 * Stunde, auch wenn ein Abruf ausfällt oder der Mac neu startet.
 */
function storePredictions(raw, now = Date.now()) {
  const up = db.prepare(`INSERT INTO fc_pred(code,target,issued,lead,wind,gust,dir,temp) VALUES(?,?,?,?,?,?,?,?)
    ON CONFLICT(code,target) DO UPDATE SET issued=excluded.issued, lead=excluded.lead, wind=excluded.wind, gust=excluded.gust, dir=excluded.dir, temp=excluded.temp
    WHERE abs(excluded.lead - 3) < abs(fc_pred.lead - 3)`);
  const h0 = Math.ceil(now / 3600000) * 3600000;
  for (const [code, fc] of Object.entries(raw.stations || {})) {
    for (let k = 0; k < 6; k++) {
      const target = h0 + k * 3600000, i = fc.t.indexOf(target), lead = (target - now) / 3600000;
      if (i < 0 || lead < 1) continue;
      up.run(code, new Date(target).toISOString(), nowIso(), lead, fc.wind_speed_10m?.[i] ?? null, fc.wind_gusts_10m?.[i] ?? null, fc.wind_direction_10m?.[i] ?? null, fc.temperature_2m?.[i] ?? null);
    }
  }
  // Prognose am Startplatz (Wind, Böen, Richtung), später gegen die Analyse auf Starthöhe (jeder Startplatz lernt selber)
  const upS = db.prepare(`INSERT INTO site_pred(site_id,target,lead,wind,gust,dir) VALUES(?,?,?,?,?,?)
    ON CONFLICT(site_id,target) DO UPDATE SET lead=excluded.lead, wind=excluded.wind, gust=excluded.gust, dir=excluded.dir WHERE abs(excluded.lead - 3) < abs(site_pred.lead - 3)`);
  for (const [id, fc] of Object.entries(raw.sites || {})) {
    if (!fc?.t) continue;
    for (let k = 0; k < 6; k++) {
      const target = h0 + k * 3600000, i = fc.t.indexOf(target), lead = (target - now) / 3600000;
      if (i < 0 || lead < 1 || !isNum(fc.wind_speed_10m?.[i])) continue;
      upS.run(id, new Date(target).toISOString(), lead, fc.wind_speed_10m[i], fc.wind_gusts_10m?.[i] ?? null, fc.wind_direction_10m?.[i] ?? null);
    }
  }
  // Föhn- und Bisedruck (Prognose) und beide Wettermodelle je Gebiet, für das Lernen (lib/learn.js)
  const at = (sr, k, t) => { const i = sr?.t?.indexOf(t) ?? -1; return i >= 0 && isNum(sr[k]?.[i]) ? sr[k][i] : null; };
  const g = raw.grad || {};
  const upR = db.prepare(`INSERT INTO reg_fc(target,lead,fdp,bdp) VALUES(?,?,?,?) ON CONFLICT(target) DO UPDATE SET lead=excluded.lead, fdp=excluded.fdp, bdp=excluded.bdp WHERE abs(excluded.lead - 3) < abs(reg_fc.lead - 3)`);
  const upM = db.prepare(`INSERT INTO model_fc(area,target,lead,ig,eg,iw,ew) VALUES(?,?,?,?,?,?,?) ON CONFLICT(area,target) DO UPDATE SET lead=excluded.lead, ig=excluded.ig, eg=excluded.eg, iw=excluded.iw, ew=excluded.ew WHERE abs(excluded.lead - 3) < abs(model_fc.lead - 3)`);
  for (let k = 0; k < 6; k++) {
    const target = h0 + k * 3600000, lead = (target - now) / 3600000, tIso = new Date(target).toISOString();
    if (lead < 1) continue;
    const lug = at(g.LUG, 'pressure_msl', target), klo = at(g.KLO, 'pressure_msl', target), gve = at(g.GVE, 'pressure_msl', target);
    const fdp = isNum(lug) && isNum(klo) ? Math.round((lug - klo) * 10) / 10 : null, bdp = isNum(klo) && isNum(gve) ? Math.round((klo - gve) * 10) / 10 : null;
    if (isNum(fdp) || isNum(bdp)) upR.run(tIso, lead, fdp, bdp);
    for (const [area, a] of Object.entries(raw.areas || {})) {
      const ig = at(a.sea, 'wind_gusts_10m', target), eg = at(a.ecmwf, 'wind_gusts_10m', target);
      if (isNum(ig) && isNum(eg)) upM.run(area, tIso, lead, ig, eg, at(a.sea, 'wind_speed_10m', target), at(a.ecmwf, 'wind_speed_10m', target));
    }
  }
}

/* ------------------------------------------------------------------ Wetter-KI (lib/ki*.js), versteckt, Score unverändert
 * 1. Archiv: Prognosen von MeteoSchweiz direkt an Stationen und Startplätzen dauerhaft speichern (lizenzfreie Lerndaten),
 *    7 bis 20 Uhr. Die Plätze des SHV fehlen bewusst: dort misst niemand, und sie wären drei Viertel der Datenmenge.
 *    Ausschalten mit AFC_KI_ARCHIV=0. Wird nie gelöscht (rund 1 MB pro Tag).
 * 2. Mitlaufen: Mit lib/ki-modell.json (gelernt auf dem Mac, tools/ki/) rechnet AFC an den Stationen die KI mit und
 *    vergleicht täglich mit der Messung (kiStatus). Die KI ändert nichts in der App, bis Lars sie freigibt.
 */
const KI_ARCHIV_ON = process.env.AFC_KI_ARCHIV !== '0';
const KI_MODELL = (() => { try { return JSON.parse(readFileSync(path.join(ROOT, 'lib', 'ki-modell.json'), 'utf8')); } catch { return null; } })();
const kiOrte = new Map();
function kiOrt(key, p) {
  if (kiOrte.has(key)) return kiOrte.get(key);
  liveElev(p.lat, p.lon);   // lädt das Geländeraster beim ersten Mal
  const o = liveGrid?.elev && isNum(p.lat) && isNum(p.lon) ? ortsMerkmale(liveGrid, p) : null;
  kiOrte.set(key, o);
  return o;
}
/** Höhenwind und Temperatur auf 700 hPa: aus dem nächsten Gebiet (Druckflächen), für Archiv und KI. */
function kiHoehe(raw, code) {
  const m = state.stationList?.[code] || RANKED.find(x => x.id === code);
  if (!m || !raw?.areas) return null;
  let best = null, bd = Infinity;
  for (const a of AREAS) { const pl = raw.areas[a.id]?.pl, d = haversineKm(m.lat, m.lon, a.lat, a.lon); if (pl?.t && d < bd) { bd = d; best = pl; } }
  return best;
}
function kiArchivieren(punkte, grad, hoehe, now = Date.now(), sites = null) {
  if (!KI_ARCHIV_ON || !punkte) return;
  const up = db.prepare(`INSERT INTO ki_archiv(code,target,lc,lead,w,g,d,t2,sw,cl,fdp,bdp,t700,w850) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(code,target,lc) DO UPDATE SET lead=excluded.lead, w=excluded.w, g=excluded.g, d=excluded.d, t2=excluded.t2, sw=excluded.sw, cl=excluded.cl, fdp=excluded.fdp, bdp=excluded.bdp, t700=coalesce(excluded.t700, ki_archiv.t700), w850=coalesce(excluded.w850, ki_archiv.w850)
    WHERE abs(excluded.lead - excluded.lc) < abs(ki_archiv.lead - ki_archiv.lc)`);
  const alle = { ...punkte, ...Object.fromEntries(Object.entries(sites || {}).map(([id, s]) => ['site:' + id, s])) };
  const rows = archivZeilen(alle, grad, c => hoehe?.(c.replace(/^site:/, '')), now);
  db.exec('BEGIN');
  try { for (const r of rows) up.run(...r); db.exec('COMMIT'); }
  catch (e) { try { db.exec('ROLLBACK'); } catch { /* schon zu */ } console.warn('KI-Archiv', errMsg(e)); }
}
/** Zonen der ganzen Schweiz: Messstationen ('s:CODE') aus dem Platzwetter von MeteoSchweiz direkt. */
function kiArchivZonen(w, now = Date.now()) {
  if (!w?.byId) return;
  const punkte = {}, grad = {};
  for (const [id, s] of Object.entries(w.byId)) {
    if (id.startsWith('g:')) grad[id.slice(2)] = s;
    else if (id.startsWith('s:')) punkte[id.slice(2)] = s;
  }
  kiArchivieren(punkte, grad, null, now);
}
/** KI an den Stationen mitrechnen, 1 bis 6 Stunden voraus (es bleibt die Prognose am nächsten bei 3 h, wie fc_pred). */
function kiMitlaufen(raw, now = Date.now()) {
  if (!KI_MODELL || !raw?.stations) return;
  const up = db.prepare(`INSERT INTO ki_pred(code,target,lead,lage,w,g,d,hw,hg,kw,kg,kd,kgw) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(code,target) DO UPDATE SET lead=excluded.lead, lage=excluded.lage, w=excluded.w, g=excluded.g, d=excluded.d, hw=excluded.hw, hg=excluded.hg, kw=excluded.kw, kg=excluded.kg, kd=excluded.kd, kgw=excluded.kgw
    WHERE abs(excluded.lead - 3) < abs(ki_pred.lead - 3)`);
  const h0 = Math.ceil(now / 3600000) * 3600000;
  let learned = null; try { learned = learnedBias(); } catch { /* ohne 30-Tage-Lernen */ }
  db.exec('BEGIN');
  try {
    {
      for (const [code, s] of Object.entries(raw.stations)) {
        const m = state.stationList?.[code], ort = m ? kiOrt('st:' + code, m) : null;
        if (!ort || !s?.t) continue;
        const hs = kiHoehe(raw, code);
        for (let k = 0; k < 6; k++) {
          const ms = h0 + k * 3600000, i = s.t.indexOf(ms), lead = (ms - now) / 3600000;
          if (i < 0 || lead < 1) continue;
          const j = hs?.t ? hs.t.indexOf(ms) : -1;
          const lage = { ...druckBei(raw.grad, ms), t700: j >= 0 ? hs.temperature_700hPa?.[j] ?? null : null, w850: j >= 0 ? hs.wind_speed_850hPa?.[j] ?? null : null };
          const r = kiStunde(KI_MODELL, s, i, ort, lage, ms);
          if (!r) continue;
          const h = heuteAnwenden(r.basis, learned?.[code], { alt: m.alt, hour: zurichParts(ms).hour });
          up.run(code, new Date(ms).toISOString(), lead, r.lage, r.basis.w, r.basis.g, r.basis.d, h.w, h.g, r.ki.w, r.ki.g, r.ki.d, r.ki.gWarn);
        }
      }
    }
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch { /* schon zu */ } console.warn('KI', errMsg(e)); }
}
/** Täglicher Vergleich der KI mit der Messung, letzte 30 Tage (Admin und /status.json). */
function kiStatus() {
  if (state.kiSum && Date.now() - state.kiSumAt < 10 * 60000) return state.kiSum;
  const archiv = dbGet('SELECT count(*) n, min(target) von FROM ki_archiv');
  if (!KI_MODELL) { state.kiSum = { modell: null, urteil: 'kein Modell', archiv }; state.kiSumAt = Date.now(); return state.kiSum; }
  const since = new Date(Date.now() - 30 * 86400000).toISOString();
  // Gemessen wird die ganze Stunde vor der Prognosezeit, wie beim Lernen: höchste Böe und mittlerer Wind aus den
  // 10-Minuten-Werten (mindestens 5 von 6), nicht nur der letzte Wert zur vollen Stunde
  const rows = dbAll(`SELECT k.*, avg(o.wind) ow, max(o.gust) og, max(CASE WHEN o.time=k.target THEN o.dir END) od, r.odp, r.obdp
    FROM ki_pred k JOIN observations o ON o.code=k.code AND o.time>strftime('%Y-%m-%dT%H:%M:%fZ', k.target, '-1 hour') AND o.time<=k.target
    LEFT JOIN reg_obs r ON r.time=k.target WHERE k.target>=? GROUP BY k.code, k.target HAVING count(o.wind)>=5 AND count(o.gust)>=5`, [since]).filter(r => { const h = zurichParts(Date.parse(r.target)).hour; return h >= 7 && h <= 20; });
  state.kiSum = { modell: { art: KI_MODELL.art, quelle: KI_MODELL.modell, gelernt: KI_MODELL.gelernt, pruefung: KI_MODELL.pruefung?.urteil ?? null }, archiv, ...kiVergleich(rows, { dayOf: ms => zurichDay(ms) }) };
  state.kiSumAt = Date.now();
  return state.kiSum;
}

/** Prognosegüte je Station (Prognose 3 h voraus gegen Messung, letzte 7 Tage). */
function qualitySummary() {
  if (state.quality && Date.now() - state.qualityAt < 10 * 60000) return state.quality;
  const since = new Date(Date.now() - 7 * 86400000).toISOString();
  const rows = dbAll('SELECT p.code, p.wind pw, p.gust pg, p.dir pd, p.temp pt, o.wind ow, o.gust og, o.dir od, o.temp ot FROM fc_pred p JOIN observations o ON o.code=p.code AND o.time=p.target WHERE p.target>=?', [since]);
  const by = {};
  for (const r of rows) (by[r.code] ??= []).push(r);
  const out = [];
  for (const [code, rs] of Object.entries(by)) {
    const d = (a, b) => rs.filter(r => isNum(r[a]) && isNum(r[b])).map(r => r[a] - r[b]);
    const mae = a => (a.length ? a.reduce((p, c) => p + Math.abs(c), 0) / a.length : null);
    const wind = d('ow', 'pw');
    const dirs = rs.filter(r => isNum(r.od) && isNum(r.pd) && (r.ow ?? 0) >= 8).map(r => windDiff(r.od, r.pd));
    out.push({
      code, name: state.stationList[code]?.name || code, n: rs.length,
      windMae: mae(wind), windBias: wind.length ? mean(wind) : null, gustMae: mae(d('og', 'pg')), tempMae: mae(d('ot', 'pt')),
      dirMae: dirs.length ? mean(dirs) : null
    });
  }
  out.sort((a, b) => b.n - a.n);
  state.quality = { horizonH: 3, days: 7, stations: out };
  state.qualityAt = Date.now();
  return state.quality;
}

/**
 * Selbst nachkalibrieren aus Messwerten (lib/learn.js stationLearn): Prognose 3 h voraus gegen Messung, letzte 30 Tage,
 * je Station insgesamt und je Tageszeit und Windrichtung, nur was sich Tag für Tag bewährt hätte.
 */
function learnedBias() {
  if (state.learned && Date.now() - state.learnedAt < 3600000) return state.learned;
  const since = new Date(Date.now() - STATION_DAYS * 86400000).toISOString();
  const rows = dbAll(`SELECT p.code, p.target, p.wind pw, p.gust pg, p.dir pd, o.wind ow, ${boeDerStunde('p.code', 'p.target')} og FROM fc_pred p JOIN observations o ON o.code=p.code AND o.time=p.target WHERE p.target>=?`, [since])
    .map(r => { const ms = Date.parse(r.target); return { ...r, ms, hour: zurichParts(ms).hour }; });
  state.learned = stationLearn(rows);
  state.learnedAt = Date.now();
  return state.learned;
}
/** Föhn und Bise nachschärfen (lib/learn.js pressureLearn): Prognose gegen Messung, letzte 90 Tage. */
function pressureLearned() {
  if (state.pressure && Date.now() - state.pressureAt < 3600000) return state.pressure;
  const since = new Date(Date.now() - PRESSURE_DAYS * 86400000).toISOString();
  const rows = dbAll('SELECT f.target, f.fdp, f.bdp, o.odp, o.obdp, o.foehn foehnObs, o.bise biseObs FROM reg_fc f JOIN reg_obs o ON o.time=f.target WHERE f.target>=?', [since])
    .map(r => ({ ...r, ms: Date.parse(r.target) }));
  state.pressure = pressureLearn(rows); state.pressureAt = Date.now();
  return state.pressure;
}
/**
 * Nachlernen aus den letzten 90 Tagen (lib/backfill.js): Druckprognose aus dem Archiv von Open-Meteo und
 * stündliche Messungen der MeteoSchweiz füllen reg_fc und reg_obs dort, wo AFC selber noch nichts gesammelt hat.
 * Läuft nach dem Start und danach höchstens alle 3 Tage (rund 25 Open-Meteo-Aufrufe und 12 Messdateien).
 */
const BACKFILL_ON = process.env.AFC_BACKFILL ? process.env.AFC_BACKFILL === '1' : !process.env.AFC_OPENMETEO_URL;
const HIST_URL = () => (process.env.AFC_HISTORY_URL || process.env.AFC_OPENMETEO_URL || 'https://historical-forecast-api.open-meteo.com').replace(/\/$/, '');
const backfillInfo = () => { try { return JSON.parse(kvGet('backfill-regional') || 'null'); } catch { return null; } };
async function backfillRegional(force = false) {
  const prev = backfillInfo();
  if (!force && prev?.ok && Date.now() - Date.parse(prev.at) < 3 * 86400000) return prev;
  const smn = (process.env.AFC_SMN_URL || 'https://data.geo.admin.ch').replace(/\/$/, '');
  const r = await fetchRegionalHistory({ smn, hist: HIST_URL(), days: PRESSURE_DAYS });
  const upF = db.prepare('INSERT INTO reg_fc(target,lead,fdp,bdp) VALUES(?,?,?,?) ON CONFLICT(target) DO NOTHING');
  const upO = db.prepare('INSERT INTO reg_obs(time,odp,obdp,foehn,bise) VALUES(?,?,?,?,?) ON CONFLICT(time) DO NOTHING');
  let nf = 0, no = 0;
  for (const x of r.fc) nf += Number(upF.run(x.time, 0, x.fdp, x.bdp).changes);
  for (const x of r.obs) no += Number(upO.run(x.time, x.odp, x.obdp, x.foehn, x.bise).changes);
  const info = { at: nowIso(), ok: r.fc.length > 0 && r.obs.length > 0, days: PRESSURE_DAYS, fc: r.fc.length, obs: r.obs.length, added: nf + no,
    bise: eventDays(r.obs, 'bise'), foehn: eventDays(r.obs, 'foehn'), missing: r.missing, error: r.gradError };
  kvSet('backfill-regional', JSON.stringify(info));
  state.pressureAt = 0; invalidate();
  console.log(`Nachlernen: ${r.fc.length} Prognose- und ${r.obs.length} Messstunden, Bise an ${info.bise.length}, Föhn an ${info.foehn.length} Tagen${r.missing.length ? `, ohne ${r.missing.join(' ')}` : ''}${r.gradError ? `, Druckprognose: ${r.gradError}` : ''}`);
  return info;
}
/** Welches Wettermodell lag je Gebiet besser (lib/learn.js modelLearn), gegen die nächste Messstation. */
function modelLearned() {
  if (state.models && Date.now() - state.modelsAt < 3600000) return state.models;
  const near = {};
  for (const a of AREAS) {
    const st = Object.entries(state.stationList).filter(([, m]) => isNum(m.lat)).map(([code, m]) => ({ code, d: haversineKm(a.lat, a.lon, m.lat, m.lon) })).filter(x => x.d <= 15).sort((x, y) => x.d - y.d)[0];
    if (st) near[a.id] = st.code;
  }
  const since = new Date(Date.now() - STATION_DAYS * 86400000).toISOString(), rows = [];
  for (const [area, code] of Object.entries(near)) {
    for (const r of dbAll(`SELECT m.target, m.ig, m.eg, ${boeDerStunde('o.code', 'm.target')} og FROM model_fc m JOIN observations o ON o.code=? AND o.time=m.target WHERE m.area=? AND m.target>=?`, [code, area, since])) rows.push({ ...r, area, code, ms: Date.parse(r.target) });
  }
  state.models = modelLearn(rows); state.modelsAt = Date.now();
  return state.models;
}
const modelLearnedList = () => Object.entries(modelLearned()).map(([id, m]) => ({ id, name: AREAS.find(a => a.id === id)?.name || id, ...m, station: state.stationList[m.station]?.name || m.station }));
/** Was die Selbstprüfung erlaubt: alles, nur das Einfache, oder nichts. */
function learnedForModel() {
  const g = learnGuard();
  if (g.off || g.mode === 'off') return null;
  return g.mode === 'simple' ? simplifyLearned(learnedBias()) : learnedBias();
}

/* ------------------------------------------------------------------ Modell & Antwort-Cache */
function invalidate() { state.version++; state.payloads.clear(); }

/** Tagesplan aus einer Prognose rechnen. Beide Quellen gehen durch genau dieselben Regeln. */
function modelFor(raw, now = Date.now()) {
  return new PlanModel({
    now, raw, obs: state.obs, stationMeta: state.stationList, regional: state.regional, trend: state.trend, learned: learnedForModel(), pressureLearn: learnGuard().mode === 'off' || learnGuard().off ? null : pressureLearned(), modelLearn: ['off', 'simple'].includes(learnGuard().mode) || learnGuard().off ? null : modelLearned(),
    thermLearn: thermalLearned(),
    ens: (e => (e ? { ...e, check: ensCheck() } : null))(variantenFuer(raw, now)),
    fog: fogNow(raw),
    feedbackByLevel: siteFeedbackByLevel(feedbackRecords()),
    sites: SITES, fetchedAt: raw.fetchedAt,
    ncBlend: NC_BLEND, siteLearned: SITE_LEARN_ON ? siteLearnStatus().learned : null,
    wn: process.env.AFC_WN === '0' ? null : (lat, lon, dir) => WN.at(ROOT, lat, lon, dir)   // Geländemodell: nur Lee-Hinweis am Startplatz, ändert den Score nicht
  });
}
function currentModel() {
  const now = Date.now();
  const raw = scoreRaw(now);
  if (!raw) return null;
  if (!state.model || state.model.ver !== state.version || now - state.modelAt > 5 * 60000) {
    state.model = modelFor(raw, now);
    state.model.ver = state.version;
    state.modelAt = now;
    state.payloads.clear();
  }
  return state.model;
}

/** Aktuelle Messwerte je Station. withMap: auch die reinen Kartenstationen (map: true), die das Modell nicht nutzt. */
function stationsPayload(withMap = false) {
  const out = [];
  const metas = withMap ? [...Object.entries(state.stationList), ...Object.entries(state.mapStations || {}).filter(([c]) => !state.stationList[c])] : Object.entries(state.stationList);
  for (const [code, m] of metas) {
    const o = state.obs[code];
    if (!o) continue;
    const age = Math.round((Date.now() - Date.parse(o.time)) / 60000);
    if (age > 180) continue;
    out.push({ code, name: m.name, lat: m.lat, lon: m.lon, alt: m.alt, wind: o.wind, gust: o.gust, dir: o.dir, temp: o.temp, age, time: o.time, ...(m.map ? { map: true } : {}) });
  }
  // Die bisherigen Stationen im Berner Oberland stehen auch auf den Messkarten, alle anderen nur auf der Karte ihrer Region
  for (const [code, m] of Object.entries(state.slfStations)) {
    const nurKarte = !SLF_STATIONS[code];
    if (nurKarte && !withMap) continue;
    const o = state.slf[code], age = o ? Math.round((Date.now() - Date.parse(o.time)) / 60000) : Infinity;
    if (age <= 180) out.push({ code, name: m.name, lat: m.lat, lon: m.lon, alt: m.alt, wind: o.wind, gust: o.gust, dir: o.dir, temp: o.temp, age, time: o.time, src: 'SLF', maxAge: SLF_MAX_AGE, ...(nurKarte ? { map: true } : {}) });
  }
  return out;
}
/** Verlauf einer Station (letzte Stunden, alle 10 Minuten) für das Kärtchen auf der Karte. */
function stationHistory(code, hours = 3) {
  const slf = !!state.slfStations[code];
  if (!slf && !state.stationList[code] && !state.mapStations?.[code]) return null;
  const since = new Date(Date.now() - hours * 3600000).toISOString();
  return dbAll(`SELECT time, wind, gust, dir FROM ${slf ? 'slf_obs' : 'observations'} WHERE code=? AND time>=? ORDER BY time`, [code, since]).map(r => ({ t: r.time, w: r.wind, g: r.gust, d: r.dir }));
}

/** Feiner Bodenwind aus ICON-CH1 (rund 1 km, km/h ganzzahlig) für eine Stunde, sonst null. Die Karte nimmt ihn statt des groben Rasters. */
function ichFine(ms, heat = false) {
  const w = state.ich?.wind10;
  if (!w?.t?.length) return null;
  const i = w.t.findIndex(t => Math.abs(t - ms) <= 30 * 60000);
  if (i < 0) return null;
  const r = a => a.map(x => (x == null ? null : Math.round(x)));
  return { grid: w.grid, u: r(w.u[i]), v: r(w.v[i]), ...(heat && w.shf?.[i] ? { shf: w.shf[i] } : {}), src: 'ICON-CH1' };
}
/** Feiner Bodenwind einer Region: Berner Oberland aus dem Abruf mit den Thermiksäulen, sonst (oder als Ersatz) aus lib/feinfeld.js. */
const feinAt = (r, ms, heat = false) => (r.id === START_REGION && ichFine(ms, heat)) || feinWind(state.fein, r, ms, heat);
function packJson(obj) {
  const body = Buffer.from(JSON.stringify(obj));
  return { body, gz: zlib.gzipSync(body), etag: '"' + crypto.createHash('sha1').update(body).digest('base64url').slice(0, 20) + '"' };
}

/** 13.1 Statusmeldung des Admins an alle Piloten (kv 'statusmeldung'), läuft von selbst ab. */
function currentNotice(now = Date.now()) { try { return activeNotice(JSON.parse(kvGet('statusmeldung') || 'null'), now); } catch { return null; } }
function currentStatus(now = Date.now()) {
  const t = dbGet('SELECT MAX(time) t FROM observations')?.t;
  let notice = null; try { notice = JSON.parse(kvGet('statusmeldung') || 'null'); } catch {}
  return statusSummary({ problems: healthProblems(now), version: SERVER_VERSION, staging: STAGING, now, notice,
    fcAgeMin: scoreRaw(now) ? Math.round((now - scoreRaw(now).fetchedAt) / 60000) : null, obsAgeMin: t ? Math.round((now - Date.parse(t)) / 60000) : null });
}
function planResponse(levelId) {
  const key = 'plan:' + (typeof levelId === 'object' ? levelId.id : levelId);
  let p = state.payloads.get(key);
  if (p) return p;
  const model = currentModel();
  if (!model?.ok) return null;
  const payload = model.planPayload(levelId);
  payload.version = SERVER_VERSION;
  payload.sources = quellenStand();
  payload.stations = stationsPayload(true);
  payload.quality = qualitySummary();
  payload.siteCount = RANKED.length;
  payload.regionen = regionenListe().map(r => ({ ...r, stand: regionStand(r.id) }));
  payload.notice = currentNotice();
  if (STAGING) payload.staging = true;
  p = packJson(payload);
  state.payloads.set(key, p);
  return p;
}
function siteResponse(id, levelId) {
  const key = `site:${id}:${typeof levelId === 'object' ? levelId.id : levelId}`;
  let p = state.payloads.get(key);
  if (p) return p;
  const model = currentModel();
  const d = model?.siteDetail(id, levelId);
  if (!d) return null;
  p = packJson(d);
  state.payloads.set(key, p);
  return p;
}

/* ------------------------------------------------------------------ HTTP-Hilfen */
const clientIp = req => {
  const xf = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
  if (TRUSTED_HOPS > 0 && xf.length) return xf[Math.max(0, xf.length - TRUSTED_HOPS)];
  return req.socket.remoteAddress || 'anon';
};
const buckets = new Map();
function limited(req, kind, limit) {
  const key = kind + ':' + clientIp(req), now = Date.now();
  let v = buckets.get(key);
  if (!v || now - v.start > 60000) v = { start: now, n: 0 };
  v.n++; buckets.set(key, v);
  return v.n > limit;
}
setInterval(() => { const n = Date.now(); for (const [k, v] of buckets) if (n - v.start > 120000) buckets.delete(k); }, 5 * 60000).unref();

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data: blob: https://wmts.geo.admin.ch https://*.tile.openstreetmap.org" + (SRC.kk7 ? " https://thermal.kk7.ch" : ""),
  "connect-src 'self' https://s3.amazonaws.com/elevation-tiles-prod/ https://api3.geo.admin.ch https://wmts.geo.admin.ch", "worker-src 'self'", "manifest-src 'self'", "object-src 'none'", "base-uri 'self'", "frame-ancestors 'self'", "form-action 'self'"
].join('; ');
const SEC = { ...(HOSTED ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}), ...(STAGING ? { 'X-Robots-Tag': 'noindex, nofollow' } : {}), 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'SAMEORIGIN', 'Permissions-Policy': 'geolocation=(self), camera=(), microphone=()' };
const corsHeaders = req => {
  if (!CORS_ORIGIN) return {};
  const o = req.headers.origin;
  if (CORS_ORIGIN === '*') return { 'Access-Control-Allow-Origin': '*' };
  return o === CORS_ORIGIN ? { 'Access-Control-Allow-Origin': o, Vary: 'Origin' } : {};
};

/* ------------------------------------------------------------------ Regenradar und Webcam-Bilder */
const camCache = makeCache(60);
let radarSvc = null;
const RADAR = () => (radarSvc ??= makeRadar());
let gewitterSvc = null;
const GEWITTER = () => (gewitterSvc ??= makeGewitter({ radar: RADAR(), get: httpGet, grid: RADAR_GRID }));
async function fetchImage(url, maxBytes, { cam = false } = {}) {
  const r = await fetch(url, { signal: AbortSignal.timeout(12000), redirect: 'follow', headers: { 'User-Agent': 'AFC (persoenliche Flugwetter-App)' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  if (cam && r.url && !camUrlOk(r.url)) throw new Error('Weiterleitung ins lokale Netz');
  const type = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!/^image\/(png|jpeg|jpg|webp|gif)$/.test(type)) { const e = new Error('kein Bild'); e.notImage = true; throw e; }
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > maxBytes) throw new Error('Bild zu gross');
  return { type, buf, modified: r.headers.get('last-modified') };
}
async function mediaRoute(req, res, p, u) {
  const img = (code, o, maxAge) => { res.writeHead(code, { 'Content-Type': o.type, 'Content-Length': o.buf.length, 'Cache-Control': `private, max-age=${maxAge}`, 'X-Content-Type-Options': 'nosniff', ...(o.at ? { 'X-AFC-Image-Time': o.at } : {}) }); res.end(o.buf); };
  try {
    if (p.startsWith('/api/radar') && !SRC.radar) return sendJson(req, res, 410, { error: 'Regenradar in dieser Version ausgeschaltet', off: true });
    if (p === '/api/camimg' && !SRC.camImg) return sendJson(req, res, 410, { error: 'Webcam-Bilder in dieser Version nur als Link', off: true });
    if (p === '/api/sat') {
      // Satellit «Wolken jetzt» (EUMETSAT): Zeiten des letzten Tageslichtbilds und der passenden Wolkenmaske
      const r = regionOf(u);
      if (!r) return sendJson(req, res, 400, { error: 'Region unbekannt' });
      const si = await SAT(r).info();
      const iso = t => new Date(t).toISOString();
      return sendJson(req, res, 200, { ok: true, vis: iso(si.vis), clm: iso(si.clm), day: si.day, frames: (si.frames || []).map(f => ({ vis: iso(f.vis), clm: iso(f.clm) })), source: SAT_SOURCE });
    }
    const wm = p.match(/^\/api\/sat\/wolken\/(\d{12})-(\d{12})\.png$/);
    if (wm) {
      // Ein kleines Wolkenbild für Panorama, Karte und 3D (statt drei grosser Bilder), siehe composeClouds in lib/sat.js
      const ts = s => Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12));
      const tv = ts(wm[1]), tc = ts(wm[2]), ok = t => t > Date.now() - 3 * 86400000 && t < Date.now() + 3600000 && !(t % (5 * 60000));
      if (!ok(tv) || !ok(tc)) return sendJson(req, res, 400, { error: 'Zeit ungültig' });
      const r = regionOf(u);
      if (!r) return sendJson(req, res, 400, { error: 'Region unbekannt' });
      return img(200, { type: 'image/png', buf: await SAT(r).clouds(tv, tc) }, 86400);
    }
    const sm = p.match(/^\/api\/sat\/(vis|clm|snow)\/(\d{12})\.png$/);
    if (sm) {
      const s = sm[2], t = Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12));
      if (!(t > Date.now() - 3 * 86400000 && t < Date.now() + 3600000) || t % (5 * 60000)) return sendJson(req, res, 400, { error: 'Zeit ungültig' });
      const r = regionOf(u);
      if (!r) return sendJson(req, res, 400, { error: 'Region unbekannt' });
      const buf = await SAT(r).image(sm[1], t);
      return img(200, { type: 'image/png', buf }, 86400);
    }
    if (p === '/api/radar') {
      // Regenradar MeteoSchweiz: Bildzeiten (Sekunden, alle 10 Minuten, 2 Stunden zurück)
      const ri = await RADAR().info();
      return sendJson(req, res, 200, { ok: !!ri.frames.length, frames: ri.frames.map(f => f.time), source: RADAR_SOURCE, maxZoom: 10 });
    }
    if (p === '/api/gewitter') {
      // Gewitter jetzt: Zellen (Radar MeteoSchweiz) und Blitze (EUMETSAT Lightning Imager), mit Zugrichtung.
      // Mit lat/lon zusätzlich das nächste Gewitter zu diesem Ort (Abstand, Richtung, kommt es näher) und ein Satz dazu.
      const g = await GEWITTER().current();
      const lat = Number(u.searchParams.get('lat')), lon = Number(u.searchParams.get('lon'));
      const near = lat > 44 && lat < 49.5 && lon > 4 && lon < 12.5 ? stormNear(g.storms, lat, lon) : null;
      return sendJson(req, res, 200, { ok: true, ...g, near, text: stormText(near), level: stormLevelNow(near) });
    }
    if (p === '/api/radar/near') {
      // Regen in der Nähe: direkt aus dem 1-km-Raster (jetzt und vor 20 Minuten)
      const lat = Number(u.searchParams.get('lat')), lon = Number(u.searchParams.get('lon')), r = Math.min(60, Math.max(5, Number(u.searchParams.get('r')) || 30));
      if (!(lat > 44 && lat < 49 && lon > 4 && lon < 12)) return sendJson(req, res, 400, { error: 'Ort ausserhalb des Radars' });
      const { frames } = await RADAR().info();
      const now = await RADAR().near(lat, lon, r, frames.at(-1).time);
      const before = frames.length >= 3 ? await RADAR().near(lat, lon, r, frames.at(-3).time).catch(() => null) : null;
      return sendJson(req, res, 200, { ok: true, ts: frames.at(-1).time, radiusKm: r, now, before, source: RADAR_SOURCE });
    }
    const m = p.match(/^\/api\/radar\/(\d{9,11})\/(\d{1,2})\/(\d{1,4})\/(\d{1,4})\.png$/);
    if (m) {
      const [ts, z, x, y] = m.slice(1).map(Number);
      if (!radarTileOk(z, x, y)) return sendJson(req, res, 400, { error: 'Kachel ungültig' });
      try {
        return img(200, { type: 'image/png', buf: await RADAR().tile(ts, z, x, y) }, 600);
      } catch (e) {
        if (e.code === 404) return sendJson(req, res, 404, { error: e.message });
        throw e;
      }
    }
    if (p === '/api/camimg') {
      const url = camUrlOk(u.searchParams.get('u'));
      if (!url) return sendJson(req, res, 400, { error: 'Adresse ungültig (nur https, kein lokales Netz)' });
      const hit = camCache.get(url);
      if (hit) return img(200, hit, 60);
      const o = await fetchImage(url, 4000000, { cam: true });
      o.at = o.modified ? new Date(o.modified).toISOString() : new Date().toISOString();
      camCache.set(url, o, 2 * 60000);
      return img(200, o, 60);
    }
    return sendJson(req, res, 404, { error: 'unbekannt' });
  } catch (e) {
    return sendJson(req, res, e.notImage ? 415 : 502, { error: e.notImage ? 'Die Adresse liefert kein Bild' : 'nicht erreichbar: ' + String(e.message || e).slice(0, 80) });
  }
}

/* ------------------------------------------------------------------ Live-Piloten (OGN): wer fliegt, wie es steigt (lib/live.js) */
// Geholt wird nur, wenn jemand die App offen hat, höchstens alle 20 Sekunden, für die ganze Schweiz. Die App fragt nach ihrer Region.
const OGN_URL = () => process.env.AFC_OGN_URL ?? 'https://live.glidernet.org/lxml.php';
// Satellitenbilder je Region; im Speicher bleiben die drei zuletzt gebrauchten Regionen
const satInst = new Map(), SAT = r => { const s = satInst.get(r.id) || createSat(gitterVon(r)); satInst.delete(r.id); satInst.set(r.id, s); while (satInst.size > 3) satInst.delete(satInst.keys().next().value); return s; };
let liveGrid; const liveElev = (lat, lon) => { try { liveGrid ??= readGrid(readFileSync(path.join(ROOT, 'lib/terrain-grid.bin'))); return elevAt(liveGrid, lat, lon); } catch { liveGrid = { nx: 0, ny: 0 }; return null; } };
const liveTrack = makeTracker(liveElev);
let liveAt = 0, liveOkAt = 0, liveReq = null, liveErr = null;
async function liveData(r = null) {
  if (!OGN_URL()) return { ok: false, off: true };
  if (Date.now() - liveAt >= 20000) {
    liveReq ??= (async () => {
      liveAt = Date.now();
      try {
        const r = await fetch(`${OGN_URL()}?a=0&b=47.9&c=45.75&d=10.55&e=5.9&z=2`, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'AFC Flugwetter' } });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        liveTrack.update(parseLive(await r.text()));
        liveOkAt = Date.now(); liveErr = null;
      } catch (e) { liveErr = String(e.message || e).slice(0, 80); }
    })().finally(() => { liveReq = null; });
    await liveReq;
  }
  if (!liveOkAt || Date.now() - liveOkAt > 5 * 60000) return { ok: false, error: 'Live-Daten nicht erreichbar' };
  return { ok: true, at: new Date(liveOkAt).toISOString(), source: 'Open Glider Network (glidernet.org)', ...liveTrack.snapshot(SITES, Date.now(), r ? gitterVon(r) : null) };
}

function sendJson(req, res, code, obj) {
  const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SEC, ...corsHeaders(req) });
  res.end(b);
}
function sendPacked(req, res, p, code = 200) {
  const h = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache', ETag: p.etag, Vary: 'Accept-Encoding', ...SEC, ...corsHeaders(req) };
  if (req.headers['if-none-match'] === p.etag) { res.writeHead(304, h); return res.end(); }
  const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  if (gz) h['Content-Encoding'] = 'gzip';
  const b = gz ? p.gz : p.body;
  h['Content-Length'] = b.length;
  res.writeHead(code, h);
  res.end(b);
}
async function readBody(req, max = MAX_BODY) {
  let s = '';
  for await (const c of req) { s += c; if (Buffer.byteLength(s) > max) throw Object.assign(new Error('payload too large'), { code: 413 }); }
  if (!s) return {};
  try { const j = JSON.parse(s); if (!j || typeof j !== 'object' || Array.isArray(j)) throw 0; return j; }
  catch { throw Object.assign(new Error('invalid json'), { code: 400 }); }
}
/** Rohdaten lesen (IGC). Zu gross: den Rest noch lesen, sonst reisst die Verbindung ab, bevor die Antwort 413 ankommt. */
async function readRaw(req, max) {
  const parts = []; let n = 0;
  for await (const c of req) { n += c.length; if (n <= max) parts.push(c); else if (n > max * 4) break; }
  if (n > max) throw Object.assign(new Error('zu gross'), { code: 413 });
  return Buffer.concat(parts);
}
const IGC_MAX = 5 * 1024 * 1024, IGC_B = /^B\d{13}[NS]\d{8}[EW][AV]/m;
const hashClient = v => crypto.createHash('sha256').update(String(v || 'anonymous')).digest('hex').slice(0, 32);
const clientId = req => {
  const v = String(req.headers['x-afc-client'] || '');
  return /^[\w-]{8,64}$/.test(v) ? v : null;
};
const cleanText = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);

/* ------------------------------------------------------------------ Konten: Anmeldung, Profil, Admin */
const areaIdSet = new Set(AREAS.map(a => a.id));
const loginFails = new Map();   // E-Mail -> [Zeitpunkte], gegen Passwort-Raten
function loginBlocked(email) {
  const now = Date.now(), l = (loginFails.get(email) || []).filter(t => now - t < 15 * 60000);
  loginFails.set(email, l);
  return l.length >= 8;
}
// Gruppenlink (kind 'group'): ein Link für mehrere Personen, zählt mit (uses von max_uses)
if (!dbAll('PRAGMA table_info(invites)').some(c => c.name === 'max_uses')) db.exec('ALTER TABLE invites ADD COLUMN max_uses INTEGER; ALTER TABLE invites ADD COLUMN uses INTEGER NOT NULL DEFAULT 0;');
if (!dbAll('PRAGMA table_info(users)').some(c => c.name === 'invited_via')) db.exec('ALTER TABLE users ADD COLUMN invited_via TEXT;');
// Zweiter Faktor (Authenticator-App) und Notfall-Codes; das Geheimnis liegt nur verschlüsselt in der Datenbank
if (!dbAll('PRAGMA table_info(users)').some(c => c.name === 'totp')) db.exec('ALTER TABLE users ADD COLUMN totp TEXT; ALTER TABLE users ADD COLUMN totp_step INTEGER NOT NULL DEFAULT -1; ALTER TABLE users ADD COLUMN totp_pending TEXT; ALTER TABLE users ADD COLUMN recovery TEXT;');
let secretKey = null;
const SECRET_KEY = () => (secretKey ||= loadKey(process.env.AFC_SECRET_KEY, path.join(dataDir, 'geheim.key'), fsc));
// Admin-Konto im Internet nur mit zweitem Faktor (abschaltbar mit AFC_ADMIN_2FA=0, z. B. auf dem eigenen Mac)
const ADMIN_2FA = process.env.AFC_ADMIN_2FA ? process.env.AFC_ADMIN_2FA === '1' : HOSTED;
const has2fa = u => !!u?.totp;
const pendingLogins = new Map();   // Ticket -> { uid, until, tries } für den zweiten Schritt der Anmeldung
setInterval(() => { const n = Date.now(); for (const [k, v] of pendingLogins) if (v.until < n) pendingLogins.delete(k); }, 60000).unref();
const sessionId = tokenHashed => String(tokenHashed).slice(0, 12);
// Zustimmung zu Nutzungsbedingungen und Datenschutz: {v, at} – welche Fassung, wann (Beweis bei Streit)
if (!dbAll('PRAGMA table_info(users)').some(c => c.name === 'terms')) db.exec('ALTER TABLE users ADD COLUMN terms TEXT;');
const TERMS_VER = '1.0';   // Fassung der Nutzungsbedingungen (/nutzung); bei jeder wesentlichen Änderung erhöhen, dann nimmt jedes Konto sie neu an
// Wer die aktuelle Fassung noch nicht angenommen hat, muss sie beim nächsten Öffnen annehmen (AFC_TERMS_PROMPT=0 schaltet das ab, z. B. auf dem eigenen Mac).
// Der Admin ist der Anbieter selbst und wird nicht gefragt.
const TERMS_PROMPT = process.env.AFC_TERMS_PROMPT !== '0';
const termsYes = v => v === true || v === 'on' || v === '1';
const termsOf = u => { try { return JSON.parse(u?.terms || 'null'); } catch { return null; } };
const acceptTerms = uid => dbRun('UPDATE users SET terms=? WHERE id=?', [JSON.stringify({ v: TERMS_VER, at: nowIso() }), uid]);
// AFC Go: Hinweis «AFC Go ist kein Fluginstrument» vor der ersten Nutzung, «Verstanden» pro Konto mit Datum
if (!dbAll('PRAGMA table_info(users)').some(c => c.name === 'go_ok')) db.exec('ALTER TABLE users ADD COLUMN go_ok TEXT;');
const GO_OK_VER = '2026-12';   // Fassung des Hinweises; bei einer Änderung erhöhen, dann wird er neu gezeigt
// AFC Go (Flugkarte und Aufzeichnung im Flug) sehen zuerst nur Admins und wer die iPhone-App hat, bis der erste echte
// Testflug geklappt hat (Lars, 19.12.2026). Alle anderen sehen weiter «Flugtag». AFC_GO=1 schaltet es für alle ein.
const GO_ALL = () => process.env.AFC_GO === '1';
const goOkOf = u => { try { const g = JSON.parse(u.go_ok || 'null'); return g?.v === GO_OK_VER ? { v: g.v, at: g.at } : null; } catch { return null; } };
const REF_MAX = 5, REF_DAYS = 30;   // persönlicher Einladungslink jedes Piloten: 5 Kollegen, 30 Tage, dann neu
const GROUP_MAX = 50;
// Flugschul-Modus (12.24, lib/schule.js): Fluglehrer (vom Admin freigeschaltet), Klassen mit Beitrittslink,
// Briefings an die Klasse mit eingefrorenem Schnappschuss, wer es gesehen hat und das Tagesquiz.
db.exec(`CREATE TABLE IF NOT EXISTS teachers (uid TEXT PRIMARY KEY, at TEXT, by_uid TEXT);
CREATE TABLE IF NOT EXISTS classes (id INTEGER PRIMARY KEY, name TEXT NOT NULL, school TEXT, code TEXT UNIQUE NOT NULL, sites TEXT NOT NULL DEFAULT '[]', owner TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS class_members (class_id INTEGER NOT NULL, uid TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'student', joined TEXT NOT NULL, PRIMARY KEY(class_id, uid));
CREATE INDEX IF NOT EXISTS idx_cm_uid ON class_members(uid);
CREATE TABLE IF NOT EXISTS briefs (id INTEGER PRIMARY KEY, class_id INTEGER NOT NULL, uid TEXT NOT NULL, at TEXT NOT NULL, date TEXT NOT NULL, site_id TEXT NOT NULL, data TEXT NOT NULL, remind_at TEXT, remind_n INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_briefs_class ON briefs(class_id, date);
CREATE TABLE IF NOT EXISTS brief_views (brief_id INTEGER NOT NULL, uid TEXT NOT NULL, first_at TEXT NOT NULL, last_at TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 1, quiz TEXT, PRIMARY KEY(brief_id, uid));`);
if (!dbAll('PRAGMA table_info(classes)').some(c => c.name === 'kind')) db.exec("ALTER TABLE classes ADD COLUMN kind TEXT NOT NULL DEFAULT 'school'");
// Eigene Gruppen (Lars 8.12.2026): Beiträge gehören entweder allen (grp NULL) oder einer Gruppe/Klasse
if (!dbAll('PRAGMA table_info(posts)').some(c => c.name === 'grp')) db.exec('ALTER TABLE posts ADD COLUMN grp INTEGER');
const GROUP_MEMBERS_MAX = 100, GROUPS_OWN_MAX = 5;
const isTeacher = u => !!u && (u.role === 'admin' || !!dbGet('SELECT 1 x FROM teachers WHERE uid=?', [u.id]));
const classCode = () => { for (;;) { const c = newCode(8); if (!dbGet('SELECT 1 x FROM classes WHERE code=?', [c])) return c; } };
const classByCode = code => (/^[a-z0-9]{6,20}$/.test(String(code || '')) ? dbGet('SELECT * FROM classes WHERE code=?', [String(code)]) : null);
const memberRole = (classId, uid) => dbGet('SELECT role FROM class_members WHERE class_id=? AND uid=?', [classId, uid])?.role || null;
const studentCount = classId => dbGet("SELECT COUNT(*) n FROM class_members WHERE class_id=? AND role='student'", [classId]).n;
const inviteRow = code => {
  const r = /^[a-z0-9]{6,20}$/.test(String(code || '')) ? dbGet('SELECT * FROM invites WHERE code=?', [code]) : null;
  if (!r || (r.expires && r.expires <= nowIso())) return null;
  if (r.kind === 'group' || r.kind === 'ref') return (r.uses || 0) < (r.max_uses || 0) ? r : null;
  return r.used_by ? null : r;
};
function userStats(uid) {
  const fl = dbAll("SELECT data FROM logbook WHERE uid=? AND kind='flight'", [uid]).map(r => JSON.parse(r.data));
  const st = JSON.parse(dbGet("SELECT data FROM logbook WHERE uid=? AND kind='settings'", [uid])?.data || '{}');
  const min = fl.reduce((t, f) => t + (f.durMin || 0), 0);
  const y = String(new Date().getFullYear());
  const sites = {};
  for (const f of fl) if (f.siteName) sites[f.siteName] = (sites[f.siteName] || 0) + 1;
  const top = Object.entries(sites).sort((a, b) => b[1] - a[1])[0];
  return {
    flights: fl.length + (Number(st.flightsBefore) || 0), logged: fl.length, hours: Math.round((min / 60 + (Number(st.hoursBefore) || 0)) * 10) / 10,
    year: fl.filter(f => f.date?.startsWith(y)).length, last: fl.map(f => f.date).sort().at(-1) || null,
    verdicts: fl.filter(f => f.afcVerdict).length, igc: fl.filter(f => f.track).length, topSite: top ? top[0] : null,
    longest: fl.reduce((m, f) => Math.max(m, f.durMin || 0), 0), farthest: fl.reduce((m, f) => Math.max(m, f.km || 0), 0)
  };
}
/** Pilotentyp heute laut Profil: Stufe, Ausweis, Flugstil, Flächenbelastung (für jeden gespeicherten Flug). */
function pilotSnap(uid) {
  const u = uid ? dbGet('SELECT profile, prefs FROM users WHERE id=?', [uid]) : null;
  if (!u) return null;
  const pr = cleanProfile(JSON.parse(u.profile || '{}')), pf = cleanUserPrefs(JSON.parse(u.prefs || '{}'));
  return cleanPilotSnap({ level: pf.level, license: pr.license, styles: pr.styles, load: wingLoading(pr).load });
}
/** Ein Flug behält den Pilotentyp vom ersten Speichern; was die App mitschickt, zählt nicht. */
function withPilot(uid, id, item) {
  const old = dbGet("SELECT data FROM logbook WHERE uid=? AND kind='flight' AND id=?", [uid, id]);
  item.pilot = (old && JSON.parse(old.data).pilot) || pilotSnap(uid);
  return item;
}
/** Alle Flüge mit Pilotentyp; ältere Flüge ohne Angabe bekommen das heutige Profil ihres Piloten. */
function flightsWithPilot() {
  const snaps = new Map();
  return dbAll("SELECT uid, data FROM logbook WHERE kind='flight'").map(r => {
    const f = JSON.parse(r.data);
    f.uid = r.uid;
    if (!f.pilot) { if (!snaps.has(r.uid)) snaps.set(r.uid, pilotSnap(r.uid)); f.pilot = snaps.get(r.uid); }
    return f;
  });
}
/** Testphase nach Flügen: Fortschritt für alle (uid: eigene Anzahl dazu). */
function testState(uid = null) {
  const flights = dbAll("SELECT uid, data FROM logbook WHERE kind='flight'").map(r => { const f = JSON.parse(r.data); return { uid: r.uid, date: f.date, siteId: f.siteId, afcVerdict: f.afcVerdict, afcFc: f.afcFc }; });
  const nofly = dbAll("SELECT uid, at FROM feedback WHERE kind='nofly'").map(r => ({ uid: r.uid, date: r.at.slice(0, 10) }));
  return { flights, progress: testProgress({ flights, nofly, uid }) };
}
/** Für das Lernen je Startplatz: alle Flüge plus «nicht gestartet» (Grund und AFC-Score von damals). */
function feedbackRecords() {
  const snaps = new Map(), snap = uid => { if (!snaps.has(uid)) snaps.set(uid, pilotSnap(uid)); return snaps.get(uid); };
  const nofly = dbAll("SELECT uid, at, data FROM feedback WHERE kind='nofly'").map(r => { const d = JSON.parse(r.data); return { kind: 'nofly', uid: r.uid, siteId: d.site, date: r.at.slice(0, 10), reason: d.reason, afcScore: d.score, pilot: snap(r.uid) }; });
  return [...flightsWithPilot(), ...nofly];
}
/* ------------------------------------------------------------------ Persönlicher Score (lib/personal.js) */
// Wetter zu alten Flügen nachholen (lib/flugwetter.js): zuerst was AFC damals gerechnet hat (site_pred), sonst das
// Prognose-Archiv. Ein Abruf je Startplatz und 14 Tage, höchstens 30 je Lauf, nur wenn das Open-Meteo-Kontingent reicht.
const SITE_BY_ID = Object.fromEntries(RANKED.map(s => [s.id, s]));
const flightWx = { at: null, running: false, last: null };
async function collectFlightWx(maxCalls = 30) {
  if (flightWx.running) return flightWx.last;
  flightWx.running = true;
  try {
    const today = zurichDay();
    const have = new Map(dbAll('SELECT uid, fid, k FROM flight_wx').map(r => [r.uid + '/' + r.fid, r.k]));
    const todo = [];
    for (const r of dbAll("SELECT uid, data FROM logbook WHERE kind='flight'")) {
      const f = JSON.parse(r.data);
      const hk = new Map([[f.id, have.get(r.uid + '/' + f.id)]]);
      if (needsWx(f, SITE_BY_ID, hk, today)) todo.push({ uid: r.uid, f, site: SITE_BY_ID[f.siteId] });
    }
    const put = (uid, f, wx) => dbRun('INSERT INTO flight_wx(uid,fid,k,data,at) VALUES(?,?,?,?,?) ON CONFLICT(uid,fid) DO UPDATE SET k=excluded.k, data=excluded.data, at=excluded.at', [uid, f.id, wxKey(f), wx ? JSON.stringify(wx) : null, nowIso()]);
    const sp = db.prepare('SELECT wind, gust, dir FROM site_pred WHERE site_id=? AND target=?');
    let own = 0;
    const rest = [];
    for (const j of todo) { const wx = wxFromSitePred(j.f, (sid, t) => sp.get(sid, t)); if (wx) { put(j.uid, j.f, wx); own++; } else rest.push(j); }
    let res = { wx: new Map(), calls: 0, errors: [] };
    if (rest.length && !openMeteoBlocked() && process.env.AFC_FLIGHT_WX !== '0') {
      res = await fetchFlightWx(planWxCalls(rest), { hist: HIST_URL(), maxCalls, pause: Number(process.env.AFC_FLIGHT_WX_PAUSE_MS ?? 1200), getJson: async url => (await httpGet(url, { accept: 'application/json', timeoutMs: 30000, retries: 1 })).json() });
      // Was das Archiv nicht hat (Lücke, zu alt), als «ohne Wetter» merken, damit es nicht jedes Mal neu abgefragt wird
      const tried = new Set(planWxCalls(rest).slice(0, res.calls).flatMap(c => c.jobs.map(j => j.f.id)));
      for (const j of rest) if (res.wx.has(j.f.id)) put(j.uid, j.f, res.wx.get(j.f.id)); else if (tried.has(j.f.id) && !res.errors.length) put(j.uid, j.f, null);
    }
    flightWx.last = { at: nowIso(), todo: todo.length, own, archiv: res.wx.size, calls: res.calls, errors: res.errors.slice(0, 3) };
    if (own || res.wx.size) { personalMemo.clear(); invalidate(); }
    if (todo.length) console.log(`Flugwetter: ${todo.length} Flüge ohne Wetter, ${own} aus AFC, ${res.wx.size} aus dem Archiv (${res.calls} Abrufe)${res.errors.length ? ', Fehler: ' + res.errors[0] : ''}`);
    return flightWx.last;
  } finally { flightWx.running = false; }
}
let flightWxT = null;
function collectFlightWxSoon() { clearTimeout(flightWxT); flightWxT = setTimeout(() => collectFlightWx().catch(e => console.warn('Flugwetter', errMsg(e))), 60000); flightWxT.unref?.(); }

/** Flüge eines Piloten mit dem nachgeholten Wetter (wx), nur wenn Datum, Startplatz und Startzeit noch stimmen. */
function flightsWithWx(uid) {
  const wx = new Map(dbAll('SELECT fid, k, data FROM flight_wx WHERE uid=?', [uid]).map(r => [r.fid, r]));
  return dbAll("SELECT data FROM logbook WHERE uid=? AND kind='flight'", [uid]).map(r => {
    const f = JSON.parse(r.data), w = wx.get(f.id);
    if (w?.data && w.k === wxKey(f)) f.wx = JSON.parse(w.data);
    return f;
  });
}
/** Persönliches Profil eines Piloten für eine Stufe (zwischengespeichert, bis sich Flugbuch, Profil oder der Tag ändern). */
const personalMemo = new Map();
function personalFor(uid, level) {
  if (!uid) return null;
  const u = dbGet('SELECT profile, prefs FROM users WHERE id=?', [uid]);
  if (!u) return null;
  const prefs = cleanUserPrefs(JSON.parse(u.prefs || '{}'));
  const st = dbGet("SELECT MAX(updated) m, COUNT(*) n FROM logbook WHERE uid=? AND kind='flight'", [uid]);
  const wst = dbGet('SELECT MAX(at) m, COUNT(*) n FROM flight_wx WHERE uid=?', [uid]);
  const nf = dbGet("SELECT COUNT(*) n, MAX(at) m FROM feedback WHERE uid=? AND kind='nofly'", [uid]);
  const stamp = [level, st.m, st.n, wst.m, wst.n, nf.n, nf.m, u.profile, u.prefs, zurichDay()].join('|');
  const hit = personalMemo.get(uid + '|' + level);
  if (hit?.stamp === stamp) return hit.r;
  const nofly = dbAll("SELECT at, data FROM feedback WHERE kind='nofly' AND uid=?", [uid]).map(r => ({ date: r.at.slice(0, 10), reason: JSON.parse(r.data).reason }));
  const p = learnPersonal({ flights: flightsWithWx(uid), nofly, profile: cleanProfile(JSON.parse(u.profile || '{}')), pilot: prefs.pilot || {}, level, now: Date.now() });
  const r = { on: prefs.personal !== false, p };
  personalMemo.set(uid + '|' + level, { stamp, r });
  if (personalMemo.size > 500) personalMemo.delete(personalMemo.keys().next().value);
  return r;
}
/** Stufe für die Bewertung: persönlich, wenn eingeschaltet und AFC genug weiss, sonst die Stufe. */
function levelFor(uid, level) {
  const r = personalFor(uid, level);
  return r?.on && r.p.active ? personalLevel(r.p) : level;
}
/** Für die App: was AFC über dich gelernt hat, in Sätzen. */
function personalPayload(uid, level) {
  const r = personalFor(uid, level);
  if (!r) return { ok: false };
  const p = r.p;
  return {
    ok: true, on: r.on, active: p.active, level: p.level, paused: p.paused, sinceLast: p.sinceLast, n: p.n,
    changes: p.changes.map(c => ({ ...c, label: KEY_TEXT[c.k] })), base: p.base, lv: p.lv,
    style: p.style ? { ...p.style, text: Object.entries(STYLE_TEXT).map(([k, t]) => ({ k, t, share: p.style[k] })).sort((a, b) => b.share - a.share) } : null,
    pref: p.pref, climb: p.climb, sites: Object.keys(p.sites).length, next: p.next, min: { wx: PERS.minWx, days: PERS.minStrongDays },
    wx: flightWx.last ? { at: flightWx.last.at } : null
  };
}

/** Testphase nach Pilotentyp: je Flugstil und Stufe Piloten, Flüge, Urteile, Gründe fürs Nicht-Starten, Rückmeldungen. */
function pilotGroups(users) {
  const LV = { careful: 'Vorsichtig', normal: 'Normal', expert: 'Erfahren' };
  const g = {}, add = (key, label) => (g[key] ||= { key, label, pilots: 0, flights: 0, richtig: 0, streng: 0, mild: 0, nofly: {}, feedback: 0 });
  const keysOf = p => [...(p?.styles?.length ? p.styles.map(x => ['s:' + x, STYLES[x]]) : [['s:-', 'Flugstil nicht angegeben']]), ['l:' + voterLevel(p), 'Stufe ' + LV[voterLevel(p)]]];
  const byUid = new Map(users.map(u => [u.id, pilotSnap(u.id)]));
  for (const [, snap] of byUid) for (const [k, l] of keysOf(snap)) add(k, l).pilots++;
  for (const f of flightsWithPilot()) for (const [k, l] of keysOf(f.pilot)) { const x = add(k, l); x.flights++; if (f.afcVerdict) x[f.afcVerdict]++; }
  for (const r of dbAll('SELECT uid, kind, data FROM feedback')) {
    const d = JSON.parse(r.data);
    for (const [k, l] of keysOf(byUid.get(r.uid))) { const x = add(k, l); x.feedback++; if (r.kind === 'nofly' && d.reason) x.nofly[d.reason] = (x.nofly[d.reason] || 0) + 1; }
  }
  return Object.values(g).filter(x => x.pilots || x.flights).sort((a, b) => a.key.localeCompare(b.key));
}
const kvGet = k => dbGet('SELECT v FROM app_kv WHERE k=?', [k])?.v ?? null;
const kvSet = (k, v) => (v == null ? dbRun('DELETE FROM app_kv WHERE k=?', [k]) : dbRun('INSERT INTO app_kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', [k, String(v)]));
const sharedCams = () => { try { const o = JSON.parse(kvGet('cams') || '{}'); return o && typeof o === 'object' ? o : {}; } catch { return {}; } };
function meResponse(u) {
  // Abschluss-Umfrage: sobald der Admin sie freischaltet, bis der Pilot sie beantwortet hat
  const survey = !!kvGet('survey') && !dbGet("SELECT 1 x FROM feedback WHERE uid=? AND kind='survey'", [u.id]);
  const tm = termsOf(u);
  return { ok: true, auth: true, terms: { v: TERMS_VER, ok: tm?.v === TERMS_VER, due: TERMS_PROMPT && u.role !== 'admin' && tm?.v !== TERMS_VER }, goOk: goOkOf(u), go: GO_ALL() || u.role === 'admin', sms: !!smsConfig(), twofa: { on: has2fa(u), required: ADMIN_2FA && u.role === 'admin' }, user: publicUser(u), profile: cleanProfile(JSON.parse(u.profile || '{}')), prefs: cleanUserPrefs(JSON.parse(u.prefs || '{}')), prefsSet: u.prefs !== '{}', stats: userStats(u.id), survey, test: testState(u.id).progress, src: SRC, schule: { teacher: isTeacher(u), classes: dbGet('SELECT COUNT(*) n FROM class_members WHERE uid=?', [u.id]).n } };
}
/* ------------------------------------------------------------------ Flugschul-Modus (lib/schule.js) */
function dropClass(id) {
  for (const b of dbAll('SELECT id FROM briefs WHERE class_id=?', [id])) dbRun('DELETE FROM brief_views WHERE brief_id=?', [b.id]);
  for (const r of dbAll('SELECT id FROM posts WHERE grp=?', [id])) dbRun('DELETE FROM post_likes WHERE post_id=?', [r.id]);
  dbRun('DELETE FROM posts WHERE grp=?', [id]);
  dbRun('DELETE FROM briefs WHERE class_id=?', [id]); dbRun('DELETE FROM class_members WHERE class_id=?', [id]); dbRun('DELETE FROM classes WHERE id=?', [id]);
}
const photoOf = x => (x?.photo_at ? `/api/photo/${x.id}?v=${Date.parse(x.photo_at)}` : null);
const siteNameOf = id => RANKED.find(s => s.id === id)?.name || SITES.find(s => s.id === id)?.name || id;
/** Plan in der Stufe «Vorsichtig» je Modellstand (für Prognosesicherheit und Lage), einmal gerechnet. */
let carefulPlanCache = { model: null, plan: null };
function carefulPlan(model) {
  if (carefulPlanCache.model !== model) carefulPlanCache = { model, plan: model.planPayload('careful') };
  return carefulPlanCache.plan;
}
/** Ampel für Schüler und Schnappschuss eines Startplatzes an einem Tag (null, wenn der Tag nicht in der Prognose ist). */
function schoolSnap(siteId, date) {
  const model = currentModel();
  if (!model?.ok) return null;
  const plan = carefulPlan(model), d = plan.dates.indexOf(date);
  if (d < 0) return null;
  const det = model.siteDetail(siteId, 'careful');
  if (!det) return null;
  return briefSnapshot(det, d, plan.days[d]?.conf || null, plan.region?.days?.[d] || null);
}
const dayWordZ = date => { const t = zurichDay(); return date === t ? 'heute' : date === zurichDay(Date.now() + 86400000) ? 'morgen' : 'am ' + date.slice(8) + '.' + date.slice(5, 7) + '.'; };
function briefView(b, me, role, withStatus) {
  const data = JSON.parse(b.data), t = dbGet('SELECT id, name, photo_at FROM users WHERE id=?', [b.uid]);
  const out = { id: b.id, classId: b.class_id, at: b.at, date: b.date, siteId: b.site_id, siteName: data.snap?.site?.name || siteNameOf(b.site_id), note: data.note, meet: data.meet, teacher: { name: t?.name || '(gelöscht)', photo: photoOf(t) }, verdict: data.snap?.verdict || null, best: data.snap?.best || null, mine: b.uid === me.id, remindAt: b.remind_at };
  if (role === 'student') {
    const v = dbGet('SELECT first_at, quiz FROM brief_views WHERE brief_id=? AND uid=?', [b.id, me.id]);
    const q = v?.quiz ? JSON.parse(v.quiz) : null;
    out.seen = v?.first_at || null; out.quiz = q ? { right: q.right, total: q.total } : null;
  } else if (withStatus) {
    const st = classStudents(b.class_id);
    const s = readStatus(st, dbAll('SELECT uid, first_at, quiz FROM brief_views WHERE brief_id=?', [b.id]));
    out.status = { seen: s.seen, total: s.total, quiz: s.quiz, avg: s.avg };
  }
  return out;
}
const classStudents = classId => dbAll("SELECT u.id uid, u.name, u.photo_at, u.id FROM class_members m JOIN users u ON u.id=m.uid WHERE m.class_id=? AND m.role='student'", [classId]).map(x => ({ uid: x.uid, name: x.name, photo: photoOf(x) }));
/** Alles für den Reiter «Gruppe»: meine Klassen, ihre Briefings der letzten 14 Tage und die kommenden. */
function schoolData(me) {
  const since = zurichDay(Date.now() - 14 * 86400000);
  const classes = dbAll('SELECT c.*, m.role FROM class_members m JOIN classes c ON c.id=m.class_id WHERE m.uid=? ORDER BY c.created', [me.id]).map(c => {
    const teach = c.role === 'teacher';
    const members = dbAll('SELECT u.id, u.name, u.photo_at, u.last_seen, m.role, m.joined FROM class_members m JOIN users u ON u.id=m.uid WHERE m.class_id=? ORDER BY m.role DESC, u.name', [c.id]);
    const briefs = c.kind === 'group' ? [] : dbAll('SELECT * FROM briefs WHERE class_id=? AND date>=? ORDER BY date DESC, at DESC LIMIT 40', [c.id, since]).map(b => briefView(b, me, c.role, teach));
    return {
      id: c.id, kind: c.kind || 'school', name: c.name, school: c.school, role: c.role,
      teachers: members.filter(x => x.role === 'teacher').map(x => ({ name: x.name, photo: photoOf(x) })),
      students: members.filter(x => x.role === 'student').length, max: c.kind === 'group' ? GROUP_MEMBERS_MAX : CLASS_MAX,
      ...(teach ? { code: c.code, sites: JSON.parse(c.sites || '[]'), owner: c.owner === me.id, members: members.map(x => ({ uid: x.id, name: x.name, photo: photoOf(x), role: x.role, joined: x.joined, lastSeen: x.last_seen, me: x.id === me.id })) } : {}),
      briefs
    };
  });
  return { ok: true, today: zurichDay(), teacher: isTeacher(me), classes };
}
/** Morgenblick: Ampel für Schüler an den Startplätzen der Klasse (Stufe «Vorsichtig»). */
function morningView(c, me, date) {
  const model = currentModel();
  if (!model?.ok) return { ok: false, error: 'Die Prognose wird gerade geladen. Bitte gleich nochmals versuchen.' };
  const plan = carefulPlan(model), d = plan.dates.indexOf(date);
  if (d < 0) return { ok: false, error: 'Dieser Tag ist nicht in der Prognose.' };
  let ids = JSON.parse(c.sites || '[]').filter(id => plan.sites.some(s => s.id === id));
  const own = ids.length > 0;
  if (!own) {
    const fav = (cleanUserPrefs(JSON.parse(me.prefs || '{}')).fav || []).filter(id => plan.sites.some(s => s.id === id));
    ids = fav.length ? fav : plan.sites.filter(s => !s.blocked && s.days[d]?.best).sort((a, b) => b.days[d].best.score - a.days[d].best.score).slice(0, 8).map(s => s.id);
  }
  const sent = new Map(dbAll('SELECT id, site_id FROM briefs WHERE class_id=? AND date=?', [c.id, date]).map(r => [r.site_id, r.id]));
  const order = { go: 0, check: 1, no: 2 };
  const sites = ids.map(id => {
    const s = plan.sites.find(x => x.id === id), snap = schoolSnap(id, date);
    if (!s || !snap) return null;
    return { siteId: id, name: s.name, short: s.short, area: s.area, blocked: !!s.blocked, verdict: snap.verdict, best: snap.best, sent: sent.get(id) || null };
  }).filter(Boolean).sort((a, b) => order[a.verdict.k] - order[b.verdict.k] || (b.best?.score ?? -1) - (a.best?.score ?? -1));
  return { ok: true, date, day: d, dates: plan.dates.slice(0, 3), own, conf: plan.days[d]?.conf ? { level: plan.days[d].conf.level, why: plan.days[d].conf.why.slice(0, 2) } : null, region: plan.days[d]?.regionStatus && plan.days[d].regionStatus !== 'ok' ? regionText(plan.days[d]) : null, fetchedAt: plan.fetchedAt, sites };
}
const regionText = day => ({ front: 'Kaltfront', storm: 'Gewitterrisiko', foehn: 'Föhn', bise: 'Bise', valley: 'Talwind', upper: 'starker Höhenwind' }[day.regionWorst] || 'Lage') + (day.regionStatus === 'danger' ? ' (K.-o.)' : ' (Vorsicht)');
async function briefPush(b, teacherName, uids, remind = false) {
  if (!PUSH_ON || !uids.length) return 0;
  const data = JSON.parse(b.data);
  const n = briefNotice({ id: b.id, snap: data.snap, meet: data.meet, dayWord: dayWordZ(b.date), remindN: b.remind_n }, teacherName, zurichParts(Date.now()).hour, remind);
  if (!n) return 0;
  let sent = 0;
  for (const row of dbAll(`SELECT * FROM push_subs WHERE uid IN (${uids.map(() => '?').join(',')})`, uids)) {
    if (dbGet('SELECT 1 x FROM push_sent WHERE endpoint=? AND key=?', [row.endpoint, n.key])) continue;
    const r = await pushTo(row, n);
    if (r.ok) { dbRun('INSERT OR IGNORE INTO push_sent(endpoint,key,at) VALUES(?,?,?)', [row.endpoint, n.key, nowIso()]); sent++; }
  }
  return sent;
}
async function schoolRoute(req, res, p, u, me, body) {
  const J = (code, o) => sendJson(req, res, code, o);
  if (p === '/api/schule' && req.method === 'GET') return J(200, schoolData(me));
  if (p === '/api/schule/join' && req.method === 'POST') {
    if (limited(req, 'schuljoin', 10)) return J(429, { error: 'zu viele Versuche, bitte kurz warten' });
    const b = await body(), c = classByCode(b.code);
    if (!c) return J(404, { error: 'Diesen Klassen-Link gibt es nicht mehr. Bitte den Fluglehrer um einen neuen.' });
    const role = memberRole(c.id, me.id);
    if (!role) {
      const asTeacher = c.kind !== 'group' && isTeacher(me), max = c.kind === 'group' ? GROUP_MEMBERS_MAX : CLASS_MAX;
      if (!asTeacher && studentCount(c.id) >= max) return J(409, { error: c.kind === 'group' ? `Die Gruppe ist voll (${max}).` : `Die Klasse ist voll (${max} Schüler).` });
      dbRun('INSERT INTO class_members(class_id,uid,role,joined) VALUES(?,?,?,?)', [c.id, me.id, asTeacher ? 'teacher' : 'student', nowIso()]);
    }
    return J(200, { ...schoolData(me), joined: c.id });
  }
  if (p === '/api/schule/leave' && req.method === 'POST') {
    const b = await body(), id = Number(b.classId);
    if (memberRole(id, me.id) === 'teacher' && dbGet("SELECT COUNT(*) n FROM class_members WHERE class_id=? AND role='teacher'", [id]).n <= 1) return J(409, { error: dbGet('SELECT kind FROM classes WHERE id=?', [id])?.kind === 'group' ? 'Du hast die Gruppe erstellt. Lösche sie, wenn sie niemand mehr braucht.' : 'Du bist der einzige Fluglehrer. Lösche die Klasse oder nimm zuerst einen zweiten Fluglehrer dazu.' });
    dbRun('DELETE FROM class_members WHERE class_id=? AND uid=?', [id, me.id]);
    return J(200, schoolData(me));
  }
  if (p === '/api/schule/class' && req.method === 'POST') {
    const raw = await body(), kind = raw.kind === 'group' ? 'group' : 'school';
    // Eigene Gruppe: jeder (höchstens 5); Flugschul-Klasse: nur freigeschaltete Fluglehrer
    if (kind === 'school' && !isTeacher(me)) return J(403, { error: 'Klassen einrichten können nur freigeschaltete Fluglehrer. Bitte Lars kurz Bescheid geben.' });
    const own = dbGet('SELECT COUNT(*) n FROM classes WHERE owner=? AND kind=?', [me.id, kind]).n;
    if (own >= (kind === 'group' ? GROUPS_OWN_MAX : 10)) return J(409, { error: kind === 'group' ? `Höchstens ${GROUPS_OWN_MAX} eigene Gruppen.` : 'Höchstens 10 Klassen je Fluglehrer.' });
    const c = cleanClass(raw);
    if (!c.name) return J(400, { error: kind === 'group' ? 'Bitte einen Namen für die Gruppe eingeben, z.B. «Thermik-Crew Thun».' : 'Bitte einen Namen für die Klasse eingeben, z.B. «Grundkurs Frühling».' });
    const ins = dbRun('INSERT INTO classes(name,school,code,sites,owner,created,kind) VALUES(?,?,?,?,?,?,?)', [c.name, kind === 'group' ? null : c.school, classCode(), JSON.stringify(c.sites || []), me.id, nowIso(), kind]);
    dbRun('INSERT INTO class_members(class_id,uid,role,joined) VALUES(?,?,?,?)', [Number(ins.lastInsertRowid), me.id, 'teacher', nowIso()]);
    return J(200, { ...schoolData(me), created: Number(ins.lastInsertRowid) });
  }
  const cm = p.match(/^\/api\/schule\/class\/(\d{1,9})(?:\/(code|member\/([A-Za-z0-9_-]{1,40})))?$/);
  if (cm) {
    const id = Number(cm[1]), c = dbGet('SELECT * FROM classes WHERE id=?', [id]);
    if (!c || memberRole(id, me.id) !== 'teacher') return J(403, { error: 'nur für Fluglehrer dieser Klasse' });
    if (!cm[2] && req.method === 'PUT') {
      const b = cleanClass(await body());
      dbRun('UPDATE classes SET name=COALESCE(?,name), school=?, sites=COALESCE(?,sites) WHERE id=?', [b.name, b.school, b.sites ? JSON.stringify(b.sites) : null, id]);
      return J(200, schoolData(me));
    }
    if (!cm[2] && req.method === 'DELETE') { dropClass(id); return J(200, schoolData(me)); }
    if (cm[2] === 'code' && req.method === 'POST') { dbRun('UPDATE classes SET code=? WHERE id=?', [classCode(), id]); return J(200, schoolData(me)); }
    if (cm[3] && req.method === 'DELETE') {
      if (cm[3] === me.id) return J(400, { error: 'Dich selbst entfernst du mit «Klasse verlassen».' });
      dbRun("DELETE FROM class_members WHERE class_id=? AND uid=? AND role='student'", [id, cm[3]]);
      return J(200, schoolData(me));
    }
    return J(405, { error: 'nicht erlaubt' });
  }
  if (p === '/api/schule/morgen' && req.method === 'GET') {
    const id = Number(u.searchParams.get('class')), c = dbGet('SELECT * FROM classes WHERE id=?', [id]);
    if (!c || c.kind === 'group' || memberRole(id, me.id) !== 'teacher') return J(403, { error: 'nur für Fluglehrer dieser Klasse' });
    const date = /^\d{4}-\d{2}-\d{2}$/.test(u.searchParams.get('date') || '') ? u.searchParams.get('date') : zurichDay();
    const m = morningView(c, me, date);
    return J(m.ok ? 200 : 503, m);
  }
  if (p === '/api/schule/brief' && req.method === 'POST') {
    if (limited(req, 'schulbrief', 20)) return J(429, { error: 'zu viele Briefings, bitte kurz warten' });
    const b = cleanBrief(await body(16 * 1024), zurichDay());
    if (!b || !b.classId) return J(400, { error: 'Bitte Klasse und Startplatz wählen.' });
    if (memberRole(b.classId, me.id) !== 'teacher' || dbGet('SELECT kind FROM classes WHERE id=?', [b.classId])?.kind === 'group') return J(403, { error: 'nur für Fluglehrer dieser Klasse' });
    const snap = schoolSnap(b.siteId, b.date);
    if (!snap) return J(503, { error: 'Für diesen Startplatz und Tag gibt es gerade keine Prognose.' });
    const ins = dbRun('INSERT INTO briefs(class_id,uid,at,date,site_id,data) VALUES(?,?,?,?,?,?)', [b.classId, me.id, nowIso(), b.date, b.siteId, JSON.stringify({ note: b.note, meet: b.meet, snap })]);
    const row = dbGet('SELECT * FROM briefs WHERE id=?', [Number(ins.lastInsertRowid)]);
    briefPush(row, me.name, classStudents(b.classId).map(x => x.uid)).catch(e => console.warn('Briefing-Push', errMsg(e)));
    return J(200, { ...schoolData(me), sent: row.id });
  }
  const bm = p.match(/^\/api\/schule\/brief\/(\d{1,12})(?:\/(quiz|remind))?$/);
  if (bm) {
    const row = dbGet('SELECT * FROM briefs WHERE id=?', [Number(bm[1])]);
    const role = row ? memberRole(row.class_id, me.id) : null;
    if (!row || !role) return J(404, { error: 'Dieses Briefing gibt es nicht mehr.' });
    const data = JSON.parse(row.data), seed = `${row.id}:${me.id}`;
    if (!bm[2] && req.method === 'GET') {
      if (role === 'student') {
        dbRun('INSERT INTO brief_views(brief_id,uid,first_at,last_at) VALUES(?,?,?,?) ON CONFLICT(brief_id,uid) DO UPDATE SET last_at=excluded.last_at, n=n+1', [row.id, me.id, nowIso(), nowIso()]);
      }
      const v = role === 'student' ? dbGet('SELECT quiz FROM brief_views WHERE brief_id=? AND uid=?', [row.id, me.id]) : null;
      const qs = quizFor(data.snap, role === 'student' ? seed : `${row.id}:vorschau`);
      const done = v?.quiz ? JSON.parse(v.quiz) : null;
      // Hat sich die Prognose seither verändert? Nur solange der Tag noch kommt.
      const now = row.date >= zurichDay() ? schoolSnap(row.site_id, row.date) : null;
      const out = {
        ok: true, brief: briefView(row, me, role, false), role, snap: data.snap,
        now: now ? { verdict: now.verdict, best: now.best, changed: now.verdict.k !== data.snap.verdict.k } : null,
        quiz: done ? { done: true, right: done.right, total: done.total, qs: qs.map((q, i) => ({ id: q.id, q: q.q, opts: q.opts, a: q.a, pick: done.answers[i], why: q.why })) } : role === 'student' ? { done: false, qs: quizPublic(qs) } : { preview: true, qs: qs.map(q => ({ id: q.id, q: q.q, opts: q.opts, a: q.a, why: q.why })) }
      };
      if (role === 'teacher') out.status = readStatus(classStudents(row.class_id), dbAll('SELECT uid, first_at, quiz FROM brief_views WHERE brief_id=?', [row.id]));
      return J(200, out);
    }
    if (bm[2] === 'quiz' && req.method === 'POST') {
      if (role !== 'student') return J(403, { error: 'Das Quiz lösen die Schüler.' });
      const old = dbGet('SELECT quiz FROM brief_views WHERE brief_id=? AND uid=?', [row.id, me.id]);
      if (old?.quiz) return J(409, { error: 'Du hast dieses Quiz schon gelöst.' });
      const qs = quizFor(data.snap, seed), g = gradeQuiz(qs, (await body()).answers);
      if (!g) return J(400, { error: 'Bitte alle Fragen beantworten.' });
      const rec = JSON.stringify({ answers: g.answers, right: g.right, total: g.total, at: nowIso() });
      dbRun('INSERT INTO brief_views(brief_id,uid,first_at,last_at,quiz) VALUES(?,?,?,?,?) ON CONFLICT(brief_id,uid) DO UPDATE SET quiz=excluded.quiz, last_at=excluded.last_at', [row.id, me.id, nowIso(), nowIso(), rec]);
      return J(200, { ok: true, right: g.right, total: g.total, qs: qs.map((q, i) => ({ id: q.id, q: q.q, opts: q.opts, a: q.a, pick: g.answers[i], why: q.why })) });
    }
    if (bm[2] === 'remind' && req.method === 'POST') {
      if (role !== 'teacher') return J(403, { error: 'nur für Fluglehrer' });
      if (row.remind_at && Date.now() - Date.parse(row.remind_at) < 30 * 60000) return J(429, { error: 'Erinnert hast du vor weniger als 30 Minuten. Bitte etwas warten.' });
      const seen = new Set(dbAll('SELECT uid FROM brief_views WHERE brief_id=?', [row.id]).map(r => r.uid));
      const open = classStudents(row.class_id).filter(x => !seen.has(x.uid)).map(x => x.uid);
      dbRun('UPDATE briefs SET remind_at=?, remind_n=remind_n+1 WHERE id=?', [nowIso(), row.id]);
      const sent = await briefPush(dbGet('SELECT * FROM briefs WHERE id=?', [row.id]), me.name, open, true).catch(() => 0);
      return J(200, { ok: true, open: open.length, sent, push: PUSH_ON });
    }
    if (!bm[2] && req.method === 'DELETE') {
      if (role !== 'teacher') return J(403, { error: 'nur für Fluglehrer' });
      dbRun('DELETE FROM brief_views WHERE brief_id=?', [row.id]); dbRun('DELETE FROM briefs WHERE id=?', [row.id]);
      return J(200, schoolData(me));
    }
  }
  return J(404, { error: 'unbekannt' });
}
function deleteUserData(uid) {
  const email = dbGet('SELECT email FROM users WHERE id=?', [uid])?.email;
  db.exec('BEGIN');
  try {
    // Eintrag auf der Warteliste mit derselben Adresse gehört auch zur Person
    if (email) dbRun('DELETE FROM waitlist WHERE lower(email)=lower(?)', [email]);
    // Briefings in Klassen, die weiterbestehen, bleiben für die Schüler, aber ohne Verweis auf die Person
    dbRun("UPDATE briefs SET uid='' WHERE uid=?", [uid]); dbRun("UPDATE classes SET owner='' WHERE owner=?", [uid]);
    for (const sql of ['DELETE FROM flight_wx WHERE uid=?', 'DELETE FROM wl_codes WHERE uid=?', 'DELETE FROM logbook WHERE uid=?', 'DELETE FROM igc_files WHERE uid=?', 'DELETE FROM watch WHERE uid=?', 'DELETE FROM sessions WHERE uid=?', 'DELETE FROM photos WHERE uid=?', 'DELETE FROM feedback WHERE uid=?', 'DELETE FROM client_errors WHERE uid=?', 'DELETE FROM post_likes WHERE uid=?', 'DELETE FROM user_days WHERE uid=?', 'DELETE FROM usage_ev WHERE uid=?', 'DELETE FROM posts WHERE uid=?', 'DELETE FROM invites WHERE uid=? AND used_by IS NULL', 'DELETE FROM brief_views WHERE uid=?', 'DELETE FROM class_members WHERE uid=?', 'DELETE FROM teachers WHERE uid=?', 'DELETE FROM widget_keys WHERE uid=?', 'DELETE FROM routen WHERE uid=?', "UPDATE invites SET uid='' WHERE uid=?", "UPDATE invites SET used_by='geloescht' WHERE used_by=?", "UPDATE teachers SET by_uid='' WHERE by_uid=?", 'DELETE FROM users WHERE id=?']) dbRun(sql, [uid]);
    // Klassen ohne Fluglehrer gibt es nicht: mit dem letzten Fluglehrer verschwinden sie samt Briefings
    for (const c of dbAll("SELECT id FROM classes WHERE id NOT IN (SELECT class_id FROM class_members WHERE role='teacher')")) dropClass(c.id);
    for (const r of dbAll('SELECT endpoint FROM push_subs WHERE uid=?', [uid])) { dbRun('DELETE FROM push_sent WHERE endpoint=?', [r.endpoint]); dbRun('DELETE FROM push_subs WHERE endpoint=?', [r.endpoint]); }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  AUTH.count = null;
}
function createUser({ email, name, pw, role }) {
  const id = newId(), at = nowIso();
  dbRun('INSERT INTO users(id,email,name,pw,role,created,last_seen) VALUES(?,?,?,?,?,?,?)', [id, email, name, hashPassword(pw), role, at, at]);
  AUTH.count = null;
  return dbGet('SELECT * FROM users WHERE id=?', [id]);
}
/** Heutiges Datum in Zürich (JJJJ-MM-TT). */
const zurichDay = (ms = Date.now()) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' });
/** Austausch: Tagesbild je Startplatz und Beiträge der letzten 14 Tage plus kommende «Ich gehe fliegen». */
function communityData(me, dateIn, grpIn = null) {
  const grp = Number.isInteger(grpIn) && grpIn > 0 && memberRole(grpIn, me.id) ? grpIn : null;
  const today = zurichDay(), date = /^\d{4}-\d{2}-\d{2}$/.test(dateIn || '') && dateIn <= today ? dateIn : today;
  const users = new Map(dbAll('SELECT id, name, role, prefs, photo_at FROM users').map(x => [x.id, x]));
  const who = id => { const x = users.get(id); return x ? { id: x.id, name: x.name, photo: x.photo_at ? `/api/photo/${x.id}?v=${Date.parse(x.photo_at)}` : null } : { id: null, name: '(gelöscht)', photo: null }; };
  const shared = Object.fromEntries([...users.values()].filter(x => cleanUserPrefs(JSON.parse(x.prefs || '{}')).shareName).map(x => [x.id, x.name]));
  const flights = dbAll("SELECT uid, data FROM logbook WHERE kind='flight'").map(r => ({ uid: r.uid, ...JSON.parse(r.data) })).filter(f => f.date === date);
  const nofly = dbAll("SELECT uid, at, data FROM feedback WHERE kind='nofly' AND at>=?", [new Date(Date.parse(date) - 86400000).toISOString()])
    .map(r => { const d = JSON.parse(r.data); return { uid: r.uid, siteId: d.site, reason: d.reason, date: zurichDay(Date.parse(r.at)) }; });
  const nameOf = id => RANKED.find(s => s.id === id)?.name || SITES.find(s => s.id === id)?.name || id;
  const since = new Date(Date.now() - 14 * 86400000).toISOString();
  const likes = new Map(), mine = new Set();
  for (const l of dbAll('SELECT post_id, uid FROM post_likes')) { likes.set(l.post_id, (likes.get(l.post_id) || 0) + 1); if (l.uid === me.id) mine.add(l.post_id); }
  const rows = dbAll(`SELECT id, uid, at, parent, data FROM posts WHERE (at>=? OR parent IS NULL) AND ${grp ? 'grp=?' : 'grp IS NULL'} ORDER BY at`, grp ? [since, grp] : [since]);
  const lead = grp && memberRole(grp, me.id) === 'teacher';
  const view = r => ({ id: r.id, at: r.at, ...JSON.parse(r.data), who: who(r.uid), mine: r.uid === me.id, canDel: r.uid === me.id || me.role === 'admin' || !!lead, likes: likes.get(r.id) || 0, liked: mine.has(r.id) });
  const tops = rows.filter(r => !r.parent).map(view).filter(x => x.at >= since || (x.kind === 'plan' && x.date >= today));
  const replies = new Map();
  for (const r of rows.filter(r => r.parent)) { if (!replies.has(r.parent)) replies.set(r.parent, []); replies.get(r.parent).push(view(r)); }
  const posts = tops.map(x => ({ ...x, replies: replies.get(x.id) || [] })).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 80);
  return { ok: true, date, today, kinds: POST_KINDS, reasons: NOFLY_REASONS, sites: siteDay(flights, nofly, date, shared, nameOf), posts, pilots: users.size, shareName: !!shared[me.id], grp };
}
/** Nach richtigem Passwort: mit zweitem Faktor erst ein Ticket für Schritt 2, sonst gleich angemeldet. */
function finishLogin(req, res, user) {
  if (!has2fa(user)) { setSession(req, res, user.id); return sendJson(req, res, 200, meResponse(user)); }
  const ticket = newToken();
  pendingLogins.set(ticket, { uid: user.id, until: Date.now() + 5 * 60000, tries: 0 });
  return sendJson(req, res, 200, { ok: true, twofa: true, ticket });
}
async function accountRoute(req, res, p, u) {
  const me = userOf(req);
  const body = async (max) => readBody(req, max);
  const post = req.method === 'POST' || req.method === 'PUT' || req.method === 'DELETE';
  if (post && limited(req, 'post', 60)) return sendJson(req, res, 429, { error: 'zu viele Anfragen' });

  if (p === '/api/auth/state' && req.method === 'GET') {
    const inv = u.searchParams.get('invite') ? inviteRow(u.searchParams.get('invite')) : null;
    const kc = u.searchParams.get('klasse') ? classByCode(u.searchParams.get('klasse')) : null;
    const klasse = kc ? { ok: true, kind: kc.kind || 'school', name: kc.name, school: kc.school, teacher: dbGet("SELECT u.name FROM class_members m JOIN users u ON u.id=m.uid WHERE m.class_id=? AND m.role='teacher' ORDER BY m.joined LIMIT 1", [kc.id])?.name || null, full: studentCount(kc.id) >= CLASS_MAX, member: me ? !!memberRole(kc.id, me.id) : false } : u.searchParams.get('klasse') ? { ok: false } : null;
    return sendJson(req, res, 200, { ok: true, src: SRC, auth: authOn(), setup: !authOn(), user: publicUser(me), klasse, invite: inv ? { ok: true, kind: inv.kind, name: inv.kind === 'reset' || inv.kind === 'ref' ? dbGet('SELECT name FROM users WHERE id=?', [inv.uid])?.name : null } : u.searchParams.get('invite') ? { ok: false } : null });
  }
  if (p === '/api/auth/setup' && req.method === 'POST') {
    if (authOn()) return sendJson(req, res, 409, { error: 'Es gibt schon ein Admin-Konto. Bitte anmelden.' });
    if (HOSTED && process.env.AFC_UMZUG_CODE) return sendJson(req, res, 403, { error: 'Auf diesem Server wartet der Umzug vom Mac. Erst danach (oder ohne Variable AFC_UMZUG_CODE) lässt sich ein Konto einrichten.' });
    if (req.headers['tailscale-funnel-request']) return sendJson(req, res, 403, { error: 'Das erste Konto lässt sich nur auf dem eigenen Mac oder Handy einrichten, nicht über den öffentlichen Zugang.' });
    const b = await body();
    const email = cleanEmail(b.email), name = cleanName(b.name), bad = passwordProblem(b.password);
    if (!name) return sendJson(req, res, 400, { error: 'Bitte deinen Namen eingeben' });
    if (!email) return sendJson(req, res, 400, { error: 'Bitte eine gültige E-Mail-Adresse eingeben' });
    if (bad) return sendJson(req, res, 400, { error: bad });
    await backup(db, path.join(backupsDir, `afc-vor-erstem-konto-${nowIso().replace(/[:.]/g, '-')}.sqlite`)).catch(e => console.warn('Sicherung vor dem ersten Konto', errMsg(e)));
    const user = createUser({ email, name, pw: b.password, role: 'admin' });
    // bisherige Daten gehören dem ersten Konto
    for (const t of ['logbook', 'igc_files', 'watch', 'push_subs']) dbRun(`UPDATE ${t} SET uid=? WHERE uid=''`, [user.id]);
    if (b.prefs) dbRun('UPDATE users SET prefs=? WHERE id=?', [JSON.stringify(cleanUserPrefs(b.prefs)), user.id]);
    setSession(req, res, user.id);
    return sendJson(req, res, 200, meResponse(dbGet('SELECT * FROM users WHERE id=?', [user.id])));
  }
  if (p === '/api/auth/register' && req.method === 'POST') {
    const b = await body();
    // Klassen-Link des Fluglehrers gilt auch als Einladung: neues Konto, gleich als Schüler in der Klasse
    const kc0 = !b.invite && b.klasse ? classByCode(b.klasse) : null, kc = kc0?.kind === 'group' ? null : kc0;   // eigene Gruppen nehmen nur bestehende Konten auf
    if (b.klasse && !b.invite && (!kc || studentCount(kc.id) >= CLASS_MAX)) return sendJson(req, res, 400, { error: kc ? `Die Klasse ist voll (${CLASS_MAX} Schüler). Bitte den Fluglehrer fragen.` : kc0 ? 'Für eine Gruppe brauchst du zuerst ein AFC-Konto. Bitte um eine Einladung.' : 'Dieser Klassen-Link ist nicht mehr gültig. Bitte den Fluglehrer um einen neuen.' });
    const inv = kc ? { kind: 'klasse', code: 'klasse:' + kc.id } : inviteRow(b.invite);
    if (!inv || (inv.kind !== 'invite' && inv.kind !== 'group' && inv.kind !== 'ref' && inv.kind !== 'klasse')) return sendJson(req, res, 400, { error: inv?.kind === 'reset' ? 'Dieser Link ist zum Passwort-Setzen.' : 'Dieser Einladungslink ist nicht mehr gültig oder schon von allen benutzt. Bitte Lars um einen neuen.' });
    const email = cleanEmail(b.email), name = cleanName(b.name), bad = passwordProblem(b.password);
    if (!name) return sendJson(req, res, 400, { error: 'Bitte deinen Namen eingeben' });
    if (!email) return sendJson(req, res, 400, { error: 'Bitte eine gültige E-Mail-Adresse eingeben' });
    if (bad) return sendJson(req, res, 400, { error: bad });
    if (!termsYes(b.terms)) return sendJson(req, res, 400, { error: 'Bitte akzeptiere die Nutzungsbedingungen. Ohne sie kann AFC kein Konto erstellen.', terms: true });
    if (dbGet('SELECT 1 x FROM users WHERE email=?', [email])) return sendJson(req, res, 409, { error: 'Mit dieser E-Mail gibt es schon ein Konto. Bitte anmelden.' });
    const user = createUser({ email, name, pw: b.password, role: 'pilot' });
    if (inv.kind === 'klasse') {
      dbRun('INSERT OR IGNORE INTO class_members(class_id,uid,role,joined) VALUES(?,?,?,?)', [kc.id, user.id, 'student', nowIso()]);
      dbRun('UPDATE users SET profile=? WHERE id=?', [JSON.stringify(cleanProfile({ license: 'student' })), user.id]);   // Schüler: AFC rechnet vorsichtig, im Profil änderbar
    } else if (inv.kind === 'group' || inv.kind === 'ref') dbRun('UPDATE invites SET uses=uses+1, used_at=? WHERE code=?', [nowIso(), inv.code]);
    else dbRun('UPDATE invites SET used_by=?, used_at=? WHERE code=?', [user.id, nowIso(), inv.code]);
    dbRun('UPDATE users SET invited_via=? WHERE id=?', [inv.code, user.id]);
    acceptTerms(user.id);
    if (b.prefs) dbRun('UPDATE users SET prefs=? WHERE id=?', [JSON.stringify(cleanUserPrefs(b.prefs)), user.id]);
    setSession(req, res, user.id);
    return sendJson(req, res, 200, meResponse(dbGet('SELECT * FROM users WHERE id=?', [user.id])));
  }
  if (p === '/api/auth/reset' && req.method === 'POST') {
    // neues Passwort über einen Link, den der Admin erstellt hat
    const b = await body();
    const inv = inviteRow(b.invite);
    if (!inv || inv.kind !== 'reset') return sendJson(req, res, 400, { error: 'Dieser Link ist nicht mehr gültig. Bitte Lars um einen neuen.' });
    const bad = passwordProblem(b.password);
    if (bad) return sendJson(req, res, 400, { error: bad });
    dbRun('UPDATE users SET pw=? WHERE id=?', [hashPassword(b.password), inv.uid]);
    dbRun('DELETE FROM sessions WHERE uid=?', [inv.uid]);
    dbRun('UPDATE invites SET used_by=?, used_at=? WHERE code=?', [inv.uid, nowIso(), inv.code]);
    return finishLogin(req, res, dbGet('SELECT * FROM users WHERE id=?', [inv.uid]));
  }
  if (p === '/api/auth/login' && req.method === 'POST') {
    if (limited(req, 'login', 20)) return sendJson(req, res, 429, { error: 'Zu viele Versuche. Bitte eine Minute warten.' });
    const b = await body();
    const email = cleanEmail(b.email);
    if (!email) return sendJson(req, res, 400, { error: 'Bitte die E-Mail-Adresse eingeben' });
    if (loginBlocked(email)) return sendJson(req, res, 429, { error: 'Zu viele falsche Passwörter. Bitte in 15 Minuten nochmals versuchen.' });
    const user = dbGet('SELECT * FROM users WHERE email=?', [email]);
    if (!user || !verifyPassword(b.password, user.pw)) {
      loginFails.get(email).push(Date.now());
      return sendJson(req, res, 401, { error: 'E-Mail oder Passwort stimmt nicht' });
    }
    loginFails.delete(email);
    return finishLogin(req, res, user);
  }
  if (p === '/api/auth/2fa' && req.method === 'POST') {
    // Schritt 2: Code aus der Authenticator-App oder ein Notfall-Code
    if (limited(req, 'login2', 20)) return sendJson(req, res, 429, { error: 'Zu viele Versuche. Bitte eine Minute warten.' });
    const b = await body();
    const t = pendingLogins.get(String(b.ticket || ''));
    if (!t || t.until < Date.now()) return sendJson(req, res, 400, { error: 'Die Anmeldung ist abgelaufen. Bitte nochmals mit E-Mail und Passwort anmelden.', restart: true });
    const user = dbGet('SELECT * FROM users WHERE id=?', [t.uid]);
    if (!user) { pendingLogins.delete(b.ticket); return sendJson(req, res, 400, { error: 'Konto nicht gefunden', restart: true }); }
    const step = has2fa(user) ? verifyTotp(unseal(user.totp, SECRET_KEY()), b.code, { lastStep: user.totp_step }) : null;
    let left = null;
    if (step == null) left = useRecovery(JSON.parse(user.recovery || '[]'), b.code);
    if (step == null && !left) {
      if (++t.tries >= 5) { pendingLogins.delete(b.ticket); return sendJson(req, res, 400, { error: 'Zu viele falsche Codes. Bitte nochmals mit E-Mail und Passwort anmelden.', restart: true }); }
      return sendJson(req, res, 400, { error: 'Der Code stimmt nicht. Bitte den aktuellen Code aus der App eingeben.' });
    }
    pendingLogins.delete(b.ticket);
    if (step != null) dbRun('UPDATE users SET totp_step=? WHERE id=?', [step, user.id]);
    else dbRun('UPDATE users SET recovery=? WHERE id=?', [JSON.stringify(left), user.id]);
    setSession(req, res, user.id);
    return sendJson(req, res, 200, { ...meResponse(user), recoveryUsed: !!left, recoveryLeft: left ? left.length : undefined });
  }
  if (p === '/api/auth/logout' && req.method === 'POST') {
    const t = parseCookies(req.headers.cookie)[COOKIE];
    if (t) dbRun('DELETE FROM sessions WHERE token=?', [tokenHash(t)]);
    clearSession(res);
    return sendJson(req, res, 200, { ok: true });
  }

  // ab hier nur angemeldet
  if (!me) return sendJson(req, res, 401, { error: 'Bitte anmelden', login: true });
  if (p === '/api/me' && req.method === 'GET') return sendJson(req, res, 200, meResponse(me));
  if (p === '/api/me/terms' && req.method === 'POST') {
    const b = await body();
    if (b.v !== TERMS_VER) return sendJson(req, res, 409, { error: 'Die Bedingungen wurden inzwischen geändert. Bitte lade die Seite neu.' });
    acceptTerms(me.id);
    return sendJson(req, res, 200, meResponse(dbGet('SELECT * FROM users WHERE id=?', [me.id])));
  }
  if (p === '/api/me/go-ok' && req.method === 'POST') {
    const b = await body();
    if (b.v !== GO_OK_VER) return sendJson(req, res, 409, { error: 'Der Hinweis wurde inzwischen geändert. Bitte lade die Seite neu.' });
    dbRun('UPDATE users SET go_ok=? WHERE id=?', [JSON.stringify({ v: GO_OK_VER, at: nowIso() }), me.id]);
    return sendJson(req, res, 200, meResponse(dbGet('SELECT * FROM users WHERE id=?', [me.id])));
  }
  if (p === '/api/me' && req.method === 'PUT') {
    const b = await body(32 * 1024);
    if (b.name !== undefined) { const n = cleanName(b.name); if (!n) return sendJson(req, res, 400, { error: 'Bitte deinen Namen eingeben' }); dbRun('UPDATE users SET name=? WHERE id=?', [n, me.id]); }
    if (b.profile) dbRun('UPDATE users SET profile=? WHERE id=?', [JSON.stringify(cleanProfile(b.profile, areaIdSet)), me.id]);
    if (b.prefs) dbRun('UPDATE users SET prefs=? WHERE id=?', [JSON.stringify(cleanUserPrefs({ ...JSON.parse(me.prefs || '{}'), ...b.prefs })), me.id]);
    return sendJson(req, res, 200, meResponse(dbGet('SELECT * FROM users WHERE id=?', [me.id])));
  }
  // Persönlicher Score: was AFC gelernt hat, und ein/aus (lib/personal.js)
  if (p === '/api/me/personal' && req.method === 'GET') {
    const lvl = LEVELS[u.searchParams.get('level')] ? u.searchParams.get('level') : (cleanUserPrefs(JSON.parse(me.prefs || '{}')).level || DEFAULT_LEVEL);
    return sendJson(req, res, 200, personalPayload(me.id, lvl));
  }
  if (p === '/api/me/personal' && req.method === 'POST') {
    const b = await body(1024);
    dbRun('UPDATE users SET prefs=? WHERE id=?', [JSON.stringify(cleanUserPrefs({ ...JSON.parse(me.prefs || '{}'), personal: b.on !== false })), me.id]);
    personalMemo.clear(); invalidate();
    return sendJson(req, res, 200, { ok: true, on: b.on !== false });
  }
  if (p === '/api/me/photo' && (req.method === 'PUT' || req.method === 'DELETE')) {
    if (req.method === 'DELETE') { dbRun('DELETE FROM photos WHERE uid=?', [me.id]); dbRun('UPDATE users SET photo_at=NULL WHERE id=?', [me.id]); }
    else {
      const ph = cleanPhoto((await body(600 * 1024)).photo);
      if (!ph) return sendJson(req, res, 400, { error: 'Das Bild konnte nicht gelesen werden (JPEG oder PNG, höchstens 400 KB)' });
      dbRun('INSERT INTO photos(uid,type,data) VALUES(?,?,?) ON CONFLICT(uid) DO UPDATE SET type=excluded.type, data=excluded.data', [me.id, ph.type, ph.buf]);
      dbRun('UPDATE users SET photo_at=? WHERE id=?', [nowIso(), me.id]);
    }
    return sendJson(req, res, 200, meResponse(dbGet('SELECT * FROM users WHERE id=?', [me.id])));
  }
  if (p === '/api/me/password' && req.method === 'POST') {
    const b = await body();
    if (!verifyPassword(b.old, me.pw)) return sendJson(req, res, 400, { error: 'Das bisherige Passwort stimmt nicht' });
    const bad = passwordProblem(b.password);
    if (bad) return sendJson(req, res, 400, { error: bad });
    dbRun('UPDATE users SET pw=? WHERE id=?', [hashPassword(b.password), me.id]);
    dbRun('DELETE FROM sessions WHERE uid=?', [me.id]);
    setSession(req, res, me.id);
    return sendJson(req, res, 200, { ok: true });
  }
  if (p === '/api/me/2fa' && req.method === 'GET') return sendJson(req, res, 200, { ok: true, on: has2fa(me), recoveryLeft: JSON.parse(me.recovery || '[]').length, required: ADMIN_2FA && me.role === 'admin' });
  if (p === '/api/me/2fa/start' && req.method === 'POST') {
    const b = await body();
    if (!verifyPassword(b.password, me.pw)) return sendJson(req, res, 400, { error: 'Das Passwort stimmt nicht' });
    if (has2fa(me)) return sendJson(req, res, 409, { error: 'Der zweite Schritt ist schon eingeschaltet' });
    const secret = newSecret();
    dbRun('UPDATE users SET totp_pending=? WHERE id=?', [seal(secret, SECRET_KEY()), me.id]);
    return sendJson(req, res, 200, { ok: true, secret, url: otpauthUrl(secret, me.email) });
  }
  if (p === '/api/me/2fa/enable' && req.method === 'POST') {
    const b = await body();
    const secret = unseal(me.totp_pending, SECRET_KEY());
    if (!secret) return sendJson(req, res, 400, { error: 'Bitte zuerst neu beginnen' });
    const step = verifyTotp(secret, b.code);
    if (step == null) return sendJson(req, res, 400, { error: 'Der Code stimmt nicht. Prüfe, ob die Uhrzeit am Handy stimmt, und nimm den aktuellen Code.' });
    const codes = newRecoveryCodes();
    dbRun('UPDATE users SET totp=?, totp_step=?, totp_pending=NULL, recovery=? WHERE id=?', [me.totp_pending, step, JSON.stringify(codes.map(hashRecovery)), me.id]);
    // andere Geräte abmelden: wer das Passwort kannte, kommt ohne Code nicht mehr rein
    const cur = tokenHash(parseCookies(req.headers.cookie)[COOKIE] || '');
    dbRun('DELETE FROM sessions WHERE uid=? AND token<>?', [me.id, cur]);
    return sendJson(req, res, 200, { ok: true, codes });
  }
  if (p === '/api/me/2fa/recovery' && req.method === 'POST') {
    const b = await body();
    if (!verifyPassword(b.password, me.pw)) return sendJson(req, res, 400, { error: 'Das Passwort stimmt nicht' });
    if (!has2fa(me)) return sendJson(req, res, 400, { error: 'Der zweite Schritt ist nicht eingeschaltet' });
    const codes = newRecoveryCodes();
    dbRun('UPDATE users SET recovery=? WHERE id=?', [JSON.stringify(codes.map(hashRecovery)), me.id]);
    return sendJson(req, res, 200, { ok: true, codes });
  }
  if (p === '/api/me/2fa/disable' && req.method === 'POST') {
    const b = await body();
    if (!verifyPassword(b.password, me.pw)) return sendJson(req, res, 400, { error: 'Das Passwort stimmt nicht' });
    if (ADMIN_2FA && me.role === 'admin') return sendJson(req, res, 400, { error: 'Für das Admin-Konto bleibt der zweite Schritt Pflicht.' });
    const ok = verifyTotp(unseal(me.totp, SECRET_KEY()), b.code, { lastStep: me.totp_step }) != null || useRecovery(JSON.parse(me.recovery || '[]'), b.code);
    if (!ok) return sendJson(req, res, 400, { error: 'Der Code stimmt nicht' });
    dbRun('UPDATE users SET totp=NULL, totp_step=-1, totp_pending=NULL, recovery=NULL WHERE id=?', [me.id]);
    return sendJson(req, res, 200, { ok: true });
  }
  if (p === '/api/me/sessions' && req.method === 'GET') {
    const cur = tokenHash(parseCookies(req.headers.cookie)[COOKIE] || '');
    const list = dbAll('SELECT token, created, expires, device FROM sessions WHERE uid=? AND expires>? ORDER BY created DESC', [me.id, nowIso()])
      .map(r => ({ id: sessionId(r.token), created: r.created, expires: r.expires, device: r.device, current: r.token === cur }));
    return sendJson(req, res, 200, { ok: true, sessions: list });
  }
  const sm = p.match(/^\/api\/me\/sessions\/([\w-]{12}|andere)$/);
  if (sm && req.method === 'DELETE') {
    const cur = tokenHash(parseCookies(req.headers.cookie)[COOKIE] || '');
    if (sm[1] === 'andere') dbRun('DELETE FROM sessions WHERE uid=? AND token<>?', [me.id, cur]);
    else for (const r of dbAll('SELECT token FROM sessions WHERE uid=?', [me.id])) if (sessionId(r.token) === sm[1]) dbRun('DELETE FROM sessions WHERE token=?', [r.token]);
    return sendJson(req, res, 200, { ok: true });
  }
  /* Routen 2.0: eigene Routen (Aufgaben mit Wendepunkten, lib/task.js), höchstens 100 je Konto */
  if (p === '/api/me/routen' && req.method === 'GET') return sendJson(req, res, 200, { items: dbAll('SELECT data FROM routen WHERE uid=? ORDER BY updated DESC', [me.id]).map(r => JSON.parse(r.data)) });
  const rtM = p.match(/^\/api\/me\/routen\/([A-Za-z0-9_-]{6,40})$/);
  if (rtM && req.method === 'PUT') {
    const t = normTask({ ...(await body(32 * 1024)), id: rtM[1] });
    if (!t) return sendJson(req, res, 400, { error: 'Route unvollständig: mindestens Start und Ziel' });
    const n = dbGet('SELECT COUNT(*) n FROM routen WHERE uid=? AND id<>?', [me.id, rtM[1]]).n;
    if (n >= 100) return sendJson(req, res, 409, { error: 'Du hast schon 100 Routen gespeichert. Lösche zuerst alte.' });
    t.updated = nowIso();
    dbRun('INSERT INTO routen (uid, id, data, updated) VALUES (?,?,?,?) ON CONFLICT(uid,id) DO UPDATE SET data=excluded.data, updated=excluded.updated', [me.id, rtM[1], JSON.stringify(t), t.updated]);
    return sendJson(req, res, 200, t);
  }
  if (rtM && req.method === 'DELETE') { dbRun('DELETE FROM routen WHERE uid=? AND id=?', [me.id, rtM[1]]); return sendJson(req, res, 200, { ok: true }); }
  if (p === '/api/me/export' && req.method === 'GET') {
    const data = { app: 'AFC', type: 'meine-daten', exportedAt: nowIso(), konto: { ...publicUser(me), lastSeen: me.last_seen, zweiterSchritt: has2fa(me) }, profil: cleanProfile(JSON.parse(me.profile || '{}')), einstellungen: cleanUserPrefs(JSON.parse(me.prefs || '{}')), flugbuch: logbookData(me.id), igcDateien: dbAll('SELECT flight_id flug, name, size, created FROM igc_files WHERE uid=?', [me.id]), hinweisAfcGo: goOkOf(me), waechter: dbAll('SELECT site_id, date, level FROM watch WHERE uid=?', [me.id]), rueckmeldungen: dbAll('SELECT at, kind, data FROM feedback WHERE uid=?', [me.id]).map(r => ({ at: r.at, kind: r.kind, ...JSON.parse(r.data) })), beitraege: dbAll('SELECT at, parent, data FROM posts WHERE uid=?', [me.id]).map(r => ({ at: r.at, antwortAuf: r.parent, ...JSON.parse(r.data) })), klassen: dbAll('SELECT c.name, c.school, m.role, m.joined FROM class_members m JOIN classes c ON c.id=m.class_id WHERE m.uid=?', [me.id]), briefings: dbAll('SELECT b.date, b.site_id, v.first_at, v.quiz FROM brief_views v JOIN briefs b ON b.id=v.brief_id WHERE v.uid=?', [me.id]).map(r => ({ tag: r.date, startplatz: siteNameOf(r.site_id), gesehen: r.first_at, quiz: r.quiz ? (({ right, total, at }) => ({ richtig: right, von: total, am: at }))(JSON.parse(r.quiz)) : null })), geraete: dbAll('SELECT created, expires, device FROM sessions WHERE uid=?', [me.id]), routen: dbAll('SELECT data FROM routen WHERE uid=? ORDER BY updated DESC', [me.id]).map(r => JSON.parse(r.data)) };
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="AFC-meine-Daten-${nowIso().slice(0, 10)}.json"`, 'Cache-Control': 'no-store', ...SEC });
    return res.end(JSON.stringify(data, null, 1));
  }
  if (p === '/api/me' && req.method === 'DELETE') {
    const b = await body();
    if (!verifyPassword(b.password, me.pw)) return sendJson(req, res, 400, { error: 'Das Passwort stimmt nicht' });
    if (me.role === 'admin' && dbGet("SELECT COUNT(*) n FROM users WHERE role='admin'").n <= 1 && userCount() > 1) return sendJson(req, res, 400, { error: 'Du bist der einzige Admin. Lösche zuerst die anderen Konten.' });
    await backup(db, path.join(backupsDir, `afc-vor-loeschen-${nowIso().replace(/[:.]/g, '-')}.sqlite`)).catch(() => {});
    deleteUserData(me.id);
    clearSession(res);
    return sendJson(req, res, 200, { ok: true });
  }
  const ph = p.match(/^\/api\/photo\/([\w-]{6,20})$/);
  if (ph && req.method === 'GET') {
    const r = dbGet('SELECT type, data FROM photos WHERE uid=?', [ph[1]]);
    if (!r) return sendJson(req, res, 404, { error: 'kein Bild' });
    res.writeHead(200, { 'Content-Type': r.type, 'Cache-Control': 'private, max-age=31536000, immutable', 'Content-Length': r.data.length, ...SEC });
    return res.end(Buffer.from(r.data));
  }
  // Rückmeldungen aus der App (Idee, Fehler, «heute nicht gestartet», Umfrage)
  if (p === '/api/feedback' && req.method === 'POST') {
    if (limited(req, 'feedback', 20)) return sendJson(req, res, 429, { error: 'zu viele Rückmeldungen, bitte später' });
    const b = await body(420 * 1024);
    const f = cleanFeedback(b);
    if (!f) return sendJson(req, res, 400, { error: 'Bitte etwas schreiben' });
    const shot = typeof b.shot === 'string' && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(b.shot) && b.shot.length < 400 * 1024 ? b.shot : null;
    dbRun('INSERT INTO feedback(uid,at,kind,data) VALUES(?,?,?,?)', [me.id, nowIso(), f.kind, JSON.stringify({ ...f, shot })]);
    return sendJson(req, res, 200, { ok: true });
  }
  if (p === '/api/feedback' && req.method === 'GET') {
    return sendJson(req, res, 200, { ok: true, items: dbAll('SELECT at, kind, data FROM feedback WHERE uid=? ORDER BY at DESC LIMIT 50', [me.id]).map(r => { const d = JSON.parse(r.data); delete d.shot; return { at: r.at, kind: r.kind, ...d }; }) });
  }

  // Austausch unter den Piloten (lib/community.js): Beiträge, Antworten, «Daumen hoch», Tagesbild je Startplatz
  const grpQ = Number(u.searchParams.get('grp')) || null;
  if (p === '/api/community' && req.method === 'GET') return sendJson(req, res, 200, communityData(me, u.searchParams.get('date'), grpQ));
  if (p === '/api/community' && req.method === 'POST') {
    if (limited(req, 'community', 10)) return sendJson(req, res, 429, { error: 'zu viele Beiträge, bitte kurz warten' });
    const b = await body(8 * 1024);
    const post = cleanPost(b, zurichDay());
    if (!post) return sendJson(req, res, 400, { error: 'Bitte etwas schreiben' });
    // In einer eigenen Gruppe nur Mitglieder; Antworten erben die Gruppe des Beitrags
    let grp = Number.isInteger(b.grp) && b.grp > 0 ? b.grp : null;
    if (post.parent) { const top = dbGet('SELECT grp FROM posts WHERE id=? AND parent IS NULL', [post.parent]); if (!top) return sendJson(req, res, 404, { error: 'Beitrag nicht mehr da' }); grp = top.grp ?? null; }
    if (grp && !memberRole(grp, me.id)) return sendJson(req, res, 403, { error: 'Du bist nicht in dieser Gruppe.' });
    const { parent, ...data } = post;
    const ins = dbRun('INSERT INTO posts(uid,at,parent,data,grp) VALUES(?,?,?,?,?)', [me.id, nowIso(), parent, JSON.stringify(data), grp]);
    groupPush({ id: Number(ins.lastInsertRowid), uid: me.id, parent, name: me.name, grp, grpName: grp ? dbGet('SELECT name FROM classes WHERE id=?', [grp])?.name : null, ...data }).catch(e => console.warn('Gruppen-Push', errMsg(e)));
    return sendJson(req, res, 200, communityData(me, b.view, grp));
  }
  const cm = p.match(/^\/api\/community\/(\d{1,12})(\/like)?$/);
  if (cm && req.method === 'POST' && cm[2]) {
    const id = Number(cm[1]);
    const pr = dbGet('SELECT grp FROM posts WHERE id=?', [id]);
    if (!pr || (pr.grp && !memberRole(pr.grp, me.id))) return sendJson(req, res, 404, { error: 'Beitrag nicht mehr da' });
    if (dbGet('SELECT 1 x FROM post_likes WHERE post_id=? AND uid=?', [id, me.id])) dbRun('DELETE FROM post_likes WHERE post_id=? AND uid=?', [id, me.id]);
    else dbRun('INSERT INTO post_likes(post_id,uid) VALUES(?,?)', [id, me.id]);
    return sendJson(req, res, 200, communityData(me, u.searchParams.get('date'), pr.grp ?? null));
  }
  if (cm && req.method === 'DELETE' && !cm[2]) {
    const id = Number(cm[1]), row = dbGet('SELECT uid, grp FROM posts WHERE id=?', [id]);
    if (!row || (row.grp && !memberRole(row.grp, me.id))) return sendJson(req, res, 404, { error: 'Beitrag nicht mehr da' });
    if (row.uid !== me.id && me.role !== 'admin' && !(row.grp && memberRole(row.grp, me.id) === 'teacher')) return sendJson(req, res, 403, { error: 'nur eigene Beiträge' });
    for (const x of [id, ...dbAll('SELECT id FROM posts WHERE parent=?', [id]).map(r => r.id)]) { dbRun('DELETE FROM post_likes WHERE post_id=?', [x]); dbRun('DELETE FROM posts WHERE id=?', [x]); }
    return sendJson(req, res, 200, communityData(me, u.searchParams.get('date'), row.grp ?? null));
  }

  // Flugschul-Modus: Klassen, Morgenblick, Briefings, Tagesquiz
  if (p === '/api/schule' || p.startsWith('/api/schule/')) return schoolRoute(req, res, p, u, me, body);

  // Persönlicher Einladungslink: jeder Pilot kann bis zu 5 Kollegen einladen (zählt, wer wen gebracht hat)
  // Eigener Warteliste-Link für Tester (12.22): zählt, wie viele Piloten jemand auf die Warteliste gebracht hat
  // iPhone-Widget: persönlicher Schlüssel nur zum Lesen des besten Startplatzes (lib/widget.js)
  if (p === '/api/me/widget' && req.method === 'GET') {
    const r = dbGet('SELECT created, last_used FROM widget_keys WHERE uid=?', [me.id]);
    return sendJson(req, res, 200, { ok: true, has: !!r, created: r?.created || null, lastUsed: r?.last_used || null });
  }
  if (p === '/api/me/widget' && req.method === 'POST') {
    const key = newToken();
    dbRun('DELETE FROM widget_keys WHERE uid=?', [me.id]);
    dbRun('INSERT INTO widget_keys(hash,uid,created) VALUES(?,?,?)', [tokenHash(key), me.id, nowIso()]);
    const base = publicBase(req);
    return sendJson(req, res, 200, { ok: true, has: true, created: nowIso(), url: `${base}/api/widget?k=${key}`, script: scriptableScript({ base, key }) });
  }
  if (p === '/api/me/widget' && req.method === 'DELETE') {
    dbRun('DELETE FROM widget_keys WHERE uid=?', [me.id]);
    return sendJson(req, res, 200, { ok: true, has: false });
  }
  if (p === '/api/me/warteliste' && req.method === 'GET') {
    let c = dbGet('SELECT code FROM wl_codes WHERE uid=?', [me.id])?.code;
    for (let i = 0; !c && i < 5; i++) { const k = crypto.randomBytes(6).toString('base64url').replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 6); if (k.length >= 5 && !dbGet('SELECT 1 x FROM wl_codes WHERE code=?', [k])) { dbRun('INSERT INTO wl_codes(uid,code) VALUES(?,?)', [me.id, k]); c = k; } }
    const brought = c ? dbGet('SELECT COUNT(*) n FROM waitlist WHERE ref=?', [c]).n : 0;
    return sendJson(req, res, 200, { ok: true, code: c, path: '/start?von=' + c, brought, total: dbGet('SELECT COUNT(*) n FROM waitlist').n });
  }
  if (p === '/api/me/invite' && (req.method === 'GET' || req.method === 'POST')) {
    let r = dbGet("SELECT * FROM invites WHERE kind='ref' AND uid=? AND expires>? AND uses<max_uses ORDER BY created DESC LIMIT 1", [me.id, nowIso()]);
    if (!r && req.method === 'POST') {
      const code = newCode(10), expires = new Date(Date.now() + REF_DAYS * 86400000).toISOString();
      dbRun("INSERT INTO invites(code,kind,note,uid,created,expires,max_uses) VALUES(?,'ref',?,?,?,?,?)", [code, 'von ' + me.name, me.id, nowIso(), expires, REF_MAX]);
      r = dbGet('SELECT * FROM invites WHERE code=?', [code]);
    }
    const brought = dbGet("SELECT COUNT(*) n FROM users u JOIN invites i ON i.code=u.invited_via WHERE i.kind='ref' AND i.uid=?", [me.id]).n;
    return sendJson(req, res, 200, { ok: true, brought, invite: r ? { code: r.code, uses: r.uses || 0, max: r.max_uses, expires: r.expires } : null });
  }

  // Admin: Einladungen, Überblick über die Testphase
  if (p.startsWith('/api/admin/')) {
    if (me.role !== 'admin') return sendJson(req, res, 403, { error: 'nur für den Admin' });
    if (ADMIN_2FA && !has2fa(me)) return sendJson(req, res, 403, { error: 'Bitte zuerst unter Profil › Konto den zweiten Schritt (Authenticator-App) einschalten. Für das Admin-Konto ist er Pflicht.', need2fa: true });
    const r2 = p.match(/^\/api\/admin\/user\/([\w-]{6,20})\/2fa$/);
    if (r2 && req.method === 'DELETE') {
      // Pilot hat Handy und Notfall-Codes verloren: zweiten Schritt zurücksetzen und überall abmelden
      dbRun('UPDATE users SET totp=NULL, totp_step=-1, totp_pending=NULL, recovery=NULL WHERE id=?', [r2[1]]);
      dbRun('DELETE FROM sessions WHERE uid=?', [r2[1]]);
      return sendJson(req, res, 200, { ok: true });
    }
    if (p === '/api/admin/warteliste' && req.method === 'GET') {
      const names = Object.fromEntries(dbAll('SELECT w.code, u.name FROM wl_codes w JOIN users u ON u.id=w.uid').map(x => [x.code, x.name]));
      const list = dbAll('SELECT id, email, name, area, ref, school, at FROM waitlist ORDER BY id').map((x, i) => ({ place: i + 1, email: x.email, name: x.name, area: x.area, via: x.ref ? names[x.ref] || x.ref : null, school: !!x.school, at: x.at }));
      if (u.searchParams.get('csv')) {
        const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const csv = '﻿Platz;E-Mail;Vorname;Gebiet;Über;Schule;Datum\n' + list.map(x => [x.place, x.email, x.name, x.area, x.via, x.school ? 'ja' : '', x.at.slice(0, 10)].map(q).join(';')).join('\n');
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="AFC-Warteliste-${nowIso().slice(0, 10)}.csv"`, 'Cache-Control': 'no-store', ...SEC });
        return res.end(csv);
      }
      const by = {}; for (const x of list) if (x.via) by[x.via] = (by[x.via] || 0) + 1;
      return sendJson(req, res, 200, { ok: true, list: list.slice().reverse(), total: list.length, founderLeft: founderLeft(list.length), schools: list.filter(x => x.school).length, byTester: Object.entries(by).sort((a, b) => b[1] - a[1]) });
    }
    // Fluglehrer freischalten: darf Klassen einrichten und Briefings senden
    if (p === '/api/admin/teacher' && req.method === 'POST') {
      const b = await body(), t = dbGet('SELECT id FROM users WHERE id=?', [String(b.uid || '')]);
      if (!t) return sendJson(req, res, 404, { error: 'Pilot nicht gefunden' });
      if (b.on) dbRun('INSERT OR IGNORE INTO teachers(uid,at,by_uid) VALUES(?,?,?)', [t.id, nowIso(), me.id]);
      else dbRun('DELETE FROM teachers WHERE uid=?', [t.id]);
      return sendJson(req, res, 200, { ok: true, teacher: !!b.on });
    }
    if (p === '/api/admin/overview' && req.method === 'GET') {
      const users = dbAll('SELECT * FROM users ORDER BY created').map(x => ({ ...publicUser(x), twofa: has2fa(x), lastSeen: x.last_seen, profile: cleanProfile(JSON.parse(x.profile || '{}')), stats: userStats(x.id), push: dbGet('SELECT COUNT(*) n FROM push_subs WHERE uid=?', [x.id]).n, feedback: dbGet('SELECT COUNT(*) n FROM feedback WHERE uid=?', [x.id]).n, teacher: x.role === 'admin' || !!dbGet('SELECT 1 x FROM teachers WHERE uid=?', [x.id]) }));
      const names = Object.fromEntries(users.map(x => [x.id, x.name]));
      const invOf = Object.fromEntries(dbAll('SELECT code, kind, note, uid FROM invites').map(x => [x.code, x]));
      const raw = Object.fromEntries(dbAll('SELECT id, invited_via FROM users').map(x => [x.id, x.invited_via]));
      for (const x of users) {
        const iv = invOf[raw[x.id]];
        x.invitedBy = String(raw[x.id] || '').startsWith('klasse:') ? 'Klassen-Link ' + (dbGet('SELECT name FROM classes WHERE id=?', [Number(raw[x.id].slice(7))])?.name || '') : !iv ? null : iv.kind === 'ref' ? names[iv.uid] || '(gelöscht)' : iv.note || (iv.kind === 'group' ? 'Gruppenlink' : 'Einladung');
        x.brought = users.filter(y => invOf[raw[y.id]]?.kind === 'ref' && invOf[raw[y.id]].uid === x.id).length;
      }
      const invites = dbAll('SELECT * FROM invites ORDER BY created DESC LIMIT 60').map(x => ({ code: x.code, kind: x.kind, note: x.note, created: x.created, expires: x.expires, usedBy: x.used_by ? names[x.used_by] || '(gelöscht)' : null, usedAt: x.used_at, forUser: x.uid ? names[x.uid] || null : null, max: x.max_uses || null, uses: x.uses || 0 }));
      const feedback = dbAll('SELECT id, uid, at, kind, data, done FROM feedback ORDER BY at DESC LIMIT 200').map(r => ({ id: r.id, at: r.at, kind: r.kind, done: !!r.done, who: names[r.uid] || '(gelöscht)', ...JSON.parse(r.data) }));
      const errors = dbAll('SELECT id, uid, at, n, data FROM client_errors ORDER BY at DESC LIMIT 60').map(r => ({ id: r.id, at: r.at, n: r.n, who: names[r.uid] || '–', ...JSON.parse(r.data) }));
      const verdicts = {};
      for (const r of dbAll("SELECT data FROM logbook WHERE kind='flight'")) { const v = JSON.parse(r.data).afcVerdict; if (v) verdicts[v] = (verdicts[v] || 0) + 1; }
      const today = zurichDay(), dAgo = n => zurichDay(Date.now() - n * 86400000);
      const days = new Map();
      for (const r of dbAll('SELECT uid, day FROM user_days WHERE day>=?', [dAgo(29)])) { if (!days.has(r.uid)) days.set(r.uid, []); days.get(r.uid).push(r.day); }
      for (const x of users) { const ds = days.get(x.id) || []; x.days14 = ds.filter(d => d >= dAgo(13)).length; x.days30 = ds.length; }
      const activeIn = n => users.filter(x => (days.get(x.id) || []).some(d => d >= dAgo(n - 1))).length;
      const usage = { today: activeIn(1), week: activeIn(7), month: activeIn(30), posts7: dbGet('SELECT COUNT(*) n FROM posts WHERE at>=?', [new Date(Date.now() - 7 * 86400000).toISOString()]).n, since: dbGet('SELECT MIN(day) d FROM user_days')?.d || today };
      const ts = testState();
      const test = { ...ts.progress, ...testBreakdown({ flights: ts.flights, areaOf: id => SITE_GROUP[id] || null, names }) };
      return sendJson(req, res, 200, { ok: true, test, users, usage, learned: groupLearned(), backup: backupStatus(), invites, feedback, errors, verdicts, groups: pilotGroups(users), licenses: LICENSES, styles: STYLES, kinds: FEEDBACK_KINDS, reasons: NOFLY_REASONS, survey: !!kvGet('survey'), notice: currentNotice(), staging: STAGING });
    }
    if (p === '/api/admin/usage' && req.method === 'GET') {
      const days = Math.max(1, Math.min(USAGE_KEEP_DAYS, Number(u.searchParams.get('days')) || 7));
      const today = zurichDay(), from = zurichDay(Date.now() - (days - 1) * 86400000);
      const users = dbAll('SELECT id, name, role FROM users');
      const activeDays = new Map();
      for (const r of dbAll('SELECT uid, day FROM user_days')) { if (!activeDays.has(r.uid)) activeDays.set(r.uid, []); activeDays.get(r.uid).push(r.day); }
      const rows = dbAll('SELECT uid, day, kind, key, n, secs FROM usage_ev WHERE day>=?', [from]);
      const since = dbGet('SELECT MIN(day) d FROM usage_ev')?.d || null;
      return sendJson(req, res, 200, { ok: true, days, from, today, since, ...usageSummary(rows, { users, activeDays, today, from, withAdmin: u.searchParams.get('admin') === '1' }) });
    }
    if (p === '/api/admin/zonen' && req.method === 'GET') return sendJson(req, res, 200, { ok: true, zonen: ZONEN_ON ? ZON.status() : [] });
    if (p === '/api/admin/statusmeldung' && req.method === 'PUT') {
      const r = cleanNotice(await body());
      if (r.error) return sendJson(req, res, 400, { error: r.error });
      kvSet('statusmeldung', r.notice ? JSON.stringify(r.notice) : null);
      state.payloads.clear();
      return sendJson(req, res, 200, { ok: true, notice: activeNotice(r.notice) });
    }
    if (p === '/api/admin/survey' && req.method === 'PUT') { const b = await body(); kvSet('survey', b.on ? nowIso() : null); return sendJson(req, res, 200, { ok: true, survey: !!b.on }); }
    if (p === '/api/admin/invite' && req.method === 'POST') {
      const b = await body();
      const kind = b.kind === 'reset' ? 'reset' : b.kind === 'group' ? 'group' : 'invite';
      const uid = kind === 'reset' ? String(b.uid || '') : null;
      if (kind === 'reset' && !dbGet('SELECT 1 x FROM users WHERE id=?', [uid])) return sendJson(req, res, 404, { error: 'Konto nicht gefunden' });
      const max = kind === 'group' ? Math.round(Number(b.max)) : null;
      if (kind === 'group' && !(max >= 2 && max <= GROUP_MAX)) return sendJson(req, res, 400, { error: `Ein Gruppenlink gilt für 2 bis ${GROUP_MAX} Personen` });
      const code = newCode(10), days = kind === 'reset' ? 3 : Math.min(60, Math.max(1, Number(b.days) || (kind === 'group' ? 14 : 30)));
      const expires = new Date(Date.now() + days * 86400000).toISOString();
      dbRun('INSERT INTO invites(code,kind,note,uid,created,expires,max_uses) VALUES(?,?,?,?,?,?,?)', [code, kind, cleanText(b.note, 60) || null, uid, nowIso(), expires, max]);
      return sendJson(req, res, 200, { ok: true, code, kind, expires, max });
    }
    const di = p.match(/^\/api\/admin\/invite\/([a-z0-9]{6,20})$/);
    if (di && req.method === 'DELETE') { dbRun("DELETE FROM invites WHERE code=? AND (used_by IS NULL OR kind='group')", [di[1]]); return sendJson(req, res, 200, { ok: true }); }
    const fd = p.match(/^\/api\/admin\/feedback\/(\d+)$/);
    if (fd && req.method === 'PUT') { const b = await body(); dbRun('UPDATE feedback SET done=? WHERE id=?', [b.done ? 1 : 0, Number(fd[1])]); return sendJson(req, res, 200, { ok: true }); }
    const fs2 = p.match(/^\/api\/admin\/feedback\/(\d+)\/shot$/);
    if (fs2 && req.method === 'GET') { const r = dbGet('SELECT data FROM feedback WHERE id=?', [Number(fs2[1])]); return sendJson(req, res, 200, { ok: true, shot: r ? JSON.parse(r.data).shot || null : null }); }
    if (p === '/api/admin/backup' && req.method === 'GET') return sendFullBackup(req, res, 'admin');
    if (p === '/api/admin/backup/status' && req.method === 'GET') return sendJson(req, res, 200, { ok: true, ...backupStatus() });
    if (p === '/api/admin/backup/key' && req.method === 'POST') {
      const key = newToken();
      kvSet('backup-key', tokenHash(key)); kvSet('backup-key-at', nowIso());
      return sendJson(req, res, 200, { ok: true, ...backupStatus(), key });
    }
    if (p === '/api/admin/backup/key' && req.method === 'DELETE') { kvSet('backup-key', null); kvSet('backup-key-at', null); return sendJson(req, res, 200, { ok: true, ...backupStatus() }); }
    if (p === '/api/admin/errors' && req.method === 'DELETE') { dbRun('DELETE FROM client_errors'); return sendJson(req, res, 200, { ok: true }); }
    const du = p.match(/^\/api\/admin\/user\/([\w-]{6,20})$/);
    if (du && req.method === 'DELETE') {
      if (du[1] === me.id) return sendJson(req, res, 400, { error: 'Das eigene Konto unter «Konto löschen» löschen' });
      await backup(db, path.join(backupsDir, `afc-vor-loeschen-${nowIso().replace(/[:.]/g, '-')}.sqlite`)).catch(() => {});
      deleteUserData(du[1]);
      return sendJson(req, res, 200, { ok: true });
    }
    return sendJson(req, res, 404, { error: 'unbekannt' });
  }
  return sendJson(req, res, 404, { error: 'unbekannt' });
}
/** JavaScript-Fehler aus der App: gleiche Meldungen werden gezählt statt gespeichert. */
function clientErrorRoute(req, res, body) {
  const e = cleanClientError(body);
  if (!e) return sendJson(req, res, 400, { error: 'leer' });
  const uid = uidOf(req) || null, sig = crypto.createHash('sha1').update(e.msg + '|' + e.src + '|' + e.line).digest('hex').slice(0, 16);
  const row = dbGet('SELECT id FROM client_errors WHERE sig=? AND COALESCE(uid,\'\')=?', [sig, uid || '']);
  if (row) dbRun('UPDATE client_errors SET n=n+1, at=?, data=? WHERE id=?', [nowIso(), JSON.stringify(e), row.id]);
  else dbRun('INSERT INTO client_errors(uid,at,sig,data) VALUES(?,?,?,?)', [uid, nowIso(), sig, JSON.stringify(e)]);
  dbRun('DELETE FROM client_errors WHERE id NOT IN (SELECT id FROM client_errors ORDER BY at DESC LIMIT 300)');
  return sendJson(req, res, 200, { ok: true });
}

/* ------------------------------------------------------------------ Statische Dateien */
const STATIC = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']], ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/vorab.js', ['vorab.js', 'text/javascript; charset=utf-8']], ['/app.js', ['app.js', 'text/javascript; charset=utf-8']], ['/app-entscheid.js', ['app-entscheid.js', 'text/javascript; charset=utf-8']], ['/app-flugbuch.js', ['app-flugbuch.js', 'text/javascript; charset=utf-8']], ['/app-dialoge.js', ['app-dialoge.js', 'text/javascript; charset=utf-8']], ['/app-karte.js', ['app-karte.js', 'text/javascript; charset=utf-8']], ['/app-routen.js', ['app-routen.js', 'text/javascript; charset=utf-8']], ['/app-schnitt.js', ['app-schnitt.js', 'text/javascript; charset=utf-8']], ['/app-flugtag.js', ['app-flugtag.js', 'text/javascript; charset=utf-8']], ['/app-plaetze.js', ['app-plaetze.js', 'text/javascript; charset=utf-8']], ['/app-aktionen.js', ['app-aktionen.js', 'text/javascript; charset=utf-8']], ['/app-konto.js', ['app-konto.js', 'text/javascript; charset=utf-8']], ['/app-3d.js', ['app-3d.js', 'text/javascript; charset=utf-8']], ['/app-filme.js', ['app-filme.js', 'text/javascript; charset=utf-8']], ['/app-gruppe.js', ['app-gruppe.js', 'text/javascript; charset=utf-8']], ['/app-start.js', ['app-start.js', 'text/javascript; charset=utf-8']], ['/view3d.js', ['view3d.js', 'text/javascript; charset=utf-8']], ['/welt.js', ['welt.js', 'text/javascript; charset=utf-8']], ['/motion.js', ['motion.js', 'text/javascript; charset=utf-8']], ['/app.css', ['app.css', 'text/css; charset=utf-8']],
  ['/sw.js', ['sw.js', 'text/javascript; charset=utf-8', true]], ['/sw_7.2.js', ['sw.js', 'text/javascript; charset=utf-8', true]],
  ['/manifest.json', ['manifest.json', 'application/manifest+json; charset=utf-8']],
  ['/seite.css', ['seite.css', 'text/css; charset=utf-8']],
  ['/privacy', ['privacy.html', 'text/html; charset=utf-8']], ['/nutzung', ['nutzung.html', 'text/html; charset=utf-8']], ['/impressum', ['impressum.html', 'text/html; charset=utf-8']], ['/quellen', ['quellen.html', 'text/html; charset=utf-8']], ['/privacy.html', ['privacy.html', 'text/html; charset=utf-8']],
  ['/pilot.js', ['lib/pilot.js', 'text/javascript; charset=utf-8']],
  // Sprachen (lib/i18n.js): Übersetzer und Wörterbücher für Französisch und Italienisch
  ['/i18n.js', ['lib/i18n.js', 'text/javascript; charset=utf-8']], ...['fr', 'it', 'en', 'fr-lernen', 'it-lernen', 'en-lernen'].map(f => ['/i18n/' + f + '.json', ['i18n/' + f + '.json', 'application/json; charset=utf-8']]),
  ['/route.js', ['lib/route.js', 'text/javascript; charset=utf-8']], ['/schnitt.js', ['lib/schnitt.js', 'text/javascript; charset=utf-8']], ['/task.js', ['lib/task.js', 'text/javascript; charset=utf-8']], ['/go-task.js', ['lib/go-task.js', 'text/javascript; charset=utf-8']],
  ['/airspace.js', ['lib/airspace.js', 'text/javascript; charset=utf-8']], ['/luftstatus.js', ['lib/luftstatus.js', 'text/javascript; charset=utf-8']],
  ['/logbook.js', ['lib/logbook.js', 'text/javascript; charset=utf-8']],
  ['/igc.js', ['lib/igc.js', 'text/javascript; charset=utf-8']],
  // AFC Go: Flugkarte (lädt erst beim Öffnen), Flug-Logik, Gelände, Demo-Flug, Hochladen vom iPhone
  ['/go.js', ['go.js', 'text/javascript; charset=utf-8']], ['/go.css', ['go.css', 'text/css; charset=utf-8']],
  ['/go-lib.js', ['lib/go.js', 'text/javascript; charset=utf-8']], ['/gewitter-lib.js', ['lib/gewitter.js', 'text/javascript; charset=utf-8']], ['/pano.js', ['lib/pano.js', 'text/javascript; charset=utf-8']],
  ['/go-demo.js', ['lib/go-demo.js', 'text/javascript; charset=utf-8']], ['/notfall.js', ['lib/notfall.js', 'text/javascript; charset=utf-8']], ['/go-offline.js', ['lib/go-offline.js', 'text/javascript; charset=utf-8']], ['/golive.js', ['golive.js', 'text/javascript; charset=utf-8']], ['/go-upload.js', ['lib/go-upload.js', 'text/javascript; charset=utf-8']],
  ['/lernen.js', ['lib/lernen.js', 'text/javascript; charset=utf-8']], ['/lernen-ui.js', ['lernen-ui.js', 'text/javascript; charset=utf-8']], ['/lernen-3d.js', ['lernen-3d.js', 'text/javascript; charset=utf-8']], ['/lernen-3d-szenen.js', ['lernen-3d-szenen.js', 'text/javascript; charset=utf-8']],
  // Realistische Lern-Szenen (Three.js, MIT) mit Gelände und Wind
  ['/lernen-real.js', ['lernen-real.js', 'text/javascript; charset=utf-8']], ['/lernen-real-szenen.js', ['lernen-real-szenen.js', 'text/javascript; charset=utf-8']], ['/lernen-schirm.js', ['lernen-schirm.js', 'text/javascript; charset=utf-8']], ['/schirm-modell.js', ['schirm-modell.js', 'text/javascript; charset=utf-8']], ['/lernen-real-helfer.js', ['lernen-real-helfer.js', 'text/javascript; charset=utf-8']], ['/lernen-real-manoever.js', ['lernen-real-manoever.js', 'text/javascript; charset=utf-8']],
  ['/vendor/three/three.module.js', ['vendor/three/three.module.js', 'text/javascript; charset=utf-8']], ['/vendor/three/three.core.js', ['vendor/three/three.core.js', 'text/javascript; charset=utf-8']], ['/vendor/three/addons/objects/Sky.js', ['vendor/three/addons/objects/Sky.js', 'text/javascript; charset=utf-8']],
  // Flugfilm und echte Welt mit Three.js WebGPU (welt3.js), Video-Verpackung MP4 (mp4-muxer, MIT)
  ['/welt-cams.js', ['welt-cams.js', 'text/javascript; charset=utf-8']], ['/webcam3d.js', ['webcam3d.js', 'text/javascript; charset=utf-8']], ['/startplatz-splat.js', ['startplatz-splat.js', 'text/javascript; charset=utf-8']], ['/vendor/three/addons/splat/GaussianSplat.js', ['vendor/three/addons/splat/GaussianSplat.js', 'text/javascript; charset=utf-8']], ['/vendor/three/addons/splat/CountingSort.js', ['vendor/three/addons/splat/CountingSort.js', 'text/javascript; charset=utf-8']], ['/vendor/three/addons/splat/GaussianSplatUtils.js', ['vendor/three/addons/splat/GaussianSplatUtils.js', 'text/javascript; charset=utf-8']], ['/vendor/three/addons/splat/SPZLoader.js', ['vendor/three/addons/splat/SPZLoader.js', 'text/javascript; charset=utf-8']], ['/vendor/three/addons/splat/GaussianSplatPLYLoader.js', ['vendor/three/addons/splat/GaussianSplatPLYLoader.js', 'text/javascript; charset=utf-8']], ['/vendor/three/addons/splat/PLYLoader.js', ['vendor/three/addons/splat/PLYLoader.js', 'text/javascript; charset=utf-8']], ['/vendor/three/addons/splat/fflate.module.js', ['vendor/three/addons/splat/fflate.module.js', 'text/javascript; charset=utf-8']], ['/vendor/three/addons/splat/zstddec.module.js', ['vendor/three/addons/splat/zstddec.module.js', 'text/javascript; charset=utf-8']], ['/flugfilm.js', ['flugfilm.js', 'text/javascript; charset=utf-8']], ['/flugfilm-regie.js', ['flugfilm-regie.js', 'text/javascript; charset=utf-8']], ['/welt3.js', ['welt3.js', 'text/javascript; charset=utf-8']], ['/vendor/three/three.webgpu.js', ['vendor/three/three.webgpu.js', 'text/javascript; charset=utf-8']], ['/vendor/three/three.tsl.js', ['vendor/three/three.tsl.js', 'text/javascript; charset=utf-8']], ['/vendor/three/addons/gpu/SkyMesh.js', ['vendor/three/addons/gpu/SkyMesh.js', 'text/javascript; charset=utf-8']], ['/vendor/three/addons/gpu/WaterMesh.js', ['vendor/three/addons/gpu/WaterMesh.js', 'text/javascript; charset=utf-8']], ['/vendor/three/addons/gpu/CSMShadowNode.js', ['vendor/three/addons/gpu/CSMShadowNode.js', 'text/javascript; charset=utf-8']], ['/vendor/three/addons/gpu/CSMFrustum.js', ['vendor/three/addons/gpu/CSMFrustum.js', 'text/javascript; charset=utf-8']], ['/vendor/mp4-muxer/mp4-muxer.mjs', ['vendor/mp4-muxer/mp4-muxer.mjs', 'text/javascript; charset=utf-8']],
  ['/lernen-3d/gelaende.json', ['lernen-3d/gelaende.json', 'application/json; charset=utf-8']], ['/lernen-3d/gelaende.bin', ['lernen-3d/gelaende.bin', 'application/octet-stream']], ['/lernen-3d/wind-sued.bin', ['lernen-3d/wind-sued.bin', 'application/octet-stream']], ['/lernen-3d/wind-nordost.bin', ['lernen-3d/wind-nordost.bin', 'application/octet-stream']], ['/lernen-3d/wind-west.bin', ['lernen-3d/wind-west.bin', 'application/octet-stream']],
  ['/pano.json', ['lib/pano.json', 'application/json; charset=utf-8']],
  ['/icon-192.png', ['icon-192.png', 'image/png']], ['/icon-512.png', ['icon-512.png', 'image/png']],
  // Leaflet liegt im Projekt: Karte lädt vom eigenen Rechner, auch ohne cdnjs (Handy über Tailscale)
  // neue 3D-Ansicht der echten Welt (Three.js, WebGPU)
  ...['welt3.js', 'welt3-scene.js', 'vendor/three/three.webgpu.js', 'vendor/three/three.tsl.js', ...['SkyMesh', 'Line2', 'LineSegments2', 'LineGeometry', 'LineSegmentsGeometry'].map(n => `vendor/three/addons/gpu/${n}.js`)].map(f => ['/' + f, [f, 'text/javascript; charset=utf-8']]),
  ['/vendor/leaflet/leaflet.js', ['vendor/leaflet/leaflet.js', 'text/javascript; charset=utf-8']],
  ['/vendor/leaflet/leaflet.css', ['vendor/leaflet/leaflet.css', 'text/css; charset=utf-8']],
  ['/vendor/qrcode/qrcode.js', ['vendor/qrcode/qrcode.js', 'text/javascript; charset=utf-8']],
  ['/vendor/sterne/sterne.json', ['vendor/sterne/sterne.json', 'application/json; charset=utf-8']],   // Nachthimmel in 3D (view3d.js)
  ...['layers', 'layers-2x', 'marker-icon', 'marker-icon-2x', 'marker-shadow'].map(n => [`/vendor/leaflet/images/${n}.png`, [`vendor/leaflet/images/${n}.png`, 'image/png']]),
  // Schrift Barlow (SIL OFL) auf dem eigenen Server statt bei Google Fonts: keine IP-Adressen an Google
  ['/vendor/fonts/fonts.css', ['vendor/fonts/fonts.css', 'text/css; charset=utf-8']],
  ...(fsc.existsSync(path.join(ROOT, 'lernen-fotos')) ? fsc.readdirSync(path.join(ROOT, 'lernen-fotos')).filter(n => /^[a-z0-9-]+\.jpg$/.test(n)).map(n => [`/lernen-fotos/${n}`, [`lernen-fotos/${n}`, 'image/jpeg']]) : []),
  ...fsc.readdirSync(path.join(ROOT, 'vendor/fonts')).filter(n => /^[a-z0-9-]+\.woff2$/.test(n)).map(n => [`/vendor/fonts/${n}`, [`vendor/fonts/${n}`, 'font/woff2']])
]);
const fileCache = new Map();
async function serveStatic(req, res, route) {
  const [file, type, isSw] = route;
  try {
    const st = await fs.stat(path.resolve(ROOT, file));
    let c = fileCache.get(file);
    if (!c || c.mtime !== st.mtimeMs) {
      const buf = await fs.readFile(path.resolve(ROOT, file));
      const text = /^(text|application\/(manifest|json|octet-stream))/.test(type);   // Geländeraster komprimiert sich gut
      c = { mtime: st.mtimeMs, buf, gz: text ? zlib.gzipSync(buf) : null, br: null, etag: '"' + crypto.createHash('sha1').update(buf).digest('base64url').slice(0, 20) + '"' };
      fileCache.set(file, c);
      // Brotli ist bei den App-Dateien rund 13 % kleiner als gzip (schnellerer erster Start auf langsamem Netz). Einmal im
      // Hintergrund packen (stärkste Stufe, dauert pro Datei bis zu 0,3 s), bis dahin gzip.
      if (text && buf.length > 1024) { const cc = c; zlib.brotliCompress(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } }, (e, out) => { if (!e) cc.br = out; }); }
    }
    const h = { 'Content-Type': type, 'Cache-Control': 'no-cache', ETag: c.etag, Vary: 'Accept-Encoding', ...SEC };
    if (type.startsWith('text/html')) h['Content-Security-Policy'] = CSP;
    if (isSw) h['Service-Worker-Allowed'] = '/';
    if (req.headers['if-none-match'] === c.etag) { res.writeHead(304, h); return res.end(); }
    const ae = req.headers['accept-encoding'] || '', br = c.br && /\bbr\b/.test(ae), gz = !br && c.gz && /\bgzip\b/.test(ae);
    if (br) h['Content-Encoding'] = 'br'; else if (gz) h['Content-Encoding'] = 'gzip';
    const b = br ? c.br : gz ? c.gz : c.buf;
    h['Content-Length'] = b.length;
    res.writeHead(200, h);
    res.end(req.method === 'HEAD' ? undefined : b);
  } catch (e) {
    console.error('static', file, e.message);
    sendJson(req, res, 404, { error: 'not found' });
  }
}

/* Gelände- und Bodenbedeckungsraster je Region (?r=gr, sonst Berner Oberland): Ausschnitt aus der Datei der ganzen Schweiz */
const RASTER_DATEI = { '/terrain-grid.bin': ['lib/terrain-grid.bin', [2, 1, 1, 1], true], '/landcover-grid.bin': ['lib/landcover-grid.bin', [1], false] };
const rasterCache = new Map();
async function rasterRoute(req, res, p, u) {
  const r = regionOf(u);
  if (!r) return sendJson(req, res, 400, { error: 'Region unbekannt' });
  try {
    const k = p + r.id;
    if (!rasterCache.has(k)) {
      const job = fs.readFile(path.join(ROOT, RASTER_DATEI[p][0])).then(buf => { const b = zuschneiden(buf, r, RASTER_DATEI[p][1], RASTER_DATEI[p][2]); return { gz: zlib.gzipSync(b), etag: '"' + crypto.createHash('sha1').update(b).digest('base64url').slice(0, 20) + '"' }; });
      rasterCache.set(k, job);
      job.catch(() => rasterCache.delete(k));
    }
    const c = await rasterCache.get(k), h = { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-cache', ETag: c.etag, Vary: 'Accept-Encoding', ...SEC };
    if (req.headers['if-none-match'] === c.etag) { res.writeHead(304, h); return res.end(); }
    const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || ''), b = gz ? c.gz : zlib.gunzipSync(c.gz);
    if (gz) h['Content-Encoding'] = 'gzip';
    h['Content-Length'] = b.length;
    res.writeHead(200, h);
    res.end(req.method === 'HEAD' ? undefined : b);
  } catch (e) { console.error('Raster', p, r.id, errMsg(e)); sendJson(req, res, 404, { error: 'not found' }); }
}

/* ------------------------------------------------------------------ iPhone-Widget */
/** Adresse, unter der die App von aussen erreichbar ist (für den Link im Widget-Skript). */
function publicBase(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:8787').split(',')[0].trim();
  const https = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' || /\.ts\.net$/.test(host.split(':')[0]);
  return (https ? 'https://' : 'http://') + host;
}
const widgetMemo = new Map();   // Plan je Stufe und Modellstand: das Widget fragt oft, gerechnet wird einmal
function widgetPlan(model, lv) {
  const k = typeof lv === 'object' ? lv.id : lv;
  const m = widgetMemo.get(k);
  if (m && m.model === model && Date.now() - m.at < 10 * 60000) return m.plan;
  const plan = model.planPayload(lv);
  widgetMemo.set(k, { model, plan, at: Date.now() });
  if (widgetMemo.size > 300) widgetMemo.delete(widgetMemo.keys().next().value);
  return plan;
}
function widgetRoute(req, res, u) {
  let me = null;
  if (authOn()) {
    const k = u.searchParams.get('k') || '';
    const row = k.length >= 20 && dbGet('SELECT w.hash, u.* FROM widget_keys w JOIN users u ON u.id=w.uid WHERE w.hash=?', [tokenHash(k)]);
    if (!row) return sendJson(req, res, 403, { ok: false, error: 'Widget-Link ungültig. In AFC unter Profil neu erstellen.' });
    me = row;
    if (!row.last_used || Date.now() - Date.parse(row.last_used) > 3600000) dbRun('UPDATE widget_keys SET last_used=? WHERE hash=?', [nowIso(), row.hash]);
  }
  const model = currentModel();
  if (!model?.ok) return sendJson(req, res, 200, { ok: false, v: 1, error: 'Daten werden geladen' });
  const prefs = me ? cleanUserPrefs(JSON.parse(me.prefs || '{}')) : {};
  const level = LEVELS[prefs.level] ? prefs.level : DEFAULT_LEVEL;
  const plan = widgetPlan(model, me ? levelFor(me.id, level) : level);
  const now = Date.now();
  const w = widgetData(plan, { favs: prefs.fav || [], now: zurichParts(now), scope: u.searchParams.get('alle') === '1' ? 'all' : 'fav', fetchedAt: plan.fetchedAt, nowMs: now });
  return sendJson(req, res, 200, { ...w, version: SERVER_VERSION });
}

/* ------------------------------------------------------------------ Routen */
const validLevel = u => { const l = u.searchParams.get('level') || DEFAULT_LEVEL; return LEVELS[l] ? l : null; };

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    const p = u.pathname;
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { ...corsHeaders(req), 'Access-Control-Allow-Headers': 'content-type,x-afc-client', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS', 'Access-Control-Max-Age': '86400' });
      return res.end();
    }
    if (p === '/api/umzug' && req.method === 'PUT') return umzugRoute(req, res);
    // Nächtliche Sicherung durch den Mac: nur mit dem Sicherungs-Schlüssel (Profil › Sicherung), ohne Anmeldung
    if (p === '/api/sicherung' && req.method === 'GET') {
      if (limited(req, 'sicherung', 5)) return sendJson(req, res, 429, { error: 'zu viele Versuche, bitte eine Minute warten' });
      if (!backupKeyOk(req.headers['x-afc-sicherung'])) return sendJson(req, res, 403, { error: 'Sicherungs-Schlüssel falsch oder nicht eingerichtet' });
      kvSet('backup-mac', nowIso());
      return sendFullBackup(req, res, 'mac');
    }
    // AFC Go: Live-Link, Notfall und Bärte anderer AFC-Piloten (eigene Anmeldung je Route, Senden mit geheimem Schlüssel)
    if (p === '/api/go/live' || p.startsWith('/api/go/live/') || p.startsWith('/api/l/') || p === '/api/go/thermik') return goLiveRoute(req, res, p, u);
    // iPhone-Widget: ohne Anmeldung, aber mit persönlichem Schlüssel (Profil › iPhone-Widget); liefert nur den besten Startplatz
    if (p === '/api/widget' && req.method === 'GET') {
      if (limited(req, 'widget', 30)) return sendJson(req, res, 429, { ok: false, error: 'Zu viele Anfragen' });
      return widgetRoute(req, res, u);
    }
    // 13.1 Statusseite: öffentlich, ohne Anmeldung und ohne JavaScript (lib/status.js)
    if (p === '/api/welt/ablage' && req.method === 'POST') { const r = await ablage({ body: await readRaw(req, 64 * 1024), sig: req.headers['x-afc-sig'], bucket: WELT_BUCKET }); return sendJson(req, res, r.status, r.json); }   // nur mit Unterschrift (lib/weltablage.js)
    if ((p === '/status' || p === '/status.json') && req.method === 'GET') {
      if (limited(req, 'status', 60)) return sendJson(req, res, 429, { error: 'zu viele Anfragen' });
      const st = currentStatus();
      // für den Uptime-Wächter auf GitHub: Zustand und Stand des Vergleichs MeteoSchweiz direkt gegen Open-Meteo (nur Summen)
      if (p === '/status.json') return sendJson(req, res, 200, { ok: true, ...st, flugtage: (() => { try { const { gebiete, ...f } = flugtageStatus(); return { ...f, gebiete: gebiete.length }; } catch (e) { return { fehler: errMsg(e) }; } })(), zonen: ZONEN_ON ? ZON.status().map(({ faelle, ...z }) => z) : [], sms: { on: !!smsConfig(), credits: SMS_CREDITS.n, at: SMS_CREDITS.at }, msDirect: (({ days, minDays, verdict, ratio }) => ({ days, minDays, verdict, ratio }))(msDirectStatus()), oev: { on: OEV.on, heute: OEV.used(), letzte: OEV.last(), selbsttest: OEV.selbsttest() }, scoreVergleich: (({ quelle, days, minDays, verdict, neuGefaehrlich }) => ({ quelle, days, minDays, verdict, neuGefaehrlich: neuGefaehrlich.length }))(scoreVergleich()), ki: (({ modell, urteil, tage, minTage, archiv }) => ({ modell: modell ? `${modell.art} ${modell.quelle} ${modell.gelernt}` : null, urteil, tage: tage ?? 0, minTage: minTage ?? null, archiv: archiv?.n ?? 0 }))(kiStatus()) });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': CSP, ...SEC });
      return res.end(Buffer.from(statusHtml(st)));
    }
    // «So genau war AFC»: öffentlich, ohne Anmeldung, nur Summen (lib/genau.js)
    if ((p === '/genau' || p === '/api/genau') && req.method === 'GET') {
      if (limited(req, 'genau', 60)) return sendJson(req, res, 429, { error: 'zu viele Anfragen' });
      const d = accuracyPublic();
      if (p === '/api/genau') return sendJson(req, res, 200, { ok: true, ...d });
      const b = Buffer.from(accuracyHtml(d, { version: SERVER_VERSION }));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=600', 'Content-Security-Policy': CSP, ...SEC });
      return res.end(b);
    }
    // Startseite mit Warteliste (12.22): öffentlich, ohne Anmeldung, ohne JavaScript (lib/warteliste.js)
    if (p === '/start' && (req.method === 'GET' || req.method === 'POST')) {
      if (limited(req, req.method === 'POST' ? 'wl-post' : 'wl', req.method === 'POST' ? 6 : 60)) return sendJson(req, res, 429, { error: 'zu viele Anfragen, bitte eine Minute warten' });
      const areas = AREAS.map(a => ({ id: a.id, name: a.name })), count = () => dbGet('SELECT COUNT(*) n FROM waitlist').n;
      let o = { count: count(), areas, von: u.searchParams.get('von'), version: SERVER_VERSION };
      if (req.method === 'POST') {
        let raw = ''; for await (const c of req) { raw += c; if (raw.length > 4096) break; }
        const r = cleanEntry(parseForm(raw), new Set([...areas.map(a => a.id), 'andere']));
        if (r.bot) o = { ...o, done: { place: count() + 1, founder: false } };
        else if (r.error) o = { ...o, msg: r.error };
        else {
          const e = r.entry;
          dbRun('INSERT OR IGNORE INTO waitlist(email,name,area,ref,school,at) VALUES(?,?,?,?,?,?)', [e.email, e.name, e.area, e.ref, e.school ? 1 : 0, nowIso()]);
          const place = dbGet('SELECT COUNT(*) n FROM waitlist WHERE id<=(SELECT id FROM waitlist WHERE email=?)', [e.email]).n;
          o = { ...o, done: { place, founder: founderLeft(place - 1) > 0 } };
        }
      }
      const b = Buffer.from(startHtml(o));
      res.writeHead(o.msg ? 400 : 200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': CSP, ...SEC });
      return res.end(b);
    }
    if (p === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end('ok'); }

    // Öffentlicher Zugang (Tailscale Funnel) ohne Konten wäre ein offenes Flugbuch für alle: dann gesperrt.
    if (p.startsWith('/api/') && req.headers['tailscale-funnel-request'] && !authOn() && p !== '/api/auth/state') return sendJson(req, res, 403, { error: 'Öffentlicher Zugang erst, wenn auf dem Mac ein Konto eingerichtet ist.' });
    // Regenradar und Webcam-Bilder: eigene Grenze, weil eine Karte viele Kacheln auf einmal lädt
    if (req.method === 'GET' && (p === '/api/radar' || p.startsWith('/api/radar/') || p === '/api/gewitter' || p === '/api/camimg' || p === '/api/sat' || p.startsWith('/api/sat/'))) {
      if (limited(req, 'media', 600)) return sendJson(req, res, 429, { error: 'zu viele Anfragen' });
      if (authOn() && !userOf(req)) return sendJson(req, res, 401, { error: 'Bitte anmelden', login: true });
      return mediaRoute(req, res, p, u);
    }
    if (p.startsWith('/api/')) {
      if (limited(req, 'api', 180)) return sendJson(req, res, 429, { error: 'zu viele Anfragen' });
      if (p === '/api/client-error' && req.method === 'POST') {
        if (limited(req, 'cerr', 20)) return sendJson(req, res, 429, { error: 'zu viele' });
        return clientErrorRoute(req, res, await readBody(req, 8 * 1024));
      }
      // Nutzungsmessung (nur Zähler pro Pilot und Tag, siehe lib/usage.js); kommt auch per sendBeacon beim Schliessen
      if (p === '/api/usage' && req.method === 'POST') {
        const me = userOf(req);
        if (!me) return sendJson(req, res, 401, { error: 'Bitte anmelden', login: true });
        if (limited(req, 'usage', 30)) return sendJson(req, res, 429, { error: 'zu viele' });
        const b = await readBody(req, 16 * 1024);
        const day = zurichDay();
        for (const e of cleanUsage(b)) dbRun('INSERT INTO usage_ev(uid,day,kind,key,n,secs) VALUES(?,?,?,?,?,?) ON CONFLICT(uid,day,kind,key) DO UPDATE SET n=n+excluded.n, secs=secs+excluded.secs', [me.id, day, e.kind, e.key, e.n, e.secs]);
        return sendJson(req, res, 200, { ok: true });
      }
      if (p.startsWith('/api/auth/') || p === '/api/me' || p.startsWith('/api/me/') || p.startsWith('/api/admin/') || p.startsWith('/api/photo/') || p === '/api/feedback' || p.startsWith('/api/community') || p === '/api/schule' || p.startsWith('/api/schule/')) return accountRoute(req, res, p, u);
      // Mit Konten braucht alles eine Anmeldung (ausser der Version für die Anzeige vor dem Anmelden)
      if (authOn() && !userOf(req) && p !== '/api/meta') return sendJson(req, res, 401, { error: 'Bitte anmelden', login: true });
      if (req.method === 'GET' && p === '/api/plan') {
        const level = validLevel(u);
        if (!level) return sendJson(req, res, 400, { error: 'level muss careful, normal oder expert sein' });
        const pk = planResponse(levelFor(uidOf(req), level));
        if (!pk) return sendJson(req, res, 202, { warming: true, message: 'Daten werden gerade geladen', sources: ingest });
        return sendPacked(req, res, pk);
      }
      const m = p.match(/^\/api\/site\/([a-z0-9-]{1,60})$/);
      if (req.method === 'GET' && m) {
        const level = validLevel(u);
        if (!level) return sendJson(req, res, 400, { error: 'level ungültig' });
        if (!SITE_IDS.has(m[1])) return sendJson(req, res, 404, { error: 'Startplatz unbekannt' });
        const pk = siteResponse(m[1], levelFor(uidOf(req), level));
        if (!pk) return sendJson(req, res, 202, { warming: true });
        return sendPacked(req, res, pk);
      }
      if (req.method === 'GET' && p === '/api/bahnen') return sendPacked(req, res, bahnResponse());
      if (req.method === 'GET' && p === '/api/station') {
        const code = String(u.searchParams.get('code') || '').toUpperCase();
        const h = /^[A-Z0-9]{3,4}$/.test(code) ? stationHistory(code) : null;
        if (!h) return sendJson(req, res, 404, { error: 'Station unbekannt' });
        return sendJson(req, res, 200, { code, hist: h });
      }
      if (req.method === 'GET' && p === '/api/wind') {
        const level = u.searchParams.get('level') || '10m';
        const t = Date.parse(u.searchParams.get('t') || '') || Date.now();
        if (!WIND_LEVELS[level]) return sendJson(req, res, 400, { error: 'level muss 10m, 800 oder 700 sein' });
        const ganz = u.searchParams.get('r') === 'ch', r = ganz ? null : regionOf(u);   // r=ch: grobes Raster der ganzen Schweiz
        if (!ganz && !r) return sendJson(req, res, 400, { error: 'Region unbekannt' });
        if (!state.windgrid) return sendJson(req, res, 202, { warming: true });
        if (u.searchParams.get('now')) {
          const wn = windNow(), sl = wn && windSlice(state.windgrid, Date.now(), level, r);
          if (!sl) return sendJson(req, res, 404, { error: 'keine Winddaten für jetzt' });
          const m = windSlice(wn.raster, wn.raster.t[0], level, r);
          return sendPacked(req, res, packJson({ ...sl, u: m.u, v: m.v, measured: { at: wn.at, stations: imFenster(wn.stations, r) } }));
        }
        const pk = windResponse(t, level, r);
        if (!pk) return sendJson(req, res, 404, { error: 'keine Winddaten für diese Zeit' });
        return sendPacked(req, res, pk);
      }
      if (req.method === 'GET' && p === '/api/film') {
        const t = Date.parse(u.searchParams.get('t') || ''), n = Math.min(18, Math.max(2, Number(u.searchParams.get('n')) || 15));
        if (!Number.isFinite(t)) return sendJson(req, res, 400, { error: 't fehlt (Zeit der ersten Stunde)' });
        const r = regionOf(u);
        if (!r) return sendJson(req, res, 400, { error: 'Region unbekannt' });
        if (!state.windgrid?.thermal) return sendJson(req, res, 202, { warming: true });
        const pk = filmResponse(t, n, r);
        if (!pk) return sendJson(req, res, 404, { error: 'keine Daten für diesen Tag' });
        return sendPacked(req, res, pk);
      }
      if (req.method === 'GET' && p === '/api/thermal') {
        const t = Date.parse(u.searchParams.get('t') || '') || Date.now();
        const r = regionOf(u);
        if (!r) return sendJson(req, res, 400, { error: 'Region unbekannt' });
        if (!state.windgrid?.thermal) return sendJson(req, res, 202, { warming: true });
        if (u.searchParams.get('now')) {
          const wn = windNow(), sl = wn && thermalSlice(state.windgrid, Date.now(), r);
          if (!sl) return sendJson(req, res, 404, { error: 'keine Daten für jetzt' });
          const wind = Object.fromEntries(Object.keys(wn.levels).map(k => { const m = windSlice(wn.raster, wn.raster.t[0], k, r); return [k, { u: m.u, v: m.v }]; }));
          return sendPacked(req, res, packJson({ ...sl, wind, measured: { at: wn.at, stations: imFenster(wn.stations, r) } }));
        }
        const pk = thermalResponse(t, r);
        if (!pk) return sendJson(req, res, 404, { error: 'keine Thermikdaten für diese Zeit' });
        return sendPacked(req, res, pk);
      }
      if (req.method === 'GET' && p === '/api/schnee') {
        // Schneekarte aus ICON-CH1 auf dem Geländeraster: 1 Byte je Zelle (0-100 % Schnee, 255 = keine Daten)
        const r = regionOf(u);
        if (!r) return sendJson(req, res, 400, { error: 'Region unbekannt' });
        const sn = r.id === START_REGION && state.ich?.snow ? state.ich.snow : state.fein ? { t: state.fein.t[0], data: feinSchnee(state.fein, r) } : null;
        if (!sn) return sendJson(req, res, 202, { warming: true });
        const body = Buffer.isBuffer(sn.data) ? sn.data : Buffer.from(sn.data, 'base64');
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, max-age=600', 'X-AFC-Time': new Date(sn.t).toISOString(), 'Content-Length': body.length, ...SEC });
        return res.end(body);
      }
      if (req.method === 'GET' && p === '/api/wolken3d') {
        // Unterste Wolkenschicht je km aus ICON-CH1 für die 3D-Ansicht: Basis, Obergrenze (m ü. M.), Bedeckung (%)
        const c = state.ich?.cloud3, t = Date.parse(u.searchParams.get('t') || '');
        if (!Number.isFinite(t)) return sendJson(req, res, 400, { error: 't=Zeit (ISO) fehlt' });
        const r = regionOf(u);
        if (!r) return sendJson(req, res, 400, { error: 'Region unbekannt' });
        if (r.id !== START_REGION) {
          if (!state.fein) return sendJson(req, res, 202, { warming: true });
          const w = feinWolken(state.fein, r, t);
          if (!w) return sendJson(req, res, 404, { error: 'für diese Stunde keine Wolken aus ICON-CH1' });
          return sendJson(req, res, 200, { ok: true, ...w, t: new Date(w.t).toISOString(), run: new Date(state.fein.ref).toISOString(), source: state.fein.source });
        }
        const i = c?.t ? c.t.findIndex(x => Math.abs(x - t) <= 30 * 60000) : -1;
        // vorbei und nicht mehr im Lauf: die Analyse derselben Zeit (z. B. für das Satellitenbild)
        const kc = state.kendaCloud;
        if (i < 0 && kc && Math.abs(kc.t - t) <= 90 * 60000) return sendJson(req, res, 200, { ok: true, t: new Date(kc.t).toISOString(), grid: kc.grid, base: kc.base, top: kc.top, cov: kc.cov, source: KENDA_SOURCE });
        if (!c?.t?.length) return sendJson(req, res, 202, { warming: true });
        if (i < 0) return sendJson(req, res, 404, { error: 'für diese Stunde keine Wolken aus ICON-CH1' });
        return sendJson(req, res, 200, { ok: true, t: new Date(c.t[i]).toISOString(), run: new Date(state.ich.ref).toISOString(), grid: c.grid, base: c.base[i], top: c.top[i], cov: c.cov[i], source: state.ich.source });
      }
      if (req.method === 'GET' && p === '/api/flugvergleich') {
        // Prognose gegen den eigenen Flug: gespeicherte Thermikprognose (ICON-CH1, bisheriges Modell) und Analyse für Startplatz und Tag
        const id = u.searchParams.get('site') || '', date = u.searchParams.get('date') || '';
        if (!/^[\w-]{1,60}$/.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return sendJson(req, res, 400, { error: 'site und date (JJJJ-MM-TT)' });
        const fc = dbAll('SELECT hour, top, base, wstar, early_top AS etop, lead FROM ich_fc WHERE site_id=? AND date=? ORDER BY hour', [id, date]);
        const ana = dbAll('SELECT hour, top, base, wstar FROM ich_ana WHERE site_id=? AND date=? ORDER BY hour', [id, date]);
        const old = dbAll('SELECT hour, top, base FROM site_fc WHERE site_id=? AND date=? ORDER BY hour', [id, date]);
        return sendJson(req, res, 200, { ok: true, site: id, date, fc, ana, old, source: ICH_SOURCE, anaSource: KENDA_SOURCE });
      }
      if (req.method === 'GET' && p === '/api/thermiksaeule') {
        // Thermiksäule eines Startplatzes aus ICON-CH1 (MeteoSchweiz): Stundenwerte und Profile für die Anzeige
        const id = u.searchParams.get('site') || '';
        if (!state.ich) return sendJson(req, res, 202, { warming: true, error: ingest.iconch.error });
        if (!id && u.searchParams.has('from')) {
          // alle Startplätze über einen Zeitraum (atmende Säulen in 3D): ?from=ISO&to=ISO, je Stunde [t, top, base, wstar]
          const a = Date.parse(u.searchParams.get('from') || ''), b = Date.parse(u.searchParams.get('to') || '');
          if (!Number.isFinite(a) || !Number.isFinite(b) || b < a || b - a > 36 * 3600000) return sendJson(req, res, 400, { error: 'from und to (ISO, höchstens 36 Stunden)' });
          const series = {};
          for (const [k, rows] of Object.entries(state.ich.byKey)) {
            if (k === PAYERNE.key || k.startsWith('st:')) continue;
            const r = rows.filter(x => x.t >= a - 30 * 60000 && x.t <= b + 30 * 60000).map(x => [x.t, x.top, x.base ?? null, x.wstar]);
            if (r.length) series[k] = r;
          }
          return sendJson(req, res, 200, { ok: true, run: new Date(state.ich.ref).toISOString(), source: state.ich.source, series });
        }
        if (!id) {
          // alle Startplätze für eine Stunde (Karte und 3D): ?t=ISO, nächste gerechnete Stunde innerhalb 30 Minuten
          const t = Date.parse(u.searchParams.get('t') || '');
          if (!Number.isFinite(t)) return sendJson(req, res, 400, { error: 't=Zeit (ISO) fehlt' });
          const sites = {};
          for (const [k, rows] of Object.entries(state.ich.byKey)) {
            if (k === PAYERNE.key || k.startsWith('st:')) continue;
            const x = rows.find(r => Math.abs(r.t - t) <= 30 * 60000);
            if (x) sites[k] = { top: x.top, base: x.base, wstar: x.wstar, inv: x.inv, zs: x.zs, snow: x.snow };
          }
          return sendJson(req, res, 200, { ok: true, run: new Date(state.ich.ref).toISOString(), t: new Date(t).toISOString(), source: state.ich.source, sites });
        }
        const rows = state.ich.byKey[id];
        if (!rows) return sendJson(req, res, 404, { error: 'kein Startplatz mit dieser Kennung' });
        // Analyse von heute (KENDA-CH1) mit der Prognose vom Morgen und der jüngsten für dieselbe Stunde
        const ana = dbAll('SELECT a.hour, a.top, a.base, a.wstar, a.wind, a.dir, f.top AS ftop, f.early_top AS etop FROM ich_ana a LEFT JOIN ich_fc f ON f.site_id=a.site_id AND f.date=a.date AND f.hour=a.hour WHERE a.site_id=? AND a.date=? ORDER BY a.hour', [id, zurichParts(Date.now()).date]);
        return sendJson(req, res, 200, { ok: true, site: id, run: new Date(state.ich.ref).toISOString(), source: state.ich.source, hours: rows, profiles: state.ich.profiles[id] || [], ana, anaSource: KENDA_SOURCE });
      }
      if (req.method === 'GET' && p === '/api/wn') {
        // Wind im Gelände (WindNinja, im Voraus gerechnet): Ausschnitt der 3D-Szene als Binärdaten
        const b = (u.searchParams.get('b') || '').split(',').map(Number);
        if (b.length !== 4 || b.some(v => !Number.isFinite(v)) || b[2] - b[0] > 1 || b[3] - b[1] > 1.5) return sendJson(req, res, 400, { error: 'b=süd,west,nord,ost fehlt oder Ausschnitt zu gross' });
        const n = Math.min(320, Math.max(40, Number(u.searchParams.get('n')) || 200)), out = await WIND.slice(ROOT, b, n).catch(e => { console.error('Geländewind:', e.message); return null; }) || WN.slice(ROOT, b, n);
        if (!out) return sendJson(req, res, 404, { error: 'kein WindNinja-Feld für diesen Ausschnitt' });
        const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || ''), body = gz ? zlib.gzipSync(out) : out;
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=86400', Vary: 'Accept-Encoding', 'Content-Length': body.length, ...(gz ? { 'Content-Encoding': 'gzip' } : {}), ...SEC });
        return res.end(body);
      }
      /* Anreise und Heimweg mit dem ÖV (lib/oev.js, Reiseplaner OJP 2.0). ?von=lat,lon&nach=lat,lon&t=ISO[&ankunft=1][&vonName=][&nachName=] */
      if (req.method === 'GET' && p === '/api/oev') {
        if (!OEV.on) return sendJson(req, res, 200, { ok: false, reason: 'kein Schlüssel', trips: [] });
        if (limited(req, 'oev', 60)) return sendJson(req, res, 429, { error: 'Zu viele Anfragen, bitte kurz warten' });
        const pt = (k, n) => { const [la, lo] = String(u.searchParams.get(k) || '').split(',').map(Number); return Number.isFinite(la) && Number.isFinite(lo) && la > 45 && la < 48.5 && lo > 5 && lo < 11 ? { lat: la, lon: lo, name: String(u.searchParams.get(n) || '').slice(0, 60) } : null; };
        const von = pt('von', 'vonName'), nach = pt('nach', 'nachName'), t = String(u.searchParams.get('t') || '');
        if (!von || !nach || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?(\.\d+)?Z$/.test(t)) return sendJson(req, res, 400, { error: 'von, nach (Schweiz) und t (ISO, UTC) nötig' });
        const r = await OEV.trips(von, nach, t.replace(/\.\d+Z$/, 'Z'), u.searchParams.get('ankunft') === '1');
        return sendJson(req, res, 200, { ok: !r.error, reason: r.error || null, trips: r.trips, src: 'opentransportdata.swiss (OJP)' });
      }
      if (req.method === 'GET' && p === '/api/obstacles') {
        if (!state.obstacles) return sendJson(req, res, 202, { warming: true, error: ingest.obstacles.error });
        const { at, dataAt } = LUFT.obstacles, near = u.searchParams.get('near');
        if (near) {
          const [la, lo] = near.split(',').map(Number), r = Math.min(5000, Math.max(100, Number(u.searchParams.get('r')) || 1500));
          if (!Number.isFinite(la) || !Number.isFinite(lo)) return sendJson(req, res, 400, { error: 'near=lat,lon fehlt' });
          return sendJson(req, res, 200, { at, dataAt, items: obstaclesNear(state.obstacles, la, lo, r).map(obstOut) });
        }
        const b = (u.searchParams.get('b') || '').split(',').map(Number);
        if (b.length !== 4 || b.some(v => !Number.isFinite(v)) || b[2] - b[0] > 1 || b[3] - b[1] > 1.5) return sendJson(req, res, 400, { error: 'b=süd,west,nord,ost fehlt oder Ausschnitt zu gross' });
        const key = b.map(v => v.toFixed(2)).join(',');
        let pk = state.obstPayloads.get(key);
        if (!pk) {
          const r = obstaclesInBox(state.obstacles, b[0], b[1], b[2], b[3]);
          pk = packJson({ at, dataAt, more: r.more, items: r.items.map(obstOut) });
          if (state.obstPayloads.size > 300) state.obstPayloads.clear();
          state.obstPayloads.set(key, pk);
        }
        return sendPacked(req, res, pk);
      }
      if (req.method === 'GET' && p === '/api/plaetze') {
        if (!darfPlaetze(req)) return sendJson(req, res, 200, { ok: true, starts: [], landungen: [], bySite: {} });
        return LUFT.plaetze ? sendPacked(req, res, plaetzePayload()) : sendJson(req, res, 202, { warming: true, error: ingest.plaetze?.error || null });
      }
      if (req.method === 'GET' && p === '/api/plaetze/score') {
        const level = validLevel(u);
        if (!level) return sendJson(req, res, 400, { error: 'level ungültig' });
        return sendJson(req, res, 200, { ok: true, ...(darfPlaetze(req) && ZONEN_ON ? ZON.scores(levelFor(uidOf(req), level)) : { zonen: [], dates: [], s: {} }) });
      }
      if (req.method === 'GET' && p === '/api/platz') {
        const x = darfPlaetze(req) && PLATZ.byId.get(u.searchParams.get('id') || '');
        return x ? sendJson(req, res, 200, { ...platzPayload(x), bewertung: ZONEN_ON && x.y === 'start' ? ZON.bewertung(x.id, levelFor(uidOf(req), validLevel(u) || 'normal')) : null }) : sendJson(req, res, 404, { error: 'kein Platz mit dieser Kennung' });
      }
      if (req.method === 'GET' && p === '/api/airspace') {
        if (!LUFT.airspace) return sendJson(req, res, 202, { warming: true, error: ingest.airspace.error });
        return sendPacked(req, res, airspacePayload());
      }
      if (req.method === 'GET' && p === '/api/luft') return sendJson(req, res, 200, luftStatus());
      if (req.method === 'GET' && p === '/api/health') {
        const row = dbGet('SELECT MAX(time) t FROM observations');
        const obsAge = row?.t ? Math.round((Date.now() - Date.parse(row.t)) / 60000) : null;
        const fcAge = scoreRaw() ? Math.round((Date.now() - scoreRaw().fetchedAt) / 60000) : null;
        return sendJson(req, res, 200, {
          ok: true, version: SERVER_VERSION, time: nowIso(), node: process.version, uptimeSeconds: Math.round(process.uptime()),
          observationAgeMinutes: obsAge, forecastAgeMinutes: fcAge, dataFresh: obsAge !== null && obsAge <= 90 && fcAge !== null && fcAge <= 180,
          ingest, storageDegraded: storageProblem.degraded, staging: STAGING, status: currentStatus().state,
          storageNote: storageProblem.degraded ? `Volume ${storageProblem.requested} nicht beschreibbar (${storageProblem.reason}); Daten gehen beim Neustart verloren` : null,
          backupCount: (await fs.readdir(backupsDir).catch(() => [])).filter(x => x.endsWith('.sqlite')).length
        });
      }
      if (req.method === 'GET' && p === '/api/status') {
        // Verbrauch und Update-Stand für die Anzeige unter Profil
        // Piloten ohne Admin-Rechte sehen Version und Gelerntes, aber keine Update- und Betriebsdetails des Macs
        if (!isAdmin(req)) return sendJson(req, res, 200, { ok: true, version: SERVER_VERSION, admin: false, hosted: HOSTED, learned: learnedList(), learnGuard: learnGuard(), thermal: thermalLearned(), siteFeedback: feedbackSummary(), pressure: pressureLearned(), backfill: backfillInfo(), models: modelLearnedList(), ensCheck: ensCheck() });
        return sendJson(req, res, 200, { ok: true, version: SERVER_VERSION, admin: true, openMeteo: { ...openMeteoUsage(), plan: omPlanStatus() }, update: { ...updater.status(), hosted: HOSTED, canApply: AUTOSTART && canOperate(req) }, backtest: backtestStatus(), learned: learnedList(), learnGuard: learnGuard(), thermal: thermalLearned(), siteFeedback: feedbackSummary(), pressure: pressureLearned(), backfill: backfillInfo(), models: modelLearnedList(), ensCheck: ensCheck(), iconch: iconchStatus(), msDirect: { ...msDirectStatus(), score: scoreVergleich() }, nowcast: nowcastStatus(), ki: kiStatus(), siteLearn: (({ learned, ...x }) => x)(siteLearnStatus()), myafc: myafcUsage(), awake: awakeStatus(), problems: healthProblems().map(p => ({ id: p.id, title: p.title, body: p.body })) });
      }
      if (req.method === 'POST' && p === '/api/backtest') {
        if (!canOperate(req) || req.headers['x-afc-client'] === undefined) return sendJson(req, res, 403, { error: 'nur auf diesem Rechner' });
        return sendJson(req, res, 200, { ok: true, started: maybeBacktest(true), ...backtestStatus() });
      }
      if (req.method === 'POST' && p === '/api/update') {
        if (!canOperate(req) || !AUTOSTART) return sendJson(req, res, 403, { error: 'Update nur auf dem eigenen Mac mit eingerichtetem Autostart' });
        if (req.headers['x-afc-client'] === undefined) return sendJson(req, res, 400, { error: 'Kopfzeile fehlt' });
        const r = await updater.apply();
        if (!r.ok) return sendJson(req, res, 500, { error: r.error });
        sendJson(req, res, 200, { ok: true, restarting: true });
        // launchd startet den Dienst nach dem Beenden mit der neuen Version wieder
        setTimeout(() => shutdown('Update'), 300);
        return;
      }
      if (req.method === 'POST' && p === '/api/update/check') {
        if (!canOperate(req)) return sendJson(req, res, 403, { error: 'nur lokal' });
        return sendJson(req, res, 200, { ok: true, update: { ...(await updater.check()), canApply: AUTOSTART } });
      }
      if (req.method === 'GET' && p === '/api/meta') {
        return sendJson(req, res, 200, { ok: true, version: SERVER_VERSION, publicApp: PUBLIC_APP || null, sites: RANKED.length, areas: AREAS.length, sitesChecked: SITES_FILE.meta?.checked, areaList: AREAS.map(a => ({ id: a.id, name: a.name })) });
      }
      if (req.method === 'POST' && p === '/api/flight-report') {
        if (limited(req, 'post', 10)) return sendJson(req, res, 429, { error: 'zu viele Anfragen' });
        const cid = clientId(req);
        if (!cid) return sendJson(req, res, 400, { error: 'X-AFC-Client fehlt oder ist ungültig' });
        const b = await readBody(req);
        const launch = toIsoTime(b.launchTime);
        if (!SITE_IDS.has(String(b.siteId))) return sendJson(req, res, 400, { error: 'Startplatz unbekannt' });
        if (!launch) return sendJson(req, res, 400, { error: 'launchTime ungültig' });
        const lt = Date.parse(launch);
        if (lt > Date.now() + 3600000 || lt < Date.now() - 14 * 86400000) return sendJson(req, res, 422, { error: 'Startzeit muss in den letzten 14 Tagen liegen' });
        const quality = Math.round(Number(b.quality));
        if (!(quality >= 1 && quality <= 5)) return sendJson(req, res, 422, { error: 'quality muss 1 bis 5 sein' });
        const score = Number(b.afcScore);
        const h = hashClient(cid), at = nowIso();
        const today = dbGet('SELECT COUNT(*) n FROM flight_reports WHERE client_hash=? AND reported_at>=?', [h, new Date(Date.now() - 86400000).toISOString()]);
        if (today.n >= 20) return sendJson(req, res, 429, { error: 'Tageslimit erreicht' });
        if (dbGet('SELECT id FROM flight_reports WHERE client_hash=? AND site_id=? AND launch_time=?', [h, b.siteId, launch])) return sendJson(req, res, 409, { error: 'Bericht existiert bereits' });
        const site = RANKED.find(s => s.id === b.siteId);
        dbRun('INSERT INTO clients(client_hash,created_at,last_seen) VALUES(?,?,?) ON CONFLICT(client_hash) DO UPDATE SET last_seen=excluded.last_seen', [h, at, at]);
        dbRun('INSERT INTO flight_reports(client_hash,reported_at,site_id,site_name,group_name,launch_time,launched,quality,afc_score,afc_decision,afc_best_time,learning_features,note,site_revision) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          [h, at, site.id, site.name, site.area, launch, b.launched ? 1 : 0, quality, score >= 0 && score <= 100 ? Math.round(score) : null, cleanText(b.afcDecision, 40), null, null, cleanText(b.note, 280), SITES_FILE.meta?.checked || null]);
        return sendJson(req, res, 200, { ok: true });
      }
      // MyAFC: Fragen an die KI in AFC (lib/myafc.js). Der Schlüssel liegt nur in der Umgebung (ANTHROPIC_API_KEY).
      if (p === '/api/myafc') return myafcRoute(req, res);
      if (req.method === 'GET' && p === '/api/live') return sendJson(req, res, 200, await liveData(regionById(u.searchParams.get('r'))));   // ohne Region: ganze Schweiz
      // Webcam-Check: eine Webcam-Adresse je Startplatz, die alle sehen. Ändern darf, wer sie hinterlegt hat, oder der Admin.
      if (p === '/api/cams') {
        const me = userOf(req), all = sharedCams();
        const out = () => Object.fromEntries(Object.entries(all).map(([k, c]) => [k, { u: c.u, by: c.by, at: c.at, ...(c.geo ? { geo: c.geo } : {}), own: !authOn() || c.uid === me?.id || isAdmin(req) }]));
        if (req.method === 'GET') return sendJson(req, res, 200, { ok: true, cams: out() });
        if (req.method === 'PUT') {
          if (limited(req, 'post', 60)) return sendJson(req, res, 429, { error: 'zu viele Anfragen' });
          const b = await readBody(req, 2048), id = String(b?.id || ''), cur = all[id];
          if (!SITES.some(x => x.id === id)) return sendJson(req, res, 400, { error: 'Startplatz unbekannt' });
          if (cur && authOn() && cur.uid !== me?.id && !isAdmin(req)) return sendJson(req, res, 403, { error: `Diese Webcam hat ${cur.by || 'jemand anderes'} hinterlegt. Bitte dort oder beim Admin melden.` });
          if (b.geo !== undefined && !b.u) {
            // nur die Ausrichtung in der 3D-Welt ändern (Standort, Blickrichtung, Bildwinkel); null entfernt sie
            if (!cur) return sendJson(req, res, 400, { error: 'Zuerst eine Webcam hinterlegen' });
            const geo = b.geo === null ? null : camGeoOk(b.geo);
            if (b.geo !== null && !geo) return sendJson(req, res, 400, { error: 'Ausrichtung ungültig' });
            if (geo) cur.geo = { ...geo, by: String(me?.name || '').slice(0, 40), at: nowIso() }; else delete cur.geo;
          } else if (b.u) {
            const url = camUrlOk(b.u);
            if (!url) return sendJson(req, res, 400, { error: 'Adresse ungültig (nur https, kein lokales Netz)' });
            // neue Adresse: alte Ausrichtung gilt nicht mehr (anderes Bild)
            all[id] = { u: url, by: String(me?.name || '').slice(0, 40), uid: me?.id || '', at: nowIso(), ...(cur?.u === url && cur.geo ? { geo: cur.geo } : {}) };
          } else delete all[id];
          kvSet('cams', JSON.stringify(all));
          return sendJson(req, res, 200, { ok: true, cams: out() });
        }
        return sendJson(req, res, 405, { error: 'nicht erlaubt' });
      }
      // Flugtag-Wächter: «Heute fliege ich hier»
      if (p === '/api/watch') {
        if (!clientId(req)) return sendJson(req, res, 400, { error: 'X-AFC-Client fehlt' });
        const today = zurichParts(Date.now()).date, uid = uidOf(req);
        dbRun('DELETE FROM watch WHERE date<>?', [today]);
        const list = () => dbAll('SELECT site_id siteId, level, created FROM watch WHERE date=? AND uid=?', [today, uid]);
        const devices = () => dbGet('SELECT COUNT(*) n FROM push_subs WHERE uid=?', [uid]).n;
        if (req.method === 'GET') return sendJson(req, res, 200, { ok: true, watches: list(), devices: devices(), from: WATCH_FROM, to: WATCH_TO });
        if (req.method !== 'POST') return sendJson(req, res, 405, { error: 'Methode nicht erlaubt' });
        if (limited(req, 'post', 60)) return sendJson(req, res, 429, { error: 'zu viele Anfragen' });
        const b = await readBody(req);
        const sid = String(b.siteId || '');
        if (!SITE_IDS.has(sid)) return sendJson(req, res, 400, { error: 'Unbekannter Startplatz' });
        if (b.on === false) dbRun('DELETE FROM watch WHERE site_id=? AND uid=?', [sid, uid]);
        else {
          if (!dbGet('SELECT 1 x FROM watch WHERE site_id=? AND uid=?', [sid, uid]) && list().length >= WATCH_MAX) return sendJson(req, res, 400, { error: `Höchstens ${WATCH_MAX} Startplätze gleichzeitig` });
          const level = LEVELS[b.level] ? b.level : DEFAULT_LEVEL;
          dbRun('INSERT INTO watch(uid,site_id,date,level,state,created) VALUES(?,?,?,?,?,?) ON CONFLICT(uid,site_id) DO UPDATE SET date=excluded.date, level=excluded.level', [uid, sid, today, level, '{}', nowIso()]);
          tick('watch', watchTick);   // gleich einmal prüfen
        }
        return sendJson(req, res, 200, { ok: true, watches: list(), devices: devices() });
      }
      // Benachrichtigungen (Web Push) an die installierte App
      if (p.startsWith('/api/push/')) {
        if (!clientId(req)) return sendJson(req, res, 400, { error: 'X-AFC-Client fehlt' });
        if (req.method === 'GET' && p === '/api/push/key') return sendJson(req, res, 200, { ok: true, enabled: PUSH_ON, publicKey: PUSH_ON ? vapid().publicKey : null });
        if (req.method !== 'POST') return sendJson(req, res, 405, { error: 'Methode nicht erlaubt' });
        if (limited(req, 'post', 30)) return sendJson(req, res, 429, { error: 'zu viele Anfragen' });
        const b = await readBody(req);
        if (p === '/api/push/subscribe') {
          if (!PUSH_ON) return sendJson(req, res, 503, { error: 'Benachrichtigungen sind ausgeschaltet' });
          const sub = cleanSubscription(b.subscription);
          if (!sub) return sendJson(req, res, 400, { error: 'Ungültiges Abo' });
          const prefs = cleanPrefs(b.prefs);
          dbRun('INSERT INTO push_subs(endpoint,keys,prefs,created,uid) VALUES(?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET keys=excluded.keys, prefs=excluded.prefs, uid=excluded.uid', [sub.endpoint, JSON.stringify(sub.keys), JSON.stringify(prefs), nowIso(), uidOf(req)]);
          return sendJson(req, res, 200, { ok: true, prefs });
        }
        // Das Abo gehört dem Konto, das es eingeschaltet hat: ein anderes Konto auf demselben Gerät sieht dessen Einstellungen nicht.
        // Abmelden darf, wer die Geräteadresse kennt (das ist das Gerät selbst); Einschalten übernimmt das Abo für das neue Konto.
        const found = dbGet('SELECT * FROM push_subs WHERE endpoint=?', [String(b.endpoint || '')]);
        const row = found && (!found.uid || found.uid === uidOf(req)) ? found : null;
        if (p === '/api/push/unsubscribe') {
          dbRun('DELETE FROM push_subs WHERE endpoint=?', [String(b.endpoint || '')]);
          dbRun('DELETE FROM push_sent WHERE endpoint=?', [String(b.endpoint || '')]);
          return sendJson(req, res, 200, { ok: true });
        }
        if (p === '/api/push/test') {
          if (!row) return sendJson(req, res, 404, { error: 'Dieses Gerät ist nicht angemeldet' });
          const r = await pushTo(row, { title: 'AFC-Test', body: 'Benachrichtigungen funktionieren. So meldet sich AFC bei einem guten Flugtag, bei Föhn und wenn der Retter gepackt werden muss.', url: '/', tag: 'test' });
          return sendJson(req, res, r.ok ? 200 : 502, r.ok ? { ok: true } : { error: r.gone ? 'Das Abo ist abgelaufen, bitte neu einschalten' : `Push-Dienst antwortet nicht (${r.status || r.error})` });
        }
        if (p === '/api/push/run' && pushFetch) return sendJson(req, res, 200, { ok: true, sent: b.phase === 'health' ? await healthTick(Date.now(), b.hour) : b.phase === 'watch' ? await watchTick(Date.now(), b.hour) : b.phase === 'snapshot' ? snapshotSiteForecasts(Date.parse(b.now) || Date.now()) : b.phase === 'daypred' ? snapshotDayPred(Date.parse(b.now) || Date.now()) : b.phase === 'treffer' ? checkTreffer(Date.parse(b.now) || Date.now()) : await pushTick(b.phase) });   // nur in den Tests
        if (p === '/api/push/status') {
          return sendJson(req, res, 200, { ok: true, enabled: PUSH_ON, subscribed: !!row, prefs: row ? JSON.parse(row.prefs) : null, lastOk: row?.last_ok || null, lastError: row?.last_error || null });
        }
        return sendJson(req, res, 404, { error: 'unbekannt' });
      }
      // Flugbuch (persönlich, bleibt auf diesem Rechner): Flüge, Ausrüstung, Einstellungen
      if (p === '/api/logbook' || p.startsWith('/api/logbook/')) {
        if (!clientId(req)) return sendJson(req, res, 400, { error: 'X-AFC-Client fehlt' });
        const uid = uidOf(req);
        // Sicherung auf dem Mac und in iCloud gilt dem Flugbuch des Admins; alle anderen sind in der täglichen Datenbank-Sicherung
        if (req.method === 'GET' && p === '/api/logbook') return sendJson(req, res, 200, { ok: true, ...logbookData(uid), backup: uid === adminUid() ? lbBackupStatus() : null });
        if (req.method === 'GET' && (p === '/api/logbook/export.json' || p === '/api/logbook/export.csv')) {
          const file = logbookFile(uid), csv = p.endsWith('.csv');
          const day = file.exportedAt.slice(0, 10);
          res.writeHead(200, { 'Content-Type': csv ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="AFC-Flugbuch-${day}.${csv ? 'csv' : 'json'}"`, 'Cache-Control': 'no-store', ...SEC, ...corsHeaders(req) });
          return res.end(csv ? flightsCsv(file.flights, file.gear) : JSON.stringify(file, null, 1));
        }
        if (req.method === 'POST' && p === '/api/logbook/backup') {
          if (limited(req, 'post', 20)) return sendJson(req, res, 429, { error: 'zu viele Anfragen' });
          if (uid !== adminUid()) return sendJson(req, res, 403, { error: 'Dein Flugbuch wird jede Nacht automatisch gesichert. Mit «Sicherungsdatei» bekommst du eine eigene Kopie.' });
          await backupLogbook();
          return sendJson(req, res, 200, { ok: true, backup: lbBackupStatus() });
        }
        if (req.method === 'POST' && p === '/api/logbook/import') {
          // Sicherung einspielen: Flüge und Ausrüstung nach id zusammenführen, nichts wird gelöscht
          if (limited(req, 'post', 20)) return sendJson(req, res, 429, { error: 'zu viele Anfragen' });
          const b = cleanBackup(await readBody(req, 30 * 1024 * 1024));
          if (!b) return sendJson(req, res, 400, { error: 'Das ist keine AFC-Flugbuch-Sicherung' });
          await backup(db, path.join(backupsDir, `afc-vor-import-${nowIso().replace(/[:.]/g, '-')}.sqlite`));
          const has = new Set(dbAll("SELECT kind||'/'||id k FROM logbook WHERE uid=?", [uid]).map(r => r.k));
          const n = { added: 0, updated: 0, gear: 0 };
          const put = (kind, id, item) => dbRun('INSERT INTO logbook(uid,kind,id,data,updated) VALUES(?,?,?,?,?) ON CONFLICT(uid,kind,id) DO UPDATE SET data=excluded.data, updated=excluded.updated', [uid, kind, id, JSON.stringify(item), nowIso()]);
          db.exec('BEGIN');
          try {
            for (const f of b.flights) { n[has.has('flight/' + f.id) ? 'updated' : 'added']++; put('flight', f.id, withPilot(uid, f.id, f)); }
            for (const g of b.gear) { n.gear++; put('gear', g.id, g); }
            if (b.settings && !has.has('settings/main')) put('settings', 'main', b.settings);
            db.exec('COMMIT');
          } catch (e) { db.exec('ROLLBACK'); throw e; }
          backupLogbookSoon(); collectFlightWxSoon();
          return sendJson(req, res, 200, { ok: true, ...n });
        }
        // Originale IGC-Datei zum Flug (AFC Go, Import): gepackt gespeichert, als Datei herunterladbar, geht mit dem Flug
        const im = p.match(/^\/api\/logbook\/igc\/([\w-]{1,40})$/);
        if (im) {
          const fid = im[1], fl = dbGet("SELECT data FROM logbook WHERE uid=? AND kind='flight' AND id=?", [uid, fid]);
          if (req.method === 'GET') {
            const f = dbGet('SELECT gz FROM igc_files WHERE uid=? AND flight_id=?', [uid, fid]);
            if (!f) return sendJson(req, res, 404, { error: 'Zu diesem Flug gibt es keine IGC-Datei' });
            let date = null; try { date = JSON.parse(fl?.data || '{}').date; } catch {}
            res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="AFC-${/^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : 'Flug'}-${fid}.igc"`, 'Cache-Control': 'no-store', ...SEC, ...corsHeaders(req) });
            return res.end(zlib.gunzipSync(f.gz));
          }
          if (limited(req, 'post', 120)) return sendJson(req, res, 429, { error: 'zu viele Anfragen' });
          if (req.method === 'DELETE') { dbRun('DELETE FROM igc_files WHERE uid=? AND flight_id=?', [uid, fid]); return sendJson(req, res, 200, { ok: true }); }
          if (req.method === 'PUT') {
            if (!fl) return sendJson(req, res, 404, { error: 'Flug nicht gefunden' });
            let raw;
            try { raw = await readRaw(req, IGC_MAX); } catch (e) { if (e.code === 413) return sendJson(req, res, 413, { error: 'Die IGC-Datei ist zu gross (höchstens 5 MB).' }); throw e; }
            if (!IGC_B.test(raw.toString('latin1'))) return sendJson(req, res, 400, { error: 'Das ist keine IGC-Datei (keine Positionen).' });
            const nm = cleanText(u.searchParams.get('name'), 80);
            dbRun('INSERT INTO igc_files(uid,flight_id,name,size,gz,created) VALUES(?,?,?,?,?,?) ON CONFLICT(uid,flight_id) DO UPDATE SET name=excluded.name, size=excluded.size, gz=excluded.gz, created=excluded.created', [uid, fid, /\.igc$/i.test(nm) ? nm : null, raw.length, zlib.gzipSync(raw), nowIso()]);
            // Wetterstation: wer mitmacht, gibt die Bärte des Flugs ohne Namen weiter (auch Flüge ohne Empfang)
            try { if (cleanUserPrefs(JSON.parse(dbGet('SELECT prefs FROM users WHERE id=?', [uid])?.prefs || '{}')).station === true) { const fx = parseIgc(raw.toString('latin1')).fixes; if (fx.length) saveObs(obsSid(uid, zDay(fx[0].t)), thermalsFromFixes(fx), 'igc'); } } catch (er) { console.error('Wetterstation IGC', errMsg(er)); }
            return sendJson(req, res, 200, { ok: true, size: raw.length });
          }
          return sendJson(req, res, 405, { error: 'Methode nicht erlaubt' });
        }
        const lm = p.match(/^\/api\/logbook\/(flight|gear|settings)\/([\w-]{1,40})$/);
        if (!lm) return sendJson(req, res, 404, { error: 'unbekannt' });
        if (limited(req, 'post', 120)) return sendJson(req, res, 429, { error: 'zu viele Anfragen' });
        const [, kind, lid] = lm;
        if (req.method === 'DELETE') { dbRun('DELETE FROM logbook WHERE uid=? AND kind=? AND id=?', [uid, kind, lid]); if (kind === 'flight') dbRun('DELETE FROM igc_files WHERE uid=? AND flight_id=?', [uid, lid]); backupLogbookSoon(); return sendJson(req, res, 200, { ok: true }); }
        if (req.method === 'PUT') {
          const body = await readBody(req, 64 * 1024);   // Flug mit vereinfachter IGC-Spur
          const item = kind === 'flight' ? cleanFlight({ ...body, id: lid }) : kind === 'gear' ? cleanGear({ ...body, id: lid }) : cleanSettings(body);
          if (item && kind === 'flight') withPilot(uid, lid, item);
          if (item && kind === 'flight' && item.siteId && item.afcScore == null) { const ms = morningScore(item.siteId, item.date); if (isNum(ms)) item.afcScore = Math.round(ms); }   // abends zeigt die App schon morgen
          if (!item) return sendJson(req, res, 400, { error: kind === 'flight' ? 'Datum fehlt' : 'Art der Ausrüstung fehlt' });
          dbRun('INSERT INTO logbook(uid,kind,id,data,updated) VALUES(?,?,?,?,?) ON CONFLICT(uid,kind,id) DO UPDATE SET data=excluded.data, updated=excluded.updated', [uid, kind, kind === 'settings' ? 'main' : lid, JSON.stringify(item), nowIso()]);
          backupLogbookSoon();
          if (kind === 'flight') collectFlightWxSoon();
          return sendJson(req, res, 200, { ok: true, item });
        }
        return sendJson(req, res, 405, { error: 'Methode nicht erlaubt' });
      }
      if (req.method === 'GET' && p === '/api/privacy/export') {
        const cid = clientId(req);
        if (!cid) return sendJson(req, res, 400, { error: 'X-AFC-Client fehlt' });
        return sendJson(req, res, 200, { flightReports: dbAll('SELECT reported_at,site_id,site_name,launch_time,launched,quality,afc_score,afc_decision,note FROM flight_reports WHERE client_hash=?', [hashClient(cid)]) });
      }
      if (req.method === 'DELETE' && p === '/api/privacy/delete') {
        if (limited(req, 'post', 10)) return sendJson(req, res, 429, { error: 'zu viele Anfragen' });
        const cid = clientId(req);
        if (!cid) return sendJson(req, res, 400, { error: 'X-AFC-Client fehlt' });
        const h = hashClient(cid);
        dbRun('DELETE FROM flight_reports WHERE client_hash=?', [h]);
        dbRun('DELETE FROM clients WHERE client_hash=?', [h]);
        return sendJson(req, res, 200, { ok: true });
      }
      return sendJson(req, res, 404, { error: 'not found' });
    }

    if (p === '/kk7-grid.bin' && (req.method === 'GET' || req.method === 'HEAD')) {
      if (!SRC.kk7) return sendJson(req, res, 404, { error: 'kk7 in dieser Version ausgeschaltet' });
      // Thermik aus Flügen (kk7, CC BY-NC-SA): wird lokal von tools/calibrate-kk7.js erzeugt, nicht im Repository
      if (!fsc.existsSync(path.join(dataDir, 'kk7-grid.bin'))) return sendJson(req, res, 404, { error: 'kein kk7-Abgleich vorhanden' });
      return serveStatic(req, res, [path.join(dataDir, 'kk7-grid.bin'), 'application/octet-stream']);
    }
    // Echte 3D-Welt: Luftbild SWISSIMAGE und Höhen swissALTI3D (© swisstopo) in Kacheln mit Detailstufen (tools/welt/)
    if (p.startsWith('/welt/') && (req.method === 'GET' || req.method === 'HEAD') && await serveWelt(WELTEN, req, res, p, SEC)) return;
    if (p.startsWith('/splats/') && (req.method === 'GET' || req.method === 'HEAD') && await serveSplat(SPLATS, req, res, p, SEC)) return;
    // Feines Gelände aus swissALTI3D (© swisstopo), von tools/swisstopo-dem.py erzeugt: Höhenkacheln im Terrarium-Format
    const dm = /^\/dem\/(1[0-3])\/(\d{1,5})\/(\d{1,5})\.png$/.exec(p);
    if (dm && (req.method === 'GET' || req.method === 'HEAD')) {
      const f = path.join(ROOT, 'dem', dm[1], dm[2], dm[3] + '.png');
      let buf; try { buf = await fs.readFile(f); } catch { return sendJson(req, res, 404, { error: 'keine Kachel' }); }   // ausserhalb: der Browser nimmt die offenen 30-m-Daten
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=2592000', 'Content-Length': buf.length, ...SEC });
      return res.end(req.method === 'HEAD' ? undefined : buf);
    }
    if (RASTER_DATEI[p] && (req.method === 'GET' || req.method === 'HEAD')) return rasterRoute(req, res, p, u);
    if (/^\/l\/[\w-]{16}$/.test(p) && (req.method === 'GET' || req.method === 'HEAD')) return serveStatic(req, res, ['golive.html', 'text/html; charset=utf-8']);   // Live-Link (ohne Konto)
    const route = STATIC.get(p);
    if (route && (req.method === 'GET' || req.method === 'HEAD')) return serveStatic(req, res, route);
    return sendJson(req, res, 404, { error: 'not found' });
  } catch (e) {
    if (!e.code || typeof e.code !== 'number') console.error(e);
    if (!res.headersSent) return sendJson(req, res, typeof e.code === 'number' ? e.code : 500, { error: typeof e.code === 'number' ? e.message : 'interner Fehler' });
    res.end();
  }
});
server.requestTimeout = 30000;
server.headersTimeout = 35000;

/* ------------------------------------------------------------------ Start */
async function loadSnapshot() {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(dataDir, 'raw.json'), 'utf8'));
    if (Date.now() - raw.fetchedAt < 3 * 3600000 && raw.ref?.sea) {
      state.raw = raw;
      // Nach einem Neustart (z. B. Update) zählt der letzte Abruf weiter: neu geholt wird erst, wenn er nach Plan fällig ist.
      // Das spart das Gratis-Kontingent bei Open-Meteo (jeder Neustart kostete sonst rund 500 der 10 000 Aufrufe am Tag).
      const fresh = Date.now() - raw.fetchedAt < everyMs(OM_PLAN.jobs.fc, Date.now()), at = new Date(raw.fetchedAt).toISOString(), areas = Object.values(raw.areas || {});
      ingest.forecast = { ...ingest.forecast, ok: true, at, model: raw.model, error: fresh ? null : 'aus Zwischenspeicher, wird aktualisiert', points: Object.keys(raw.sites || {}).length };
      if (fresh) {
        ingest.pressure = { ok: areas.some(a => a?.pl), at, error: null };
        ingest.ecmwf = { ok: areas.some(a => a?.ecmwf), at, error: null };
        state.fcFresh = true;
      }
    }
  } catch { /* kein Zwischenspeicher */ }
  try { const l = JSON.parse(await fs.readFile(SLF_LISTE(), 'utf8')); if (Object.keys(l).length >= 5) state.slfStations = l; } catch { /* feste Liste */ }
  try {
    const raw = JSON.parse(await fs.readFile(path.join(dataDir, 'raw-ms.json'), 'utf8'));
    if (Date.now() - laufVon(raw) < MS_FRISCH && raw.ref?.sea) state.rawMs = raw;
  } catch { /* kein Zwischenspeicher */ }
  try { const z = JSON.parse(await fs.readFile(ZWEIT_FILE(), 'utf8')); if (z.ec?.byId) state.ecDirekt = z.ec; if (z.ens?.byId) state.ensMs = z.ens; } catch { /* kein Zwischenspeicher */ }
  try {
    const e = JSON.parse(await fs.readFile(ENS_FILE(), 'utf8'));
    if (Date.now() - e.at < 12 * 3600000 && e.members) {
      state.ens = e; state.ensFresh = Date.now() - e.at < everyMs(OM_PLAN.jobs.ens, Date.now());
      ingest.ensemble = { ok: true, at: new Date(e.at).toISOString(), error: null, model: e.model, members: e.members, points: Object.keys(e.byId || {}).length };
    }
  } catch { /* kein Zwischenspeicher */ }
  try {
    const wg = JSON.parse(await fs.readFile(path.join(dataDir, 'windgrid.json'), 'utf8'));
    if (Date.now() - wg.fetchedAt < (wg.run ? 24 : 8) * 3600000 && wg.levels) {
      state.windgrid = wg; state.wgFresh = !!wg.run || Date.now() - wg.fetchedAt < everyMs(OM_PLAN.jobs.wind, Date.now());
      ingest.windgrid = { ok: true, at: new Date(wg.fetchedAt).toISOString(), error: state.wgFresh ? null : 'aus Zwischenspeicher, wird aktualisiert' };
    }
  } catch { /* kein Zwischenspeicher */ }
}

let busy = { obs: false, fc: false, wind: false, ms: false };

/* ------------------------------------------------------------------ Tagesplan Open-Meteo */
// Alle 5 Minuten: Ist etwas fällig? Gemessen wird, was jeder Abruf wirklich kostet; damit rechnet der Plan weiter.
const omJobs = {
  fc: { run: () => collectForecast(), lastAt: () => state.raw?.fetchedAt || 0 },
  wind: { run: () => collectWindGrid(), lastAt: () => state.windgrid?.fetchedAt || 0, on: () => !MSW_ON || (process.uptime() > 1200 && !mswFrisch()) },
  ens: { run: () => collectEnsemble(), lastAt: () => state.ens?.at || 0, on: () => ENS_ON }
};
const omSched = { fc: {}, wind: {}, ens: {} };   // je Abruf: lastTry, cost (gemessen)
function omJobList() {
  return Object.entries(omJobs).filter(([, j]) => !j.on || j.on()).map(([id, j]) => ({ id, def: OM_PLAN.jobs[id], lastAt: j.lastAt(), cost: omSched[id].cost || OM_PLAN.jobs[id].cost }));
}
function omPlanStatus(now = Date.now()) {
  const jobs = omJobList(), used = openMeteoUsage(now).calls, factor = stretchFactor(jobs, used, OM_PLAN.budget, now);
  return { budget: OM_PLAN.budget, factor: Number.isFinite(factor) ? Math.round(factor * 100) / 100 : null, forecastToEnd: Math.round(used + needUntilReset(jobs, now)), resetAt: dayEnd(now),
    jobs: Object.fromEntries(jobs.map(j => [j.id, { lastAt: j.lastAt || null, cost: Math.round(j.cost), everyMin: Math.round(everyMs(j.def, now) / 60000 * (Number.isFinite(factor) ? factor : 1)) }])) };
}
async function planTick(now = Date.now()) {
  for (const j of omJobList()) {
    if (busy[j.id]) continue;
    const used = openMeteoUsage().calls;
    const factor = stretchFactor(omJobList(), used, OM_PLAN.budget, now);
    if (!isDue({ def: j.def, lastAt: j.lastAt, lastTry: omSched[j.id].lastTry, cost: j.cost, factor, used, budget: OM_PLAN.budget, now, blocked: openMeteoBlocked() })) continue;
    omSched[j.id].lastTry = Date.now();
    const before = openMeteoUsage().calls;
    await tick(j.id, omJobs[j.id].run);
    const spent = openMeteoUsage().calls - before;
    // nur vollständige Abrufe messen (nicht nach Tageswechsel, nicht bei einem Abbruch mittendrin)
    if (spent > 0 && omJobs[j.id].lastAt() >= omSched[j.id].lastTry) omSched[j.id].cost = omSched[j.id].cost ? Math.round((omSched[j.id].cost * 2 + spent) / 3) : spent;
  }
  // erst nach dem normalen Abruf: nur wenn Open-Meteo wirklich nicht geliefert hat
  await tick('ms', () => maybeBackup());
}
async function tick(kind, fn) {
  if (busy[kind]) return;
  busy[kind] = true;
  try { await fn(); } catch (e) { console.error(kind, errMsg(e)); } finally { busy[kind] = false; }
}

/* ------------------------------------------------------------------ Benachrichtigungen */
// Abends (19–21 Uhr) der Ausblick auf morgen, morgens (7–9 Uhr) Föhn heute und fällige Ausrüstung.
// Jede Meldung geht je Gerät nur einmal raus (push_sent).
const PUSH_ON = process.env.AFC_PUSH !== '0';
let vapidKeys = null;
const vapid = () => (vapidKeys ||= loadVapid(path.join(dataDir, 'vapid.json')));
// Nur für die Tests: Push-Dienst durch einen lokalen Empfänger ersetzen
const pushFetch = process.env.AFC_PUSH_TEST_URL ? (u, o) => fetch(process.env.AFC_PUSH_TEST_URL + new URL(u).pathname, o) : undefined;
/** Sprache des Piloten (Profil › Sprache) für Mitteilungen; ohne Konto oder Wahl: Deutsch. */
function langOf(uid) {
  if (!uid) return 'de';
  try { const l = JSON.parse(dbGet('SELECT prefs FROM users WHERE id=?', [uid])?.prefs || '{}').lang; return istSprache(l) ? l : 'de'; } catch { return 'de'; }
}
async function pushTo(row, msg) {
  if (STAGING && row.uid !== adminUid()) return { ok: false, skipped: 'staging' };   // Testserver: nur der Admin bekommt Mitteilungen
  const lang = langOf(row.uid);
  if (lang !== 'de') { const t = await serverT(lang, path.join(ROOT, 'i18n')), tt = v => (typeof v === 'string' ? v.split('\n').map(t).join('\n') : v); msg = { ...msg, title: tt(msg.title), body: tt(msg.body), ...(msg.actions ? { actions: msg.actions.map(x => ({ ...x, title: tt(x.title) })) } : {}) }; }
  const r = await sendPush({ endpoint: row.endpoint, keys: JSON.parse(row.keys) }, msg, vapid(), pushFetch ? { fetchImpl: pushFetch } : {});
  if (r.gone) { dbRun('DELETE FROM push_subs WHERE endpoint=?', [row.endpoint]); dbRun('DELETE FROM push_sent WHERE endpoint=?', [row.endpoint]); }
  else dbRun('UPDATE push_subs SET last_ok=COALESCE(?,last_ok), last_error=? WHERE endpoint=?', [r.ok ? nowIso() : null, r.ok ? null : `${nowIso()} ${r.status || r.error}`, row.endpoint]);
  return r;
}
/** Mitteilung an die Gruppe nach einem neuen Beitrag oder einer Antwort (lib/notify.js groupNotice). */
async function groupPush(post) {
  if (!PUSH_ON) return 0;
  const subs = post.grp ? dbAll('SELECT s.* FROM push_subs s JOIN class_members m ON m.uid=s.uid WHERE m.class_id=? AND s.uid<>?', [post.grp, post.uid]) : dbAll('SELECT * FROM push_subs WHERE uid<>? AND uid<>\'\'', [post.uid]);
  if (!subs.length) return 0;
  const root = post.parent || post.id;
  const involved = new Set(dbAll('SELECT uid FROM posts WHERE id=? OR parent=?', [root, root]).map(r => r.uid));
  const hour = zurichParts(Date.now()).hour;
  let sent = 0;
  for (const row of subs) {
    const n = groupNotice(post, row.uid, cleanPrefs(JSON.parse(row.prefs)), involved, hour);
    if (!n || dbGet('SELECT 1 x FROM push_sent WHERE endpoint=? AND key=?', [row.endpoint, n.key])) continue;
    const r = await pushTo(row, n);
    if (r.ok) { dbRun('INSERT OR IGNORE INTO push_sent(endpoint,key,at) VALUES(?,?,?)', [row.endpoint, n.key, nowIso()]); sent++; }
  }
  return sent;
}
/* ------------------------------------------------------------------ AFC Go: Live-Link, Notfall, Piloten als Wetterstation */
// Live-Link (lib/golive.js): das Handy schickt Punkte mit einem geheimen Schlüssel, die Seite /l/<token> zeigt sie ohne Konto.
// Notfall: Meldung an die Seite und als Mitteilung an AFC-Konten, deren Telefonnummer der Pilot als Notfallkontakt hat.
// Wetterstation (lib/thermik.js): Bärte und Wind aus den Kreisen, ohne Namen, nur wer mitmacht (prefs.station), Score unverändert.
db.exec(`CREATE TABLE IF NOT EXISTS go_live (token TEXT PRIMARY KEY, key_hash TEXT NOT NULL, uid TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER, expires INTEGER NOT NULL, share INTEGER NOT NULL DEFAULT 0, obs INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'ground', data TEXT NOT NULL DEFAULT '{}');
CREATE INDEX IF NOT EXISTS go_live_uid ON go_live(uid);
CREATE TABLE IF NOT EXISTS pilot_obs (sid TEXT NOT NULL, t0 INTEGER NOT NULL, t1 INTEGER NOT NULL, day TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, bottom REAL, top REAL, climb REAL, wdir REAL, wspd REAL, walt REAL, src TEXT NOT NULL, PRIMARY KEY(sid, t0));
CREATE INDEX IF NOT EXISTS pilot_obs_t1 ON pilot_obs(t1);
CREATE TABLE IF NOT EXISTS sms_log (at INTEGER NOT NULL, uid TEXT NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL, ok INTEGER NOT NULL, err TEXT);`);
const LIVE_MEM = new Map();   // token -> { row, data, views: Set }
const LIVE_PLACES = SITES.filter(s => isNum(s.lat) && isNum(s.lon)).map(s => ({ name: s.name, lat: s.lat, lon: s.lon, type: s.type === 'landing' ? 'landing' : 'site' }));
const zDay = ms => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' });
function liveGet(token) {
  let e = LIVE_MEM.get(token);
  if (e && e.row.expires < Date.now()) { LIVE_MEM.delete(token); e = null; }
  if (e) return e;
  const row = dbGet('SELECT * FROM go_live WHERE token=? AND expires>?', [token, Date.now()]);
  if (!row) return null;
  let data = {}; try { data = JSON.parse(row.data || '{}'); } catch { data = {}; }
  e = { row, data, views: new Set() };
  LIVE_MEM.set(token, e);
  return e;
}
/** Speichern: der Zustand jedes Mal, die ganze Spur höchstens alle 2 Minuten (sie liegt im Speicher; ein Neustart verliert höchstens das). */
function liveSave(e, full = false) {
  const now = e.row.updated = Date.now();
  if (full || !e.fullAt || now - e.fullAt > 120000 || e.row.state !== e.stateSaved) {
    e.fullAt = now; e.stateSaved = e.row.state;
    dbRun('UPDATE go_live SET updated=?, expires=?, share=?, obs=?, state=?, data=? WHERE token=?', [now, e.row.expires, e.row.share, e.row.obs, e.row.state, JSON.stringify(e.data), e.row.token]);
  } else dbRun('UPDATE go_live SET updated=?, expires=? WHERE token=?', [now, e.row.expires, e.row.token]);
}
const liveUrl = (req, token) => (PUBLIC_APP || `${req.headers['x-forwarded-proto'] === 'https' || HOSTED ? 'https' : 'http'}://${req.headers.host}`).replace(/\/$/, '') + '/l/' + token;
/** Pseudonym je Pilot und Tag: verbindet Live und IGC desselben Flugs (keine Doppelten), ohne dass jemand den Piloten sieht. */
const obsSid = (uid, day) => crypto.createHmac('sha256', SECRET_KEY()).update('obs|' + uid + '|' + day).digest('base64url').slice(0, 16);
function saveObs(sid, list, src) {
  let n = 0;
  for (const th of list) {
    // gleicher Bart aus Live und IGC: Beginn bis eine Minute auseinander
    const dup = dbGet('SELECT t0 FROM pilot_obs WHERE sid=? AND t0 BETWEEN ? AND ? AND t0<>?', [sid, th.t0 - 60000, th.t0 + 60000, th.t0]);
    if (dup && src === 'igc') continue;
    dbRun(`INSERT INTO pilot_obs(sid,t0,t1,day,lat,lon,bottom,top,climb,wdir,wspd,walt,src) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(sid,t0) DO UPDATE SET t1=excluded.t1, lat=excluded.lat, lon=excluded.lon, bottom=excluded.bottom, top=excluded.top, climb=excluded.climb, wdir=excluded.wdir, wspd=excluded.wspd, walt=excluded.walt`,
    [sid, th.t0, th.t1, zDay(th.t0), th.lat, th.lon, th.bottom, th.top, th.climb, th.wind?.dir ?? null, th.wind?.speed ?? null, th.wind?.alt ?? null, src]);
    n++;
  }
  return n;
}
function liveObs(e) {
  if (!e.row.obs || !e.data.fx?.length) return;
  const end = e.data.fx[e.data.fx.length - 1][0];
  const th = thermalsFromFixes(e.data.fx.filter(f => f[0] >= end - 2 * 3600000).map(asFix));
  if (th.length) saveObs(obsSid(e.row.uid, zDay(end)), th.slice(-6), 'live');
}
/** AFC-Konten, deren Telefonnummer der Pilot als Notfallkontakt eingetragen hat (Profil). */
function sosContacts(uid) {
  const u = dbGet('SELECT profile FROM users WHERE id=?', [uid]);
  const pr = cleanProfile(JSON.parse(u?.profile || '{}'));
  const keys = new Set([pr.emergPhone, pr.emerg2Phone].map(phoneKey).filter(Boolean));
  if (!keys.size) return [];
  return dbAll('SELECT id, profile FROM users WHERE id<>?', [uid]).filter(x => { try { return keys.has(phoneKey(JSON.parse(x.profile || '{}').phone)); } catch { return false; } }).map(x => x.id);
}
async function sosPush(e, req, clear = false) {
  if (!PUSH_ON) return 0;
  const ids = sosContacts(e.row.uid);
  if (!ids.length) return 0;
  const s = e.data.sos || {}, nm = e.data.name || 'Pilot';
  const msg = clear
    ? { title: `Entwarnung: ${nm}`, body: `${nm} hat gemeldet: alles in Ordnung.`, tag: 'sos-' + e.row.token, url: '/l/' + e.row.token }
    : { title: `NOTFALL: ${nm}`, body: `${REASON_TEXT[s.reason] || 'Hilfe nötig'}. Tippe für die Position. Rega 1414.`, tag: 'sos-' + e.row.token, url: '/l/' + e.row.token };
  let n = 0;
  for (const row of dbAll(`SELECT * FROM push_subs WHERE uid IN (${ids.map(() => '?').join(',')})`, ids)) { const r = await pushTo(row, msg); if (r.ok) n++; }
  return n;
}
/** Notfall-SMS an die Notfallkontakte aus dem Profil (lib/sms.js). Nur Anzahl und Zeit kommen ins Protokoll, keine Nummern.
 *  Alarm: einmal pro Notfall. Entwarnung: nur an die, die den Alarm per SMS bekommen haben. -> { n, names, error } */
const SMS_CREDITS = { n: null, at: null };   // Guthaben bei ASPSMS, einmal am Tag geprüft (Statusseite)
async function smsCheck() {
  const cfg = smsConfig(); if (!cfg) return;
  const n = await smsCredits(cfg);
  if (n === null) return console.error('Notfall-SMS: Guthaben nicht lesbar (Schlüssel falsch?)');
  Object.assign(SMS_CREDITS, { n, at: new Date().toISOString() });
  if (n < 50) console.error(`Notfall-SMS: nur noch ${n} Credits bei ASPSMS. Bitte aufladen.`);
}
async function sosSms(e, clear = false) {
  const cfg = smsConfig();
  if (!cfg) return { n: 0, names: [], error: 'aus' };
  const s = e.data.sos || {}, kind = clear ? 'clear' : 'alarm', now = Date.now();
  // Nur gültige Nummern: sonst hiesse es «Beat hat eine SMS bekommen», obwohl keine rausging. Im Notfall gemerkt wird nur der Platz im Profil (0, 1), nie die Nummer.
  const u = dbGet('SELECT profile FROM users WHERE id=?', [e.row.uid]);
  const pr = cleanProfile(JSON.parse(u?.profile || '{}')), seen = new Set();
  const to = [[pr.emergName, pr.emergPhone], [pr.emerg2Name, pr.emerg2Phone]].map(([name, phone], slot) => ({ name: name || (slot ? 'Zweiter Kontakt' : 'Notfallkontakt'), phone: e164(phone), slot }))
    .filter(c => c.phone && !seen.has(c.phone) && seen.add(c.phone) && (!clear || s.sms?.to?.some(x => x.slot === c.slot)));
  if (!to.length) return { n: 0, names: [], error: 'keine Kontakte' };
  dbRun('DELETE FROM sms_log WHERE at<?', [now - 90 * 86400000]);
  const log = dbAll('SELECT uid, at, n, kind FROM sms_log WHERE at>? AND ok=1', [now - 86400000]);
  const block = smsBlocked(log, e.row.uid, kind, to.length, now);
  if (block) { dbRun('INSERT INTO sms_log VALUES (?,?,?,?,?,?)', [now, e.row.uid, kind, 0, 0, block]); console.error('Notfall-SMS gesperrt:', block); return { n: 0, names: [], error: block }; }
  const text = clear ? clearSms(e.data.name) : alarmSms(sosText({ name: e.data.name, reason: s.reason, lat: s.lat, lon: s.lon, alt: s.alt, t: s.at, link: e.data.link }));
  const r = await sendSms(cfg, to.map(c => c.phone), text);
  dbRun('INSERT INTO sms_log VALUES (?,?,?,?,?,?)', [now, e.row.uid, kind, r.sent.length, r.ok ? 1 : 0, r.error]);
  if (!r.ok) { console.error('Notfall-SMS', r.error); return { n: 0, names: [], error: r.error }; }
  if (!clear) { s.sms = { at: now, to: to.map(({ name, slot }) => ({ name, slot })) }; liveSave(e, true); }
  return { n: r.sent.length, names: to.map(c => c.name), error: null };
}
function liveFrom(req) {
  const h = parseLiveHeader(req.headers['x-afc-live']);
  if (!h) return null;
  const e = liveGet(h.token);
  return e && keyOk(e.row, h.key) ? e : null;
}
async function goLiveRoute(req, res, p, u) {
  // öffentliche Seite des Links (ohne Konto): nur wenn geteilt oder im Notfall
  const lm = p.match(/^\/api\/l\/([\w-]{16})$/);
  if (lm && req.method === 'GET') {
    if (limited(req, 'live-view', 120)) return sendJson(req, res, 429, { error: 'zu viele Anfragen' });
    const e = liveGet(lm[1]);
    if (!e || !(e.row.share || (e.data.sos && !e.data.sos.cleared))) return sendJson(req, res, 404, { error: 'Dieser Live-Link ist abgelaufen oder nicht geteilt.' });
    e.views.add(crypto.createHash('sha256').update(clientIp(req)).digest('base64url').slice(0, 10));
    res.setHeader('Cache-Control', 'no-store');
    return sendJson(req, res, 200, publicView(e.row, e.data));
  }
  // vom Handy: Punkte, Notfall, Entwarnung, Ende (Schlüssel im Header, ohne Anmeldung)
  if (req.method === 'POST' && ['/api/go/live/pos', '/api/go/live/sos', '/api/go/live/ok', '/api/go/live/end'].includes(p)) {
    if (limited(req, 'live-post', 30)) return sendJson(req, res, 429, { error: 'zu viele Anfragen' });
    const e = liveFrom(req);
    if (!e) return sendJson(req, res, 403, { error: 'Live-Link unbekannt oder abgelaufen' });
    const b = await readBody(req, 256 * 1024), now = Date.now();
    if (p === '/api/go/live/pos') {
      const add = cleanFixes(b.fx, now);
      e.data.fx = mergeFixes(e.data.fx, add, now);
      const ph = ['ground', 'flying', 'landed'].includes(b.phase) ? b.phase : null;
      if (ph && e.row.state !== 'ended') {
        if (ph === 'landed' && e.row.state !== 'landed') { const l = e.data.fx[e.data.fx.length - 1]; e.data.place = l ? placeName(LIVE_PLACES, { lat: l[1], lon: l[2] }) : null; }
        if (ph === 'flying') e.data.place = null;
        e.row.state = ph;
      }
      for (const k of ['takeoffAt', 'landedAt']) if (b[k] === null || (isNum(b[k]) && Math.abs(b[k] - now) < 86400000)) e.data[k] = b[k];
      if (isNum(b.batt) && b.batt >= 0 && b.batt <= 1) e.data.batt = b.batt;
      if (b.target === null) e.data.target = null;
      else if (b.target && isNum(b.target.lat) && isNum(b.target.lon)) e.data.target = { name: cleanText(b.target.name, 60), lat: +b.target.lat, lon: +b.target.lon };
      e.row.expires = Math.max(e.row.expires, Math.min(e.row.created + 2 * LIVE.lifeMs, now + 6 * 3600000));
      liveSave(e);
      try { liveObs(e); } catch (er) { console.error('Wetterstation', errMsg(er)); }
      return sendJson(req, res, 200, { ok: true, share: !!e.row.share, obs: !!e.row.obs, sos: !!(e.data.sos && !e.data.sos.cleared), views: e.views.size });
    }
    if (p === '/api/go/live/sos') {
      const reason = ['aufprall', 'still', 'knopf'].includes(b.reason) ? b.reason : 'knopf';
      const last = e.data.fx?.[e.data.fx.length - 1];
      const lat = isNum(b.lat) ? +b.lat : last?.[1], lon = isNum(b.lon) ? +b.lon : last?.[2], alt = isNum(b.alt) ? Math.round(b.alt) : last?.[3] ?? null;
      const again = e.data.sos && !e.data.sos.cleared, had = again ? e.data.sos.sms : null;
      e.data.sos = { reason, at: now, lat: isNum(lat) ? lat : null, lon: isNum(lon) ? lon : null, alt, cleared: null, ...(had ? { sms: had } : {}) };
      liveSave(e, true);
      console.log('AFC Go Notfall', e.row.token.slice(0, 4), reason);
      e.data.link = liveUrl(req, e.row.token);
      const n = again ? 0 : await sosPush(e, req);
      // SMS: beim ersten Mal, oder nochmals versuchen, wenn sie beim ersten Mal nicht rausging
      const sms = had ? { n: had.to.length, names: had.to.map(c => c.name) } : await sosSms(e);
      return sendJson(req, res, 200, { ok: true, link: e.data.link, notified: n, sms: sms.n, smsTo: sms.names, smsOn: !!smsConfig(), text: sosText({ name: e.data.name, reason, lat, lon, alt, t: now, link: liveUrl(req, e.row.token) }) });
    }
    if (p === '/api/go/live/ok') {
      const had = e.data.sos && !e.data.sos.cleared;
      if (had) { e.data.sos.cleared = now; liveSave(e, true); await sosPush(e, req, true); if (e.data.sos.sms) await sosSms(e, true); }
      return sendJson(req, res, 200, { ok: true });
    }
    e.row.state = 'ended'; e.row.expires = now + LIVE.afterMs; liveSave(e, true);
    return sendJson(req, res, 200, { ok: true });
  }
  // mit Konto: Link anlegen oder ändern (neuer Schlüssel), Bärte anderer AFC-Piloten
  const me = userOf(req) || (!authOn() ? { id: '', name: 'Pilot', prefs: '{}', profile: '{}' } : null);   // AFC ohne Konten (Mac): ein Pilot
  if (!me) return sendJson(req, res, 401, { error: 'Bitte anmelden', login: true });
  if (p === '/api/go/live' && req.method === 'GET') {
    const row = dbGet('SELECT * FROM go_live WHERE uid=? AND expires>? AND state<>? ORDER BY created DESC LIMIT 1', [me.id, Date.now(), 'ended']);
    if (!row) return sendJson(req, res, 200, { ok: true, live: null });
    const e = liveGet(row.token);
    return sendJson(req, res, 200, { ok: true, live: { token: row.token, url: liveUrl(req, row.token), share: !!row.share, obs: !!row.obs, state: row.state, views: e?.views.size || 0, sos: !!(e?.data.sos && !e.data.sos.cleared) } });
  }
  if (p === '/api/go/live' && req.method === 'POST') {
    if (limited(req, 'live-new', 20)) return sendJson(req, res, 429, { error: 'zu viele Anfragen' });
    const b = await readBody(req, 4096), now = Date.now();
    const prefs = cleanUserPrefs(JSON.parse(me.prefs || '{}'));
    const obs = b.obs === undefined ? prefs.station === true : b.obs === true;
    if (b.obs !== undefined && (b.obs === true) !== (prefs.station === true)) dbRun('UPDATE users SET prefs=? WHERE id=?', [JSON.stringify(cleanUserPrefs({ ...JSON.parse(me.prefs || '{}'), station: b.obs === true })), me.id]);
    let row = dbGet('SELECT * FROM go_live WHERE uid=? AND expires>? AND state<>? ORDER BY created DESC LIMIT 1', [me.id, now, 'ended']);
    const k = newLive();
    if (row) {
      dbRun('UPDATE go_live SET key_hash=?, share=?, obs=? WHERE token=?', [k.keyHash, b.share ? 1 : 0, obs ? 1 : 0, row.token]);
      const e = LIVE_MEM.get(row.token); if (e) Object.assign(e.row, { key_hash: k.keyHash, share: b.share ? 1 : 0, obs: obs ? 1 : 0 });
    } else {
      const data = { name: String(me.name || '').split(/\s+/)[0] || 'Pilot', fx: [] };
      dbRun('INSERT INTO go_live(token,key_hash,uid,created,updated,expires,share,obs,state,data) VALUES(?,?,?,?,?,?,?,?,?,?)', [k.token, k.keyHash, me.id, now, now, now + LIVE.lifeMs, b.share ? 1 : 0, obs ? 1 : 0, 'ground', JSON.stringify(data)]);
      row = { token: k.token };
    }
    const pr = cleanProfile(JSON.parse(me.profile || '{}'));
    return sendJson(req, res, 200, { ok: true, token: row.token, key: k.key, header: `${row.token}.${k.key}`, url: liveUrl(req, row.token), share: !!b.share, obs, post: '/api/go/live/pos',
      contacts: [[pr.emergName, pr.emergPhone], [pr.emerg2Name, pr.emerg2Phone]].filter(c => c[1]).map(([name, phone]) => ({ name: name || '', phone })), name: String(me.name || '').split(/\s+/)[0] || '' });
  }
  if (p === '/api/go/thermik' && req.method === 'GET') {
    const lat = Number(u.searchParams.get('lat')), lon = Number(u.searchParams.get('lon')), now = Date.now();
    if (!isNum(lat) || !isNum(lon)) return sendJson(req, res, 400, { error: 'lat und lon fehlen' });
    const rows = dbAll('SELECT * FROM pilot_obs WHERE t1>? AND lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?', [now - 60 * 60000, lat - 0.4, lat + 0.4, lon - 0.6, lon + 0.6]);
    return sendJson(req, res, 200, { ok: true, thermals: recentThermals(rows, now).slice(0, 80) });
  }
  return sendJson(req, res, 404, { error: 'unbekannt' });
}
setInterval(() => {
  const now = Date.now();
  for (const [k, e] of LIVE_MEM) if (e.row.expires < now || now - (e.row.updated || 0) > 3600000) LIVE_MEM.delete(k);
  dbRun('DELETE FROM go_live WHERE expires<?', [now]);
}, 30 * 60000).unref();
function pushPhase(ms = Date.now()) {
  const h = zurichParts(ms).hour;
  return h >= 19 && h <= 21 ? 'evening' : h >= 7 && h <= 9 ? 'morning' : null;
}
async function pushTick(phase = pushPhase()) {
  if (!PUSH_ON || !phase) return 0;
  const subs = dbAll('SELECT * FROM push_subs');
  if (!subs.length) return 0;
  const model = currentModel();
  if (!model?.ok) return 0;
  const lbs = {};
  const plans = {};
  let sent = 0;
  const tp = phase === 'evening' ? testState().progress : null;
  const testLeft = tp && !tp.done ? tp.left : null;
  for (const row of subs) {
    const prefs = cleanPrefs(JSON.parse(row.prefs));
    const lvP = row.uid ? levelFor(row.uid, prefs.level) : prefs.level;
    const plan = plans[typeof lvP === 'object' ? lvP.id : lvP] ||= model.planPayload(lvP);
    const lb = lbs[row.uid] ||= logbookData(row.uid);   // Ausrüstung und Flüge des Piloten, dem das Gerät gehört
    const noflyToday = phase === 'evening' && !!dbGet("SELECT 1 x FROM feedback WHERE kind='nofly' AND uid=? AND at>=?", [row.uid, plan?.dates?.[0] || '9999']);
    for (const n of buildNotices({ phase, plan, prefs, gear: lb.gear, flights: lb.flights, testLeft, noflyToday })) {
      if (dbGet('SELECT 1 x FROM push_sent WHERE endpoint=? AND key=?', [row.endpoint, n.key])) continue;
      const r = await pushTo(row, n);
      if (r.gone) break;
      if (r.ok) { dbRun('INSERT OR IGNORE INTO push_sent(endpoint,key,at) VALUES(?,?,?)', [row.endpoint, n.key, nowIso()]); sent++; }
    }
  }
  dbRun('DELETE FROM push_sent WHERE at<?', [new Date(Date.now() - 90 * 86400000).toISOString()]);
  return sent;
}

/* ------------------------------------------------------------------ Lernen aus Flügen */
// Prognose je Startplatz und Stunde festhalten (die letzte vor der Stunde, höchstens 3 h voraus),
// damit spätere IGC-Flüge mit der Prognose zur Flugzeit verglichen werden können (lib/learn.js).
function snapshotSiteForecasts(now = Date.now()) {
  const model = currentModel();
  if (!model?.ok) return 0;
  const res = model.compute(DEFAULT_LEVEL);
  let n = 0;
  const up = db.prepare('INSERT INTO site_fc(site_id,date,hour,lead,top,base,wstar) VALUES(?,?,?,?,?,?,?) ON CONFLICT(site_id,date,hour) DO UPDATE SET lead=excluded.lead, top=excluded.top, base=excluded.base, wstar=excluded.wstar WHERE excluded.lead<=site_fc.lead');
  for (let i = 0; i < model.n; i++) {
    const lead = (model.t[i] - now) / 3600000;
    if (lead < -0.5 || lead > 3) continue;
    const zp = zurichParts(model.t[i]);
    for (const [id, r] of res) {
      const w = r?.hours?.[i]?.w;
      if (!w?.thermik || !isNum(w.thermik.top)) continue;
      const top = isNum(w.cloudBase) ? Math.min(w.thermik.top, w.cloudBase) : w.thermik.top;
      up.run(id, zp.date, zp.hour, Math.max(0, lead), Math.round(top), isNum(w.cloudBase) ? Math.round(w.cloudBase) : null, isNum(w.thermik.wstar) ? w.thermik.wstar : null);
      n++;
    }
  }
  return n;
}
const SITE_AREA = Object.fromEntries(SITES.map(s => [s.id, s.area]));

/* ------------------------------------------------------------------ Trefferquote (lib/treffer.js) */
// Festhalten, was AFC wirklich gesagt hat: am Morgen (7 bis 11 Uhr) für heute und am Vorabend (18 bis 23 Uhr) für morgen,
// je Gebiet und Startplatz der beste Score des Tages in der Grundstufe. Pro Tag und Art nur einmal (der erste Stand zählt).
function snapshotDayPred(now = Date.now()) {
  const zp = zurichParts(now), h = zp.hour;
  const kind = h >= 7 && h < 11 ? 'morgen' : h >= 18 && h < 23 ? 'vorabend' : null;
  if (!kind) return 0;
  const date = kind === 'morgen' ? zp.date : zurichParts(now + 86400000).date;
  if (dbGet('SELECT 1 AS x FROM day_pred WHERE scope=? AND date=? AND kind=? LIMIT 1', ['area', date, kind])) return 0;
  const model = currentModel();
  if (!model?.ok) return 0;
  // nur mit frischer Prognose: was älter als 6 Stunden ist, hätte die App ohnehin als alt markiert
  if (now - (scoreRaw(now)?.fetchedAt || 0) > 6 * 3600000) return 0;
  const plan = model.planPayload(DEFAULT_LEVEL), di = plan.dates?.indexOf(date);
  if (!(di >= 0)) return 0;
  const made = new Date(now).toISOString();
  const ins = db.prepare('INSERT OR IGNORE INTO day_pred(scope,id,date,kind,made,score,site,peak,why) VALUES(?,?,?,?,?,?,?,?,?)');
  const whyOf = (siteId, peak) => {
    try {
      const d = model.siteDetail(siteId, DEFAULT_LEVEL)?.days?.find(x => x.date === date);
      const hr = d?.hours?.find(x => x.h === peak) || d?.hours?.[0];
      return hr ? String(hr.hard?.[0] || hr.reasons?.[0] || '').slice(0, 160) || null : null;
    } catch { return null; }
  };
  let n = 0;
  for (const a of plan.areas || []) { const b = a.days?.[di]; if (b?.best && isNum(b.best.score)) { ins.run('area', a.id, date, kind, made, b.best.score, b.siteId, b.best.peak ?? null, whyOf(b.siteId, b.best.peak)); n++; } }
  for (const x of plan.sites || []) { const b = x.days?.[di]?.best; if (b && isNum(b.score)) ins.run('site', x.id, date, kind, made, b.score, x.id, b.peak ?? null, null); }
  if (QUELLE === 'om' && !state.raw.backup) schattenPred(date, kind, made, now);
  return n;
}
/** Derselbe Tag mit MeteoSchweiz direkt gerechnet: nur festhalten und später vergleichen, der Score der App bleibt gleich. */
function schattenPred(date, kind, made, now) {
  if (!state.rawMs || now - laufVon(state.rawMs) > MS_FRISCH) return;
  try {
    const plan = modelFor(mitEcmwf(state.rawMs, state.raw, now, state.ecDirekt), now).planPayload(DEFAULT_LEVEL), di = plan.dates.indexOf(date);
    if (di < 0) return;
    const ins = db.prepare('INSERT OR IGNORE INTO ms_pred(scope,id,date,kind,made,score) VALUES(?,?,?,?,?,?)');
    for (const [scope, list] of [['area', plan.areas], ['site', plan.sites]]) for (const x of list || []) { const b = x.days?.[di]?.best; if (b && isNum(b.score)) ins.run(scope, x.id, date, kind, made, b.score); }
  } catch (e) { console.error('Vergleich MeteoSchweiz direkt:', errMsg(e)); }
}
/** Stunden eines Tages (Zürcher Zeit) im Startfenster als UTC-Zeitpunkte. */
function flyHours(date) {
  const out = [], t0 = Date.parse(date + 'T00:00:00Z');
  for (let t = t0 - 3 * 3600000; t < t0 + 27 * 3600000; t += 3600000) { const zp = zurichParts(t); if (zp.date === date && zp.hour >= FLY_FROM && zp.hour <= FLY_TO) out.push(t); }
  return out;
}
/** Messung im Startfenster an der nächsten Hauptstation mit Daten: Stundenmittel Wind, Böenspitze, Regensumme. */
function stationDay(area, date, hrs) {
  const from = new Date(hrs[0]).toISOString(), to = new Date(hrs.at(-1) + 3600000).toISOString();
  const cands = Object.entries(CORE_STATIONS).map(([c, s]) => ({ c, d: haversineKm(area.lat, area.lon, s.lat, s.lon) })).sort((a, b) => a.d - b.d);
  for (const { c } of cands) {
    const rows = dbAll('SELECT time, wind, gust, precip FROM observations WHERE code=? AND time>=? AND time<?', [c, from, to]);
    if (rows.length < 12) continue;
    const hours = hrs.map(t => {
      const rs = rows.filter(r => { const ms = Date.parse(r.time); return ms > t && ms <= t + 3600000; });   // 10-Minuten-Werte, die in dieser Stunde enden
      if (!rs.length) return null;
      const w = rs.map(r => r.wind).filter(isNum), g = rs.map(r => r.gust).filter(isNum), p = rs.map(r => r.precip).filter(isNum);
      return { wind: w.length ? w.reduce((a, b) => a + b, 0) / w.length : null, gust: g.length ? Math.max(...g) : null, precip: p.length ? p.reduce((a, b) => a + b, 0) : null };
    });
    const reg = dbAll('SELECT time, foehn, bise, obdp FROM reg_obs WHERE time>=? AND time<?', [from, to]);
    const foehnHours = reg.filter(r => (r.foehn ?? 0) >= 70).length, biseHours = reg.filter(r => (r.bise ?? 0) >= 70 || (r.obdp ?? 0) >= 4).length;
    return stationTruth({ hours, foehnHours, biseHours, lat: area.lat, code: c });
  }
  return null;
}
/** Jede Stunde: die letzten 3 Tage (heute ab 17 Uhr) neu beurteilen, weil Piloten-Urteile auch später noch kommen. */
function checkTreffer(now = Date.now()) {
  const zp = zurichParts(now), dates = [];
  for (let i = zp.hour >= 17 ? 0 : 1; i <= 3; i++) dates.push(zurichParts(now - i * 86400000).date);
  const flights = allFlights();
  const up = db.prepare('INSERT INTO treffer(area,date,kind,score,afc,outcome,data,at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(area,date,kind) DO UPDATE SET score=excluded.score, afc=excluded.afc, outcome=excluded.outcome, data=excluded.data, at=excluded.at');
  let n = 0;
  for (const date of dates) {
    const preds = dbAll("SELECT * FROM day_pred WHERE scope='area' AND date=?", [date]);
    if (!preds.length) continue;
    const hrs = flyHours(date);
    for (const a of AREAS) {
      const mine = preds.filter(p => p.id === a.id);
      if (!mine.length) continue;
      const ids = new Set(a.sites.map(s => s.id));
      const station = stationDay(a, date, hrs);
      const ogn = OGN_URL() ? ognTruth(dbAll('SELECT site_id, minutes, maxn, climb FROM ogn_day WHERE date=?', [date]).filter(r => ids.has(r.site_id))) : null;
      const cnt = {};
      for (const f of flights) if (f.date === date && ids.has(f.siteId) && f.afcVerdict) cnt[f.afcVerdict] = (cnt[f.afcVerdict] || 0) + 1;
      const pilots = pilotTruth(cnt);
      for (const p of mine) {
        const j = judge({ score: p.score, station, ogn, pilots });
        if (!j) continue;
        up.run(a.id, date, p.kind, p.score, j.afc, j.outcome, JSON.stringify({ src: j.src, why: station?.why || [], truth: station?.truth || null, ogn, pilots, site: p.site, made: p.made, afcWhy: p.why || null }), nowIso());
        n++;
      }
    }
  }
  accCache = null;
  return n;
}
/** Was AFC am Morgen für diesen Startplatz gesagt hat (für Kurzbewertungen am Abend, wenn die App schon morgen zeigt). */
const morningScore = (siteId, date) => dbGet("SELECT score FROM day_pred WHERE scope='site' AND id=? AND date=? ORDER BY CASE kind WHEN 'morgen' THEN 0 ELSE 1 END LIMIT 1", [siteId, date])?.score ?? ZON.scoreVom(siteId, date);
function thermalLearned() {
  if (state.thermal && Date.now() - state.thermalAt < 3600000) return state.thermal;
  const flights = allFlights().filter(f => f.track?.thermals?.length);   // Flüge aller Piloten
  const fc = new Map();
  for (const d of new Set(flights.map(f => f.date))) for (const r of dbAll('SELECT site_id, hour, top, wstar FROM site_fc WHERE date=?', [d])) fc.set(`${r.site_id}|${d}|${r.hour}`, { top: r.top, wstar: r.wstar });
  state.thermal = thermalLearn(flights, fc, SITE_AREA);
  state.thermalAt = Date.now();
  return state.thermal;
}

/* ------------------------------------------------------------------ Flugtag-Wächter */
async function watchTick(now = Date.now(), hourOverride = null) {
  const zp = zurichParts(now), h = hourOverride ?? zp.hour;
  const rows = dbAll('SELECT * FROM watch WHERE date=?', [zp.date]);
  if (!rows.length || h < WATCH_FROM || h > WATCH_TO) return 0;
  const model = currentModel();
  if (!model?.ok) return 0;
  const subs = PUSH_ON ? dbAll('SELECT * FROM push_subs') : [];
  let sent = 0;
  for (const w of rows) {
    const lvW = w.uid ? levelFor(w.uid, w.level || DEFAULT_LEVEL) : w.level;
    const detail = model.siteDetail(w.site_id, lvW);
    if (!detail) continue;
    const { state, alerts } = watchCheck(detail, lvW, JSON.parse(w.state || '{}'), h, now);
    dbRun('UPDATE watch SET state=? WHERE site_id=? AND uid=?', [JSON.stringify(state), w.site_id, w.uid]);
    for (const a of alerts) for (const row of subs.filter(x => x.uid === w.uid)) {
      const r = await pushTo(row, { title: a.title, body: a.body, tag: `watch-${w.site_id}-${a.type}`, url: '/?site=' + encodeURIComponent(w.site_id) });
      if (r.ok) sent++;
    }
  }
  return sent;
}

/* ------------------------------------------------------------------ Selbstüberwachung */
// Zwischen 6 und 22 Uhr alle 10 Minuten: Sind die Wetterdaten frisch, klappt die Sicherung, reicht das Gratis-Kontingent?
// Bei einem Problem kommt eine Meldung aufs iPhone (einmal pro Tag und Art), und eine zweite, sobald es wieder läuft.
const healthAlerted = new Map();   // id -> Zeitpunkt der Meldung
/* Speicherplatz: auf dem Server ist das Volume klein (Railway 0,5 GB). Lokale Kopien sind nur für schnelles Zurückholen,
   die richtigen Sicherungen liegen ausserhalb (Mac, Schweiz). Darum nur wenige behalten und nie mehr als ein Viertel des Platzes. */
const LOCAL_KEEP = Math.max(1, Number(process.env.AFC_LOCAL_BACKUPS ?? (HOSTED ? 3 : 14)));
let disk = { free: null, total: null, at: null };
async function diskCheck() {
  try { const st = await fs.statfs(dataDir); disk = { free: st.bavail * st.bsize, total: st.blocks * st.bsize, at: nowIso() }; } catch { /* nicht überall verfügbar */ }
  return disk;
}
/** Behält die neusten LOCAL_KEEP Tageskopien; räumt vorher auf, damit eine neue Kopie sicher Platz hat. */
async function localBackupRotate() {
  const list = async () => (await fs.readdir(backupsDir)).filter(f => /^afc-\d{4}-.*\.sqlite$/.test(f)).sort();
  const dbSize = (await fs.stat(path.join(dataDir, 'afc.sqlite')).catch(() => ({ size: 0 }))).size;
  const d = await diskCheck();
  // vorher Platz schaffen: eine Kopie weniger als erlaubt, und zusätzlich, solange der freie Platz nicht für 2 Kopien reicht
  let files = await list();
  for (const f of files.slice(0, Math.max(0, files.length - (LOCAL_KEEP - 1)))) await fs.rm(path.join(backupsDir, f), { force: true });
  files = await list();
  if (d.free != null) {
    let free = d.free;
    while (files.length && free < dbSize * 2) { const f = files.shift(); free += (await fs.stat(path.join(backupsDir, f)).catch(() => ({ size: 0 }))).size; await fs.rm(path.join(backupsDir, f), { force: true }); }
    if (free < dbSize * 2) { console.warn('Wartung: zu wenig Platz für eine lokale Kopie'); return; }
  }
  for (const f of (await fs.readdir(backupsDir)).filter(f => f.endsWith('.sqlite-journal'))) await fs.rm(path.join(backupsDir, f), { force: true });
  const f = path.join(backupsDir, `afc-${nowIso().replace(/[:.]/g, '-')}.sqlite`);
  await backup(db, f);
  checkBackupCopy(f);   // täglicher Rücksicherungstest
  await diskCheck();
}
function healthProblems(now = Date.now()) {
  const out = [];
  if (process.uptime() < Number(process.env.AFC_HEALTH_GRACE_MIN ?? 30) * 60) return out;   // nach dem Start erst Daten holen lassen
  const fcAge = scoreRaw(now) ? (now - scoreRaw(now).fetchedAt) / 3600000 : Infinity;
  if (fcAge > 4) out.push({ id: 'forecast', title: 'AFC: Prognose veraltet', body: `Die Wetterprognose ist ${Number.isFinite(fcAge) ? Math.round(fcAge) + ' Stunden alt' : 'nicht geladen'}${ingest.forecast?.error ? ` (${String(ingest.forecast.error).slice(0, 80)})` : ''}. ${state.raw?.backup ? 'Bodenwind, Böen und Regen sind von MeteoSchweiz aktuell, Höhenwind und Thermik nicht.' : 'Die Bewertungen sind nicht aktuell, bitte nicht darauf verlassen.'}` });
  const t = dbGet('SELECT MAX(time) t FROM observations')?.t;
  const obsAge = t ? (now - Date.parse(t)) / 3600000 : Infinity;
  if (obsAge > 3) out.push({ id: 'obs', title: 'AFC: Messwerte fehlen', body: `Die letzten Messwerte der Stationen sind ${Number.isFinite(obsAge) ? Math.round(obsAge) + ' Stunden alt' : 'nicht vorhanden'}. Föhn und Wind am Berg werden nicht live geprüft.` });
  for (const q of luftStatus().quellen) if (q.checkedAt && q.state !== 'ok') out.push({ id: 'luft-' + q.id, title: 'AFC: Luftfahrtdaten ' + q.state, body: `${q.name}: ${q.text}${q.error ? ` (${String(q.error).slice(0, 120)})` : ''}. Die App zeigt den Hinweis auf Karte und Route.` });
  if (lbBackup.error) out.push({ id: 'backup', title: 'AFC: Flugbuch-Sicherung fehlgeschlagen', body: `Die Sicherung auf dem Mac hat nicht geklappt (${lbBackup.error}). Bitte im Flugbuch «Sicherungsdatei» antippen und die Datei selbst aufbewahren.` });
  let bc = null; try { bc = JSON.parse(kvGet('backup-check') || 'null'); } catch {}
  if (bc && !bc.ok) out.push({ id: 'backupcheck', title: 'AFC: Sicherung fehlerhaft', body: `Die Prüfung der letzten Sicherung (${bc.at?.slice(0, 16).replace('T', ' ')}) hat nicht gepasst${bc.error ? ': ' + String(bc.error).slice(0, 80) : ''}. Bitte Claude Bescheid geben.` });
  if (disk.total && disk.free / disk.total < 0.15) out.push({ id: 'disk', title: 'AFC: Speicher fast voll', body: `Auf dem Server sind nur noch ${Math.round(disk.free / 1e6)} von ${Math.round(disk.total / 1e6)} MB frei. Bitte Claude Bescheid geben, bevor AFC nichts mehr speichern kann.` });
  if (storageProblem.degraded) out.push({ id: 'storage', title: 'AFC: Speicher nicht beschreibbar', body: process.platform === 'darwin' ? 'AFC speichert gerade nur vorübergehend. Bitte auf dem Mac «AFC neu starten» doppelklicken.' : 'AFC speichert gerade nur vorübergehend. Bitte den Speicher (Volume) des Servers prüfen und den Server neu starten.' });
  // Das Kontingent teilt AFC selber über den Tag ein (lib/budget.js). Melden muss es sich nur, wenn Open-Meteo trotzdem sperrt.
  const blk = openMeteoBlocked(now);
  if (blk) out.push({ id: 'quota', title: 'AFC: Wetterdienst sperrt kurz', body: `Open-Meteo nimmt bis ${new Date(blk).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' })} Uhr keine Abfragen an. AFC zeigt so lange die Prognose von ${state.raw ? new Date(state.raw.fetchedAt).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' }) : '–'} Uhr.` });
  return out;
}
async function healthTick(now = Date.now(), hour = null) {
  const h = hour ?? zurichParts(now).hour;
  if (!PUSH_ON || h < 6 || h >= 22) return 0;
  // Betriebsmeldungen des Macs nur an den Admin
  const subs = dbAll('SELECT * FROM push_subs WHERE uid=?', [adminUid()]).filter(r => cleanPrefs(JSON.parse(r.prefs)).health);
  const probs = healthProblems(now), ids = new Set(probs.map(p => p.id)), day = zurichParts(now).date;
  const msgs = [];
  for (const p of probs) if (!healthAlerted.has(p.id) || healthAlerted.get(p.id) !== day) { msgs.push({ ...p, key: `health:${p.id}:${day}`, tag: 'health-' + p.id, url: '/?tab=profile' }); healthAlerted.set(p.id, day); }
  for (const id of [...healthAlerted.keys()]) if (!ids.has(id)) { healthAlerted.delete(id); msgs.push({ key: `health:${id}:ok:${now}`, tag: 'health-' + id, title: 'AFC läuft wieder normal', body: { forecast: 'Die Prognose ist wieder aktuell.', obs: 'Die Messwerte kommen wieder.', backup: 'Die Flugbuch-Sicherung klappt wieder.', storage: 'Der Speicher ist wieder in Ordnung.', disk: 'Auf dem Server ist wieder genug Platz.', backupcheck: 'Die Sicherung ist wieder in Ordnung.', quota: 'Das Kontingent ist wieder frei.' }[id] || 'Das Problem ist behoben.', url: '/' }); }
  let sent = 0;
  for (const row of subs) for (const m of msgs) { const r = await pushTo(row, m); if (r.ok) sent++; if (r.gone) break; }
  return sent;
}

/* ------------------------------------------------------------------ Mac wach halten */
// Tagsüber (6–22 Uhr) verhindert AFC, dass der Mac von selbst einschläft (caffeinate, nur wenn AFC als Autostart läuft).
// Bildschirm darf aus gehen. Zugeklappt schläft ein MacBook trotzdem. Morgens wecken: tools/«AFC wach halten einrichten».
const STAY_AWAKE = process.platform === 'darwin' && AUTOSTART && process.env.AFC_STAY_AWAKE !== '0';
const awake = { active: false, until: null, error: null, child: null };
function awakeTick(now = Date.now()) {
  if (!STAY_AWAKE || awake.child) return;
  const h = zurichParts(now).hour;
  if (h < 6 || h >= 22) return;
  const end = new Date(now); end.setHours(22, 0, 0, 0);   // Mac läuft in Schweizer Zeit
  const secs = Math.max(60, Math.round((end - now) / 1000));
  try {
    const c = spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid), '-t', String(secs)], { stdio: 'ignore' });
    awake.child = c; awake.active = true; awake.until = end.toISOString(); awake.error = null;
    c.on('exit', () => { awake.child = null; awake.active = false; });
    c.on('error', e => { awake.child = null; awake.active = false; awake.error = String(e.code || e.message); });
  } catch (e) { awake.error = String(e.code || e.message); }
}
const awakeStatus = () => ({ enabled: STAY_AWAKE, active: awake.active, until: awake.until, error: awake.error });

/* ------------------------------------------------------------------ Flugbuch-Sicherung */
// Täglich (und kurz nach jeder Änderung) eine Kopie des Flugbuchs als JSON (zum Einspielen) und CSV (Tabelle):
// immer in data/backups/flugbuch, zusätzlich in iCloud Drive (Ordner «AFC-Sicherung»), wenn es auf dem Mac eingerichtet ist.
const ICLOUD = path.join(os.homedir(), 'Library', 'Mobile Documents', 'com~apple~CloudDocs');
function cloudBackupDir() {
  if (process.env.AFC_BACKUP_DIR !== undefined) return process.env.AFC_BACKUP_DIR ? path.resolve(process.env.AFC_BACKUP_DIR) : null;
  return fsc.existsSync(ICLOUD) ? path.join(ICLOUD, 'AFC-Sicherung') : null;
}
const LB_KEEP = 30;
const lbBackup = { at: null, flights: 0, local: null, cloud: null, cloudDir: cloudBackupDir(), cloudError: null, error: null };
// Stand der letzten Sicherung nach einem Neustart aus den Dateien lesen
function lastBackupFile(dir) {
  try {
    const f = fsc.readdirSync(dir).filter(x => /^flugbuch-\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort().at(-1);
    return f ? path.join(dir, f) : null;
  } catch { return null; }
}
try {
  const f = lastBackupFile(path.join(backupsDir, 'flugbuch'));
  if (f) Object.assign(lbBackup, { at: fsc.statSync(f).mtime.toISOString(), flights: JSON.parse(fsc.readFileSync(f, 'utf8')).flights.length });
  const c = lbBackup.cloudDir && lastBackupFile(lbBackup.cloudDir);
  if (c) lbBackup.cloud = fsc.statSync(c).mtime.toISOString();
} catch { /* ohne Vorgeschichte weiter */ }
function logbookData(uid = '') {
  const pick = k => dbAll('SELECT data FROM logbook WHERE uid=? AND kind=?', [uid, k]).map(r => JSON.parse(r.data));
  const igc = new Set(dbAll('SELECT flight_id FROM igc_files WHERE uid=?', [uid]).map(r => r.flight_id));   // Flüge mit Original-IGC (Download)
  return { flights: pick('flight').map(f => (igc.has(f.id) ? { ...f, igc: true } : f)).sort((a, b) => (b.date + b.start).localeCompare(a.date + a.start)), gear: pick('gear'), settings: cleanSettings(pick('settings')[0] || {}) };
}
const allFlights = () => dbAll("SELECT data FROM logbook WHERE kind='flight'").map(r => JSON.parse(r.data));
const logbookFile = (uid = adminUid()) => ({ app: 'AFC', type: 'flugbuch', version: 1, exportedAt: nowIso(), ...logbookData(uid) });
async function writeAtomic(file, text) {
  const tmp = file + '.tmp';
  await fs.writeFile(tmp, text);
  await fs.rename(tmp, file);
}
async function writeBackupSet(dir, day, file, csv) {
  await fs.mkdir(dir, { recursive: true });
  await writeAtomic(path.join(dir, `flugbuch-${day}.json`), JSON.stringify(file, null, 1));
  await writeAtomic(path.join(dir, 'flugbuch-tabelle.csv'), csv);
  const old = (await fs.readdir(dir)).filter(f => /^flugbuch-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  for (const f of old.slice(0, -LB_KEEP)) await fs.rm(path.join(dir, f), { force: true });
}
async function backupLogbook() {
  const file = logbookFile();
  if (!file.flights.length && !file.gear.length) return lbBackup;   // leeres Flugbuch: nichts zu sichern
  const day = zurichParts(Date.now()).date;
  const csv = flightsCsv(file.flights, file.gear);
  const local = path.join(backupsDir, 'flugbuch');
  try { await writeBackupSet(local, day, file, csv); lbBackup.error = null; }
  catch (e) { lbBackup.error = String(e.code || e.message); throw e; }
  Object.assign(lbBackup, { at: nowIso(), flights: file.flights.length, local, cloudDir: cloudBackupDir() });
  if (lbBackup.cloudDir) {
    try { await writeBackupSet(lbBackup.cloudDir, day, file, csv); lbBackup.cloud = nowIso(); lbBackup.cloudError = null; }
    catch (e) { lbBackup.cloudError = e.code === 'EPERM' || e.code === 'EACCES' ? 'kein Zugriff (macOS-Berechtigung)' : String(e.code || e.message); console.warn('Flugbuch-Sicherung iCloud', errMsg(e)); }
  }
  return lbBackup;
}
let lbBackupT = null;
function backupLogbookSoon() {
  invalidate();   // Rückmeldungen nach Flügen fliessen in die Bewertung
  state.thermalAt = 0;
  clearTimeout(lbBackupT);
  lbBackupT = setTimeout(() => backupLogbook().catch(e => console.warn('Flugbuch-Sicherung', errMsg(e))), Number(process.env.AFC_LB_BACKUP_DELAY_MS ?? 120000));
  lbBackupT.unref?.();
}
const lbBackupStatus = () => ({ at: lbBackup.at, flights: lbBackup.flights, cloud: lbBackup.cloud, cloudDir: lbBackup.cloudDir ? lbBackup.cloudDir.replace(ICLOUD, 'iCloud Drive').replace(os.homedir(), '~') : null, cloudError: lbBackup.cloudError, mac: process.platform === 'darwin' });

async function maintenance() {
  try {
    const cut = new Date(Date.now() - 30 * 86400000).toISOString();
    dbRun('DELETE FROM observations WHERE time<?', [cut]);
    dbRun('DELETE FROM slf_obs WHERE time<?', [cut]);
    dbRun('DELETE FROM fc_pred WHERE target<?', [cut]);
    dbRun('DELETE FROM ich_pred WHERE target<?', [cut]);
    dbRun('DELETE FROM nc_cmp WHERE target<?', [new Date(Date.now() - 60 * 86400000).toISOString()]);
    dbRun('DELETE FROM site_pred WHERE target<?', [new Date(Date.now() - 60 * 86400000).toISOString()]);
    dbRun('DELETE FROM ms_cmp WHERE target<?', [new Date(Date.now() - 60 * 86400000).toISOString()]);
    dbRun('DELETE FROM model_fc WHERE target<?', [cut]);
    const cut120 = new Date(Date.now() - 120 * 86400000).toISOString();
    ZON.aufraeumen();
    dbRun('DELETE FROM reg_fc WHERE target<?', [cut120]); dbRun('DELETE FROM reg_obs WHERE time<?', [cut120]);
    dbRun('DELETE FROM luft_log WHERE at<?', [new Date(Date.now() - 400 * 86400000).toISOString()]);
    dbRun('DELETE FROM usage_ev WHERE day<?', [new Date(Date.now() - USAGE_KEEP_DAYS * 86400000).toISOString().slice(0, 10)]);
    dbRun('DELETE FROM ogn_day WHERE date<?', [new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 10)]);
    dbRun('DELETE FROM ogn_gesehen WHERE date<?', [zurichParts(Date.now()).date]);   // Flugtage: es bleibt nur die Zahl (ogn_flugtag, für immer)
    dbRun('DELETE FROM ms_pred WHERE date<?', [new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 10)]);
    dbRun('DELETE FROM day_pred WHERE date<?', [new Date(Date.now() - 800 * 86400000).toISOString().slice(0, 10)]);
    dbRun('DELETE FROM site_fc WHERE date<?', [new Date(Date.now() - 800 * 86400000).toISOString().slice(0, 10)]);
    dbRun('DELETE FROM ich_fc WHERE date<?', [new Date(Date.now() - 800 * 86400000).toISOString().slice(0, 10)]);
    dbRun('DELETE FROM ich_ana WHERE date<?', [new Date(Date.now() - 800 * 86400000).toISOString().slice(0, 10)]);
    for (const f of await fs.readdir(dataDir)) if (f.startsWith('tmp-sicherung-')) await fs.rm(path.join(dataDir, f), { recursive: true, force: true });
    await localBackupRotate();
  } catch (e) { console.warn('Wartung', errMsg(e)); }
  await backupLogbook().catch(e => console.warn('Flugbuch-Sicherung', errMsg(e)));
  if (BACKFILL_ON) await backfillRegional().catch(e => console.warn('Nachlernen', errMsg(e)));
  if (BACKFILL_ON) await collectFlightWx().catch(e => console.warn('Flugwetter', errMsg(e)));
}

const timers = [];
async function start() {
  await loadSnapshot();
  try { if (ICH_ON) state.kendaCloud = JSON.parse(await fs.readFile(path.join(dataDir, 'kenda-cloud.json'), 'utf8')); } catch { /* noch keine */ }
  try { if (ICH_ON) { state.ich = JSON.parse(await fs.readFile(ICH_FILE(), 'utf8')); ingest.iconch = { ok: true, at: new Date(state.ich.at).toISOString(), error: null, run: new Date(state.ich.ref).toISOString(), places: Object.keys(state.ich.byKey).length, secs: null }; } } catch { /* noch keine */ }
  try { if (MSW_ON) { state.fein = feinAuspacken(await fs.readFile(FEIN_FILE(), 'utf8')); if (state.fein) ingest.fein = { ok: true, at: new Date(state.fein.at).toISOString(), error: null, run: new Date(state.fein.ref).toISOString(), wolken: !!state.fein.cloud }; } } catch { /* noch keine */ }
  state.obs = latestObs(); loadSlf();
  if (Object.keys(state.obs).length) state.regional = regionalFromObs(state.obs, {});
  await new Promise(r => server.listen(PORT, HOST, r));
  console.log(`AFC ${SERVER_VERSION} läuft auf ${HOST}:${PORT}, Daten in ${dataDir}`);
  // Stationsliste und erste Abrufe nach dem Start, damit der Healthcheck sofort besteht
  (async () => {
    const { list, map, note } = await loadStationList();
    state.stationList = list;
    state.mapStations = map || {};
    ingest.stations = { ok: true, at: nowIso(), error: null, note };
    await Promise.all([tick('obs', collectObservations), tick('slf', () => collectSlf())]);
    invalidate();
    await planTick();
    await tick('air', collectAirspace);
    await tick('obst', collectObstacles);
    if (PLAETZE_ON) tick('plaetze', plaetze);   // ohne Warten: Die Prognose für alle Startplätze dauert rund eine Minute
    if (BAHNEN_LIVE) await tick('bahnen', collectBahnen);
    await fahrplanLesen();
    if (BACKFILL_ON) await backfillRegional().catch(e => console.warn('Nachlernen', errMsg(e)));
    if (BACKFILL_ON) await collectFlightWx().catch(e => console.warn('Flugwetter', errMsg(e)));
  })().catch(e => console.error('Start', errMsg(e)));
  timers.push(setInterval(() => tick('obs', collectObservations), OBS_EVERY_MS));
  timers.push(setInterval(() => tick('slf', () => collectSlf()), 10 * 60000));
  timers.push(setInterval(() => planTick(), 5 * 60000));   // Prognose, Windraster, Varianten: nach Tagesplan
  if (OGN_URL() && process.env.AFC_OGN_COLLECT !== '0') timers.push(setInterval(() => tick('ognspot', () => collectOgnSpots()), 60000));
  if (ICH_ON) { setTimeout(() => tick('ich', () => collectIconCh()), 90000).unref(); timers.push(setInterval(() => tick('ich', () => collectIconCh()), 20 * 60000)); timers.push(setInterval(() => tick('sonde', collectSonde), 30 * 60000)); timers.push(setInterval(() => tick('kenda', () => collectKenda()), 15 * 60000)); setTimeout(() => tick('kenda', () => collectKenda()), 150000).unref(); setTimeout(() => tick('sonde', collectSonde), 120000).unref(); }
  if (MSW_ON) { const karten = async () => { if (ZONEN_ON && !PLATZ.byId.size) await plaetzeLaden().catch(e => console.warn('Plätze', errMsg(e))); await collectMsWind(); await collectFein(); }; setTimeout(() => tick('msw', karten), 20000).unref(); timers.push(setInterval(() => tick('msw', karten), 15 * 60000)); }
  if (MSD_ON) { const msd = async () => { await collectMsDirect(); await collectZweitblick(); }; setTimeout(() => tick('msd', msd), 240000).unref(); timers.push(setInterval(() => tick('msd', msd), 20 * 60000)); }
  timers.push(setInterval(maintenance, 24 * 3600000));
  timers.push(setInterval(() => tick('air', collectAirspace), 3600000));   // prüft stündlich, lädt höchstens alle 11 h neu
  if (PLAETZE_ON) timers.push(setInterval(() => tick('plaetze', plaetze), 20 * 60000));   // Plätze höchstens alle 11 h neu, Prognose je neuem Lauf
  timers.push(setInterval(() => tick('obst', collectObstacles), 3600000));   // prüft stündlich, lädt höchstens alle 20 h neu
  if (BAHNEN_LIVE) timers.push(setInterval(() => tick('bahnen', collectBahnen), 20 * 60000));
  timers.push(setInterval(() => tick('fahrplan', collectFahrplan), 45 * 60000));   // lädt höchstens einmal pro Woche, nachts
  setTimeout(maintenance, 60000).unref();
  if (BACKTEST_AUTO) timers.push(setInterval(() => maybeBacktest(), 3600000));
  if (PUSH_ON) timers.push(setInterval(() => tick('push', async () => { await pushTick(); await healthTick(); await watchTick(); }), 10 * 60000));
  timers.push(setInterval(() => { try { snapshotSiteForecasts(); } catch (e) { console.warn('Prognose festhalten', errMsg(e)); } }, 10 * 60000));
  timers.push(setInterval(() => { try { snapshotDayPred(); } catch (e) { console.warn('Tagesprognose festhalten', errMsg(e)); } }, 10 * 60000));
  timers.push(setInterval(() => { try { checkTreffer(); } catch (e) { console.warn('Trefferquote', errMsg(e)); } }, 3600000));
  if (ZONEN_ON) {
    timers.push(setInterval(() => { try { ZON.vorhersagen(); ZON.tagFesthalten(); } catch (e) { console.warn('Zonen festhalten', errMsg(e)); } }, 10 * 60000));
    timers.push(setInterval(() => { try { ZON.pruefen(Date.now(), zonenWahrheit()); } catch (e) { console.warn('Zonen vergleichen', errMsg(e)); } }, 3600000));
  }
  setTimeout(() => { try { snapshotDayPred(); checkTreffer(); } catch (e) { console.warn('Trefferquote', errMsg(e)); } }, 5 * 60000).unref();
  if (smsConfig()) { setTimeout(() => smsCheck().catch(() => {}), 60000).unref(); timers.push(setInterval(() => smsCheck().catch(() => {}), 86400000)); }
  if (STAY_AWAKE) { awakeTick(); timers.push(setInterval(() => awakeTick(), 10 * 60000)); }
  updater.start();
}

/* --------------------------------------------------- Rückblick-Test automatisch */
// Einmal pro Woche nachts die letzten 14 Tage durchrechnen; das Ergebnis erscheint unter Profil.
const BACKTEST_AUTO = process.env.AFC_BACKTEST_AUTO ? process.env.AFC_BACKTEST_AUTO === '1' : AUTOSTART;
const backtestJob = { running: false, error: null };
function backtestHistory() {
  try { const h = JSON.parse(fsc.readFileSync(path.join(DATA, 'backtest-history.json'), 'utf8')); return Array.isArray(h) ? h : []; } catch { return []; }
}
function maybeBacktest(force = false) {
  if (backtestJob.running) return false;
  const last = backtestHistory().filter(x => x.auto).at(-1);
  const hour = zurichParts(Date.now()).hour;
  if (!force && ((last && Date.now() - Date.parse(last.at) < 6.5 * 86400000) || hour < 2 || hour > 5)) return false;
  backtestJob.running = true; backtestJob.error = null;
  // Zuerst ohne Lernen (Vergleich), dann mit Lernen (zählt). Ist das Lernen schlechter, wird es pausiert.
  const run = args => new Promise(res => {
    const child = spawn(process.execPath, [path.join(ROOT, 'tools', 'backtest.js'), '--days', '14', ...args], { cwd: ROOT, env: { ...process.env, AFC_DATA_DIR: DATA }, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', d => { err = (err + d).slice(-400); });
    child.on('error', e => res({ code: 1, err: String(e.message) }));
    // Der Rückblick-Test läuft als eigener Prozess: seinen Open-Meteo-Verbrauch meldet er am Schluss, AFC zählt ihn dazu
    child.on('close', code => { const m = err.match(/AFC_OM_CALLS ([\d.]+)/); if (m) addOpenMeteoUsage(Number(m[1])); res({ code, err: err.replace(/\n?AFC_OM_CALLS [\d.]+\n?/g, '') }); });
  });
  // Drei Läufe: ohne Lernen, nur das Einfache (Stationsmittel, nur anheben), alles. Behalten wird die beste Stufe,
  // die nicht gefährlicher ist als ohne Lernen.
  const keep = name => fs.copyFile(path.join(DATA, 'backtest-vergleich.json'), path.join(DATA, `backtest-vergleich-${name}.json`)).catch(() => {});
  (async () => {
    const a = await run(['--vergleich', '--ohne-lernen']);
    if (!a.code) await keep('ohne');
    const c = a.code ? a : await run(['--vergleich', '--lernen-einfach']);
    if (!c.code) await keep('einfach');
    const b = a.code || c.code ? { code: 0 } : await run(['--auto']);
    const bad = [a, c, b].find(x => x.code);
    backtestJob.error = bad ? (bad.err.trim().split('\n').pop() || `Abbruch (${bad.code})`) : null;
    if (!bad) judgeLearning();
    console.log(bad ? `Rückblick-Test fehlgeschlagen: ${backtestJob.error}` : 'Rückblick-Test fertig');
  })().finally(() => { backtestJob.running = false; });
  return true;
}
/* Selbstprüfung: Macht das Gelernte den Rückblick-Test schlechter, wird es pausiert (data/learn-guard.json). */
const guardFile = () => path.join(DATA, 'learn-guard.json');
function learnGuard() { try { return JSON.parse(fsc.readFileSync(guardFile(), 'utf8')); } catch { return { off: false }; } }
function judgeLearning() {
  const rd = n => { try { return JSON.parse(fsc.readFileSync(path.join(DATA, `backtest-vergleich-${n}.json`), 'utf8')); } catch { return null; } };
  const base = rd('ohne'), simple = rd('einfach'), withL = backtestHistory().at(-1);
  if (!withL || !base) return;
  const { mode, reason } = chooseLearnMode(base, simple, withL);
  const sum = x => (x ? { passt: x.passt, n: x.n, gefaehrlich: x.gefaehrlich, zuStreng: x.zuStreng, bergMild: x.berg?.zuMild ?? null, bergGust: x.berg?.gustBias ?? null } : null);
  const g = { off: mode === 'off', mode, reason,
    runs: { ohne: sum(base), einfach: sum(simple), voll: sum(withL) } };
  fsc.writeFileSync(guardFile(), JSON.stringify({ ...g, at: nowIso() }, null, 1));
  state.learnedAt = 0; invalidate();
  console.log('Selbstprüfung Lernen:', mode === 'full' ? 'alles aktiv' : mode === 'simple' ? 'nur das Einfache aktiv' : 'pausiert, ' + g.reason);
}
function learnedList() {
  return Object.entries(learnedBias()).map(([code, l]) => {
    const top = l.mode !== 'bucket' ? [] : Object.entries(l.buckets || {}).filter(([, b]) => Math.abs(b.gust) >= 3 && Math.abs(b.gust - l.gust) >= 2).sort((x, y) => Math.abs(y[1].gust) - Math.abs(x[1].gust)).slice(0, 2).map(([k, b]) => ({ k, gust: b.gust, n: b.n }));
    return { code, name: state.stationList[code]?.name || code, alt: state.stationList[code]?.alt ?? null, n: l.n, days: l.days, gust: l.gust, wind: l.wind?.avg ?? null, windMode: l.wind?.mode || 'none', windMae0: l.wind?.mae0 ?? null, windMae: l.wind?.mae ?? null, mode: l.mode, mae0: l.mae0, mae: l.mae, gain: l.gain, top, used: (l.mode !== 'none' || (l.wind?.mode || 'none') !== 'none') && l.n >= LEARN_MIN_N };
  }).sort((a, b) => (b.gain || 0) - (a.gain || 0) || b.n - a.n);
}
/** Was die Rückmeldungen nach Flügen je Startplatz bewirken (Stufe Normal), für «Selbst gelernt». */
/* ------------------------------------------------------------------ Ganze Sicherung (alle Konten) */
// Eine Kopie des data-Ordners als tar.gz: Datenbank (alle Konten, Flugbücher, Gruppe, Gelerntes), Push-Schlüssel und
// die kleinen Lern-Dateien. Gleiches Format wie der Umzug, also mit «AFC Umzug ins Internet» bzw. PUT /api/umzug
// wieder einspielbar. Abholen: der Admin im Browser oder der Mac jede Nacht mit dem Sicherungs-Schlüssel.
const BACKUP_FILES = ['vapid.json', 'geheim.key', 'learn-guard.json', 'backtest-history.json', 'backtest-vergleich.json', 'openmeteo-usage.json'];
// Öffentlicher Schlüssel für verschlüsselte Sicherungen (PEM, \n als Zeilenumbruch erlaubt, damit er in eine Railway-Variable passt)
const BACKUP_PUBKEY = (() => { const k = String(process.env.AFC_BACKUP_PUBKEY || '').replace(/\\n/g, '\n').trim(); if (!k) return null; if (!publicKeyOk(k)) { console.warn('AFC_BACKUP_PUBKEY ungültig (RSA ab 3072 Bit nötig), Sicherungen bleiben unverschlüsselt'); return null; } return k; })();
const tarGz = (dir, out, what) => new Promise((r, j) => execFile('tar', ['-czf', out, '-C', dir, ...what], { timeout: 120000 }, e => (e ? j(e) : r())));
/** Rücksicherungstest: die frische Kopie öffnen, auf Fehler prüfen und zählen, was drin ist. */
function checkBackupCopy(file) {
  const r = { at: nowIso(), ok: false };
  let c;
  try {
    c = new DatabaseSync(file, { readOnly: true });
    r.check = c.prepare('PRAGMA quick_check').get()?.quick_check;
    r.users = c.prepare('SELECT COUNT(*) n FROM users').get().n;
    r.flights = c.prepare("SELECT COUNT(*) n FROM logbook WHERE kind='flight'").get().n;
    const live = { users: dbGet('SELECT COUNT(*) n FROM users').n, flights: dbGet("SELECT COUNT(*) n FROM logbook WHERE kind='flight'").n };
    r.ok = r.check === 'ok' && r.users === live.users && r.flights >= live.flights - 2;   // während der Kopie kann ein Flug dazukommen oder wegfallen
  } catch (e) { r.error = errMsg(e); }
  finally { try { c?.close(); } catch {} }
  kvSet('backup-check', JSON.stringify(r));
  return r;
}
async function fullBackupArchive() {
  const dir = path.join(dataDir, `tmp-sicherung-${crypto.randomBytes(4).toString('hex')}`), inner = path.join(dir, 'data');
  await fs.mkdir(inner, { recursive: true });
  try {
    await backup(db, path.join(inner, 'afc.sqlite'));
    const chk = checkBackupCopy(path.join(inner, 'afc.sqlite'));
    if (!chk.ok) console.warn('Sicherung: Prüfung der Kopie fehlgeschlagen', JSON.stringify(chk));
    for (const f of BACKUP_FILES) await fs.copyFile(path.join(dataDir, f), path.join(inner, f)).catch(() => {});
    const plain = path.join(dir, 'afc-sicherung.tgz');
    await tarGz(dir, plain, ['data']);
    if (!BACKUP_PUBKEY) return { file: plain, dir, encrypted: false };
    // verschlüsselt, aber weiterhin als .tgz verpackt: das Mac-Werkzeug (prüft auf gzip) braucht keine Änderung
    const box = path.join(dir, 'box');
    await fs.mkdir(box);
    await encryptFile(plain, path.join(box, 'afc-sicherung.afcenc'), BACKUP_PUBKEY);
    await fs.writeFile(path.join(box, 'LIESMICH.txt'), 'Verschlüsselte AFC-Sicherung.\nÖffnen: node tools/sicherung-oeffnen.js <diese-datei.tgz> <privater-schluessel>\nDen privaten Schlüssel hat nur Lars (Passwort-Manager).\n');
    await fs.rm(plain, { force: true }); await fs.rm(inner, { recursive: true, force: true });
    const outer = path.join(dir, 'afc-sicherung-verschluesselt.tgz');
    await tarGz(box, outer, ['afc-sicherung.afcenc', 'LIESMICH.txt']);
    return { file: outer, dir, encrypted: true };
  } catch (e) { await fs.rm(dir, { recursive: true, force: true }); throw e; }
}
async function sendFullBackup(req, res, by) {
  let a;
  try { a = await fullBackupArchive(); } catch (e) { return sendJson(req, res, 500, { error: 'Sicherung fehlgeschlagen: ' + errMsg(e) }); }
  const size = (await fs.stat(a.file)).size, name = `afc-sicherung-${zurichDay()}.tgz`;
  kvSet('backup-last', JSON.stringify({ at: nowIso(), by, mb: Math.round(size / 104857.6) / 10, encrypted: a.encrypted }));
  res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': size, 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store', ...SEC });
  const st = fsc.createReadStream(a.file);
  const done = () => fs.rm(a.dir, { recursive: true, force: true }).catch(() => {});
  st.on('close', done); st.on('error', () => { done(); res.destroy(); });
  st.pipe(res);
}
const backupKeyOk = given => {
  const h = kvGet('backup-key');
  if (!h || typeof given !== 'string' || given.trim().length < 20) return false;
  const a = Buffer.from(h), b = Buffer.from(tokenHash(given.trim()));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
function backupStatus() {
  let last = null; try { last = JSON.parse(kvGet('backup-last') || 'null'); } catch {}
  let nightly = null;
  try { const f = fsc.readdirSync(backupsDir).filter(x => /^afc-\d{4}-/.test(x) && x.endsWith('.sqlite')).sort().at(-1); if (f) nightly = fsc.statSync(path.join(backupsDir, f)).mtime.toISOString(); } catch {}
  let check = null; try { check = JSON.parse(kvGet('backup-check') || 'null'); } catch {}
  return { last, mac: kvGet('backup-mac'), hasKey: !!kvGet('backup-key'), keyAt: kvGet('backup-key-at'), nightly, hosted: HOSTED, encrypted: !!BACKUP_PUBKEY, check };
}
/** Was die Gruppe AFC je Startplatz beigebracht hat: Anpassung je Stufe, Rückmeldungen, Piloten, begrenzte Vielflieger. */
function groupLearned() {
  const fb = siteFeedbackByLevel(feedbackRecords()), names = Object.fromEntries(SITES.map(x => [x.id, x.name])), out = {};
  for (const [lv, sites] of Object.entries(fb)) for (const [id, x] of Object.entries(sites)) {
    const o = (out[id] ||= { id, name: names[id] || id, adj: {}, n: 0, pilots: 0, richtig: 0, streng: 0, mild: 0, capped: 0 });
    o.adj[lv] = x.adj;
    if (x.n > o.n) Object.assign(o, { n: x.n, pilots: x.pilots, richtig: x.richtig, streng: x.streng, mild: x.mild, capped: x.capped });
  }
  return Object.values(out).sort((a, b) => Math.min(...Object.values(a.adj)) - Math.min(...Object.values(b.adj)) || b.n - a.n);
}
function feedbackSummary() {
  const fb = siteFeedbackByLevel(feedbackRecords()), names = Object.fromEntries(SITES.map(x => [x.id, x.name]));
  const list = Object.entries(fb.normal).map(([id, x]) => ({ id, name: names[id] || id, n: x.n, adj: x.adj, implicit: x.implicit, streng: x.streng, mild: x.mild, richtig: x.richtig }));
  return { sites: list.filter(x => x.adj).sort((a, b) => a.adj - b.adj), collecting: list.filter(x => !x.adj).length, records: list.reduce((t, x) => t + x.n, 0) };
}
let accCache = null;
function accuracyPublic() {
  if (accCache && Date.now() - accCache.at < 600000) return accCache.d;
  const verdicts = {};
  for (const r of dbAll("SELECT data FROM logbook WHERE kind='flight'")) { const v = JSON.parse(r.data).afcVerdict; if (v) verdicts[v] = (verdicts[v] || 0) + 1; }
  const since = zurichParts(Date.now() - 45 * 86400000).date;
  const tr = dbAll('SELECT * FROM treffer WHERE date>=?', [since]).map(r => ({ ...r, areaName: AREAS.find(a => a.id === r.area)?.name || r.area, data: JSON.parse(r.data || '{}') }));
  accCache = { at: Date.now(), d: { ...accuracyData({ history: backtestHistory(), verdicts }), daily: trefferSummary(tr, { days: 30 }) } };
  return accCache.d;
}
function backtestStatus() {
  const h = backtestHistory();
  return { auto: BACKTEST_AUTO, running: backtestJob.running, error: backtestJob.error, last: h.at(-1) || null, prev: h.at(-2) || null };
}

/** Umzug vom Mac: nur mit dem Umzugs-Code aus den Server-Einstellungen (AFC_UMZUG_CODE), sonst nie. */
async function umzugRoute(req, res) {
  if (limited(req, 'umzug', 5)) return sendJson(req, res, 429, { error: 'zu viele Versuche, bitte eine Minute warten' });
  if (!umzugCodeOk(process.env.AFC_UMZUG_CODE, req.headers['x-afc-umzug'])) return sendJson(req, res, 403, { error: 'Umzugs-Code falsch oder auf dem Server nicht gesetzt (Variable AFC_UMZUG_CODE)' });
  if (authOn() && req.headers['x-afc-umzug-ersetzen'] !== 'ja') return sendJson(req, res, 409, { error: 'Auf dem Server gibt es schon Konten. Nochmals mit «ersetzen» schicken, um alles durch den Stand vom Mac zu ersetzen.', exists: true });
  const file = path.join(dataDir, UMZUG_FILE), part = file + '.teil';
  let size = 0;
  try {
    const out = fsc.createWriteStream(part);
    for await (const c of req) {
      size += c.length;
      if (size > UMZUG_MAX) { out.destroy(); throw Object.assign(new Error('Archiv zu gross'), { code: 413 }); }
      if (!out.write(c)) await new Promise(r => out.once('drain', r));
    }
    await new Promise((r, j) => out.end(e => (e ? j(e) : r())));
    const head = Buffer.alloc(2); const fd = fsc.openSync(part, 'r'); fsc.readSync(fd, head, 0, 2, 0); fsc.closeSync(fd);
    if (head[0] !== 0x1f || head[1] !== 0x8b) throw Object.assign(new Error('kein tar.gz'), { code: 400 });
    fsc.renameSync(part, file);
  } catch (e) {
    fsc.rmSync(part, { force: true });
    return sendJson(req, res, e.code === 413 ? 413 : 400, { error: e.message });
  }
  console.log(`Umzug: ${(size / 1048576).toFixed(1)} MB empfangen, starte neu`);
  sendJson(req, res, 200, { ok: true, mb: Math.round(size / 104857.6) / 10 });
  setTimeout(() => shutdown('Umzug'), 500);
}

function shutdown(sig) {
  console.log(`${sig}: fahre herunter`);
  timers.forEach(clearInterval);
  server.close(() => { try { db.close(); } catch {} process.exit(0); });
  setTimeout(() => process.exit(0), 8000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', e => console.error('unhandledRejection', errMsg(e)));

if (!process.env.AFC_NO_START) await start();
export { server, state, ingest, collectObservations, collectForecast };
