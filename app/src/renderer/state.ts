// All the state of the page, and everything that changes it.
import { create } from "zustand";
import { read } from "../json";
import type { Answer, Dict, Entry, Hello, Info, Item, Kept, Kind, Listened, Project, Question, Reply, Result, Server } from "../types";
import { ask, bridge, say } from "./api";
import { start } from "./schema";

/** A server in a project. The same name can be in two projects. */
export interface Place { path: string; name: string }
export const keyOf = (p: Place) => `${p.path}\n${p.name}`;

export interface Live {
  session: string;
  status: "connecting" | "on" | "off";
  request?: number;
  info?: Info;
  problem?: string;
  protocol?: string;
  items: Partial<Record<Kind, Item[]>>;
  /** Why a list did not come. */
  trouble: Partial<Record<Kind, string>>;
  entries: Entry[];
}

export type Tab =
  | { id: string; type: "server"; place: Place }
  | { id: string; type: "item"; place: Place; kind: Kind; name: string }
  | { id: string; type: "tape"; path: string; title: string };

export interface Run { request?: number; since?: number; token?: string; answer?: Answer; problem?: string }
export interface Draft { value: Dict; text?: string; mode: "form" | "json" }
export interface Tape { entries: Entry[]; ignored: string[]; problem?: string; checking?: boolean; results?: Result[] }
export type Dialog =
  | { type: "server"; path: string; was?: Server }
  | { type: "variables"; place: Place; missing: string[]; then?: () => unknown }
  | { type: "listen"; place: Place; heard: Listened }
  | { type: "remove"; place: Place }
  | { type: "deleteTape"; path: string; name: string }
  | null;

interface State {
  hello: Hello | null;
  projects: Project[];
  lives: Record<string, Live>;
  /** The servers with an address that another client can reach through Yamabiko. */
  listening: Record<string, Listened>;
  tabs: Tab[];
  tab: string | null;
  drafts: Record<string, Draft>;
  runs: Record<string, Run>;
  asks: { ask: number; session: string; question: Question }[];
  kept: Kept[];
  tapes: Record<string, Tape>;
  dialog: Dialog;
  palette: boolean;
  console: boolean;
  notes: { id: number; text: string; bad: boolean }[];
}

export const useApp = create<State>(() => ({
  hello: null, projects: [], lives: {}, listening: {}, tabs: [], tab: null, drafts: {}, runs: {}, asks: [], kept: [], tapes: {},
  dialog: null, palette: false, console: true, notes: [],
}));
const { getState: get, setState: set } = useApp;

export const activeTab = (s: State) => s.tabs.find((t) => t.id === s.tab) ?? null;
export const placeOf = (tab: Tab | null) => (tab && tab.type !== "tape" ? tab.place : null);
export const serverOf = (s: State, p: Place) => s.projects.find((x) => x.path === p.path)?.servers.find((x) => x.name === p.name);
/** What people call an item, and what the protocol calls it. */
export const idOf = (kind: Kind, item: Item) => (kind === "resources" ? item.uri : kind === "templates" ? item.uriTemplate : item.name) ?? item.name;
export const itemOf = (s: State, tab: Tab) =>
  tab.type === "item" ? s.lives[keyOf(tab.place)]?.items[tab.kind]?.find((i) => idOf(tab.kind, i) === tab.name) : undefined;

let count = 0;
export function note(text: string, bad = false) {
  const id = ++count;
  set((s) => ({ notes: [...s.notes, { id, text, bad }] }));
  setTimeout(() => dismiss(id), bad ? 9000 : 3500);
}
export const dismiss = (id: number) => set((s) => ({ notes: s.notes.filter((n) => n.id !== id) }));
const orNote = (error: unknown) => note(say(error), true);

const change = (key: string, how: (live: Live) => Partial<Live>) =>
  set((s) => (s.lives[key] ? { lives: { ...s.lives, [key]: { ...s.lives[key], ...how(s.lives[key]) } } } : {}));
const run = (id: string, how: Partial<Run>) => set((s) => ({ runs: { ...s.runs, [id]: { ...s.runs[id], ...how } } }));
const tape = (path: string, how: (t: Tape) => Partial<Tape>) =>
  set((s) => (s.tapes[path] ? { tapes: { ...s.tapes, [path]: { ...s.tapes[path], ...how(s.tapes[path]) } } } : {}));

// Projects

const putProject = (p: Project) =>
  set((s) => ({ projects: s.projects.some((x) => x.path === p.path) ? s.projects.map((x) => (x.path === p.path ? p : x)) : [...s.projects, p] }));

export async function openProject(path: string | null) {
  if (!path) return;
  try { putProject(await ask("openProject", { path })); } catch (error) { orNote(error); }
}

export async function newProject() {
  const path = await bridge.createProject();
  if (!path) return;
  try {
    putProject(await ask("newProject", { path }));
    set({ dialog: { type: "server", path } });
  } catch (error) { orNote(error); }
}

export async function closeProject(path: string) {
  for (const tab of get().tabs) if (placeOf(tab)?.path === path) closeTab(tab.id);
  for (const server of get().projects.find((p) => p.path === path)?.servers ?? []) { await disconnect({ path, name: server.name }); await stopListening({ path, name: server.name }); }
  await ask("forget", { path }).catch(orNote);
  set((s) => ({ projects: s.projects.filter((p) => p.path !== path) }));
}

/** Throws, so that the dialog can say what is wrong and stay open. */
export async function saveServer(path: string, was: Server | undefined, server: Server) {
  putProject(await ask("saveServer", { path, was: was?.name, server }));
  set({ dialog: null });
  if (was) { await disconnect({ path, name: was.name }); await stopListening({ path, name: was.name }); }
  if (was && was.name !== server.name) for (const t of get().tabs) if (placeOf(t)?.path === path && placeOf(t)?.name === was.name) closeTab(t.id);
  openTab({ id: `server\n${keyOf({ path, name: server.name })}`, type: "server", place: { path, name: server.name } });
}

export async function removeServer(place: Place) {
  set({ dialog: null });
  await disconnect(place);
  await stopListening(place);
  try { putProject(await ask("removeServer", place)); } catch (error) { return orNote(error); }
  for (const t of get().tabs) if (t.type !== "tape" && keyOf(t.place) === keyOf(place)) closeTab(t.id);
}

// Connections

const capability: Record<Kind, string> = { tools: "tools", resources: "resources", templates: "resources", prompts: "prompts" };
export const KINDS: Kind[] = ["tools", "resources", "templates", "prompts"];

export async function connect(place: Place, protocol = get().lives[keyOf(place)]?.protocol) {
  const key = keyOf(place);
  const was = get().lives[key];
  if (was && was.status !== "off") return;
  const session = `${Date.now()}-${++count}`;
  set((s) => ({ lives: { ...s.lives, [key]: { session, status: "connecting", items: {}, trouble: {}, entries: [], protocol } } }));
  const mine = () => get().lives[key]?.session === session;
  try {
    const call = bridge.call("connect", { session, ...place, protocol });
    void call.request.then((request) => mine() && change(key, () => ({ request })));
    const { info, missing } = await call.answer;
    if (!mine()) return;
    if (!info) {
      change(key, () => ({ status: "off" }));
      return set({ dialog: { type: "variables", place, missing: missing ?? [] } });
    }
    change(key, () => ({ status: "on", info }));
    await Promise.all(KINDS.filter((k) => info.capabilities[capability[k]]).map((k) => refresh(place, k)));
  } catch (error) {
    if (mine()) change(key, () => ({ status: "off", problem: say(error) === "stopped" ? undefined : say(error) }));
  }
}

export async function disconnect(place: Place) {
  const live = get().lives[keyOf(place)];
  if (!live || live.status === "off") return;
  if (live.status === "connecting") { if (live.request) await bridge.cancel(live.request); return; }
  await ask("disconnect", { session: live.session }).catch(orNote);
}

export async function refresh(place: Place, kind: Kind) {
  const key = keyOf(place);
  const live = get().lives[key];
  if (live?.status !== "on") return;
  try {
    const items = await ask("list", { session: live.session, kind });
    change(key, (l) => ({ items: { ...l.items, [kind]: items }, trouble: { ...l.trouble, [kind]: undefined } }));
  } catch (error) {
    change(key, (l) => ({ trouble: { ...l.trouble, [kind]: say(error) } }));
  }
}

export const refreshAll = (place: Place) =>
  Promise.all(KINDS.filter((k) => get().lives[keyOf(place)]?.info?.capabilities[capability[k]]).map((k) => refresh(place, k)));

// Tabs

export function openTab(tab: Tab) {
  set((s) => ({ tabs: s.tabs.some((t) => t.id === tab.id) ? s.tabs : [...s.tabs, tab], tab: tab.id }));
}
export const openServer = (place: Place) => openTab({ id: `server\n${keyOf(place)}`, type: "server", place });

export function openItem(place: Place, kind: Kind, item: Item) {
  const name = idOf(kind, item);
  const id = `${kind}\n${keyOf(place)}\n${name}`;
  if (!get().drafts[id]) {
    const schema = schemaOf(kind, item);
    set((s) => ({ drafts: { ...s.drafts, [id]: { value: (start(schema, schema) as Dict | undefined) ?? {}, mode: "form" } } }));
  }
  openTab({ id, type: "item", place, kind, name });
  // A resource has nothing to fill in, and reading it changes nothing.
  if (kind === "resources" && !get().runs[id]) void send(id);
}

export function closeTab(id: string) {
  const tab = get().tabs.find((t) => t.id === id);
  if (tab?.type === "tape") void ask("closeTape", { path: tab.path }).catch(() => {});
  set((s) => {
    const i = s.tabs.findIndex((t) => t.id === id);
    const tabs = s.tabs.filter((t) => t.id !== id);
    return { tabs, tab: s.tab === id ? (tabs[Math.min(i, tabs.length - 1)]?.id ?? null) : s.tab };
  });
}

export const setDraft = (id: string, how: Partial<Draft>) =>
  set((s) => (s.drafts[id] ? { drafts: { ...s.drafts, [id]: { ...s.drafts[id], ...how } } } : {}));

/** The form of each kind. Only a tool has a schema, so the others get one here. */
export function schemaOf(kind: Kind, item: Item): Dict {
  if (kind === "tools") return item.inputSchema ?? { type: "object" };
  if (kind === "prompts") {
    return {
      type: "object", required: (item.arguments ?? []).filter((a) => a.required).map((a) => a.name),
      properties: Object.fromEntries((item.arguments ?? []).map((a) => [a.name, { type: "string", description: a.description ?? "" }])),
    };
  }
  const names = [...(item.uriTemplate ?? "").matchAll(/\{[+#./;?&]?([^}]+)\}/g)].flatMap((m) => (m[1] ?? "").split(",").map((n) => n.replace(/[*]|:\d+$/g, "")));
  return { type: "object", required: names, properties: Object.fromEntries(names.map((n) => [n, { type: "string" }])) };
}

/** Puts the values in a template of an address. */
export const fill = (template: string, value: Dict) =>
  template.replace(/\{([+#./;?&]?)([^}]+)\}/g, (_, how: string, names: string) => {
    const parts = names.split(",").map((n) => n.replace(/[*]|:\d+$/g, "")).filter((n) => value[n] !== undefined);
    if (parts.length === 0) return "";
    const plain = how === "+" || how === "#";
    const text = (n: string) => (plain ? encodeURI(String(value[n])) : encodeURIComponent(String(value[n])));
    if (how === "?" || how === "&") return how + parts.map((n) => `${n}=${text(n)}`).join("&");
    if (how === ";") return parts.map((n) => `;${n}=${text(n)}`).join("");
    return (how === "+" ? "" : how) + parts.map(text).join(how === "." || how === "/" ? how : ",");
  });

export async function send(id = get().tab ?? "") {
  const s = get();
  const tab = s.tabs.find((t) => t.id === id);
  const draft = s.drafts[id];
  if (tab?.type !== "item" || !draft || s.runs[id]?.request) return;
  const live = s.lives[keyOf(tab.place)];
  if (live?.status !== "on") return note(`${tab.place.name} is not connected`, true);
  let value = draft.value;
  if (draft.text !== undefined) {
    try { value = read(draft.text) as Dict; } catch { return note("This is not JSON yet", true); }
  }
  const [method, params]: [string, Dict] = {
    tools: ["tools/call", { name: tab.name, arguments: value }] as [string, Dict],
    prompts: ["prompts/get", { name: tab.name, arguments: value }] as [string, Dict],
    resources: ["resources/read", { uri: tab.name }] as [string, Dict],
    templates: ["resources/read", { uri: fill(tab.name, value) }] as [string, Dict],
  }[tab.kind];
  const { request, answer } = bridge.call("request", { session: live.session, method, params });
  set((now) => ({ runs: { ...now.runs, [id]: { request: -1, since: Date.now() } } }));
  void request.then((r) => { if (get().runs[id]?.request === -1) run(id, { request: r }); });
  try {
    const got = await answer;
    run(id, { request: undefined, answer: got });
  } catch (error) {
    run(id, { request: undefined, problem: say(error) === "stopped" ? "You stopped it. The server was told." : say(error) });
  }
}

export function stop(id = get().tab ?? "") {
  const request = get().runs[id]?.request;
  if (request && request > 0) void bridge.cancel(request);
}

export async function reply(id: number, r: Reply) {
  set((s) => ({ asks: s.asks.filter((a) => a.ask !== id) }));
  await ask("reply", { ask: id, reply: r }).catch(orNote);
}

// Other clients

export async function listen(place: Place): Promise<void> {
  try {
    const heard = await ask("listen", place);
    if (heard.missing) return set({ dialog: { type: "variables", place, missing: heard.missing, then: () => listen(place) } });
    if (heard.tape) {
      set((s) => ({ listening: { ...s.listening, [keyOf(place)]: heard } }));
      await lookForTapes();
      await openTape(heard.tape);
    }
    set({ dialog: { type: "listen", place, heard } });
  } catch (error) { orNote(error); }
}

export async function stopListening(place: Place) {
  if (!get().listening[keyOf(place)]) return;
  await ask("stopListening", place).catch(orNote);
  set((s) => { const { [keyOf(place)]: _, ...listening } = s.listening; return { listening }; });
}

// Tapes

export async function lookForTapes() {
  try {
    const kept = await ask("tapes", {});
    if (JSON.stringify(kept) !== JSON.stringify(get().kept)) set({ kept });
  } catch (error) { orNote(error); }
}

export async function openTape(path: string | null) {
  if (!path) return;
  if (!get().tabs.some((t) => t.type === "tape" && t.path === path)) {
    try {
      const { header, entries } = await ask("openTape", { path });
      set((s) => ({ tapes: { ...s.tapes, [path]: { entries, ignored: [] } } }));
      return openTab({ id: `tape\n${path}`, type: "tape", path, title: header.name });
    } catch (error) { return orNote(error); }
  }
  set({ tab: `tape\n${path}` });
}

export async function saveTape(place: Place, choose = false) {
  const live = get().lives[keyOf(place)];
  if (live?.status !== "on") return note("Only a server that is connected has a tape to save", true);
  const path = choose ? await bridge.placeForTape(place.name) : undefined;
  if (path === null) return;
  try {
    await ask("saveTape", { session: live.session, path });
    note(path ? "The tape is saved" : "The tape is in the list of tapes");
    await lookForTapes();
  } catch (error) { orNote(error); }
}

export async function deleteTape(path: string) {
  set({ dialog: null });
  closeTab(`tape\n${path}`);
  await ask("deleteTape", { path }).catch(orNote);
  await lookForTapes();
}

export async function check(path: string, place: Place, shape: boolean, ignored: string[]) {
  const live = get().lives[keyOf(place)];
  if (live?.status !== "on" || get().tapes[path]?.checking) return;
  tape(path, () => ({ checking: true, ignored, results: undefined, problem: undefined }));
  try {
    // The engine takes patterns. A star in a field name is just a star here.
    const ignore = ignored.map((p) => p.replace(/[\\*?]/g, "\\$&"));
    const results = await ask("check", { session: live.session, path, shape, ignore });
    tape(path, () => ({ checking: false, results }));
  } catch (error) { tape(path, () => ({ checking: false, problem: say(error) })); }
}

// Look

export type Theme = "dark" | "light" | "system";
export function setTheme(theme: Theme) {
  localStorage.setItem("theme", theme);
  document.documentElement.dataset.theme = theme;
  window.dispatchEvent(new Event("theme"));
}
export const theme = () => (localStorage.getItem("theme") as Theme | null) ?? "dark";
export const isDark = () => (theme() === "system" ? matchMedia("(prefers-color-scheme: dark)").matches : theme() === "dark");

// What happens outside of the page

function command(name: string) {
  const s = get();
  const place = placeOf(activeTab(s));
  if (name.startsWith("open:")) return void openProject(name.slice(5));
  if (name.startsWith("theme:")) return setTheme(name.slice(6) as Theme);
  const path = place?.path ?? s.projects.find((p) => !p.borrowed)?.path;
  const live = place && s.lives[keyOf(place)];
  const all: Record<string, () => unknown> = {
    palette: () => set({ palette: !s.palette }), console: () => set({ console: !s.console }),
    newProject, openProject: async () => openProject(await bridge.pickProject()), openTape: async () => openTape(await bridge.pickTape()),
    addServer: () => (path && !s.projects.find((p) => p.path === path)?.borrowed ? set({ dialog: { type: "server", path } }) : newProject()),
    saveTape: () => place && saveTape(place, true), closeTab: () => s.tab && closeTab(s.tab), send: () => send(), stop: () => stop(),
    connect: () => place && (live && live.status !== "off" ? disconnect(place) : connect(place)), refresh: () => place && refreshAll(place),
    listen: () => (place ? listen(place) : note("Choose a server first", true)),
  };
  all[name]?.();
}
export { command };

export async function begin() {
  setTheme(theme());
  const bySession = (session: string) => Object.entries(get().lives).find(([, l]) => l.session === session);

  // A server can say a lot at once, so the page changes at most once for each frame.
  let waiting: { session: string; entry: Entry }[] = [];
  const flush = () => {
    const now = waiting;
    waiting = [];
    for (const session of new Set(now.map((w) => w.session))) {
      const key = bySession(session)?.[0];
      if (key) change(key, (l) => ({ entries: [...l.entries, ...now.filter((w) => w.session === session).map((w) => w.entry)] }));
    }
  };
  bridge.on("entry", (e) => { if (waiting.push(e) === 1) setTimeout(flush, 16); });
  bridge.on("gone", ({ session }) => {
    const [key] = bySession(session) ?? [];
    if (key) change(key, () => ({ status: "off" }));
    set((s) => ({ asks: s.asks.filter((a) => a.session !== session) }));
  });
  bridge.on("changed", ({ session, kind }) => {
    const [key] = bySession(session) ?? [];
    if (!key) return;
    const [path, name] = key.split("\n") as [string, string];
    void refresh({ path, name }, kind);
    if (kind === "resources") void refresh({ path, name }, "templates");
    note(`${name} has other ${kind} now`);
  });
  bridge.on("ask", (a) => set((s) => ({ asks: [...s.asks, a] })));
  bridge.on("answered", ({ ask: id }) => set((s) => ({ asks: s.asks.filter((a) => a.ask !== id) })));
  bridge.on("tape", ({ path, entry }) => tape(path, (t) => ({ entries: [...t.entries, entry] })));
  bridge.on("stopped", (why) => {
    set((s) => ({ lives: Object.fromEntries(Object.entries(s.lives).map(([k, l]) => [k, { ...l, status: "off" as const }])), listening: {}, asks: [] }));
    note(why, true);
  });
  bridge.on("command", command);
  // The editor would keep these for itself, and the menu would never hear of them.
  const keys: Record<string, string> = { k: "palette", Enter: "send", ".": "stop" };
  window.addEventListener("keydown", (e) => {
    const name = keys[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (!name || !(bridge.platform === "darwin" ? e.metaKey : e.ctrlKey) || e.shiftKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) command(name);
  }, true);

  try {
    const hello = await ask("hello", {});
    for (const p of hello.projects) await openProject(p.path);
    if (bridge.open) await openProject(bridge.open);
    set({ hello });
  } catch (error) { orNote(error); }
  await lookForTapes();
  // Another program can write a tape at any moment, and people want to see it come.
  setInterval(() => { if (document.hasFocus()) void lookForTapes(); }, 2000);
}
