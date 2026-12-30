// What he knows about you: facts ("remember I hate horror"), your taste, and what you do often.
// Everything is in small files in %APPDATA%/couch. MongoDB, a database on the internet, is only used if you set it up.
//
// Memory: MongoDB `couch` (profiles incl. remembered facts, habits, plays), mirrored in local files so it works offline.
// Never stored in Mongo: file paths/names/contents, request text, URLs, device names, API keys.
import { hide } from './private';
import { MongoClient, type Collection } from 'mongodb';
import MiniSearch from 'minisearch';
import { randomUUID } from 'node:crypto';
import { setServers } from 'node:dns';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dropKept, readKept, writeKept } from './kept';

export type Profile = { likes: string[]; vibe: string; sadMusic: string[]; funny: string[] };
type ProfileDoc = Profile & { _id: string; facts?: string[]; createdAt: Date; updatedAt: Date };
type HabitDoc = { installId: string; tool: string; timeBucket: 'morning' | 'afternoon' | 'evening' | 'night'; weekdayType: 'weekday' | 'weekend'; count: number; lastSeen: Date };
type PlayDoc = { installId: string; title: string; channel: string; at: Date };

let dir = '';
let installId = '';
let client: MongoClient | null = null;
let db: { profiles: Collection<ProfileDoc>; habits: Collection<HabitDoc>; plays: Collection<PlayDoc> } | null = null;
let profile: Profile | null = null;
// Local only: which days each habit key was seen, and offers already made.
let days: Record<string, string[]> = {};
let offered: string[] = [];
// Things the user said "remember ..." about: local file, and the profile document in Mongo when connected.
let facts: string[] = [];
// Your answers to his own small questions (curious.ts), one for each question. This PC only, never in Mongo.
let about: Record<string, string> = {};

const localFile = (n: string) => join(dir, n);
const readJson = <T>(n: string, d: T): T => {
  const v = readKept(localFile(n)) as T | null;
  // A damaged file must not stop the start: same kind of thing as the default, or the default.
  return v && Array.isArray(v) === Array.isArray(d) ? v : d;
};

const writeJson = (n: string, data: unknown) => writeKept(localFile(n), JSON.stringify(data));
/** Without it "forget me" cannot find the cloud copy after a restart. On a full disk he still has to start. */
const saveId = () => {
  try {
    writeFileSync(localFile('install-id'), installId);
  } catch {
    // tried again at the next start
  }
};

export const getInstallId = () => installId;

/** Returns null when history is saved, or the one line to show when it is not (edges 46, 47). */
export async function initMemory(userData: string): Promise<string | null> {
  dir = userData;
  try {
    installId = readFileSync(localFile('install-id'), 'utf8').trim();
  } catch {
    installId = '';
  }
  if (!/^[0-9a-f-]{36}$/.test(installId)) {
    installId = randomUUID();
    saveId();
  }
  days = Object.fromEntries(Object.entries(readJson<Record<string, string[]>>('habit-days.json', {})).filter(([, v]) => Array.isArray(v)));
  offered = readJson('habit-offers.json', []);
  profile = readJson<Profile | null>('profile.json', null);
  if (profile && ![profile.likes, profile.sadMusic, profile.funny].every(Array.isArray)) profile = null;
  facts = readJson<string[]>('facts.json', []).filter((f) => typeof f === 'string').slice(-50); // local copy: the profile survives restarts without Mongo
  about = Object.fromEntries(Object.entries(readJson<Record<string, string>>('about.json', {})).filter(([, v]) => typeof v === 'string'));
  loadGraph();
  const uri = process.env.MONGODB_URI;
  if (!uri) return null; // Mongo not set up on purpose: local files keep everything, no need to say it every launch
  try {
    client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000, appName: 'couch' });
    await client.connect().catch(async (e: Error) => {
      // Some Windows setups give Node a local DNS (127.0.0.1) that refuses SRV queries; mongodb+srv needs them.
      if (!/querySrv|ENOTFOUND|ECONNREFUSED/.test(String(e.message))) throw e;
      setServers(['1.1.1.1', '8.8.8.8']);
      await client!.connect();
    });
    const d = client.db('couch');
    db = { profiles: d.collection('profiles'), habits: d.collection('habits'), plays: d.collection('plays') };
    const p = await db.profiles.findOne({ _id: installId });
    if (p) profile = { likes: p.likes, vibe: p.vibe, sadMusic: p.sadMusic, funny: p.funny };
    // Facts from another session or install merge with the local ones; Mongo gets the union back.
    if (p?.facts?.length) facts = [...new Set([...p.facts.filter((f) => typeof f === 'string'), ...facts])].slice(-50);
    if (facts.length) writeJson('facts.json', facts), await saveFacts();
    return null;
  } catch {
    db = null;
    await client?.close().catch(() => undefined);
    client = null;
    return "I can't save our history this time. Everything else works. A restart may help.";
  }
}

/** "remember I hate horror movies" -> kept, newest last, at most 50. False: not on the disk. */
export function addFact(text: string): boolean {
  const f = hide(text.trim().replace(/\s+/g, ' ')).slice(0, 200);
  if (!f) return true;
  facts = [...facts.filter((x) => x.toLowerCase() !== f.toLowerCase()), f].slice(-50);
  const ok = writeJson('facts.json', facts);
  void saveFacts();
  return ok;
}

/** The copy in Mongo, if there is one. */
async function saveFacts() {
  const now = new Date();
  await db?.profiles.updateOne({ _id: installId }, { $set: { facts, updatedAt: now }, $setOnInsert: { createdAt: now, likes: [], vibe: '', sadMusic: [], funny: [] } }, { upsert: true }).catch(() => undefined);
}

export const aboutUser = () => about;
/** A new answer replaces the old one. Empty: forget it. */
export function setAbout(id: string, answer: string): boolean {
  about = { ...about, [id]: hide(answer.trim()).slice(0, 160) };
  if (!about[id]) delete about[id];
  return writeJson('about.json', about);
}

export const knowsTaste = () => profile !== null;
export const knowsAnything = () => facts.length > 0 || Object.keys(about).length > 0 || Boolean(profile && (profile.likes.length || profile.vibe || profile.sadMusic.length || profile.funny.length));

/** What he knows about the user, for the planner: answers "what do I like?" and picks media. */
export function profileSummary(): string {
  const remembered = facts.length ? `; remembered: ${facts.slice(-12).join(' | ')}` : '';
  const told = Object.entries(about).map(([k, v]) => `${k}: ${v}`);
  if (!profile) return (told.join('; ') + remembered).replace(/^; /, '').slice(0, 900);
  const parts = [
    ...told,
    // Shuffled each call: the planner tends to take the first item, so "something I like" was always show one.
    profile.likes.length && `likes ${[...profile.likes].sort(() => Math.random() - 0.5).join(', ')}`,
    profile.vibe && `vibe ${profile.vibe}`,
    profile.sadMusic.length && `sad music ${profile.sadMusic.join(', ')}`,
    profile.funny.length && `laughs at ${profile.funny.join(', ')}`,
  ].filter(Boolean);
  return (parts.join('; ') + remembered).slice(0, 900);
}

/**
 * "The Office, Friends, Dark and Taskmaster" -> 4 items. The model sometimes returns one string, or one item for four shows.
 * "and"/"&" splits only the last item of a list, so "Pride and Prejudice" on its own stays one show.
 */
export function splitList(s: string): string[] {
  const parts = s.split(/\s*[,;/\n]\s*/).map((x) => x.trim().replace(/[.!?]+$/, '')).filter(Boolean);
  if (parts.length > 1) parts.push(...parts.pop()!.split(/\s+(?:and|&)\s+/i));
  return parts.filter(Boolean);
}

const clean = (xs: unknown, n = 10) => {
  const list = typeof xs === 'string' ? splitList(xs) : Array.isArray(xs) ? xs.filter((x): x is string => typeof x === 'string') : [];
  const seen = new Set<string>();
  return list.map((x) => x.trim().slice(0, 60)).filter((x) => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase())).slice(0, n);
};

export async function saveProfile(p: Partial<Profile>) {
  profile = { likes: clean(p.likes), vibe: String(p.vibe ?? '').slice(0, 40), sadMusic: clean(p.sadMusic), funny: clean(p.funny) };
  writeJson('profile.json', profile);
  const now = new Date();
  await db?.profiles.updateOne({ _id: installId }, { $set: { ...profile, updatedAt: now }, $setOnInsert: { createdAt: now } }, { upsert: true }).catch(() => undefined);
}

const bucket = (h: number): HabitDoc['timeBucket'] => (h >= 5 && h < 12 ? 'morning' : h < 17 && h >= 12 ? 'afternoon' : h >= 17 && h < 22 ? 'evening' : 'night');

/**
 * Count a tool use. Returns true exactly once per tool+time slot, after 3 uses across at least 2 days:
 * that is when the guy offers a shortcut. The caller never auto-runs anything (and never offers T2 tools).
 */
export async function recordHabit(tool: string, now = new Date()): Promise<boolean> {
  const timeBucket = bucket(now.getHours());
  const weekdayType = now.getDay() === 0 || now.getDay() === 6 ? 'weekend' : 'weekday';
  const key = `${tool}|${timeBucket}|${weekdayType}`;
  const day = now.toISOString().slice(0, 10);
  const seen = (days[key] ??= []);
  seen.push(day);
  if (seen.length > 30) seen.splice(0, seen.length - 30);
  writeJson('habit-days.json', days);
  await db?.habits.updateOne({ installId, tool, timeBucket, weekdayType }, { $inc: { count: 1 }, $set: { lastSeen: now } }, { upsert: true }).catch(() => undefined);
  if (offered.includes(key) || seen.length < 3 || new Set(seen).size < 2) return false;
  offered.push(key);
  writeJson('habit-offers.json', offered);
  return true;
}

export async function recordPlay(title: string, channel: string) {
  await db?.plays.insertOne({ installId, title: title.slice(0, 200), channel: channel.slice(0, 100), at: new Date() }).catch(() => undefined);
}

/** Forget me: Mongo docs, the local install id, habit files. The caller also drops the file index. */
/** Returns a line to say when the cloud copy could not be deleted, else null. */
export async function forgetMe(): Promise<string | null> {
  const cloud = db
    ? await Promise.all([db.profiles.deleteMany({ _id: installId }), db.habits.deleteMany({ installId }), db.plays.deleteMany({ installId })]).then(
        () => true,
        () => false,
      )
    : !process.env.MONGODB_URI; // no Mongo set up: nothing in the cloud to delete
  const warn = cloud ? null : "Forgot everything on this PC, but couldn't reach the memory database to delete the copy there. Try again when it's online.";
  for (const f of ['install-id', 'habit-days.json', 'habit-offers.json', 'profile.json', 'facts.json', 'about.json', 'curious.json', 'brief.json', 'undo.json', 'yardstick', 'memory-graph.json', 'projects.json', 'project-backups', 'file-backups', 'turns.json']) dropKept(localFile(f));
  profile = null;
  facts = [];
  about = {};
  days = {};
  offered = [];
  graph = { nodes: [], edges: [] };
  graphIndex = null;
  if (!warn) {
    // The cloud copy is gone (or never existed): start fresh. Otherwise keep the id so "forget me" can still find it later.
    installId = randomUUID();
  }
  saveId();
  return warn;
}

export const closeMemory = () => client?.close().catch(() => undefined);

// ---------- low-compute local memory graph (JSON + MiniSearch, zero extra LLM calls) ----------

export type NodeKind = 'person' | 'project' | 'app' | 'topic' | 'preference';
type GraphNode = { id: string; kind: NodeKind; label: string; weight: number; lastSeen: number };
type GraphEdge = { from: string; rel: string; to: string; weight: number; lastSeen: number };
type GraphData = { nodes: GraphNode[]; edges: GraphEdge[] };

const MAX_GRAPH_NODES = 250;
let graph: GraphData = { nodes: [], edges: [] };
let graphIndex: MiniSearch<{ id: string; text: string }> | null = null;

function rebuildGraphIndex() {
  graphIndex = new MiniSearch<{ id: string; text: string }>({ fields: ['text'], storeFields: ['id'], searchOptions: { prefix: true, fuzzy: 0.2 } });
  graphIndex.addAll(graph.nodes.map((n) => ({ id: n.id, text: n.label })));
}

function loadGraph() {
  const raw = readJson<Partial<GraphData>>('memory-graph.json', {});
  graph = {
    nodes: [...new Map((Array.isArray(raw.nodes) ? raw.nodes : []).filter((n) => typeof n?.id === 'string' && typeof n.label === 'string').map((n) => [n.id, n])).values()].slice(0, MAX_GRAPH_NODES),
    edges: (Array.isArray(raw.edges) ? raw.edges : []).filter((e) => typeof e?.from === 'string' && typeof e.to === 'string'),
  };
  rebuildGraphIndex();
}

function saveGraph() {
  if (!dir) return;
  writeKept(localFile('memory-graph.json'), JSON.stringify(graph), true);
}

function upsertNode(label: string, kind: NodeKind, now: number): string {
  const cleanLabel = label.trim().slice(0, 80);
  const id = cleanLabel.toLowerCase();
  const existing = graph.nodes.find((n) => n.id === id);
  if (existing) {
    existing.weight += 1;
    existing.lastSeen = now;
    return existing.id;
  }
  graph.nodes.push({ id, kind, label: cleanLabel, weight: 1, lastSeen: now });
  return id;
}

/** Add or reinforce a local relationship (e.g. "Mom" --uses--> "WhatsApp Web"). Capped at 250 nodes. */
export function rememberEdge(from: string, rel: string, to: string, kind: NodeKind = 'topic'): void {
  const f = from.trim();
  const r = rel.trim().slice(0, 30);
  const t = to.trim();
  if (!f || !r || !t) return;
  const now = Date.now();
  const fromId = upsertNode(f, kind, now);
  const toId = upsertNode(t, 'topic', now);
  const edge = graph.edges.find((e) => e.from === fromId && e.rel === r && e.to === toId);
  if (edge) {
    edge.weight += 1;
    edge.lastSeen = now;
  } else {
    graph.edges.push({ from: fromId, rel: r, to: toId, weight: 1, lastSeen: now });
  }
  if (graph.nodes.length > MAX_GRAPH_NODES) {
    // Prune lowest-weight/oldest nodes and orphan edges.
    graph.nodes.sort((a, b) => b.weight * 1000 + b.lastSeen / 1e9 - (a.weight * 1000 + a.lastSeen / 1e9));
    graph.nodes = graph.nodes.slice(0, MAX_GRAPH_NODES);
    const keep = new Set(graph.nodes.map((n) => n.id));
    graph.edges = graph.edges.filter((e) => keep.has(e.from) && keep.has(e.to));
  }
  rebuildGraphIndex();
  saveGraph();
}

/** Fast (< 2 ms) MiniSearch recall of top relevant subgraph facts for prompt injection. */
export function recallGraph(query: string, limit = 5): string[] {
  if (!query.trim() || !graph.nodes.length || !graphIndex) return [];
  const hits = graphIndex.search(query).slice(0, limit);
  if (!hits.length) return [];
  const hitIds = new Set(hits.map((h) => h.id));
  const labels = new Map(graph.nodes.map((n) => [n.id, n.label]));
  const lines: string[] = [];
  for (const e of graph.edges) {
    if (hitIds.has(e.from) || hitIds.has(e.to)) {
      lines.push(`${labels.get(e.from) ?? e.from} ${e.rel} ${labels.get(e.to) ?? e.to}`);
      if (lines.length >= limit) break;
    }
  }
  return lines;
}

export const graphStats = () => ({ nodes: graph.nodes.length, edges: graph.edges.length });
