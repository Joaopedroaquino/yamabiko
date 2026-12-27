// What goes between the page, the main process and the engine.

/** A bigint is a whole number that JavaScript cannot hold in another way. See json.ts. */
export type Json = null | boolean | number | bigint | string | Json[] | { [key: string]: Json };
export type Dict = { [key: string]: Json };

export interface Server {
  name: string; type?: string;
  command?: string; args?: string[]; env?: Record<string, string>; cwd?: string;
  url?: string; headers?: Record<string, string>;
}
export interface Project { path: string; name: string; borrowed: boolean; servers: Server[] }
export interface Known { path: string; name: string }
export interface Hello { home: string; projects: Known[]; places: Known[] }

export interface Info { name: string; title?: string; version: string; protocol: string; instructions?: string; capabilities: Dict }
export interface RpcError { code: number; message: string; data?: Json }
export interface Answer { n: number; result?: Dict; error?: RpcError; ms: number; doubt?: string }

export type Voice = "client" | "server" | "stderr" | "note";
export interface Message { id?: Json; method?: string; params?: Dict; result?: Json; error?: RpcError }
export interface Entry {
  n: number; at: string; from: Voice; msg?: Message; text?: string; answers?: number; ms?: number;
  http?: { method?: string; url?: string; status?: number; headers?: Record<string, string> };
}

export type Kind = "tools" | "resources" | "templates" | "prompts";
/** One tool, resource, template or prompt, with everything that the server said about it. */
export interface Item {
  name: string; title?: string; description?: string;
  inputSchema?: Dict; outputSchema?: Dict; annotations?: Dict;
  uri?: string; uriTemplate?: string; mimeType?: string;
  arguments?: { name: string; description?: string; required?: boolean }[];
}

export interface Question { message: string; schema?: Dict; url?: string }
export interface Reply { action: "accept" | "decline" | "cancel"; content?: Dict }
export interface Kept { path: string; name: string; at: string; changed: string; size: number }
export interface Result {
  n: number; method: string; what?: string; verdict: "same" | "different" | "skipped"; ms?: number;
  changes?: { path: string; was?: Json; is?: Json }[];
}

/** What to write in another client. With an address, Yamabiko is already listening, and has a tape. */
export interface Listened { server: Omit<Server, "name">; tape?: string; missing?: string[] }

/** What the page can ask the engine: the parameters, and the answer. */
export interface Methods {
  hello: [object, Hello];
  openProject: [{ path: string }, Project];
  newProject: [{ path: string }, Project];
  forget: [{ path: string }, true];
  saveServer: [{ path: string; was?: string; server: Server }, Project];
  removeServer: [{ path: string; name: string }, Project];
  connect: [{ session: string; path: string; name: string; protocol?: string }, { info?: Info; missing?: string[] }];
  disconnect: [{ session: string }, true];
  list: [{ session: string; kind: Kind }, Item[]];
  request: [{ session: string; method: string; params: Dict }, Answer];
  reply: [{ ask: number; reply: Reply }, true];
  listen: [{ path: string; name: string }, Listened];
  stopListening: [{ path: string; name: string }, true];
  tapes: [object, Kept[]];
  openTape: [{ path: string }, { header: { name: string; at: string }; entries: Entry[] }];
  closeTape: [{ path: string }, true];
  deleteTape: [{ path: string }, true];
  saveTape: [{ session: string; path?: string }, true];
  check: [{ session: string; path: string; shape: boolean; ignore: string[] }, Result[]];
}

export interface Events {
  entry: { session: string; entry: Entry };
  changed: { session: string; kind: Kind };
  gone: { session: string };
  ask: { ask: number; session: string; question: Question };
  answered: { ask: number };
  tape: { path: string; entry: Entry };
  command: string;
  stopped: string;
}

/** What the page has of the computer, and nothing else. */
export interface Bridge {
  platform: string;
  version: string;
  /** A project that somebody asked for when they started the app. */
  open: string;
  call<M extends keyof Methods>(method: M, params: Methods[M][0]): { request: Promise<number>; answer: Promise<Methods[M][1]> };
  cancel(request: number): Promise<void>;
  on<E extends keyof Events>(event: E, listener: (data: Events[E]) => void): () => void;
  pickProject(): Promise<string | null>;
  createProject(): Promise<string | null>;
  pickTape(): Promise<string | null>;
  placeForTape(name: string): Promise<string | null>;
  link(url: string): Promise<void>;
  copy(text: string): Promise<void>;
  /** The names of the variables that have a value. The values never come back. */
  variables(path: string): Promise<string[]>;
  setVariable(path: string, name: string, value: string | null): Promise<void>;
}
