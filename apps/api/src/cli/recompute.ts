import { join, resolve } from 'node:path';
import { openDb } from '@popoche/db';
import { todayParis } from '@popoche/core';
import { runDetection } from '../engine/detection';
import { recomputeSnapshots } from '../engine/snapshots';

/** Reconstruit le cache (snapshots + détection d'abonnements) depuis la source de vérité. */
const dbPath = resolve(process.env.POPOCHE_DB ?? join(process.cwd(), '../../data/popoche.db'));
const handle = openDb(dbPath);
const today = todayParis();
const r = recomputeSnapshots(handle.db, today);
const d = runDetection(handle.db, today);
console.log(
  `Snapshots : ${r.rows} lignes pour ${r.accounts} comptes en ${r.ms} ms. Abonnements détectés : ${d.detected}.`,
);
if (r.errors.length) console.error(r.errors);
handle.close();
