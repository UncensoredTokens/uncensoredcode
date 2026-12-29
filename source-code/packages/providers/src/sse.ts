export interface SseEvent {
  event?: string;
  data: string;
  id?: string;
  retry?: number;
}

export class SseParser {
  private buffer = "";
  private dataLines: string[] = [];
  private eventName: string | undefined;
  private lastEventId: string | undefined;

  feed(chunk: string): SseEvent[] {
    this.buffer += chunk;
    const events: SseEvent[] = [];
    while (true) {
      const match = /\r\n|\r|\n/.exec(this.buffer);
      if (!match) break;
      const index = match.index;
      if (match[0] === "\r" && index === this.buffer.length - 1) break;
      const line = this.buffer.slice(0, index);
      this.buffer = this.buffer.slice(index + match[0].length);
      this.processLine(line, events);
    }
    return events;
  }

  flush(): SseEvent[] {
    const events: SseEvent[] = [];
    if (this.buffer.length > 0) {
      this.processLine(this.buffer, events);
      this.buffer = "";
    }
    this.dispatch(events);
    return events;
  }

  private processLine(line: string, events: SseEvent[]): void {
    if (line === "") {
      this.dispatch(events);
      return;
    }
    if (line.startsWith(":")) return;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "data") {
      this.dataLines.push(value);
    } else if (field === "event") {
      this.eventName = value;
    } else if (field === "id") {
      if (!value.includes("\0")) this.lastEventId = value;
    }
  }

  private dispatch(events: SseEvent[]): void {
    if (this.dataLines.length > 0) {
      const event: SseEvent = { data: this.dataLines.join("\n") };
      if (this.eventName !== undefined) event.event = this.eventName;
      if (this.lastEventId !== undefined) event.id = this.lastEventId;
      events.push(event);
    }
    this.dataLines = [];
    this.eventName = undefined;
  }
}

export function parseSseText(text: string): SseEvent[] {
  const parser = new SseParser();
  const events = parser.feed(text);
  events.push(...parser.flush());
  return events;
}
