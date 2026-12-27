import { useState } from "react";
import { Group, Panel } from "react-resizable-panels";
import { write } from "../json";
import type { Json as Value } from "../types";
import { check, useApp } from "./state";
import { Button, cn, Empty, field, Handle, Problem, Switch } from "./ui";
import { time, Wire } from "./Wire";

export function TapePage({ path }: { path: string }) {
  const tape = useApp((s) => s.tapes[path]);
  const lives = useApp((s) => s.lives);
  const on = Object.entries(lives).filter(([, l]) => l.status === "on").map(([k]) => k);
  const [chosen, setChosen] = useState("");
  const [shape, setShape] = useState(false);
  const [find, setFind] = useState<number>();
  if (!tape) return null;
  const server = on.includes(chosen) ? chosen : on[0];
  const [at, name] = (server ?? "\n").split("\n") as [string, string];
  const run = (ignored: string[]) => void check(path, { path: at, name }, shape, ignored);
  const pathRow = (field: string, ignored: boolean) => {
    const action = ignored ? "Restore" : "Ignore";
    const label = field || "Whole answer";
    return (
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 font-mono text-xs break-all text-soft">{label}</span>
        <Button size="small" look="quiet" className="font-sans" disabled={!server || tape.checking} aria-label={`${action} ${label} and check again`}
          onClick={() => run(ignored ? tape.ignored.filter((p) => p !== field) : [...tape.ignored, field])}>
          {action} and check
        </Button>
      </div>
    );
  };
  const count = (v: string) => tape.results?.filter((r) => r.verdict === v).length ?? 0;
  return (
    <Group orientation="horizontal" className="h-full">
      <Panel id="said" minSize="300px"><Wire entries={tape.entries} find={find} /></Panel>
      <Handle />
      <Panel id="check" defaultSize="42%" minSize="300px">
        <section aria-label="Check" className="flex h-full flex-col">
          <div className="border-b border-line p-4">
            <h2 className="font-semibold">Ask it all again</h2>
            <p className="mt-0.5 text-soft">Sends every question of this tape to a server, and compares the answers. A tool that changes something will change it again.</p>
            {server ? (
              <div className="mt-3 flex items-center gap-3">
                <select aria-label="Server" className={cn(field, "w-auto min-w-32")} value={server} onChange={(e) => setChosen(e.target.value)}>{on.map((k) => <option key={k} value={k}>{k.split("\n")[1]}</option>)}</select>
                <label className="flex items-center gap-2 text-xs text-soft"><Switch checked={shape} onChange={setShape} label="Only the shape" />Only the shape</label>
                <Button look="main" className="ml-auto" disabled={tape.checking} onClick={() => run(tape.ignored)}>{tape.checking ? "Asking…" : "Check"}</Button>
              </div>
            ) : <p className="mt-3 text-xs text-soft">Connect to a server first.</p>}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {tape.ignored.length > 0 && (
              <div className="border-b border-line px-4 py-2">
                <h3 className="text-xs font-medium">Ignored paths</h3>
                <ul>{tape.ignored.map((p) => <li key={p}>{pathRow(p, true)}</li>)}</ul>
              </div>
            )}
            {tape.problem && <div className="p-4"><Problem>{tape.problem}</Problem></div>}
            {!tape.results && !tape.problem && <Empty>What changed comes here.</Empty>}
            {tape.results && (
              <>
                <p role="status" className="px-4 pt-3 pb-1 text-soft">{count("same")} the same, {count("different")} different{count("skipped") > 0 && `, ${count("skipped")} skipped`}</p>
                <ul>
                  {tape.results.map((r) => (
                    <li key={r.n} className="border-b border-line/50 px-4 py-1.5">
                      <button type="button" className="flex w-full items-baseline gap-2 text-left font-mono text-xs" onClick={() => setFind(r.n)}>
                        <span className={cn("w-16 shrink-0", r.verdict === "different" ? "text-ember" : r.verdict === "same" ? "text-good" : "text-soft")}>{r.verdict}</span>
                        <span className="min-w-0 flex-1 truncate">{r.method} <span className="text-soft">{r.what}</span></span>
                        {r.ms !== undefined && <span className="text-soft">{time(r.ms)}</span>}
                      </button>
                      {r.verdict === "skipped" && <p className="pl-18 text-xs text-soft">A person answered in the middle of this one.</p>}
                      {r.changes?.map((c) => (
                        <div key={c.path} className="words mt-1 pl-18 font-mono text-xs break-all">
                          {pathRow(c.path, false)}
                          <p><span className="text-soft">was </span>{short(c.was)}</p><p><span className="text-soft">is </span>{short(c.is)}</p>
                        </div>
                      ))}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </section>
      </Panel>
    </Group>
  );
}

const short = (v: Value | undefined) => { const t = v === undefined ? "nothing" : write(v); return t.length > 240 ? `${t.slice(0, 240)}…` : t; };
