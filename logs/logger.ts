import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { redact } from "../shared/redact.js";

export interface LogEvent {
  type: string;
  ts: number;
  [key: string]: unknown;
}

export class EventLog {
  private chain: Promise<void> = Promise.resolve();

  constructor(
    readonly file: string,
    private readonly secrets: readonly string[],
  ) {}

  static async open(dir: string, secrets: readonly string[] = []): Promise<EventLog> {
    await mkdir(dir, { recursive: true });
    return new EventLog(path.join(dir, "events.jsonl"), secrets);
  }

  write(event: LogEvent): Promise<void> {
    const safe = redact(event, this.secrets) as LogEvent;
    const line = `${JSON.stringify(safe)}\n`;
    this.chain = this.chain.then(() => appendFile(this.file, line, "utf8"));
    return this.chain;
  }

  async flush(): Promise<void> {
    await this.chain;
  }
}

export async function readEvents(fileOrDir: string): Promise<LogEvent[]> {
  const file = fileOrDir.endsWith(".jsonl") ? fileOrDir : path.join(fileOrDir, "events.jsonl");
  const text = await readFile(file, "utf8");
  const events: LogEvent[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    events.push(JSON.parse(line) as LogEvent);
  }
  return events;
}
